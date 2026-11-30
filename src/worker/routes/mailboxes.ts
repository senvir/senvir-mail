import { and, asc, count, eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";

import { LOCAL_PART, MEMO_MAX } from "../../shared/rules";
import { addresses, domains, messages } from "../db/schema";
import { type AppEnv, idParam, jsonBody, requireAuth } from "./common";

const memo = z.string().trim().max(MEMO_MAX);

const mailboxColumns = {
  id: addresses.id,
  address: addresses.address,
  memo: addresses.memo,
  paused: addresses.paused,
  // 手写表名和列名：Drizzle 在单表查询里会省掉表名前缀，子查询里的 "id" 就指错表了。
  // 指定用"只含未读邮件"的那个小索引：数未读时只碰未读的那几行，不会把邮箱里的邮件全读一遍
  // （D1 按读了多少行计费）。条件要写成字面量、和索引的定义一模一样，SQLite 才认。
  unread: sql<number>`(SELECT count(*) FROM messages m INDEXED BY messages_unread_idx WHERE m.address_id = addresses.id AND m.is_read = 0 AND m.deleted_at IS NULL)`,
};

const isLongMailbox = (id: number) => and(eq(addresses.id, id), eq(addresses.kind, "long"));

export const mailboxRoutes = new Hono<AppEnv>()
  .use(requireAuth)

  /** 所有长期邮箱和各自的未读数。排序（有未读的排前面）由页面来做 */
  .get("/", async (c) => {
    const rows = await c.var.db
      .select(mailboxColumns)
      .from(addresses)
      .where(eq(addresses.kind, "long"))
      .orderBy(asc(addresses.address));
    return c.json({ mailboxes: rows });
  })

  .post(
    "/",
    jsonBody(
      z.object({
        localPart: z.string().trim().toLowerCase().regex(LOCAL_PART),
        domainId: z.number().int().positive(),
        memo: memo.default(""),
      }),
    ),
    async (c) => {
      const db = c.var.db;
      const input = c.req.valid("json");
      const domain = await db.select().from(domains).where(eq(domains.id, input.domainId)).get();
      if (!domain) return c.json({ error: "domain_not_found" as const }, 404);
      if (domain.purpose === "anon") return c.json({ error: "domain_not_long" as const }, 409);

      const row = await db
        .insert(addresses)
        .values({ address: `${input.localPart}@${domain.name}`, domainId: domain.id, kind: "long", memo: input.memo })
        .onConflictDoNothing()
        .returning({ id: addresses.id, address: addresses.address, memo: addresses.memo, paused: addresses.paused })
        .get();
      if (!row) return c.json({ error: "address_taken" as const }, 409);
      return c.json({ mailbox: { ...row, unread: 0 } }, 201);
    },
  )

  /** 删除邮箱前要告诉用户"将删除 N 封邮件"（回收站里的也算，它们会一起消失） */
  .get("/:id/stats", async (c) => {
    const id = idParam(c.req.param("id"));
    if (id === null) return c.json({ error: "not_found" as const }, 404);
    const row = await c.var.db.select({ n: count() }).from(messages).where(eq(messages.addressId, id)).get();
    return c.json({ messages: row?.n ?? 0 });
  })

  .patch("/:id", jsonBody(z.object({ memo: memo.optional(), paused: z.boolean().optional() })), async (c) => {
    const id = idParam(c.req.param("id"));
    if (id === null) return c.json({ error: "not_found" as const }, 404);
    const input = c.req.valid("json");
    const patch = {
      ...(input.memo !== undefined ? { memo: input.memo } : {}),
      ...(input.paused !== undefined ? { paused: input.paused } : {}),
    };
    if (Object.keys(patch).length === 0) return c.json({ error: "invalid_input" as const }, 400);
    const row = await c.var.db
      .update(addresses)
      .set(patch)
      .where(isLongMailbox(id))
      .returning({ id: addresses.id })
      .get();
    if (!row) return c.json({ error: "not_found" as const }, 404);
    return c.json({ ok: true });
  })

  /** 删除邮箱：里面的邮件一起彻底删除（数据库的级联删除） */
  .delete("/:id", async (c) => {
    const id = idParam(c.req.param("id"));
    if (id === null) return c.json({ error: "not_found" as const }, 404);
    const row = await c.var.db.delete(addresses).where(isLongMailbox(id)).returning({ id: addresses.id }).get();
    if (!row) return c.json({ error: "not_found" as const }, 404);
    return c.json({ ok: true });
  });
