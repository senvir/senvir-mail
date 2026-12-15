import { and, asc, desc, eq, inArray, isNull, or, type SQL, sql } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { getCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { z } from "zod";

import { generateFromFormat } from "../../shared/address-format";
import { randomLocalPart } from "../../shared/random";
import { LOCAL_PART, PASSPHRASE_MAX, RESERVED_LOCAL_PARTS } from "../../shared/rules";
import {
  ANON_COOKIE,
  type AnonConfig,
  addressStatus,
  deleteAnonAddresses,
  getAnonConfig,
  hashKeys,
  issuePass,
  keysFromHeader,
  passphraseMatches,
  passValid,
  rateTake,
  rateWait,
  turnstileActive,
  verifyTurnstile,
} from "../anon";
import { PASSWORD_KEY, throttleKey } from "../auth";
import { type Db, getSettings } from "../db";
import { addresses, domains, messages } from "../db/schema";
import { attachmentResponse, rawResponse } from "../raw";
import { SETUP_KEY } from "../setup";
import {
  type AppEnv,
  currentSession,
  idParam,
  jsonBody,
  queryParams,
  setHttpOnlyCookie,
  sweepAfterDelete,
  takeAttempt,
} from "./common";
import { unreadCount } from "./mailboxes";
import { attachmentIndex, BEFORE_CURSOR, beforeCursor, detailResponse, listPage, rawQuery } from "./messages";

/**
 * 打开匿名页的是谁：
 * - admin：登录着的管理员，不用口令，也不受次数上限和人机验证限制；
 * - visitor：输过口令的访客；
 * - locked：还没输口令；
 * - closed：管理员没设口令，匿名页不对外开放。
 */
export type AnonAccess = "admin" | "visitor" | "locked" | "closed";

/** 读出匿名页的设置，同时认一下来的人是谁。两件事互不相干，一起查 */
export async function anonAccess(c: Context, db: Db): Promise<{ config: AnonConfig; access: AnonAccess }> {
  const [config, session] = await Promise.all([getAnonConfig(db), currentSession(c, db)]);
  const access = session
    ? "admin"
    : config.passphrase === ""
      ? "closed"
      : (await passValid(config, getCookie(c, ANON_COOKIE)))
        ? "visitor"
        : "locked";
  return { config, access };
}

interface Viewer {
  access: "admin" | "visitor";
  /** 这台设备带来的钥匙（摘要）。第一把是它自己的，新地址记在这一把下面 */
  keyHashes: string[];
}

type AnonEnv = { Bindings: Env; Variables: AppEnv["Variables"] & { viewer: Viewer; config: AnonConfig } };

/** 匿名页的数据接口：先过口令这一关（管理员登录着就免了） */
const requireViewer = createMiddleware<AnonEnv>(async (c, next) => {
  const { config, access } = await anonAccess(c, c.var.db);
  if (access === "closed") return c.json({ error: "anon_closed" as const }, 403);
  if (access === "locked") return c.json({ error: "passphrase_required" as const }, 401);
  c.set("config", config);
  c.set("viewer", { access, keyHashes: await hashKeys(keysFromHeader(c.req.header("authorization"))) });
  await next();
});

/**
 * "这个人自己的匿名地址"的条件：访客只认钥匙；管理员是账号名下的，加上这台设备钥匙名下的。
 * 所有读、删接口都带着它查，别人的地址和邮件一律当作不存在。
 */
function ownedBy(viewer: Viewer): SQL {
  const byKey = viewer.keyHashes.length > 0 ? inArray(addresses.ownerKeyHash, viewer.keyHashes) : undefined;
  const owner = viewer.access === "admin" ? or(eq(addresses.ownerAdmin, true), byKey) : byKey;
  return and(eq(addresses.kind, "anon"), owner ?? sql`0`) ?? sql`0`;
}

/** 按网址里的 id 找"自己的"地址。不存在、不是自己的，都当作没有 */
async function ownAddress(db: Db, viewer: Viewer, rawId: string | undefined) {
  const id = idParam(rawId);
  if (id === null) return undefined;
  return db
    .select({ id: addresses.id })
    .from(addresses)
    .where(and(eq(addresses.id, id), ownedBy(viewer)))
    .get();
}

/** 按网址里的 id 找"自己地址里的"一封邮件（回收站里的不算）。不存在、不是自己的，都当作没有 */
async function ownMessage(db: Db, viewer: Viewer, rawId: string | undefined) {
  const id = idParam(rawId);
  if (id === null) return undefined;
  return db
    .select()
    .from(messages)
    .where(
      and(
        eq(messages.id, id),
        isNull(messages.deletedAt),
        inArray(messages.addressId, db.select({ id: addresses.id }).from(addresses).where(ownedBy(viewer))),
      ),
    )
    .get();
}

/** 能用来生成匿名地址的域名 */
function anonDomains(db: Db) {
  return db
    .select({ id: domains.id, name: domains.name })
    .from(domains)
    .where(inArray(domains.purpose, ["anon", "both"]))
    .orderBy(asc(domains.name));
}

/** 生成地址时没指定域名就用这个：管理员设的默认域名，没设或已经不能用了就取第一个 */
const defaultDomain = <T extends { id: number }>(list: T[], config: AnonConfig) =>
  list.find((d) => d.id === config.defaultDomainId) ?? list[0];

const addressColumns = {
  id: addresses.id,
  address: addresses.address,
  ownerAdmin: addresses.ownerAdmin,
  createdAt: addresses.createdAt,
};

function toAddress(row: { id: number; address: string; ownerAdmin: boolean; createdAt: Date; unread: number }) {
  return {
    id: row.id,
    address: row.address,
    /** account：记在管理员账号下；device：只记在这台设备上 */
    scope: row.ownerAdmin ? ("account" as const) : ("device" as const),
    unread: row.unread,
    createdAt: row.createdAt.getTime(),
  };
}

/** 一个人名下最多列出这么多个地址 */
const ADDRESS_LIST_MAX = 200;
/** 随机生成的前缀撞上已有地址时最多重试几次（8 位随机字符有八千多亿种；单词格式种数少的，设置页会提醒容易重名） */
const RANDOM_TRIES = 5;

export const anonRoutes = new Hono<AnonEnv>()
  /** 匿名页一打开先问这个：要不要输口令、有哪些域名可选、生成前要不要过人机验证 */
  .get("/state", async (c) => {
    const db = c.var.db;
    const { config, access } = await anonAccess(c, db);
    const open = access === "admin" || access === "visitor";
    const list = open ? await anonDomains(db) : [];
    // 全新部署（没设过密码，也没开始过首次引导）：首页不显示"没有对外开放"，直接带去引导页
    const fresh = access === "closed" && (await getSettings(db, [PASSWORD_KEY, SETUP_KEY])).size === 0;
    return c.json({
      access,
      fresh,
      domains: list,
      defaultDomainId: defaultDomain(list, config)?.id ?? null,
      /** 有值就表示：生成地址前要先在页面上通过人机验证 */
      turnstileSiteKey: access === "visitor" && turnstileActive(config) ? config.turnstileSiteKey : null,
    });
  })

  /** 输口令。输对了记在 cookie 里，30 天内不用再输；连续输错会被暂时挡住（和登录同一套规则） */
  .post("/unlock", jsonBody(z.object({ passphrase: z.string().min(1).max(PASSPHRASE_MAX) })), async (c) => {
    const db = c.var.db;
    const config = await getAnonConfig(db);
    if (config.passphrase === "") return c.json({ error: "anon_closed" as const }, 403);

    // 先领一次机会再核对：同时发来一堆猜测也只有前几个能真的去比。口令输错的次数单独数，不和后台登录算在一起
    const attempt = await takeAttempt(c, db, "anon:");
    if (attempt.locked) return attempt.locked;
    if (!(await passphraseMatches(config, c.req.valid("json").passphrase.trim()))) {
      return attempt.failed("wrong_passphrase");
    }

    await attempt.passed();
    const pass = await issuePass(db, config);
    setHttpOnlyCookie(c, ANON_COOKIE, pass.value, new Date(pass.expiresAt));
    return c.json({ ok: true });
  })

  /** 我的地址，新生成的排前面 */
  .get("/addresses", requireViewer, async (c) => {
    const rows = await c.var.db
      .select({ ...addressColumns, unread: unreadCount })
      .from(addresses)
      .where(ownedBy(c.var.viewer))
      .orderBy(desc(addresses.id))
      .limit(ADDRESS_LIST_MAX);
    return c.json({ addresses: rows.map(toAddress) });
  })

  /**
   * 生成一个地址。不给 localPart 就随机生成；给了就用它（被占用或用过会拒绝）。
   * 访客要过三关，顺序是有讲究的：先看这个 IP 这一小时还有没有名额（便宜，挡住刷接口的），
   * 再核对人机验证（要问 Cloudflare 一次），最后才真的占一个名额。管理员登录着就都不用。
   */
  .post(
    "/addresses",
    requireViewer,
    jsonBody(
      z.object({
        domainId: z.number().int().positive().optional(),
        localPart: z.string().trim().toLowerCase().regex(LOCAL_PART).optional(),
        turnstileToken: z.string().min(1).max(4096).optional(),
      }),
    ),
    async (c) => {
      const db = c.var.db;
      const { viewer, config } = c.var;
      const input = c.req.valid("json");

      const list = await anonDomains(db);
      const domain =
        input.domainId === undefined ? defaultDomain(list, config) : list.find((d) => d.id === input.domainId);
      if (!domain) return c.json({ error: "domain_not_found" as const }, 404);

      const isAdmin = viewer.access === "admin";
      const keyHash = viewer.keyHashes[0];
      // 访客的地址要记在一把钥匙下面，没带钥匙就没法归属
      if (!isAdmin && !keyHash) return c.json({ error: "invalid_input" as const }, 400);

      if (input.localPart !== undefined) {
        // postmaster@、admin@ 这类地址能用来给域名申请证书，匿名页上谁都不能拿
        if (RESERVED_LOCAL_PARTS.has(input.localPart)) return c.json({ error: "prefix_reserved" as const }, 409);
        const status = await addressStatus(db, `${input.localPart}@${domain.name}`);
        if (status === "taken") return c.json({ error: "address_taken" as const }, 409);
        if (status === "used") return c.json({ error: "address_used" as const }, 409);
      }

      if (!isAdmin) {
        const ip = c.req.header("cf-connecting-ip");
        const rateKey = throttleKey(ip);
        const wait = await rateWait(db, rateKey, config.hourlyLimit);
        if (wait > 0) return c.json({ error: "rate_limited" as const, retryAfter: wait }, 429);
        if (turnstileActive(config)) {
          if (!input.turnstileToken) return c.json({ error: "turnstile_required" as const }, 400);
          if (!(await verifyTurnstile(config.turnstileSecret, input.turnstileToken, ip))) {
            return c.json({ error: "turnstile_failed" as const }, 403);
          }
        }
        const taken = await rateTake(db, rateKey);
        if (taken.count > config.hourlyLimit) {
          return c.json({ error: "rate_limited" as const, retryAfter: taken.retryAfter }, 429);
        }
      }

      const owner = isAdmin ? { ownerAdmin: true } : { ownerKeyHash: keyHash };
      const create = (localPart: string) =>
        db
          .insert(addresses)
          .values({ address: `${localPart}@${domain.name}`, domainId: domain.id, kind: "anon", ...owner })
          .onConflictDoNothing()
          .returning(addressColumns)
          .get();

      let row: Awaited<ReturnType<typeof create>> | undefined;
      if (input.localPart !== undefined) {
        row = await create(input.localPart);
      } else {
        for (let attempt = 0; attempt < RANDOM_TRIES && !row; attempt++) {
          const localPart =
            config.style === "words" ? generateFromFormat(config.wordFormat) : randomLocalPart(config.prefixLength);
          if (RESERVED_LOCAL_PARTS.has(localPart)) continue;
          if ((await addressStatus(db, `${localPart}@${domain.name}`)) !== "free") continue;
          row = await create(localPart);
        }
      }
      if (!row) return c.json({ error: "address_taken" as const }, 409);
      return c.json({ address: toAddress({ ...row, unread: 0 }) }, 201);
    },
  )

  /** 删除自己的地址：邮件一起删掉，地址记进"用过"名单，以后谁都不能再用 */
  .delete("/addresses/:id", requireViewer, async (c) => {
    const db = c.var.db;
    const own = await ownAddress(db, c.var.viewer, c.req.param("id"));
    if (!own) return c.json({ error: "not_found" as const }, 404);
    await deleteAnonAddresses(db, [own.id]);
    sweepAfterDelete(c, db);
    return c.json({ ok: true });
  })

  /** 某个地址的收件箱 */
  .get(
    "/addresses/:id/messages",
    requireViewer,
    queryParams(z.object({ before: z.string().regex(BEFORE_CURSOR).optional() })),
    async (c) => {
      const db = c.var.db;
      const own = await ownAddress(db, c.var.viewer, c.req.param("id"));
      if (!own) return c.json({ error: "not_found" as const }, 404);
      const { before } = c.req.valid("query");
      return c.json(
        await listPage(
          db,
          and(eq(messages.addressId, own.id), isNull(messages.deletedAt), before ? beforeCursor(before) : undefined),
        ),
      );
    },
  )

  /** 读一封邮件。匿名页没有"标为已读"的按钮，打开就算读过，所以这里顺手标上，省一次请求 */
  .get("/messages/:id", requireViewer, async (c) => {
    const db = c.var.db;
    const row = await ownMessage(db, c.var.viewer, c.req.param("id"));
    if (!row) return c.json({ error: "not_found" as const }, 404);
    if (!row.isRead) await db.update(messages).set({ isRead: true }).where(eq(messages.id, row.id));
    return detailResponse(c, { ...row, isRead: true });
  })

  /** 原始邮件：查看（开头一段文字）或下载整封 .eml。要接了附件存储才有 */
  .get("/messages/:id/raw", requireViewer, queryParams(rawQuery), async (c) => {
    const row = await ownMessage(c.var.db, c.var.viewer, c.req.param("id"));
    const res = row ? await rawResponse(c.env, row, c.req.valid("query").view === "1") : null;
    return res ?? c.json({ error: "not_found" as const }, 404);
  })

  /** 下载一个附件（正文里的内嵌图片也从这里取） */
  .get("/messages/:id/attachments/:index", requireViewer, async (c) => {
    const index = attachmentIndex(c.req.param("index"));
    const row = index === null ? undefined : await ownMessage(c.var.db, c.var.viewer, c.req.param("id"));
    const res = row && index !== null ? await attachmentResponse(c.env, row, index) : null;
    return res ?? c.json({ error: "not_found" as const }, 404);
  });
