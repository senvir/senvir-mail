import { and, count, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";

import { INBOX_CATEGORY_ID, MEMO_MAX } from "../../shared/rules";
import { idIn } from "../db";
import { addresses, messages } from "../db/schema";
import { lastMailAt, mailCount, unclaimedMail } from "../mail/kind";
import { listColumns, toListItem } from "../mail/list";
import { contains, searchNeedle } from "../mail/search";
import { type AppEnv, addressIds, idParam, jsonBody, queryParams, requireAuth, sweepAfterDelete } from "./common";

/** 一次最多列出多少个地址；再多就靠搜索 */
const UNCLAIMED_GROUPS_MAX = 50;
/** 每个地址下面直接露出最近几封，其余点进去看 */
const UNCLAIMED_PREVIEW = 3;
/** 全局搜索（⌘K）里最多露出几个未认领地址 */
const OPTIONS_MAX = 3;

const isUnclaimed = (id: number) => and(eq(addresses.id, id), eq(addresses.kind, "unclaimed"));
/** 未认领的地址；q 不为空就只要地址里含 q 的 */
const matching = (q?: string) =>
  and(eq(addresses.kind, "unclaimed"), q ? contains(addresses.address, searchNeedle(q)) : undefined);
const byAddress = queryParams(z.object({ q: z.string().trim().max(100).optional() }));

/**
 * 后台的"未认领"：发到没建过的地址的邮件（域名要设成"收进未认领"才会有）。
 * 每个这样的地址在 addresses 表里有一行，类型是 unclaimed；"建成正式邮箱"改成 mailbox 放进收件箱，邮件不用搬。
 */
export const unclaimedRoutes = new Hono<AppEnv>()
  .use(requireAuth)

  /** 按地址分组，最近来信的排前面；q 按地址搜 */
  .get("/", byAddress, async (c) => {
    const db = c.var.db;
    const { q } = c.req.valid("query");
    // 里面先按最近来信取出这一页的地址，外面才数封数：数封数要把这个地址的邮件读一遍，只给这一页的数，
    // 不给所有未认领地址都数。外面这层也叫 addresses，mailCount 里写死的 addresses.id 才指到这一页上
    const page = db
      .select({ id: addresses.id, address: addresses.address, lastMailAt: lastMailAt.as("last_mail_at") })
      .from(addresses)
      .where(matching(q))
      .orderBy(desc(sql`last_mail_at`), desc(addresses.id))
      .limit(UNCLAIMED_GROUPS_MAX)
      .as("addresses");
    const [groups, totalAddresses] = await db.batch([
      db
        .select({ id: page.id, address: page.address, messages: mailCount, lastMailAt: page.lastMailAt })
        .from(page)
        .orderBy(desc(page.lastMailAt), desc(page.id)),
      db.select({ n: count() }).from(addresses).where(matching()),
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
      total: { addresses: totalAddresses[0]?.n ?? 0 },
    });
  })

  /**
   * 未认领里一共有几封信（回收站里的不算），未认领页头部的合计用。要把这些信都数一遍，
   * 所以不放进上面那个来一封新信就重拉的列表里。和下面的 /options 一样要写在 /:id 前面
   */
  .get("/totals", async (c) => {
    const row = await c.var.db
      .select({ n: count() })
      .from(messages)
      .where(and(isNull(messages.deletedAt), unclaimedMail(c.var.db)))
      .get();
    return c.json({ messages: row?.n ?? 0 });
  })

  /** 全局搜索（⌘K）按地址找：只要编号和地址，顺序和上面的列表一样。要写在 /:id 前面，不然会被它接走 */
  .get("/options", byAddress, async (c) => {
    const items = await c.var.db
      .select({ id: addresses.id, address: addresses.address })
      .from(addresses)
      .where(matching(c.req.valid("query").q))
      .orderBy(desc(lastMailAt), desc(addresses.id))
      .limit(OPTIONS_MAX);
    return c.json({ items });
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

  /** 建成正式邮箱：改成 mailbox 放进收件箱，已经收到的邮件跟着过去 */
  .post("/:id/claim", jsonBody(z.object({ memo: z.string().trim().max(MEMO_MAX).default("") })), async (c) => {
    const id = idParam(c.req.param("id"));
    if (id === null) return c.json({ error: "not_found" as const }, 404);
    const row = await c.var.db
      .update(addresses)
      .set({ kind: "mailbox", categoryId: INBOX_CATEGORY_ID, memo: c.req.valid("json").memo })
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
  .post("/delete", jsonBody(z.object({ ids: addressIds })), async (c) => {
    const db = c.var.db;
    const { ids } = c.req.valid("json");
    const rows = await db
      .delete(addresses)
      .where(and(idIn(addresses.id, ids), eq(addresses.kind, "unclaimed")))
      .returning({ id: addresses.id });
    sweepAfterDelete(c, db);
    return c.json({ deleted: rows.length });
  });
