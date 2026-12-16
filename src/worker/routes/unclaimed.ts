import { and, count, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";

import { ADDRESS_BATCH_MAX, MEMO_MAX } from "../../shared/rules";
import { IDS_PER_STATEMENT } from "../db";
import { addresses, messages } from "../db/schema";
import { mailOfKind } from "../mail/kind";
import { type AppEnv, idParam, jsonBody, queryParams, requireAuth, sweepAfterDelete } from "./common";
import { lastMailAt, mailCount } from "./mailboxes";
import { contains, listColumns, searchNeedle, toListItem } from "./messages";

/** 一次最多列出多少个地址；再多就靠搜索 */
const UNCLAIMED_GROUPS_MAX = 50;
/** 每个地址下面直接露出最近几封，其余点进去看 */
const UNCLAIMED_PREVIEW = 3;

const isUnclaimed = (id: number) => and(eq(addresses.id, id), eq(addresses.kind, "unclaimed"));

/**
 * 后台的"未认领"：发到没建过的地址的邮件（域名要设成"收进未认领"才会有）。
 * 每个这样的地址在 addresses 表里有一行，类型是 unclaimed；"建成正式邮箱"只是把类型改成 long，邮件不用搬。
 */
export const unclaimedRoutes = new Hono<AppEnv>()
  .use(requireAuth)

  /** 按地址分组，最近来信的排前面；q 按地址搜 */
  .get("/", queryParams(z.object({ q: z.string().trim().max(100).optional() })), async (c) => {
    const db = c.var.db;
    const { q } = c.req.valid("query");
    const all = eq(addresses.kind, "unclaimed");
    const last = lastMailAt.as("last_mail_at");
    const [groups, totalAddresses, totalMessages] = await db.batch([
      db
        .select({
          id: addresses.id,
          address: addresses.address,
          messages: mailCount,
          lastMailAt: last,
        })
        .from(addresses)
        .where(and(all, q ? contains(addresses.address, searchNeedle(q)) : undefined))
        .orderBy(desc(sql`last_mail_at`), desc(addresses.id))
        .limit(UNCLAIMED_GROUPS_MAX),
      db.select({ n: count() }).from(addresses).where(all),
      db
        .select({ n: count() })
        .from(messages)
        .where(and(isNull(messages.deletedAt), mailOfKind(db, "unclaimed"))),
    ]);

    // 每个地址最近的几封：按地址一个个去取它最新的那几行，不会把这些地址的邮件全读一遍
    const latest =
      groups.length === 0
        ? []
        : await db
            .select(listColumns)
            .from(addresses)
            .innerJoin(
              messages,
              sql`${messages.id} IN (SELECT m2.id FROM messages m2 WHERE m2.address_id = ${addresses.id} AND m2.deleted_at IS NULL ORDER BY m2.received_at DESC, m2.id DESC LIMIT ${UNCLAIMED_PREVIEW})`,
            )
            .where(
              inArray(
                addresses.id,
                groups.map((g) => g.id),
              ),
            )
            .orderBy(desc(messages.receivedAt), desc(messages.id));

    return c.json({
      groups: groups.map((g) => ({
        ...g,
        latest: latest.filter((m) => m.addressId === g.id).map(toListItem),
      })),
      total: { addresses: totalAddresses[0]?.n ?? 0, messages: totalMessages[0]?.n ?? 0 },
    });
  })

  .get("/:id", async (c) => {
    const id = idParam(c.req.param("id"));
    if (id === null) return c.json({ error: "not_found" as const }, 404);
    const row = await c.var.db
      .select({ id: addresses.id, address: addresses.address, messages: mailCount })
      .from(addresses)
      .where(isUnclaimed(id))
      .get();
    if (!row) return c.json({ error: "not_found" as const }, 404);
    return c.json({ address: row });
  })

  /** 建成正式邮箱：改成长期邮箱，已经收到的邮件跟着过去 */
  .post("/:id/claim", jsonBody(z.object({ memo: z.string().trim().max(MEMO_MAX).default("") })), async (c) => {
    const id = idParam(c.req.param("id"));
    if (id === null) return c.json({ error: "not_found" as const }, 404);
    const row = await c.var.db
      .update(addresses)
      .set({ kind: "long", memo: c.req.valid("json").memo })
      .where(isUnclaimed(id))
      .returning({ id: addresses.id })
      .get();
    if (!row) return c.json({ error: "not_found" as const }, 404);
    return c.json({ ok: true });
  })

  /**
   * 全部删除：这个地址和它的邮件一起删掉。
   * 不记进"用过"名单：它从来没被谁用过，以后再有信来还会重新出现在这里，也还能建成正式邮箱。
   */
  .delete("/:id", async (c) => {
    const id = idParam(c.req.param("id"));
    if (id === null) return c.json({ error: "not_found" as const }, 404);
    const row = await c.var.db.delete(addresses).where(isUnclaimed(id)).returning({ id: addresses.id }).get();
    if (!row) return c.json({ error: "not_found" as const }, 404);
    sweepAfterDelete(c, c.var.db);
    return c.json({ ok: true });
  })

  /** 一次删一批，和单个删除一样不记进"用过"名单。只动未认领的地址，别的类型的 id 会被跳过 */
  .post(
    "/delete",
    jsonBody(z.object({ ids: z.array(z.number().int().positive()).min(1).max(ADDRESS_BATCH_MAX) })),
    async (c) => {
      const db = c.var.db;
      const { ids } = c.req.valid("json");
      let deleted = 0;
      for (let i = 0; i < ids.length; i += IDS_PER_STATEMENT) {
        const chunk = inArray(addresses.id, ids.slice(i, i + IDS_PER_STATEMENT));
        const rows = await db
          .delete(addresses)
          .where(and(chunk, eq(addresses.kind, "unclaimed")))
          .returning({ id: addresses.id });
        deleted += rows.length;
      }
      sweepAfterDelete(c, db);
      return c.json({ deleted });
    },
  );
