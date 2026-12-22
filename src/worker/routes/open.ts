import { and, count, desc, eq, gte, isNotNull, isNull, min, ne, or, sql } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { z } from "zod";

import {
  API_KEY_PREFIX,
  API_NEW_ADDRESSES_PER_HOUR,
  API_PER_MINUTE,
  CATEGORY_NAME_MAX,
  DOMAIN_NAME,
  INBOX_CATEGORY_ID,
  LATEST_MINUTES,
  LOCAL_PART,
  MEMO_MAX,
} from "../../shared/rules";
import { defaultDomain, getAddressConfig, insertMailbox, prefixProblem } from "../addresses";
import { findCategory } from "../categories";
import { sha256Hex } from "../crypto";
import { type Db, getSetting } from "../db";
import { addresses, apiKeyAddresses, apiKeys, domains, messages } from "../db/schema";
import { EXTERNAL_DOMAIN } from "../external/accounts";
import { idParam, queryParams } from "./common";
import { BEFORE_CURSOR, beforeCursor, listPage, type toListItem } from "./messages";

/** 设置里"每把密钥每分钟最多几次请求"存在这个键下 */
export const API_PER_MINUTE_KEY = "api.perMinute";
/** 设置里"每把密钥每小时最多新建几个地址"存在这个键下 */
export const API_NEW_ADDRESSES_KEY = "api.newAddressesPerHour";

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

/** "最近使用"隔这么久才更新一次，免得每个请求都写一次数据库 */
const TOUCH_INTERVAL_MS = 60_000;

/** 比这还长的肯定不是我们发的密钥（smk_ 加 43 位），不用去算哈希 */
const KEY_MAX_LENGTH = 100;

type ApiKey = Pick<typeof apiKeys.$inferSelect, "id" | "permission" | "scope" | "lastUsedAt">;
type OpenEnv = { Bindings: Env; Variables: { db: Db; apiKey: ApiKey } };

// shortcut: 每个运行实例各数各的，同时有好几个实例在跑时总量可能超过上限；要精确就改成在 D1 里计数
const windows = new Map<number, { start: number; count: number }>();

/** 这把密钥这一分钟里再请求一次行不行：行返回 0，不行返回还要等几秒 */
export function takeRequest(keyId: number, limit: number, now: number): number {
  const window = windows.get(keyId);
  if (!window || now - window.start >= MINUTE_MS) {
    windows.set(keyId, { start: now, count: 1 });
    return 0;
  }
  if (window.count >= limit) return Math.max(1, Math.ceil((window.start + MINUTE_MS - now) / 1000));
  window.count += 1;
  return 0;
}

/**
 * 认请求头里的密钥（Authorization: Bearer smk_…），后台登录的 cookie 在这里不算数。
 * 没带、格式不对、查不到，回的都是同一个 401，不让人分辨是哪一种。
 */
const keyAuth = createMiddleware<OpenEnv>(async (c, next) => {
  const header = c.req.header("authorization") ?? "";
  const key = header.startsWith("Bearer ") ? header.slice("Bearer ".length).trim() : "";
  if (!key.startsWith(API_KEY_PREFIX) || key.length > KEY_MAX_LENGTH) {
    return c.json({ error: "invalid_key" as const }, 401);
  }
  const db = c.var.db;
  const [row, limit] = await Promise.all([
    sha256Hex(key).then((hash) =>
      db
        .select({
          id: apiKeys.id,
          permission: apiKeys.permission,
          scope: apiKeys.scope,
          lastUsedAt: apiKeys.lastUsedAt,
        })
        .from(apiKeys)
        .where(eq(apiKeys.hash, hash))
        .get(),
    ),
    getSetting(db, API_PER_MINUTE_KEY, API_PER_MINUTE.fallback),
  ]);
  if (!row) return c.json({ error: "invalid_key" as const }, 401);

  const now = Date.now();
  const wait = takeRequest(row.id, limit, now);
  if (wait > 0) {
    c.header("Retry-After", String(wait));
    return c.json({ error: "rate_limited" as const, retryAfter: wait }, 429);
  }
  if (!row.lastUsedAt || now - row.lastUsedAt.getTime() > TOUCH_INTERVAL_MS) {
    c.executionCtx.waitUntil(
      db
        .update(apiKeys)
        .set({ lastUsedAt: new Date(now) })
        .where(eq(apiKeys.id, row.id))
        .then(
          () => undefined,
          (cause) => console.error("could not record api key use", cause),
        ),
    );
  }
  // 只读密钥只能查（GET）；以后加的会改东西的接口都自动拦在这里，不用每个接口各写一遍
  if (c.req.method !== "GET" && row.permission !== "write") {
    return c.json({ error: "read_only_key" as const }, 403);
  }
  c.set("apiKey", row);
  await next();
});

/** 查地址时连带查出的两项：这个地址选没选进这把密钥的范围，是哪把密钥建的 */
const scopeColumns = { allowed: apiKeyAddresses.keyId, createdByKey: addresses.createdByKey };
const scopeJoin = (key: ApiKey) => and(eq(apiKeyAddresses.addressId, addresses.id), eq(apiKeyAddresses.keyId, key.id));

/** 范围受限的密钥能碰的地址：选进范围的，加上它自己建的（"只限它自己新建的"就靠后一条） */
const inScope = (key: ApiKey, row: { allowed: number | null; createdByKey: number | null }) =>
  key.scope === "all" || row.allowed !== null || row.createdByKey === key.id;

/**
 * 这把密钥能不能碰这个地址；能的话返回地址编号。
 * 范围受限的密钥查范围外的地址和查不存在的地址，结果一样（都是 "hidden"），不让人借此探出有哪些地址。
 */
async function reachable(db: Db, key: ApiKey, address: string): Promise<number | "missing" | "hidden"> {
  const row = await db
    .select({ id: addresses.id, ...scopeColumns })
    .from(addresses)
    .leftJoin(apiKeyAddresses, scopeJoin(key))
    .where(eq(addresses.address, address))
    .get();
  if (!row) return key.scope === "all" ? "missing" : "hidden";
  return inScope(key, row) ? row.id : "hidden";
}

const addressParam = z.string().trim().toLowerCase().min(1).max(320);

/**
 * 邮件真正收到的时间，开放接口里的"收信时间"都按它算。稍后提醒放回来的邮件，库里的 receivedAt
 * 那时被改成了提醒到点的时间，真正的收信时间在 originalReceivedAt 里。
 * 这是 SQL 写法，要排序、要直接取的查询用；整理好的列表行用 toOpenItem，两处是同一条规则
 */
const realReceivedAt = sql`coalesce(${messages.originalReceivedAt}, ${messages.receivedAt})`.mapWith(
  messages.receivedAt,
);

/** 列表里的一封邮件给脚本看的样子；时间用 ISO 字符串，和取验证码接口一样。收信时间的取法见 realReceivedAt */
const toOpenItem = (item: ReturnType<typeof toListItem>) => ({
  id: item.id,
  from: item.fromAddr,
  fromName: item.fromName,
  subject: item.subject,
  preview: item.preview,
  code: item.code,
  link: item.link,
  attachmentCount: item.attachmentCount,
  receivedAt: new Date(item.originalReceivedAt ?? item.receivedAt).toISOString(),
});

const notFound = { error: "not_found" as const };

/** 新建地址的请求体，都可以不给 */
const newAddressBody = z.object({
  prefix: z.string().trim().toLowerCase().regex(LOCAL_PART).optional(),
  memo: z.string().trim().max(MEMO_MAX).optional(),
  domain: z.string().trim().toLowerCase().regex(DOMAIN_NAME).optional(),
  /** 放进哪个分类：分类名或分类编号；不给就放收件箱 */
  category: z.union([z.number().int().positive(), z.string().trim().min(1).max(CATEGORY_NAME_MAX)]).optional(),
});

/**
 * 请求体一律当 JSON 读，不看 Content-Type：脚本用 curl -d 发的默认是表单类型，
 * hono 的 JSON 校验器遇到这种直接当成空请求，前缀和备注就悄悄丢了。空的当成 {}，读不懂的返回 undefined
 */
async function readJson(c: Context<OpenEnv>): Promise<unknown> {
  const text = await c.req.text();
  if (text.trim() === "") return {};
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** 给脚本用的开放接口：只认密钥，不认后台登录 */
export const openRoutes = new Hono<OpenEnv>()
  .use(keyAuth)

  /**
   * 某个地址最近几分钟里最新的验证码或验证链接（按服务器收到邮件的时间算）。
   * 没有就回 found: false，不当成出错。只读，不改已读状态
   */
  .get(
    "/latest",
    queryParams(
      z.object({
        address: addressParam,
        minutes: z.coerce
          .number()
          .int()
          .min(LATEST_MINUTES.min)
          .max(LATEST_MINUTES.max)
          .default(LATEST_MINUTES.fallback),
      }),
    ),
    async (c) => {
      const { address, minutes } = c.req.valid("query");
      const db = c.var.db;
      const target = await reachable(db, c.var.apiKey, address);
      if (target === "hidden") return c.json(notFound, 404);
      if (target === "missing") return c.json({ found: false as const });

      const cutoff = new Date(Date.now() - minutes * MINUTE_MS);
      const mail = await db
        .select({
          code: messages.code,
          link: messages.link,
          from: messages.fromAddr,
          subject: messages.subject,
          receivedAt: realReceivedAt,
        })
        .from(messages)
        .where(
          and(
            eq(messages.addressId, target),
            isNull(messages.deletedAt),
            gte(messages.receivedAt, cutoff),
            or(isNull(messages.originalReceivedAt), gte(messages.originalReceivedAt, cutoff)),
            or(isNotNull(messages.code), isNotNull(messages.link)),
          ),
        )
        .orderBy(desc(realReceivedAt))
        .get();
      if (!mail) return c.json({ found: false as const });
      return c.json({ found: true as const, ...mail, receivedAt: mail.receivedAt.toISOString() });
    },
  )

  /** 某个地址的邮件，新的在前，一页 50 封；还有下一页时用 nextBefore 接着翻。回收站里的不算 */
  .get(
    "/messages",
    queryParams(z.object({ address: addressParam, before: z.string().regex(BEFORE_CURSOR).optional() })),
    async (c) => {
      const { address, before } = c.req.valid("query");
      const db = c.var.db;
      const target = await reachable(db, c.var.apiKey, address);
      if (target === "hidden") return c.json(notFound, 404);
      if (target === "missing") return c.json({ items: [], nextBefore: null });
      const page = await listPage(
        db,
        and(eq(messages.addressId, target), isNull(messages.deletedAt), before ? beforeCursor(before) : undefined),
      );
      return c.json({ items: page.items.map(toOpenItem), nextBefore: page.nextBefore });
    },
  )

  /**
   * 读一封邮件：纯文本正文（库里存的那份，太长被截断时 truncated 为 true）和附件的文件名、大小。
   * 按邮件所属的地址查范围，不能凭编号读到范围外的；回收站里的、不存在的、范围外的都回同一个 404。不改已读状态
   */
  .get("/messages/:id", async (c) => {
    const id = idParam(c.req.param("id"));
    if (id === null) return c.json(notFound, 404);
    const key = c.var.apiKey;
    const row = await c.var.db
      .select({
        id: messages.id,
        to: messages.toAddr,
        from: messages.fromAddr,
        fromName: messages.fromName,
        subject: messages.subject,
        receivedAt: realReceivedAt,
        text: messages.textBody,
        truncated: messages.truncated,
        code: messages.code,
        link: messages.link,
        attachments: messages.attachments,
        ...scopeColumns,
      })
      .from(messages)
      .innerJoin(addresses, eq(addresses.id, messages.addressId))
      .leftJoin(apiKeyAddresses, scopeJoin(key))
      .where(and(eq(messages.id, id), isNull(messages.deletedAt)))
      .get();
    if (!row || !inScope(key, row)) return c.json(notFound, 404);
    return c.json({
      id: row.id,
      to: row.to,
      from: row.from,
      fromName: row.fromName,
      subject: row.subject,
      receivedAt: row.receivedAt.toISOString(),
      text: row.text,
      truncated: row.truncated,
      code: row.code,
      link: row.link,
      // 嵌在正文里的图片不算附件，和后台列表一致
      attachments: row.attachments.filter((a) => !a.inline).map((a) => ({ filename: a.filename, size: a.size })),
    });
  })

  /**
   * 在某个分类里新建一个邮箱（只有"读加新建"的密钥能用）。请求里可以带分类（名字或编号），不带就放收件箱；
   * 样式、默认域名跟「新建邮箱」的设置走。每把密钥每小时能新建几个，另有上限。
   */
  .post("/addresses", async (c) => {
    const key = c.var.apiKey;
    const parsed = newAddressBody.safeParse(await readJson(c));
    if (!parsed.success) return c.json({ error: "invalid_input" as const }, 400);
    const input = parsed.data;

    const db = c.var.db;
    // 指定的分类（名字或编号）；没指定就放收件箱。分类、默认设置、域名列表、限流额度互相不依赖，一起查
    const [config, limit, list, found] = await Promise.all([
      getAddressConfig(db),
      getSetting(db, API_NEW_ADDRESSES_KEY, API_NEW_ADDRESSES_PER_HOUR.fallback),
      db
        .select({ id: domains.id, name: domains.name })
        .from(domains)
        .where(ne(domains.name, EXTERNAL_DOMAIN))
        .orderBy(domains.name),
      input.category === undefined ? undefined : findCategory(db, input.category),
    ]);
    if (input.category !== undefined && !found) return c.json({ error: "category_not_found" as const }, 404);
    const categoryId = found?.id ?? INBOX_CATEGORY_ID;

    const domain = input.domain === undefined ? defaultDomain(list, config) : list.find((d) => d.name === input.domain);
    if (!domain) return c.json({ error: "domain_not_found" as const }, 404);

    // shortcut: 先数再建，同一时刻的几个请求可能一起钻过去、略超上限；要严格就把计数和插入合成一条语句
    const now = Date.now();
    const [problem, recent] = await Promise.all([
      input.prefix === undefined ? null : prefixProblem(db, input.prefix, domain.name),
      db
        .select({ count: count(), oldest: min(addresses.createdAt) })
        .from(addresses)
        .where(and(eq(addresses.createdByKey, key.id), gte(addresses.createdAt, new Date(now - HOUR_MS))))
        .get(),
    ]);
    if (problem) return c.json({ error: problem }, 409);
    if (recent && recent.count >= limit) {
      // 最早那个满一小时就又能建了
      const wait = Math.max(1, Math.ceil(((recent.oldest?.getTime() ?? now) + HOUR_MS - now) / 1000));
      c.header("Retry-After", String(wait));
      return c.json({ error: "new_address_limit" as const, retryAfter: wait }, 429);
    }

    const row = await insertMailbox(db, config, domain, input.prefix, {
      categoryId,
      memo: input.memo ?? "",
      createdByKey: key.id,
    });
    if (!row) return c.json({ error: "address_taken" as const }, 409);
    return c.json({ id: row.id, address: row.address, memo: row.memo, createdAt: row.createdAt.toISOString() }, 201);
  });
