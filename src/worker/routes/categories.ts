import { asc, eq, max, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";

import { CATEGORY_NAME_MAX, CATEGORY_RETENTION, INBOX_CATEGORY_ID } from "../../shared/rules";
import { findCategoryByName } from "../categories";
import type { Db } from "../db";
import { addresses, categories } from "../db/schema";
import { type AppEnv, idParam, jsonBody, requireAuth } from "./common";

const categoryName = z.string().trim().min(1).max(CATEGORY_NAME_MAX);
const retentionDays = z.number().int().min(CATEGORY_RETENTION.min).max(CATEGORY_RETENTION.max).nullable();

const categoryColumns = {
  id: categories.id,
  name: categories.name,
  retentionDays: categories.retentionDays,
  position: categories.position,
};

/** 一个分类里有几个邮箱 */
const categoryExtra = {
  mailboxes: sql<number>`(SELECT count(*) FROM addresses a WHERE a.category_id = categories.id AND a.kind IN ('mailbox', 'external'))`,
};

/** 给页面看的分类：收件箱的名字由界面按语言显示；带上这个分类里有多少个邮箱 */
function toCategory(
  row: { id: number; name: string; retentionDays: number | null; position: number },
  extra: { mailboxes: number },
) {
  return { ...row, inbox: row.id === INBOX_CATEGORY_ID, ...extra };
}

/** 分类的增删改查和排序。内置的收件箱（id 固定为 1）不能改名、不能删、不能挪位置，可以设保留天数 */
export const categoryRoutes = new Hono<AppEnv>()
  .use(requireAuth)

  .get("/", async (c) => {
    const db = c.var.db;
    const rows = await db
      .select({ ...categoryColumns, ...categoryExtra })
      .from(categories)
      .orderBy(asc(categories.position), asc(categories.id));
    return c.json({ categories: rows.map((row) => toCategory(row, row)) });
  })

  .post("/", jsonBody(z.object({ name: categoryName, retentionDays: retentionDays.default(null) })), async (c) => {
    const db = c.var.db;
    const input = c.req.valid("json");
    const problem = await nameProblem(db, input.name, null);
    if (problem) return c.json({ error: problem }, problem === "category_exists" ? 409 : 400);
    const last = await db
      .select({ position: max(categories.position) })
      .from(categories)
      .get();
    const row = await db
      .insert(categories)
      .values({ name: input.name, retentionDays: input.retentionDays, position: (last?.position ?? 0) + 1 })
      .returning(categoryColumns)
      .get();
    return c.json({ category: toCategory(row, { mailboxes: 0 }) }, 201);
  })

  .patch(
    "/:id",
    jsonBody(
      z
        .object({ name: categoryName.optional(), retentionDays: retentionDays.optional() })
        .refine((input) => input.name !== undefined || input.retentionDays !== undefined),
    ),
    async (c) => {
      const db = c.var.db;
      const id = idParam(c.req.param("id"));
      if (id === null) return c.json({ error: "not_found" as const }, 404);
      const input = c.req.valid("json");
      if (id === INBOX_CATEGORY_ID && input.name !== undefined) return c.json({ error: "inbox_fixed" as const }, 400);
      if (input.name !== undefined) {
        const problem = await nameProblem(db, input.name, id);
        if (problem) return c.json({ error: problem }, problem === "category_exists" ? 409 : 400);
      }
      const row = await db
        .update(categories)
        .set({
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.retentionDays !== undefined ? { retentionDays: input.retentionDays } : {}),
        })
        .where(eq(categories.id, id))
        .returning(categoryColumns)
        .get();
      if (!row) return c.json({ error: "not_found" as const }, 404);
      const stats = await db.select(categoryExtra).from(categories).where(eq(categories.id, id)).get();
      return c.json({ category: toCategory(row, stats ?? { mailboxes: 0 }) });
    },
  )

  /** 删除一个自建分类：里面的邮箱退回收件箱，不删信 */
  .delete("/:id", async (c) => {
    const db = c.var.db;
    const id = idParam(c.req.param("id"));
    if (id === null) return c.json({ error: "not_found" as const }, 404);
    if (id === INBOX_CATEGORY_ID) return c.json({ error: "inbox_fixed" as const }, 400);
    const gone = await db.select({ id: categories.id }).from(categories).where(eq(categories.id, id)).get();
    if (!gone) return c.json({ error: "not_found" as const }, 404);
    const moved = await db.batch([
      db
        .update(addresses)
        .set({ categoryId: INBOX_CATEGORY_ID })
        .where(eq(addresses.categoryId, id))
        .returning({ id: addresses.id }),
      db.delete(categories).where(eq(categories.id, id)),
    ]);
    return c.json({ ok: true, moved: moved[0].length });
  })

  /** 上移 / 下移一个自建分类：和相邻的自建分类换位置 */
  .post("/:id/move", jsonBody(z.object({ direction: z.enum(["up", "down"]) })), async (c) => {
    const db = c.var.db;
    const id = idParam(c.req.param("id"));
    if (id === null) return c.json({ error: "not_found" as const }, 404);
    if (id === INBOX_CATEGORY_ID) return c.json({ error: "inbox_fixed" as const }, 400);
    const rows = await db
      .select(categoryColumns)
      .from(categories)
      .orderBy(asc(categories.position), asc(categories.id));
    const index = rows.findIndex((row) => row.id === id);
    if (index === -1) return c.json({ error: "not_found" as const }, 404);
    // 只和同样自建的邻居换；收件箱固定在最前面
    const step = c.req.valid("json").direction === "up" ? -1 : 1;
    const swap = rows[index + step];
    if (!swap || swap.id === INBOX_CATEGORY_ID) return c.json({ ok: true });
    // 位置可能撞在一起（比如老数据都是 0）：重排成 0、1、2… 再换，结果才对
    const order = rows.map((row) => row.id);
    order[index] = swap.id;
    order[index + step] = id;
    const updates = order.map((rowId, position) =>
      db.update(categories).set({ position }).where(eq(categories.id, rowId)),
    );
    const [first, ...rest] = updates;
    if (first) await db.batch([first, ...rest]);
    return c.json({ ok: true });
  });

/** 分类名不能重复（不分大小写），也不能叫"收件箱" */
async function nameProblem(db: Db, name: string, exceptId: number | null) {
  const lowered = name.toLowerCase();
  if (lowered === "收件箱" || lowered === "inbox") return "name_reserved" as const;
  const existing = await findCategoryByName(db, name);
  return existing && existing.id !== exceptId ? ("category_exists" as const) : null;
}
