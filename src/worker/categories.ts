import { eq, sql } from "drizzle-orm";

import type { Db } from "./db";
import { categories } from "./db/schema";

/** 按分类名（不分大小写）找分类，返回编号 */
export const findCategoryByName = (db: Db, name: string) =>
  db.select({ id: categories.id }).from(categories).where(sql`lower(${categories.name}) = ${name.toLowerCase()}`).get();

/** 按编号或名字找分类（开放 API 用） */
export function findCategory(db: Db, ref: number | string) {
  return typeof ref === "number"
    ? db.select({ id: categories.id }).from(categories).where(eq(categories.id, ref)).get()
    : findCategoryByName(db, ref);
}

/** 这个编号的分类在不在（建邮箱、移分类时核对） */
export async function categoryExists(db: Db, id: number): Promise<boolean> {
  return (await db.select({ id: categories.id }).from(categories).where(eq(categories.id, id)).get()) !== undefined;
}
