import { and, asc, count, countDistinct, eq, inArray, isNull, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";

import { LOCAL_PART, MEMO_MAX } from "../../shared/rules";
import { retireAddresses, retireAddressIds } from "../anon";
import { type Db, IDS_PER_STATEMENT } from "../db";
import { addresses, domains, forwardTargets, messages } from "../db/schema";
import { mailOfKind } from "../mail/kind";
import { dbUsage } from "../storage";
import { type AppEnv, addressIds, idParam, jsonBody, requireAuth, sweepAfterDelete } from "./common";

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

/** 单个改和批量改共用的字段 */
const mailboxPatch = z.object({
  memo: memo.optional(),
  paused: z.boolean().optional(),
  /** 转发到哪个目标（设置里加的、已经通过验证的）；null = 不转发 */
  forwardTargetId: z.number().int().positive().nullable().optional(),
  /** 转发后站内还留不留一份 */
  forwardKeep: z.boolean().optional(),
});

/** 只留传了的字段；一个都没传、或者转发目标还没验证，就给出错误码 */
async function checkPatch(db: Db, input: z.infer<typeof mailboxPatch>) {
  const patch = {
    ...(input.memo !== undefined ? { memo: input.memo } : {}),
    ...(input.paused !== undefined ? { paused: input.paused } : {}),
    ...(input.forwardTargetId !== undefined ? { forwardTargetId: input.forwardTargetId } : {}),
    ...(input.forwardKeep !== undefined ? { forwardKeep: input.forwardKeep } : {}),
  };
  if (Object.keys(patch).length === 0) return { error: "invalid_input" as const };
  if (input.forwardTargetId != null) {
    // 没验证的目标 Cloudflare 不给转，选了也白选，所以不让选
    const target = await db
      .select({ verifiedAt: forwardTargets.verifiedAt })
      .from(forwardTargets)
      .where(eq(forwardTargets.id, input.forwardTargetId))
      .get();
    if (!target?.verifiedAt) return { error: "target_not_verified" as const };
  }
  return { patch };
}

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

  /**
   * 邮箱管理里每个长期邮箱有几封信，回收站里的也算：和删除时会一起删掉的数目一致（同 /:id/stats）。
   * 要把每封信都数一遍，所以不放进上面那个每个页面都在拉的列表里
   */
  .get("/totals", async (c) => {
    const rows = await c.var.db
      .select({
        id: addresses.id,
        messages: sql<number>`(SELECT count(*) FROM messages m WHERE m.address_id = addresses.id)`,
      })
      .from(addresses)
      .where(eq(addresses.kind, "long"));
    return c.json({ totals: rows });
  })

  /** 侧栏和邮箱管理上的数字：匿名地址有几个、"未认领"里有几个地址收到了信、存储快满了没有 */
  .get("/counts", async (c) => {
    const db = c.var.db;
    const [pool, anonUnread, unclaimed] = await db.batch([
      db.select({ n: count() }).from(addresses).where(eq(addresses.kind, "anon")),
      // 逐个匿名地址数未读再加起来：每个地址都走"只含未读"的小索引，不用把匿名信全读一遍
      db
        .select({ n: sql<number>`coalesce(sum(${unreadCount}), 0)` })
        .from(addresses)
        .where(eq(addresses.kind, "anon")),
      db
        .select({ n: countDistinct(messages.addressId) })
        .from(messages)
        .where(and(isNull(messages.deletedAt), mailOfKind(db, "unclaimed"))),
    ]);
    const usage = await dbUsage(c.env);
    return c.json({
      pool: pool[0]?.n ?? 0,
      /** 所有匿名地址加起来的未读数：侧栏「匿名」旁边的数字 */
      anonUnread: anonUnread[0]?.n ?? 0,
      unclaimed: unclaimed[0]?.n ?? 0,
      /** 数据库用了百分之几、快满了没有：侧栏"设置"旁边的提示和写满时的横幅用 */
      storage: { level: usage.level, percent: usage.percent },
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
      return c.json({ mailbox: { ...row, unread: 0, messages: 0 } }, 201);
    },
  )

  /** 删除邮箱前要告诉用户"将删除 N 封邮件"（回收站里的也算，它们会一起消失） */
  .get("/:id/stats", async (c) => {
    const id = idParam(c.req.param("id"));
    if (id === null) return c.json({ error: "not_found" as const }, 404);
    const row = await c.var.db.select({ n: count() }).from(messages).where(eq(messages.addressId, id)).get();
    return c.json({ messages: row?.n ?? 0 });
  })

  /** 邮箱管理里一次改一批：暂停或恢复收信、统一设置转发。只动长期邮箱，别的类型的 id 会被跳过 */
  .post("/batch", jsonBody(mailboxPatch.omit({ memo: true }).extend({ ids: addressIds })), async (c) => {
    const db = c.var.db;
    const { ids, ...input } = c.req.valid("json");
    const checked = await checkPatch(db, input);
    if ("error" in checked) return c.json({ error: checked.error }, 400);
    let updated = 0;
    for (let i = 0; i < ids.length; i += IDS_PER_STATEMENT) {
      const chunk = inArray(addresses.id, ids.slice(i, i + IDS_PER_STATEMENT));
      const rows = await db
        .update(addresses)
        .set(checked.patch)
        .where(and(chunk, eq(addresses.kind, "long")))
        .returning({ id: addresses.id });
      updated += rows.length;
    }
    return c.json({ updated });
  })

  /** 一次删一批长期邮箱，和单个删除一样：邮件一起删，地址记进"已用过"名单 */
  .post("/delete", jsonBody(z.object({ ids: addressIds })), async (c) => {
    const deleted = await retireAddressIds(c.var.db, c.req.valid("json").ids, "long");
    sweepAfterDelete(c, c.var.db);
    return c.json({ deleted });
  })

  .patch("/:id", jsonBody(mailboxPatch), async (c) => {
    const db = c.var.db;
    const id = idParam(c.req.param("id"));
    if (id === null) return c.json({ error: "not_found" as const }, 404);
    const checked = await checkPatch(db, c.req.valid("json"));
    if ("error" in checked) return c.json({ error: checked.error }, 400);
    const row = await db
      .update(addresses)
      .set(checked.patch)
      .where(isLongMailbox(id))
      .returning({ id: addresses.id })
      .get();
    if (!row) return c.json({ error: "not_found" as const }, 404);
    return c.json({ ok: true });
  })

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
