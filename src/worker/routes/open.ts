import { and, desc, eq, gte, isNotNull, isNull, or } from "drizzle-orm";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { z } from "zod";

import { API_KEY_PREFIX, API_PER_MINUTE, LATEST_MINUTES } from "../../shared/rules";
import { sha256Hex } from "../crypto";
import { type Db, getSetting } from "../db";
import { addresses, apiKeyAddresses, apiKeys, messages } from "../db/schema";
import { idParam, queryParams } from "./common";
import { BEFORE_CURSOR, beforeCursor, listPage, type toListItem } from "./messages";

/** 设置里"每把密钥每分钟最多几次请求"存在这个键下 */
export const API_PER_MINUTE_KEY = "api.perMinute";

const MINUTE_MS = 60_000;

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
    db
      .select({ id: apiKeys.id, permission: apiKeys.permission, scope: apiKeys.scope, lastUsedAt: apiKeys.lastUsedAt })
      .from(apiKeys)
      .where(eq(apiKeys.hash, await sha256Hex(key)))
      .get(),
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

/** 列表里的一封邮件给脚本看的样子；时间用 ISO 字符串，和取验证码接口一样 */
const toOpenItem = (item: ReturnType<typeof toListItem>) => ({
  id: item.id,
  from: item.fromAddr,
  fromName: item.fromName,
  subject: item.subject,
  preview: item.preview,
  code: item.code,
  link: item.link,
  attachmentCount: item.attachmentCount,
  receivedAt: new Date(item.receivedAt).toISOString(),
});

const notFound = { error: "not_found" as const };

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

      const mail = await db
        .select({
          code: messages.code,
          link: messages.link,
          from: messages.fromAddr,
          subject: messages.subject,
          receivedAt: messages.receivedAt,
        })
        .from(messages)
        .where(
          and(
            eq(messages.addressId, target),
            isNull(messages.deletedAt),
            gte(messages.receivedAt, new Date(Date.now() - minutes * MINUTE_MS)),
            or(isNotNull(messages.code), isNotNull(messages.link)),
          ),
        )
        .orderBy(desc(messages.receivedAt))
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
        receivedAt: messages.receivedAt,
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
  });
