import { and, count, desc, eq, lt, or } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";

import { ADDRESS_BATCH_MAX, MEMO_MAX } from "../../shared/rules";
import { retireAddressIds } from "../anon";
import { addresses } from "../db/schema";
import { type AppEnv, idParam, jsonBody, queryParams, requireAuth, sweepAfterDelete } from "./common";
import { lastMailAt, mailCount, unreadCount } from "./mailboxes";
import { contains, searchNeedle } from "./messages";

/** 匿名池一页多少个地址 */
const POOL_PAGE_SIZE = 100;

const poolColumns = {
  id: addresses.id,
  address: addresses.address,
  memo: addresses.memo,
  ownerAdmin: addresses.ownerAdmin,
  createdAt: addresses.createdAt,
  messages: mailCount,
  unread: unreadCount,
  lastMailAt,
};

function toPoolItem(row: {
  id: number;
  address: string;
  memo: string;
  ownerAdmin: boolean;
  createdAt: Date;
  messages: number;
  unread: number;
  lastMailAt: number | null;
}) {
  return {
    id: row.id,
    address: row.address,
    memo: row.memo,
    /** 谁生成的：me = 管理员自己登录着生成的；visitor = 访客凭口令生成的 */
    owner: row.ownerAdmin ? ("me" as const) : ("visitor" as const),
    messages: row.messages,
    unread: row.unread,
    createdAt: row.createdAt.getTime(),
    lastMailAt: row.lastMailAt,
  };
}

const isAnon = (id: number) => and(eq(addresses.id, id), eq(addresses.kind, "anon"));

/** 后台的"匿名池"：所有匿名地址，不管是谁生成的 */
export const poolRoutes = new Hono<AppEnv>()
  .use(requireAuth)

  /** 新生成的排前面；q 搜地址或备注；before 是上一页最后一个的编号 */
  .get(
    "/",
    queryParams(
      z.object({
        q: z.string().trim().max(100).optional(),
        before: z
          .string()
          .regex(/^[1-9]\d{0,15}$/)
          .optional(),
      }),
    ),
    async (c) => {
      const db = c.var.db;
      const { q, before } = c.req.valid("query");
      const needle = q ? searchNeedle(q) : null;
      const matches = and(
        eq(addresses.kind, "anon"),
        needle ? or(contains(addresses.address, needle), contains(addresses.memo, needle)) : undefined,
      );
      const [rows, total] = await db.batch([
        db
          .select(poolColumns)
          .from(addresses)
          .where(and(matches, before ? lt(addresses.id, Number(before)) : undefined))
          .orderBy(desc(addresses.id))
          .limit(POOL_PAGE_SIZE + 1),
        db.select({ n: count() }).from(addresses).where(matches),
      ]);
      const page = rows.slice(0, POOL_PAGE_SIZE);
      return c.json({
        items: page.map(toPoolItem),
        nextBefore: rows.length > POOL_PAGE_SIZE ? (page.at(-1)?.id ?? null) : null,
        total: total[0]?.n ?? 0,
      });
    },
  )

  .get("/:id", async (c) => {
    const id = idParam(c.req.param("id"));
    if (id === null) return c.json({ error: "not_found" as const }, 404);
    const row = await c.var.db.select(poolColumns).from(addresses).where(isAnon(id)).get();
    if (!row) return c.json({ error: "not_found" as const }, 404);
    return c.json({ address: toPoolItem(row) });
  })

  .patch("/:id", jsonBody(z.object({ memo: z.string().trim().max(MEMO_MAX) })), async (c) => {
    const id = idParam(c.req.param("id"));
    if (id === null) return c.json({ error: "not_found" as const }, 404);
    const row = await c.var.db
      .update(addresses)
      .set({ memo: c.req.valid("json").memo })
      .where(isAnon(id))
      .returning({ id: addresses.id })
      .get();
    if (!row) return c.json({ error: "not_found" as const }, 404);
    return c.json({ ok: true });
  })

  /**
   * 转成长期邮箱：只改类型，邮件原样留着，之后不再 30 天自动删除。
   * 归属也清掉：转正后它是后台的邮箱，原来生成它的那台设备在匿名页上就看不到它了。
   */
  .post("/:id/promote", async (c) => {
    const id = idParam(c.req.param("id"));
    if (id === null) return c.json({ error: "not_found" as const }, 404);
    const row = await c.var.db
      .update(addresses)
      .set({ kind: "long", ownerAdmin: false, ownerKeyHash: null })
      .where(isAnon(id))
      .returning({ id: addresses.id })
      .get();
    if (!row) return c.json({ error: "not_found" as const }, 404);
    return c.json({ ok: true });
  })

  /** 删除一批匿名地址（单个删除也走这里）：邮件一起删，地址以后不能再用 */
  .post(
    "/delete",
    jsonBody(z.object({ ids: z.array(z.number().int().positive()).min(1).max(ADDRESS_BATCH_MAX) })),
    async (c) => {
      const deleted = await retireAddressIds(c.var.db, c.req.valid("json").ids, "anon");
      sweepAfterDelete(c, c.var.db);
      return c.json({ deleted });
    },
  );
