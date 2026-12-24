import { asc, eq, max } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";

import { SAVED_SEARCH_NAME_MAX } from "../../shared/rules";
import { isEmptyTerms, type SearchTerms, termsFromSearch } from "../../shared/search-terms";
import { savedSearches } from "../db/schema";
import { type AppEnv, idParam, jsonBody, requireAuth } from "./common";

const savedName = z.string().trim().min(1).max(SAVED_SEARCH_NAME_MAX);
// 条件按搜索结果页网址里的写法收：认识的留下，格式不对的当没写；一个条件都没有的存了也搜不了
const savedTerms = z
  .record(z.string(), z.unknown())
  .transform(termsFromSearch)
  .refine((terms) => !isEmptyTerms(terms));

const savedColumns = { id: savedSearches.id, name: savedSearches.name, terms: savedSearches.terms };

/** 给页面看的常用搜索：条件从存的 JSON 读回来，再过一遍同样的校验（库里的数据被改坏时只当没写） */
function toSaved(row: { id: number; name: string; terms: string }): { id: number; name: string; terms: SearchTerms } {
  let stored: unknown;
  try {
    stored = JSON.parse(row.terms);
  } catch {
    stored = null;
  }
  const plain = typeof stored === "object" && stored !== null ? (stored as Record<string, unknown>) : {};
  return { id: row.id, name: row.name, terms: termsFromSearch(plain) };
}

/** 常用搜索的增删改查和排序：存在服务器上，换浏览器、换手机都在 */
export const savedSearchRoutes = new Hono<AppEnv>()
  .use(requireAuth)

  .get("/", async (c) => {
    const rows = await c.var.db
      .select(savedColumns)
      .from(savedSearches)
      .orderBy(asc(savedSearches.position), asc(savedSearches.id));
    return c.json({ savedSearches: rows.map(toSaved) });
  })

  .post("/", jsonBody(z.object({ name: savedName, terms: savedTerms })), async (c) => {
    const db = c.var.db;
    const input = c.req.valid("json");
    const last = await db
      .select({ position: max(savedSearches.position) })
      .from(savedSearches)
      .get();
    const row = await db
      .insert(savedSearches)
      .values({ name: input.name, terms: JSON.stringify(input.terms), position: (last?.position ?? 0) + 1 })
      .returning(savedColumns)
      .get();
    return c.json({ savedSearch: toSaved(row) }, 201);
  })

  /** 改名，或者换成新的条件（"更新"），也可以两样一起改 */
  .patch(
    "/:id",
    jsonBody(
      z
        .object({ name: savedName.optional(), terms: savedTerms.optional() })
        .refine((input) => input.name !== undefined || input.terms !== undefined),
    ),
    async (c) => {
      const id = idParam(c.req.param("id"));
      if (id === null) return c.json({ error: "not_found" as const }, 404);
      const input = c.req.valid("json");
      const row = await c.var.db
        .update(savedSearches)
        .set({
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.terms !== undefined ? { terms: JSON.stringify(input.terms) } : {}),
        })
        .where(eq(savedSearches.id, id))
        .returning(savedColumns)
        .get();
      if (!row) return c.json({ error: "not_found" as const }, 404);
      return c.json({ savedSearch: toSaved(row) });
    },
  )

  /** 删掉常用搜索本身，邮件不受影响 */
  .delete("/:id", async (c) => {
    const id = idParam(c.req.param("id"));
    if (id === null) return c.json({ error: "not_found" as const }, 404);
    const gone = await c.var.db
      .delete(savedSearches)
      .where(eq(savedSearches.id, id))
      .returning({ id: savedSearches.id })
      .get();
    return gone ? c.json({ ok: true }) : c.json({ error: "not_found" as const }, 404);
  })

  /** 上移 / 下移：和相邻的一项换位置 */
  .post("/:id/move", jsonBody(z.object({ direction: z.enum(["up", "down"]) })), async (c) => {
    const db = c.var.db;
    const id = idParam(c.req.param("id"));
    if (id === null) return c.json({ error: "not_found" as const }, 404);
    const rows = await db
      .select({ id: savedSearches.id })
      .from(savedSearches)
      .orderBy(asc(savedSearches.position), asc(savedSearches.id));
    const index = rows.findIndex((row) => row.id === id);
    if (index === -1) return c.json({ error: "not_found" as const }, 404);
    const step = c.req.valid("json").direction === "up" ? -1 : 1;
    const swap = rows[index + step];
    if (!swap) return c.json({ ok: true });
    // 位置可能撞在一起：重排成 0、1、2… 再换，结果才对
    const order = rows.map((row) => row.id);
    order[index] = swap.id;
    order[index + step] = id;
    const [first, ...rest] = order.map((rowId, position) =>
      db.update(savedSearches).set({ position }).where(eq(savedSearches.id, rowId)),
    );
    if (first) await db.batch([first, ...rest]);
    return c.json({ ok: true });
  });
