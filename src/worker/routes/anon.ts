import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";

import { LOCAL_PART } from "../../shared/rules";
import { anonDomains, defaultDomain, getAnonConfig, insertAnonAddress, prefixProblem, retireAddressIds } from "../anon";
import { addresses, messages } from "../db/schema";
import { attachmentResponse, rawResponse } from "../raw";
import { type AppEnv, idParam, jsonBody, queryParams, requireAuth, sweepAfterDelete } from "./common";
import { unreadCount } from "./mailboxes";
import { attachmentIndex, BEFORE_CURSOR, beforeCursor, detailResponse, listPage, rawQuery } from "./messages";

/** 临时地址：登录之后，所有 kind 为 anon 的地址都是自己的 */
const isAnon = eq(addresses.kind, "anon");

/** 按网址里的 id 找一个临时地址。不存在、不是临时地址，都当作没有 */
async function anonAddress(db: AppEnv["Variables"]["db"], rawId: string | undefined) {
  const id = idParam(rawId);
  if (id === null) return undefined;
  return db
    .select({ id: addresses.id })
    .from(addresses)
    .where(and(eq(addresses.id, id), isAnon))
    .get();
}

/** 按网址里的 id 找临时地址里的一封邮件（回收站里的不算） */
async function anonMessage(db: AppEnv["Variables"]["db"], rawId: string | undefined) {
  const id = idParam(rawId);
  if (id === null) return undefined;
  return db
    .select()
    .from(messages)
    .where(
      and(
        eq(messages.id, id),
        isNull(messages.deletedAt),
        inArray(messages.addressId, db.select({ id: addresses.id }).from(addresses).where(isAnon)),
      ),
    )
    .get();
}

function toAddress(row: { id: number; address: string; createdAt: Date; unread: number }) {
  return { id: row.id, address: row.address, unread: row.unread, createdAt: row.createdAt.getTime() };
}

/** 最多列出这么多个临时地址 */
const ADDRESS_LIST_MAX = 200;

/** 临时邮箱页的数据接口。必须登录；没登录一律 401 */
export const anonRoutes = new Hono<AppEnv>()
  .use(requireAuth)

  /** 有哪些域名可以建临时地址、没指定时用哪个 */
  .get("/state", async (c) => {
    const db = c.var.db;
    const config = await getAnonConfig(db);
    const list = await anonDomains(db, config.domainIds);
    return c.json({ domains: list, defaultDomainId: defaultDomain(list, config)?.id ?? null });
  })

  /** 我的临时地址，新生成的排前面 */
  .get("/addresses", async (c) => {
    const rows = await c.var.db
      .select({ id: addresses.id, address: addresses.address, createdAt: addresses.createdAt, unread: unreadCount })
      .from(addresses)
      .where(isAnon)
      .orderBy(desc(addresses.id))
      .limit(ADDRESS_LIST_MAX);
    return c.json({ addresses: rows.map(toAddress) });
  })

  /** 生成一个地址。不给 localPart 就随机生成；给了就用它（被占用或用过会拒绝） */
  .post(
    "/addresses",
    jsonBody(
      z.object({
        domainId: z.number().int().positive().optional(),
        localPart: z.string().trim().toLowerCase().regex(LOCAL_PART).optional(),
      }),
    ),
    async (c) => {
      const db = c.var.db;
      const input = c.req.valid("json");
      const config = await getAnonConfig(db);
      const list = await anonDomains(db, config.domainIds);
      const domain =
        input.domainId === undefined ? defaultDomain(list, config) : list.find((d) => d.id === input.domainId);
      if (!domain) return c.json({ error: "domain_not_found" as const }, 404);

      if (input.localPart !== undefined) {
        const problem = await prefixProblem(db, input.localPart, domain.name);
        if (problem) return c.json({ error: problem }, 409);
      }

      const row = await insertAnonAddress(db, config, domain, input.localPart);
      if (!row) return c.json({ error: "address_taken" as const }, 409);
      return c.json({ address: toAddress({ ...row, unread: 0 }) }, 201);
    },
  )

  /** 删除一个临时地址：邮件一起删掉，地址记进"用过"名单，以后谁都不能再用 */
  .delete("/addresses/:id", async (c) => {
    const db = c.var.db;
    const own = await anonAddress(db, c.req.param("id"));
    if (!own) return c.json({ error: "not_found" as const }, 404);
    await retireAddressIds(db, [own.id], "anon");
    sweepAfterDelete(c, db);
    return c.json({ ok: true });
  })

  /** 某个地址的收件箱 */
  .get(
    "/addresses/:id/messages",
    queryParams(z.object({ before: z.string().regex(BEFORE_CURSOR).optional() })),
    async (c) => {
      const db = c.var.db;
      const own = await anonAddress(db, c.req.param("id"));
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

  /** 读一封邮件。临时邮箱页没有"标为已读"的按钮，打开就算读过，所以这里顺手标上，省一次请求 */
  .get("/messages/:id", async (c) => {
    const db = c.var.db;
    const row = await anonMessage(db, c.req.param("id"));
    if (!row) return c.json({ error: "not_found" as const }, 404);
    if (!row.isRead) await db.update(messages).set({ isRead: true }).where(eq(messages.id, row.id));
    return detailResponse(c, { ...row, isRead: true });
  })

  /** 原始邮件：查看（开头一段文字）或下载整封 .eml。要接了附件存储才有 */
  .get("/messages/:id/raw", queryParams(rawQuery), async (c) => {
    const row = await anonMessage(c.var.db, c.req.param("id"));
    const res = row ? await rawResponse(c.env, row, c.req.valid("query").view === "1") : null;
    return res ?? c.json({ error: "not_found" as const }, 404);
  })

  /** 下载一个附件（正文里的内嵌图片也从这里取） */
  .get("/messages/:id/attachments/:index", async (c) => {
    const index = attachmentIndex(c.req.param("index"));
    const row = index === null ? undefined : await anonMessage(c.var.db, c.req.param("id"));
    const res = row && index !== null ? await attachmentResponse(c.env, row, index) : null;
    return res ?? c.json({ error: "not_found" as const }, 404);
  });
