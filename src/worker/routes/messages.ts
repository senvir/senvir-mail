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
import { INBOX_CATEGORY_ID, SEARCH_SEGMENT } from "../../shared/rules";
import { type Db, getSetting, IDS_PER_STATEMENT } from "../db";
import { messages } from "../db/schema";
import { mailInCategory, unclaimedMail } from "../mail/kind";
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

/** 邮件的顺序：最新的在前，收信时间一样的编号大的在前 */
const NEWEST_FIRST = [desc(messages.receivedAt), desc(messages.id)] as const;
/** 同上，手写的子查询（viaIndex）里用 */
export const NEWEST_FIRST_SQL = sql`${messages.receivedAt} DESC, ${messages.id} DESC`;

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

/** 这封信所属地址的类型：正式邮箱还是未认领（列表里点收件地址时决定去哪个页面） */
export const addressKind = sql<
  "mailbox" | "unclaimed"
>`(SELECT a.kind FROM addresses a WHERE a.id = ${messages.addressId})`;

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
  };
}

/** 库里的一整封邮件，加上所属地址的类型（列表行和详情共用） */
type MessageRow = typeof messages.$inferSelect & { addressKind: "mailbox" | "unclaimed" };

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
    nextBefore: rows.length > PAGE_SIZE && last && at ? `${at.getTime()}_${last.id}` : null,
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

// 里面那层不带"收件地址类型"：它要给这一段里的每一封信都去查一次地址表，白白多读一段
const { addressKind: _kind, ...rowColumns } = listColumns;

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
  return db
    .select({
      id: recent.id,
      addressId: recent.addressId,
      addressKind: sql<"mailbox" | "unclaimed">`(SELECT a.kind FROM addresses a WHERE a.id = ${recent.addressId})`,
      toAddr: recent.toAddr,
      fromAddr: recent.fromAddr,
      fromName: recent.fromName,
      subject: recent.subject,
      preview: recent.preview,
      code: recent.code,
      link: recent.link,
      attachments: recent.attachments,
      isRead: recent.isRead,
      isStarred: recent.isStarred,
      receivedAt: recent.receivedAt,
      deletedAt: recent.deletedAt,
      archivedAt: recent.archivedAt,
      snoozedUntil: recent.snoozedUntil,
      originalReceivedAt: recent.originalReceivedAt,
    })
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

const cursorOf = (row: { receivedAt: Date; id: number }) => `${row.receivedAt.getTime()}_${row.id}`;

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
  if (rows.length > limit) {
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return { items: page.map(toListItem), nextBefore: last ? cursorOf(last) : null };
  }
  const [scannedLast, after] = await edgeQuery(db, where, segment);
  return { items: rows.map(toListItem), nextBefore: scannedLast && after ? cursorOf(scannedLast) : null };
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
  filter: z.enum(["all", "unread", "starred"]).default("all"),
  q: z.string().trim().max(100).optional(),
  /** 翻页用：上一页最后一封的"时间_编号" */
  before: z.string().regex(BEFORE_CURSOR).optional(),
});

/**
 * 已归档、稍后提醒这两个列表：强制走各自的部分索引。不指定的话 SQLite 会选"按时间的总索引"，从所有邮件里一封封挑出符合的，
 * 符合的少时一次就扫全表（D1 按扫过的行数计费）。drizzle 的查询构造器写不出 INDEXED BY，
 * 所以先在子查询里按这个索引挑出前 limit 封的编号（顺序和外面一致），外面再按编号取整行。
 * limit 默认是列表多取一封（和 listPage 一致）；分段搜索时传"一段 + 1"。
 */
export const viaIndex = (
  index: "messages_archived_idx" | "messages_snoozed_idx",
  order: SQL,
  cond: SQL | undefined,
  limit = PAGE_SIZE + 1,
) =>
  sql`${messages.id} IN (SELECT id FROM messages INDEXED BY ${sql.raw(index)} WHERE ${cond} ORDER BY ${order} LIMIT ${limit})`;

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

    if (scope === "trash") {
      where.push(isNotNull(messages.deletedAt));
    } else if (scope === "starred") {
      // 星标是状态：除回收站外所有地址都算，包括自定义分类和未认领；归档了的、提醒中的也在，列表里带着标记
      where.push(isNull(messages.deletedAt), eq(messages.isStarred, true));
    } else if (archived || snoozed) {
      // 未认领的邮件不能归档、不能设提醒，所以这里不用再排除它们
      where.push(isNull(messages.deletedAt));
      // 归档了又设了提醒的，只出现在稍后提醒页里
      where.push(
        snoozed ? isNotNull(messages.snoozedUntil) : and(isNotNull(messages.archivedAt), isNull(messages.snoozedUntil)),
      );
      const [, mailbox] = scope.split(":");
      if (mailbox) where.push(eq(messages.addressId, Number(mailbox)));
    } else {
      where.push(isNull(messages.deletedAt), isNull(messages.archivedAt), isNull(messages.snoozedUntil));
      if (scope.startsWith("category:")) {
        where.push(mailInCategory(db, Number(scope.slice("category:".length))));
      } else {
        where.push(eq(messages.addressId, Number(scope)));
      }
    }
    if (filter === "unread") where.push(eq(messages.isRead, false));
    if (filter === "starred" && scope !== "starred") where.push(eq(messages.isStarred, true));
    // shortcut: 稍后提醒页里的搜索不分段（提醒中的邮件不会多），搜索词直接放进条件；提醒攒到上万封时要改成和别的页一样分段
    if (q && snoozed) where.push(textMatch(searchNeedle(q)));
    if (before) where.push(snoozed ? afterDueCursor(before) : beforeCursor(before));

    const cond = and(...where);
    if (snoozed) {
      const order = sql`${messages.snoozedUntil}, ${messages.id}`;
      return c.json(await listPage(db, viaIndex("messages_snoozed_idx", order, cond), true));
    }
    if (q) {
      // 搜索：只往前查一段，没查完的交给"继续往前搜"
      const segment = await getSearchSegment(db);
      const scoped = archived ? viaIndex("messages_archived_idx", NEWEST_FIRST_SQL, cond, segment + 1) : cond;
      return c.json(await segmentPage(db, scoped, textMatch(searchNeedle(q)), PAGE_SIZE, segment));
    }
    if (archived) return c.json(await listPage(db, viaIndex("messages_archived_idx", NEWEST_FIRST_SQL, cond)));
    return c.json(await listPage(db, cond));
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
