import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  gt,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  not,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import { type Context, Hono } from "hono";
import { z } from "zod";
import { INBOX_CATEGORY_ID, SEARCH_SEGMENT, SEARCH_TEXT_MAX, SEARCH_WORDS_MAX } from "../../shared/rules";
import { splitSearchWords } from "../../shared/search-words";
import { type Db, getSetting, IDS_PER_STATEMENT, idIn } from "../db";
import { type AddressKind, messages } from "../db/schema";
import { activeMail, archivedMail, mailInCategory, snoozedMail, unclaimedMail, unreadActiveMail } from "../mail/kind";
import { wakeDue } from "../mail/snooze";
import { attachmentResponse, fullDetailResponse, rawAvailable, rawResponse } from "../raw";
import { bucketOf } from "../storage";
import { type AppEnv, idParam, jsonBody, queryParams, requireAuth, sweepAfterDelete } from "./common";

/** 列表一页多少封 */
export const PAGE_SIZE = 50;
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

/** 邮件的顺序：最新的在前，收信时间一样的编号大的在前。手写的子查询（viaIndex）里也用它 */
export const NEWEST_FIRST_SQL = sql`${messages.receivedAt} DESC, ${messages.id} DESC`;
const NEWEST_FIRST = [NEWEST_FIRST_SQL] as const;

export const BATCH_ACTIONS = [
  "read",
  "unread",
  "star",
  "unstar",
  "archive",
  "unarchive",
  "snooze",
  "unsnooze",
  "trash",
  "restore",
  "delete",
] as const;

/** 某个地址编号所属地址的类型：正式邮箱、未认领还是外部邮箱（列表里点收件地址时决定去哪个页面、要不要带 Outlook 标记） */
const addressKindOf = (addressId: AnySQLiteColumn | SQL) =>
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

type ListRow = Awaited<ReturnType<typeof selectList>>[number];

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

/** 库里的一整封邮件，加上所属地址的类型（列表行和详情共用） */
type MessageRow = typeof messages.$inferSelect & { addressKind: AddressKind };

/** 一封邮件的全部内容（读信时用） */
function toDetail(env: Env, row: MessageRow) {
  return {
    ...toListItem(row),
    textBody: row.textBody,
    htmlBody: row.htmlBody,
    attachments: row.attachments,
    truncated: row.truncated,
    rawSize: row.rawSize,
    /** 原始邮件现在取不取得到（要接了附件存储，而且这封信是接上之后收的）。取得到才能下载附件、看原文 */
    hasRaw: rawAvailable(env, row),
    /** 附件存储现在接没接上。没有原文时，页面靠它说清是"还没开通"还是"这封信收到时没存" */
    storageEnabled: bucketOf(env) !== null,
  };
}

/**
 * 读信接口的回答（后台和匿名页共用）。
 * 正文在数据库里被截断过、原文又还在的话，回答里的正文会换成完整的（见 fullDetailResponse）。
 */
export async function detailResponse<E extends AppEnv>(c: Context<E>, row: MessageRow) {
  const detail = toDetail(c.env, row);
  const full = await fullDetailResponse(c.env, row, detail);
  // 换上完整正文的那份和下面这份形状一样（只是 truncated 变成了 false），所以接口的类型只按下面这份算
  if (full) return full as never;
  return c.json({ message: detail });
}

/** 网址里的"第几个附件" */
export const attachmentIndex = (raw: string): number | null => (/^\d{1,4}$/.test(raw) ? Number(raw) : null);

/** "查看原始邮件"带 view=1（只要开头一段、当文字看）；下载 .eml 不带 */
export const rawQuery = z.object({ view: z.literal("1").optional() });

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
function afterDueCursor(before: string): SQL | undefined {
  return pageCursor(before, messages.snoozedUntil, true);
}

/** 翻页参数 "时间_编号"：一页最后一封的时间和编号，下一页从它之后开始 */
const cursorOf = (at: Date, id: number) => `${at.getTime()}_${id}`;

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

const listQuery = z.object({
  /**
   * trash：回收站；starred：所有加星的邮件（不含回收站）；archived：所有归档的邮件，archived:编号 只看某一个邮箱的；
   * snoozed：所有稍后提醒中的邮件，snoozed:编号 只看某一个邮箱的；
   * category:编号：某个分类；数字：某一个地址。分类、单个邮箱的列表里没有归档的邮件，这几个列表（星标除外）里也没有提醒中的邮件
   */
  scope: z
    .string()
    .regex(
      /^(?:trash|starred|archived(?::[1-9]\d{0,15})?|snoozed(?::[1-9]\d{0,15})?|category:[1-9]\d{0,15}|[1-9]\d{0,15})$/,
    )
    .default(`category:${INBOX_CATEGORY_ID}`),
  filter: z.enum(["all", "unread"]).default("all"),
  q: z.string().trim().max(SEARCH_TEXT_MAX).optional(),
  /** 翻页用：上一页最后一封的"时间_编号" */
  before: z.string().regex(BEFORE_CURSOR).optional(),
});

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

export const messageRoutes = new Hono<AppEnv>()
  .use(requireAuth)

  .get("/", queryParams(listQuery), async (c) => {
    const db = c.var.db;
    const { scope, filter, q, before } = c.req.valid("query");
    // 到点的提醒先放回收件箱再查，这一页才看得到
    await wakeDue(db);
    const where: (SQL | undefined)[] = [];
    const archived = scope.startsWith("archived");
    const snoozed = scope.startsWith("snoozed");
    // 收信列表（某个分类，或某一个邮箱）才有：范围条件单独留着，范围小的时候要用（见 narrowScope）
    let inbox: { inScope: SQL; mailbox?: number } | undefined;

    if (scope === "trash") {
      where.push(isNotNull(messages.deletedAt));
    } else if (scope === "starred") {
      // 星标是状态：除回收站外所有地址都算，包括自定义分类和未认领；归档了的、提醒中的也在，列表里带着标记
      // 星标的值写成字面量：走 viaIndex 强制用星标索引，绑定参数它认不出
      where.push(isNull(messages.deletedAt), sql`${messages.isStarred} = 1`);
    } else if (archived || snoozed) {
      // 未认领的邮件不能归档、不能设提醒，所以这里不用再排除它们
      // 归档了又设了提醒的，只出现在稍后提醒页里
      where.push(isNull(messages.deletedAt), snoozed ? snoozedMail : archivedMail);
      const [, mailbox] = scope.split(":");
      if (mailbox) where.push(eq(messages.addressId, Number(mailbox)));
    } else {
      const mailbox = scope.startsWith("category:") ? undefined : Number(scope);
      const inScope =
        mailbox === undefined
          ? mailInCategory(db, Number(scope.slice("category:".length)))
          : eq(messages.addressId, mailbox);
      where.push(isNull(messages.deletedAt), activeMail, inScope);
      inbox = { inScope, mailbox };
    }
    if (filter === "unread") where.push(eq(messages.isRead, false));
    // shortcut: 稍后提醒页里的搜索不分段（提醒中的邮件不会多），搜索词直接放进条件；提醒攒到上万封时要改成和别的页一样分段
    if (q && snoozed) where.push(textMatchAll(q));
    if (before) where.push(snoozed ? afterDueCursor(before) : beforeCursor(before));

    const cond = and(...where);
    if (snoozed) {
      const order = sql`${messages.snoozedUntil}, ${messages.id}`;
      return c.json(await listPage(db, viaIndex("messages_snoozed_idx", order, cond), true));
    }
    // 归档页、星标页：符合的邮件比全部邮件少得多，强制走各自的部分索引，只读符合的那些
    const index = archived ? "messages_archived_idx" : scope === "starred" ? "messages_starred_idx" : null;
    // 搜索：只往前查一段，没查完的交给"继续往前搜"
    const segment = q ? await getSearchSegment(db) : 0;
    const hit = q ? textMatchAll(q) : undefined;
    // 小分类、邮箱里很少的未读：不让数据库为了凑够一页把整张邮件表读一遍。
    // 邮箱的全部邮件走"按地址"的索引，本来就只读这个邮箱里的，不用管
    let ids: number[] | undefined;
    if (inbox && (filter === "unread" || inbox.mailbox === undefined)) {
      const narrowed = await narrowScope(db, {
        base: and(
          inbox.mailbox === undefined ? undefined : eq(messages.addressId, inbox.mailbox),
          isNull(messages.deletedAt),
          before ? beforeCursor(before) : undefined,
        ),
        hit: and(cond, hit),
        window: q ? Math.min(PROBE_ROWS, segment) : PROBE_ROWS,
        limit: PAGE_SIZE,
        candidates: (filter === "unread" ? unreadScopeIds : scopeIds)(inbox.inScope),
      });
      if (narrowed.page) return c.json(narrowed.page);
      ids = narrowed.ids;
    }
    // 要查的邮件已经圈小了（编号、归档或星标的索引）就只查它们，没有就直接按条件查
    const scoped = (limit?: number) =>
      ids ? viaIds(ids, NEWEST_FIRST_SQL, cond, limit) : index ? viaIndex(index, NEWEST_FIRST_SQL, cond, limit) : cond;
    if (q) return c.json(await segmentPage(db, scoped(segment + 1), hit, PAGE_SIZE, segment));
    return c.json(await listPage(db, scoped()));
  })

  /** 一封邮件的全部内容。只是读，不会顺手标成已读（标已读由页面单独发请求） */
  .get("/:id", async (c) => {
    const id = idParam(c.req.param("id"));
    if (id === null) return c.json({ error: "not_found" as const }, 404);
    const row = await c.var.db
      .select({ ...getTableColumns(messages), addressKind })
      .from(messages)
      .where(eq(messages.id, id))
      .get();
    if (!row) return c.json({ error: "not_found" as const }, 404);
    return detailResponse(c, row);
  })

  /** 原始邮件：查看（开头一段文字）或下载整封 .eml。要接了附件存储才有 */
  .get("/:id/raw", queryParams(rawQuery), async (c) => {
    const id = idParam(c.req.param("id"));
    const row =
      id === null
        ? undefined
        : await c.var.db
            .select({ r2Key: messages.r2Key, subject: messages.subject })
            .from(messages)
            .where(eq(messages.id, id))
            .get();
    const res = row ? await rawResponse(c.env, row, c.req.valid("query").view === "1") : null;
    return res ?? c.json({ error: "not_found" as const }, 404);
  })

  /** 下载一个附件（正文里的内嵌图片也从这里取） */
  .get("/:id/attachments/:index", async (c) => {
    const id = idParam(c.req.param("id"));
    const index = attachmentIndex(c.req.param("index"));
    const row =
      id === null || index === null
        ? undefined
        : await c.var.db
            .select({ r2Key: messages.r2Key, attachments: messages.attachments })
            .from(messages)
            .where(eq(messages.id, id))
            .get();
    const res = row && index !== null ? await attachmentResponse(c.env, row, index) : null;
    return res ?? c.json({ error: "not_found" as const }, 404);
  })

  /** 对一批邮件做同一个操作；单封操作也走这里 */
  .post(
    "/batch",
    jsonBody(
      z
        .object({
          ids: z
            .array(z.number().int().positive())
            .min(1)
            .max(PAGE_SIZE * 4),
          action: z.enum(BATCH_ACTIONS),
          /** 稍后提醒到点的时间（毫秒时间戳）。snooze 必填；改时间也是再发一次 snooze。上限是 JS 日期能表示的最大值 */
          snoozedUntil: z.number().int().positive().max(8.64e15).optional(),
        })
        // 提醒时间必须在将来：过去的时间会被立刻放回去，收信时间也跟着被改成那个过去的时间
        .refine(
          (body) => body.action !== "snooze" || (body.snoozedUntil !== undefined && body.snoozedUntil > Date.now()),
        ),
    ),
    async (c) => {
      const db = c.var.db;
      const { ids, action, snoozedUntil } = c.req.valid("json");
      const snoozeAt = snoozedUntil === undefined ? null : new Date(snoozedUntil);
      for (let i = 0; i < ids.length; i += IDS_PER_STATEMENT) {
        const chunk = inArray(messages.id, ids.slice(i, i + IDS_PER_STATEMENT));
        switch (action) {
          case "read":
            await db.update(messages).set({ isRead: true }).where(chunk);
            break;
          case "unread":
            await db.update(messages).set({ isRead: false }).where(chunk);
            break;
          case "star":
            await db.update(messages).set({ isStarred: true }).where(chunk);
            break;
          case "unstar":
            await db.update(messages).set({ isStarred: false }).where(chunk);
            break;
          case "archive":
            // 未认领的邮件不能归档；已经归档的、在回收站里的不用再写一遍
            await db
              .update(messages)
              .set({ archivedAt: new Date() })
              .where(and(chunk, isNull(messages.deletedAt), isNull(messages.archivedAt), not(unclaimedMail(db))));
            break;
          case "unarchive":
            await db
              .update(messages)
              .set({ archivedAt: null })
              .where(and(chunk, isNotNull(messages.archivedAt)));
            break;
          case "snooze":
            // 未认领的、回收站里的邮件不能设提醒；已经有提醒的直接改成新时间
            await db
              .update(messages)
              .set({ snoozedUntil: snoozeAt })
              .where(and(chunk, isNull(messages.deletedAt), not(unclaimedMail(db))));
            break;
          case "unsnooze":
            await db
              .update(messages)
              .set({ snoozedUntil: null })
              .where(and(chunk, isNotNull(messages.snoozedUntil)));
            break;
          case "trash":
            // 删掉的邮件不再提醒：恢复后回到原来的位置，不会自己再冒出来
            await db
              .update(messages)
              .set({ deletedAt: new Date(), snoozedUntil: null })
              .where(and(chunk, isNull(messages.deletedAt)));
            break;
          case "restore":
            await db.update(messages).set({ deletedAt: null }).where(chunk);
            break;
          case "delete":
            // 彻底删除只对回收站里的邮件生效，防止误删还在收件箱的
            await db.delete(messages).where(and(chunk, isNotNull(messages.deletedAt)));
            break;
        }
      }
      if (action === "delete") sweepAfterDelete(c, db);
      return c.json({ ok: true });
    },
  )

  .post("/empty-trash", async (c) => {
    await c.var.db.delete(messages).where(isNotNull(messages.deletedAt));
    sweepAfterDelete(c, c.var.db);
    return c.json({ ok: true });
  });
