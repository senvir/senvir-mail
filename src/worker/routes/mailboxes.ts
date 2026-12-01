import { and, asc, count, eq, isNull, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";

import { LOCAL_PART, MEMO_MAX } from "../../shared/rules";
import { retireAddresses } from "../anon";
import { addresses, domains, forwardTargets, messages } from "../db/schema";
import { dbUsage } from "../storage";
import { type AppEnv, idParam, jsonBody, requireAuth, sweepAfterDelete } from "./common";
import { mailOfKind } from "./messages";

const memo = z.string().trim().max(MEMO_MAX);

/**
 * 一个地址的未读数（放在查 addresses 表的语句里用）。
 * 手写表名和列名：Drizzle 在单表查询里会省掉表名前缀，子查询里的 "id" 就指错表了。
 * 指定用"只含未读邮件"的那个小索引：数未读时只碰未读的那几行，不会把邮箱里的邮件全读一遍
 * （D1 按读了多少行计费）。条件要写成字面量、和索引的定义一模一样，SQLite 才认。
 */
export const unreadCount = sql<number>`(SELECT count(*) FROM messages m INDEXED BY messages_unread_idx WHERE m.address_id = addresses.id AND m.is_read = 0 AND m.deleted_at IS NULL)`;

/** 一个地址的邮件数和最近来信时间（不算回收站里的）。同样放在查 addresses 表的语句里用 */
export const mailCount = sql<number>`(SELECT count(*) FROM messages m WHERE m.address_id = addresses.id AND m.deleted_at IS NULL)`;
export const lastMailAt = sql<
  number | null
>`(SELECT max(m.received_at) FROM messages m WHERE m.address_id = addresses.id AND m.deleted_at IS NULL)`;

const mailboxColumns = {
  id: addresses.id,
  address: addresses.address,
  memo: addresses.memo,
  paused: addresses.paused,
  forwardTargetId: addresses.forwardTargetId,
  forwardKeep: addresses.forwardKeep,
  unread: unreadCount,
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

  /** 侧栏上几个入口旁边的提示：匿名池里有几个地址、"未认领"里有几封邮件、存储快满了没有 */
  .get("/counts", async (c) => {
    const db = c.var.db;
    const [pool, unclaimed] = await db.batch([
      db.select({ n: count() }).from(addresses).where(eq(addresses.kind, "anon")),
      db
        .select({ n: count() })
        .from(messages)
        .where(and(isNull(messages.deletedAt), mailOfKind(db, "unclaimed"))),
    ]);
    const usage = await dbUsage(c.env);
    return c.json({
      pool: pool[0]?.n ?? 0,
      unclaimed: unclaimed[0]?.n ?? 0,
      /** 数据库用了百分之几、快满了没有：侧栏"存储"旁边的提示和写满时的横幅用 */
      storage: { level: usage.level, percent: Math.min(100, Math.round((usage.used / usage.limit) * 100)) },
    });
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
        .returning({
          id: addresses.id,
          address: addresses.address,
          memo: addresses.memo,
          paused: addresses.paused,
          forwardTargetId: addresses.forwardTargetId,
          forwardKeep: addresses.forwardKeep,
        })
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

  .patch(
    "/:id",
    jsonBody(
      z.object({
        memo: memo.optional(),
        paused: z.boolean().optional(),
        /** 转发到哪个目标（设置里加的、已经通过验证的）；null = 不转发 */
        forwardTargetId: z.number().int().positive().nullable().optional(),
        /** 转发后站内还留不留一份 */
        forwardKeep: z.boolean().optional(),
      }),
    ),
    async (c) => {
      const db = c.var.db;
      const id = idParam(c.req.param("id"));
      if (id === null) return c.json({ error: "not_found" as const }, 404);
      const input = c.req.valid("json");
      const patch = {
        ...(input.memo !== undefined ? { memo: input.memo } : {}),
        ...(input.paused !== undefined ? { paused: input.paused } : {}),
        ...(input.forwardTargetId !== undefined ? { forwardTargetId: input.forwardTargetId } : {}),
        ...(input.forwardKeep !== undefined ? { forwardKeep: input.forwardKeep } : {}),
      };
      if (Object.keys(patch).length === 0) return c.json({ error: "invalid_input" as const }, 400);
      if (input.forwardTargetId != null) {
        // 没验证的目标 Cloudflare 不给转，选了也白选，所以不让选
        const target = await db
          .select({ verifiedAt: forwardTargets.verifiedAt })
          .from(forwardTargets)
          .where(eq(forwardTargets.id, input.forwardTargetId))
          .get();
        if (!target?.verifiedAt) return c.json({ error: "target_not_verified" as const }, 400);
      }
      const row = await db.update(addresses).set(patch).where(isLongMailbox(id)).returning({ id: addresses.id }).get();
      if (!row) return c.json({ error: "not_found" as const }, 404);
      return c.json({ ok: true });
    },
  )

  /**
   * 删除邮箱：里面的邮件一起彻底删除（数据库的级联删除），地址记进"已用过"名单。
   * 之后发给它的信拒收，匿名页也不会把它分给访客；管理员自己想要的话可以原样再建一个。
   */
  .delete("/:id", async (c) => {
    const id = idParam(c.req.param("id"));
    if (id === null) return c.json({ error: "not_found" as const }, 404);
    if ((await retireAddresses(c.var.db, isLongMailbox(id))) === 0) return c.json({ error: "not_found" as const }, 404);
    sweepAfterDelete(c, c.var.db);
    return c.json({ ok: true });
  });
