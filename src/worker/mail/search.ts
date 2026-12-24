import { and, desc, eq, gt, gte, isNull, lt, type SQL, sql } from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import { z } from "zod";

import { SEARCH_NUMBER_MAX, SEARCH_PLACE, SEARCH_SEGMENT, SEARCH_TEXT_MAX, SEARCH_WORDS_MAX } from "../../shared/rules";
import { splitSearchWords } from "../../shared/search-words";
import { type Db, getSetting } from "../db";
import { messages } from "../db/schema";
import { activeMail, archivedMail, mailInCategory, snoozedMail, unclaimedMail, unreadActiveMail } from "./kind";
import {
  addressKindOf,
  BEFORE_CURSOR,
  beforeCursor,
  cursorOf,
  type ListRow,
  listColumns,
  NEWEST_FIRST,
  NEWEST_FIRST_SQL,
  PAGE_SIZE,
  toListItem,
  viaIds,
  viaIndex,
} from "./list";

/** 搜索时正文只看开头这么多字符（列表头的搜索和全局搜索共用） */
const SEARCH_BODY_CHARS = 20_000;

/**
 * 一次搜索最多往前查多少封邮件（管理员在设置里定的，默认 2000）。数据库按"读了几行"算额度（免费版一天 500 万行），
 * 每封信算一行，所以邮件再多，一次搜索也只读这一段，没查完的交给"继续往前搜"。
 * 最坏一次要读两遍这一段（查一遍，再数一遍后面还有没有）：默认约 4000 行，一天还能搜一千多次。
 */
export const SEARCH_SEGMENT_KEY = "search.segment";

export const getSearchSegment = (db: Db): Promise<number> =>
  getSetting(db, SEARCH_SEGMENT_KEY, SEARCH_SEGMENT.fallback);

/** 把搜索词里的英文字母转成小写。SQLite 的 lower() 只管英文字母，这里也只转英文字母，两边才对得上 */
export const searchNeedle = (q: string) => q.replace(/[A-Z]/g, (ch) => ch.toLowerCase());

/** 不分大小写（只对英文字母）的"包含"。不用 LIKE：D1 的 LIKE 匹配串最长 50 字节，中文十几个字就超了 */
export function contains(column: AnySQLiteColumn | SQL, needle: string): SQL {
  return sql`instr(lower(${column}), ${needle}) > 0`;
}

/** 几处里有一处包含搜索词 */
export const anyContains = (columns: (AnySQLiteColumn | SQL)[], needle: string) =>
  sql<number>`(${sql.join(
    columns.map((column) => contains(column, needle)),
    sql` OR `,
  )})`;

/** 正文只看开头一段 */
const bodyStart = sql`substr(${messages.textBody}, 1, ${SEARCH_BODY_CHARS})`;

/** 搜索词对得上：主题、发件人、收件地址、正文开头，任何一处包含 */
export const textMatch = (needle: string) =>
  anyContains([messages.subject, messages.fromName, messages.fromAddr, messages.toAddr, bodyStart], needle);

/**
 * 搜索框里的一串字：拆成几个词，每个词都要在某一处出现（词和词不用挨着）；加引号的按整句找。
 * 最多认 SEARCH_WORDS_MAX 个词，多出的不算（一个词占好几个参数，D1 一条语句最多 100 个）。没有词就不加条件
 */
export const textMatchAll = (q: string) =>
  and(
    ...splitSearchWords(q)
      .slice(0, SEARCH_WORDS_MAX)
      .map((word) => textMatch(searchNeedle(word.value))),
  );

// 里面那层不带"收件地址类型"：它要给这一段里的每一封信都去查一次地址表，白白多读一段
const { addressKind: _kind, ...rowColumns } = listColumns;
const rowKeys = Object.keys(rowColumns) as (keyof typeof rowColumns)[];

/**
 * 在 where 圈出的邮件里，只看最近 segment 封，从中挑出 hit 成立的，最多取 limit 封。
 * 写成"里面先限定一段、外面再挑"：数据库读满这一段就停，凑够 limit 封也提前停，不会为了找一个词把整个邮箱翻一遍。
 */
export function segmentQuery(db: Db, where: SQL | undefined, hit: SQL | undefined, limit: number, segment: number) {
  const recent = db
    .select({ ...rowColumns, hit: sql<number>`(${hit ?? sql`1`})`.as("hit") })
    .from(messages)
    .where(where)
    .orderBy(...NEWEST_FIRST)
    .limit(segment)
    .as("recent");
  // 外面这层把里面那层的列原样取出来（hit 除外），只多算一个收件地址类型：只给挑中的那几封查地址表
  const columns = Object.fromEntries(rowKeys.map((key) => [key, recent[key]])) as Pick<
    typeof recent,
    keyof typeof rowColumns
  >;
  return db
    .select({ ...columns, addressKind: addressKindOf(recent.addressId) })
    .from(recent)
    .where(eq(recent.hit, 1))
    .orderBy(desc(recent.receivedAt), desc(recent.id))
    .limit(limit);
}

/** 这一段的最后一封（第 segment 封）和它后面那一封。两封都在，才说明这一段后面还有邮件 */
export function edgeQuery(db: Db, where: SQL | undefined, segment: number) {
  return db
    .select({ id: messages.id, receivedAt: messages.receivedAt })
    .from(messages)
    .where(where)
    .orderBy(...NEWEST_FIRST)
    .limit(2)
    .offset(segment - 1);
}

/** 凑够一页（多取的那一封也有了）：前 limit 封，加上"继续往前"该从哪封之后开始 */
function fullPage(rows: ListRow[], limit: number) {
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return { items: page.map(toListItem), nextBefore: last ? cursorOf(last.receivedAt, last.id) : null };
}

/**
 * 搜一段，回这一段里对得上的邮件。nextBefore 是"继续往前搜"该从哪封之前开始；没有了就是 null。
 * 凑够一页（limit 封）时，从这一页最后一封之后接着搜；没凑够，说明这一段整个查完了，从这一段的最后一封之后接着搜。
 * 所以 items 为空、nextBefore 不为空是正常的：这一段里没有，更早的还没查。
 */
export async function segmentPage(
  db: Db,
  where: SQL | undefined,
  hit: SQL | undefined,
  limit: number,
  segment: number,
) {
  const rows = await segmentQuery(db, where, hit, limit + 1, segment);
  if (rows.length > limit) return fullPage(rows, limit);
  const [scannedLast, after] = await edgeQuery(db, where, segment);
  return {
    items: rows.map(toListItem),
    nextBefore: scannedLast && after ? cursorOf(scannedLast.receivedAt, scannedLast.id) : null,
  };
}

/** 先试一小段时最多往前读多少封（见 narrowScope）。试不成就白读了，所以只取几页的量；分类页每封还要多查一次所属邮箱，实际读的是两倍 */
export const PROBE_ROWS = 200;
/** 一个范围里的邮件不超过这么多封，才算"小范围"（见 narrowScope）。后面的查询每封要读好几次，再大就不比老办法省了 */
export const SMALL_SCOPE_MAX = 200;

/** 一个范围（scope：对地址的条件）里没进回收站的邮件编号。强制走"按地址"的索引，只读这个范围里的，不扫全表 */
export const scopeIds = (scope: SQL) =>
  sql`SELECT ${messages.id} FROM messages INDEXED BY messages_address_idx WHERE ${scope} AND ${messages.deletedAt} IS NULL`;

/** 一个范围里收信列表中的未读邮件编号。强制走只含未读的小索引（条件见 unreadActiveMail），只读未读的那几封 */
export const unreadScopeIds = (scope: SQL) =>
  sql`SELECT ${messages.id} FROM messages INDEXED BY messages_unread_active_idx WHERE ${unreadActiveMail("messages")} AND ${scope}`;

/**
 * 范围比全部邮件小得多的列表（小分类、未认领、邮箱里很少的未读）：别让数据库为了凑够一页把整张邮件表读一遍。
 * 先按老办法试一小段（所有没进回收站的邮件里，最近 window 封）：这一段里就凑够一页的，直接给这一页，
 * 结果和老办法完全一样、读得也一样少（邮件多的大分类、满屏未读都走这条，和以前没区别）。
 * 凑不够，再查一次"这个范围里的邮件编号"（candidates，走各自的小索引，最多取 SMALL_SCOPE_MAX + 1 封）：
 * 不超过 SMALL_SCOPE_MAX 封，就把编号交回（ids），后面的查询用 viaIds 只碰这几封；
 * 超过了，范围其实不小，什么都不交回，后面照老办法查。
 * base 是试这一段时圈邮件的条件（不含范围本身），hit 是一封信算数要满足的全部条件（含范围）。
 * 两次查询之间新到的邮件这一次可能没算进去，下一次刷新就有。
 */
export async function narrowScope(
  db: Db,
  o: { base: SQL | undefined; hit: SQL | undefined; window: number; limit: number; candidates: SQL },
): Promise<{ page?: ReturnType<typeof fullPage>; ids?: number[] }> {
  const rows = await segmentQuery(db, o.base, o.hit, o.limit + 1, o.window);
  if (rows.length > o.limit) return { page: fullPage(rows, o.limit) };
  const found = await db.all<{ id: number }>(sql`${o.candidates} LIMIT ${SMALL_SCOPE_MAX + 1}`);
  return found.length > SMALL_SCOPE_MAX ? {} : { ids: found.map((row) => row.id) };
}

/** 文字条件：去掉首尾空白，不能空，最多 SEARCH_TEXT_MAX 个字 */
const text = z.string().trim().min(1).max(SEARCH_TEXT_MAX);
/** 毫秒时间戳、字节数：非负整数，上限见 SEARCH_NUMBER_MAX */
const count = z.coerce.number().int().min(0).max(SEARCH_NUMBER_MAX);
const flag = z.literal("1");

export const searchQuery = z.object({
  /** 包含的字词：主题、发件人、收件地址、正文开头任何一处包含。可以不填，只用下面的条件 */
  q: text.optional(),
  /** 发件人：名字或地址里包含 */
  from: text.optional(),
  /** 收件地址里包含 */
  to: text.optional(),
  /** 主题里包含 */
  subject: text.optional(),
  /** 收信时间不早于（含）、早于（不含） */
  since: count.optional(),
  until: count.optional(),
  /** 邮件大于、小于多少字节 */
  largerThan: count.optional(),
  smallerThan: count.optional(),
  /** 有附件（内嵌在正文里的图片不算）、只看未读、只看星标 */
  attachment: flag.optional(),
  unread: flag.optional(),
  starred: flag.optional(),
  /** 在哪：某个分类、已归档、提醒中、未认领；不填就是除回收站外所有邮件 */
  place: z.string().regex(SEARCH_PLACE).optional(),
  /** 继续往前搜：上一次回的 nextBefore */
  before: z.string().regex(BEFORE_CURSOR).optional(),
  /** 最多要几封：⌘K 弹窗只要最近几封，结果页要一整页 */
  limit: z.coerce.number().int().min(1).max(PAGE_SIZE).default(PAGE_SIZE),
});

export type SearchParams = z.infer<typeof searchQuery>;

/** 有附件：附件里有不是内嵌在正文里的（列表上显示的"附件"也是这些） */
const hasAttachment = sql`EXISTS (SELECT 1 FROM json_each(${messages.attachments}) WHERE coalesce(json_extract(value, '$.inline'), 0) = 0)`;

/**
 * "在哪"：算法和各个列表页一致——分类里没有归档的、提醒中的；归档页里没有提醒中的（又归档又提醒的只算提醒中）。
 * scope 是其中"按地址划出来的范围"，只有分类、未认领有：它们比全部邮件少得多，要特别处理（见 narrowScope）
 */
function placeCondition(db: Db, place: string): { cond: SQL | undefined; scope?: SQL } {
  if (place === "archived") return { cond: archivedMail };
  if (place === "snoozed") return { cond: snoozedMail };
  if (place === "unclaimed") {
    const scope = unclaimedMail(db);
    return { cond: scope, scope };
  }
  const scope = mailInCategory(db, Number(place.slice("category:".length)));
  return { cond: and(scope, activeMail), scope };
}

/**
 * 搜邮件：除回收站外所有邮件（不分邮箱、分类，归档的、提醒中的、未认领的都在），一次只查最近 segment 封。
 * 日期、在哪、翻页位置用来圈出要查的范围（日期按收信时间的索引直接跳到那段时间）；
 * 其余条件（字词、发件人、大小……）在这个范围里一封封看，都对得上才算。
 */
export async function searchMessages(db: Db, p: SearchParams, segment: number = SEARCH_SEGMENT.fallback) {
  const place = p.place ? placeCondition(db, p.place) : undefined;
  // 圈范围的条件里不含"在哪"：分类、未认领要单独用（见下面）
  const area = and(
    isNull(messages.deletedAt),
    p.since === undefined ? undefined : gte(messages.receivedAt, new Date(p.since)),
    p.until === undefined ? undefined : lt(messages.receivedAt, new Date(p.until)),
    p.before ? beforeCursor(p.before) : undefined,
  );
  let range = and(area, place?.cond);
  // 归档的、提醒中的只是少数：强制走各自的部分索引，不然为了找它们要把所有邮件翻一遍（详见 viaIndex）
  // shortcut: 提醒中的索引按到点时间排、不按收信时间，搜它要把提醒中的邮件全读一遍再排序，不受"一次查多少封"限制；
  // 提醒攒到上万封时，加一个按收信时间排的部分索引（要新迁移）
  if (p.place === "archived" || p.place === "snoozed") {
    const index = p.place === "archived" ? "messages_archived_idx" : "messages_snoozed_idx";
    range = viaIndex(index, NEWEST_FIRST_SQL, range, segment + 1);
  }
  const hit = and(
    p.q ? textMatchAll(p.q) : undefined,
    p.from ? anyContains([messages.fromName, messages.fromAddr], searchNeedle(p.from)) : undefined,
    p.to ? contains(messages.toAddr, searchNeedle(p.to)) : undefined,
    p.subject ? contains(messages.subject, searchNeedle(p.subject)) : undefined,
    p.largerThan === undefined ? undefined : gt(messages.rawSize, p.largerThan),
    p.smallerThan === undefined ? undefined : lt(messages.rawSize, p.smallerThan),
    p.attachment ? hasAttachment : undefined,
    p.unread ? eq(messages.isRead, false) : undefined,
    p.starred ? eq(messages.isStarred, true) : undefined,
  );
  // 在某个分类、未认领里搜：这个范围比全部邮件小得多，别为了凑够结果把整张邮件表读一遍（详见 narrowScope）
  if (place?.scope) {
    const narrowed = await narrowScope(db, {
      base: area,
      hit: and(hit, place.cond),
      window: Math.min(PROBE_ROWS, segment),
      limit: p.limit,
      candidates: scopeIds(place.scope),
    });
    if (narrowed.page) return narrowed.page;
    if (narrowed.ids) range = viaIds(narrowed.ids, NEWEST_FIRST_SQL, range, segment + 1);
  }
  return segmentPage(db, range, hit, p.limit, segment);
}
