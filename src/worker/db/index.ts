import { asc, type Column, eq, inArray, max, ne, type SQL, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";

import * as schema from "./schema";

export function getDb(env: Env) {
  return drizzle(env.DB, { schema });
}

export type Db = ReturnType<typeof getDb>;

/**
 * 外部邮箱的地址挂在这个占位域下（见 external/accounts.ts）。占位域永远收不到真信，
 * 凡是列出、校验用户的域名，都要加上 realDomain 把它排除掉
 */
export const EXTERNAL_DOMAIN = "external.invalid";
export const realDomain = ne(schema.domains.name, EXTERNAL_DOMAIN);

/**
 * 「编号在这一串里」：整串编号当成一个 JSON 参数传进去，由 json_each 展开，不受 D1 一条语句最多 100 个参数的限制。
 * 一批编号用一条语句处理完，要么全改成、要么全没改，不会改了一半
 */
export const idIn = (column: Column, ids: readonly (number | string)[]): SQL =>
  sql`${column} IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`;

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

/** 存一项设置，但只在它还没有的时候存；已经有了就不动它，返回 false。两个请求同时来时，只有先到的那个存得进去 */
export async function setSettingIfUnset(db: Db, key: string, value: unknown): Promise<boolean> {
  const inserted = await db
    .insert(schema.settings)
    .values({ key, value: JSON.stringify(value) })
    .onConflictDoNothing()
    .returning({ key: schema.settings.key });
  return inserted.length > 0;
}

/** 读一项设置；还没有就用 make() 造一个存进去，再读回来（两个请求同时来时，以先存进去的那个为准） */
export async function getOrCreateSetting<T>(db: Db, key: string, make: () => T): Promise<T> {
  const read = () => getSetting<T | null>(db, key, null);
  const existing = await read();
  if (existing !== null) return existing;
  await setSettingIfUnset(db, key, make());
  const stored = await read();
  if (stored === null) throw new Error(`setting ${key} missing`);
  return stored;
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

/** 新加一项排在最后：现有最大的 position 加 1，表里还没有时是 1（分类、常用搜索共用） */
export async function nextPosition(db: Db, table: SQLiteTable & { position: SQLiteColumn }): Promise<number> {
  const last = await db
    .select({ position: max(table.position) })
    .from(table)
    .get();
  return ((last?.position as number | null | undefined) ?? 0) + 1;
}

/**
 * 上移 / 下移一项（分类、常用搜索）：读出顺序，和相邻的一项换位，再整体重排成 0、1、2… 一次写回。
 * 位置可能撞在一起（比如老数据都是 0），不重排的话换了也没用。
 * pinnedId 是固定在最前面的那一项（分类里的收件箱）：不和它换。
 * 返回 false 表示这个 id 不在表里；已经在头或尾、或邻居是固定的那一项时什么都不改，返回 true
 */
export async function moveInOrder<T extends SQLiteTable & { id: SQLiteColumn; position: SQLiteColumn }>(
  db: Db,
  table: T,
  id: number,
  direction: "up" | "down",
  pinnedId?: number,
): Promise<boolean> {
  const rows = (await db.select({ id: table.id }).from(table).orderBy(asc(table.position), asc(table.id))) as {
    id: number;
  }[];
  const index = rows.findIndex((row) => row.id === id);
  if (index === -1) return false;
  const step = direction === "up" ? -1 : 1;
  const swap = rows[index + step];
  if (!swap || swap.id === pinnedId) return true;
  const order = rows.map((row) => row.id);
  order[index] = swap.id;
  order[index + step] = id;
  const [first, ...rest] = order.map((rowId, position) =>
    db
      .update(table)
      .set({ position } as Partial<T["$inferInsert"]>)
      .where(eq(table.id, rowId)),
  );
  if (first) await db.batch([first, ...rest]);
  return true;
}
