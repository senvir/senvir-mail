import { eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";

import * as schema from "./schema";

export function getDb(env: Env) {
  return drizzle(env.DB, { schema });
}

export type Db = ReturnType<typeof getDb>;

/** 读 settings 表里的一项（值存成 JSON）；没存过时用 fallback */
export async function getSetting<T>(db: Db, key: string, fallback: T): Promise<T> {
  const row = await db
    .select({ value: schema.settings.value })
    .from(schema.settings)
    .where(eq(schema.settings.key, key))
    .get();
  return row ? (JSON.parse(row.value) as T) : fallback;
}

/** 一次读出好几项设置，只查一次数据库。返回"键 → 值"，没存过的键不在里面 */
export async function getSettings(db: Db, keys: readonly string[]): Promise<Map<string, unknown>> {
  const rows = await db
    .select({ key: schema.settings.key, value: schema.settings.value })
    .from(schema.settings)
    .where(inArray(schema.settings.key, [...keys]));
  return new Map(rows.map((row) => [row.key, JSON.parse(row.value) as unknown]));
}

/** 存一项设置的那条语句（还没执行）。要和别的改动放进同一个 db.batch 里一起成败时用它 */
export function upsertSetting(db: Db, key: string, value: unknown) {
  const json = JSON.stringify(value);
  return db
    .insert(schema.settings)
    .values({ key, value: json })
    .onConflictDoUpdate({ target: schema.settings.key, set: { value: json, updatedAt: new Date() } });
}

export async function setSetting(db: Db, key: string, value: unknown): Promise<void> {
  await upsertSetting(db, key, value);
}

/** 删掉几项设置（之后读到的就是各自的默认值） */
export function deleteSettings(db: Db, keys: readonly string[]) {
  return db.delete(schema.settings).where(inArray(schema.settings.key, [...keys]));
}

/** 一次存好几项设置：要么都存上，要么都不存 */
export async function setSettings(db: Db, entries: readonly (readonly [key: string, value: unknown])[]): Promise<void> {
  const [first, ...rest] = entries.map(([key, value]) => upsertSetting(db, key, value));
  if (first) await db.batch([first, ...rest]);
}
