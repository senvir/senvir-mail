import { and, asc, eq, gt, lt, lte, or, type SQL, sql } from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";

import { type Db, idIn } from "../db";
import { type AddressKind, messages } from "../db/schema";

/** 列表一页多少封 */
export const PAGE_SIZE = 50;

/** 邮件的顺序：最新的在前，收信时间一样的编号大的在前。手写的子查询（viaIndex）里也用它 */
export const NEWEST_FIRST_SQL = sql`${messages.receivedAt} DESC, ${messages.id} DESC`;
export const NEWEST_FIRST = [NEWEST_FIRST_SQL] as const;

/** 某个地址编号所属地址的类型：正式邮箱、未认领还是外部邮箱（列表里点收件地址时决定去哪个页面、要不要带 Outlook 标记） */
export const addressKindOf = (addressId: AnySQLiteColumn | SQL) =>
  sql<AddressKind>`(SELECT a.kind FROM addresses a WHERE a.id = ${addressId})`;

/** 这封信所属地址的类型 */
export const addressKind = addressKindOf(messages.addressId);

export const listColumns = {
  id: messages.id,
  addressId: messages.addressId,
  addressKind,
  toAddr: messages.toAddr,
  fromAddr: messages.fromAddr,
  fromName: messages.fromName,
  subject: messages.subject,
  preview: messages.preview,
  code: messages.code,
  link: messages.link,
  attachments: messages.attachments,
  isRead: messages.isRead,
  isStarred: messages.isStarred,
  receivedAt: messages.receivedAt,
  deletedAt: messages.deletedAt,
  archivedAt: messages.archivedAt,
  snoozedUntil: messages.snoozedUntil,
  originalReceivedAt: messages.originalReceivedAt,
  fromJunk: messages.fromJunk,
};

export type ListRow = Awaited<ReturnType<typeof selectList>>[number];

/** 稍后提醒页的顺序：快到点的在前 */
const BY_DUE = [asc(messages.snoozedUntil), asc(messages.id)];

export function selectList(db: Db, where: SQL | undefined, limit: number, byDue = false) {
  return db
    .select(listColumns)
    .from(messages)
    .where(where)
    .orderBy(...(byDue ? BY_DUE : NEWEST_FIRST))
    .limit(limit);
}

export function toListItem(row: ListRow) {
  const files = row.attachments.filter((a) => !a.inline);
  return {
    id: row.id,
    addressId: row.addressId,
    addressKind: row.addressKind,
    toAddr: row.toAddr,
    fromAddr: row.fromAddr,
    fromName: row.fromName,
    subject: row.subject,
    preview: row.preview,
    code: row.code,
    link: row.link,
    /** 第一个附件的文件名和附件总数，列表里只显示这些 */
    attachment: files[0]?.filename || null,
    attachmentCount: files.length,
    isRead: row.isRead,
    isStarred: row.isStarred,
    receivedAt: row.receivedAt.getTime(),
    inTrash: row.deletedAt !== null,
    archived: row.archivedAt !== null,
    /** 提醒到点的时间；没在提醒中是 null */
    snoozedUntil: row.snoozedUntil?.getTime() ?? null,
    /** 提醒到点放回来的邮件：它真正的收信时间（receivedAt 那时被改成了到点的时间）；没被提醒过是 null */
    originalReceivedAt: row.originalReceivedAt?.getTime() ?? null,
    /** 外部邮箱的这封信在 Outlook 里是在垃圾箱收到的 */
    fromJunk: row.fromJunk === true,
  };
}

/** 翻页游标是"时间_编号"：和列表排序用的那个时间列（column）、编号比；later 为真取比游标更晚的，否则取更早的 */
function pageCursor(before: string, column: AnySQLiteColumn, later: boolean): SQL | undefined {
  const [time = "0", id = "0"] = before.split("_");
  const at = new Date(Number(time));
  const compare = later ? gt : lt;
  return or(compare(column, at), and(eq(column, at), compare(messages.id, Number(id))));
}

/**
 * 翻页：只要比"上一页最后一封"更早的。before 是那一封的"时间_编号"。
 * pageCursor 本身是个"或"，数据库用不上它来定位，会从最新的邮件一封封数到 before 才开始读，翻得越深读得越多；
 * 多写一句"不晚于 before 那一刻"（意思不变），数据库就直接从那里往前读
 */
export function beforeCursor(before: string): SQL | undefined {
  const [time = "0"] = before.split("_");
  return and(lte(messages.receivedAt, new Date(Number(time))), pageCursor(before, messages.receivedAt, false));
}

/** 翻页：稍后提醒页是从早到晚排的，所以要比"上一页最后一封"更晚到点的 */
export function afterDueCursor(before: string): SQL | undefined {
  return pageCursor(before, messages.snoozedUntil, true);
}

/** 翻页参数 "时间_编号"：一页最后一封的时间和编号，下一页从它之后开始 */
export const cursorOf = (at: Date, id: number) => `${at.getTime()}_${id}`;

/**
 * 取一页邮件（多取一封，用来判断后面还有没有），整理成接口返回的样子。
 * byDue 是稍后提醒页：按到点时间排，nextBefore 里的时间也是到点时间（参数名不变，页面只管原样传回来）
 */
export async function listPage(db: Db, where: SQL | undefined, byDue = false) {
  const rows = await selectList(db, where, PAGE_SIZE + 1, byDue);
  const page = rows.slice(0, PAGE_SIZE);
  const last = page.at(-1);
  const at = byDue ? last?.snoozedUntil : last?.receivedAt;
  return {
    items: page.map(toListItem),
    nextBefore: rows.length > PAGE_SIZE && last && at ? cursorOf(at, last.id) : null,
  };
}

/** 翻页参数的格式："时间_编号" */
export const BEFORE_CURSOR = /^\d{1,16}_\d{1,16}$/;

/**
 * 已归档、稍后提醒、星标这三个列表：强制走各自的部分索引。不指定的话 SQLite 会选"按时间的总索引"，从所有邮件里一封封挑出符合的，
 * 符合的少时一次就扫全表（D1 按扫过的行数计费）。drizzle 的查询构造器写不出 INDEXED BY，
 * 所以先在子查询里按这个索引挑出前 limit 封的编号（顺序和外面一致），外面再按编号取整行。
 * 条件必须能推出索引自己的条件，否则 INDEXED BY 直接报 no query solution，不会退回全表；
 * 部分索引认不出绑定参数，所以星标的"= 1"要写成字面量（用 eq(...) 会变成 = ?）。
 * limit 默认是列表多取一封（和 listPage 一致）；分段搜索时传"一段 + 1"。
 */
export const viaIndex = (
  index: "messages_archived_idx" | "messages_snoozed_idx" | "messages_starred_idx",
  order: SQL,
  cond: SQL | undefined,
  limit = PAGE_SIZE + 1,
) =>
  sql`${messages.id} IN (SELECT id FROM messages INDEXED BY ${sql.raw(index)} WHERE ${cond} ORDER BY ${order} LIMIT ${limit})`;

/**
 * 编号在 ids 里的邮件（narrowScope 挑出的那几百封），写法和 viaIndex 一样：子查询里按编号取、按 cond 挑出前 limit 封，外面再取整行。
 * 不能直接把"编号在这些里"并进 cond：cond 里有"没进回收站"，数据库（默认估算以为这样的邮件只有十来封）会按时间的总索引把全表读一遍，
 * 编号反倒成了逐封检查的条件。子查询写成 NOT INDEXED（不用任何索引，但仍可按编号取），外面只剩"编号在子查询里"一个条件，就只会按编号取。
 */
export const viaIds = (ids: number[], order: SQL, cond: SQL | undefined, limit = PAGE_SIZE + 1) =>
  sql`${messages.id} IN (SELECT id FROM messages NOT INDEXED WHERE ${and(idIn(messages.id, ids), cond)} ORDER BY ${order} LIMIT ${limit})`;
