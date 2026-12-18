import { and, desc, eq, isNull, lte, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";

import { SEARCH_SEGMENT } from "../../shared/rules";
import { type Db, getSetting } from "../db";
import { messages } from "../db/schema";
import { type AppEnv, queryParams, requireAuth } from "./common";
import { BEFORE_CURSOR, beforeCursor, contains, listColumns, PAGE_SIZE, searchNeedle, toListItem } from "./messages";

/**
 * 一次请求最多往前查多少封邮件（管理员在设置里定的，默认 2000）。数据库按"读了几行"算额度（免费版一天 500 万行），
 * 每封信算一行，所以邮件再多，一次搜索也只读这一段，没查完的交给"继续往前搜"。
 * 最坏一次要读两遍这一段（查一遍，再数一遍后面还有没有）：默认约 4000 行，一天还能搜一千多次。
 */
export const SEARCH_SEGMENT_KEY = "search.segment";

const getSearchSegment = (db: Db): Promise<number> => getSetting(db, SEARCH_SEGMENT_KEY, SEARCH_SEGMENT.fallback);

/** 搜索时正文只看开头这么多字符（和列表头的搜索一致） */
const SEARCH_BODY_CHARS = 20_000;

// 里面那层不带"收件地址类型"：它要给这一段里的每一封信都去查一次地址表，白白多读 SEARCH_SEGMENT 行
const { addressKind: _kind, ...rowColumns } = listColumns;

/** 对得上的条件和列表头的搜索一样：主题、发件人、收件地址、正文开头，任何一处包含搜索词 */
const matches = (needle: string) =>
  sql<number>`(${sql.join(
    [
      contains(messages.subject, needle),
      contains(messages.fromName, needle),
      contains(messages.fromAddr, needle),
      contains(messages.toAddr, needle),
      contains(sql`substr(${messages.textBody}, 1, ${SEARCH_BODY_CHARS})`, needle),
    ],
    sql` OR `,
  )})`;

/**
 * 搜索的范围：除回收站外所有邮件（不分邮箱、分类），翻页时只看 before 之前的。
 * beforeCursor 本身是个"或"，数据库用不上它来定位，会从最新的邮件一封封数到 before 才开始读，翻得越深读得越多；
 * 多写一句"不晚于 before 那一刻"，数据库就直接从那里往前读
 */
function searchable(before: string | undefined) {
  if (!before) return isNull(messages.deletedAt);
  const [time = "0"] = before.split("_");
  return and(isNull(messages.deletedAt), lte(messages.receivedAt, new Date(Number(time))), beforeCursor(before));
}

const newestFirst = [desc(messages.receivedAt), desc(messages.id)] as const;

const cursorOf = (row: { receivedAt: Date; id: number }) => `${row.receivedAt.getTime()}_${row.id}`;

/**
 * 在最近 segment 封里找对得上的，最多取 limit 封。
 * 写成"里面先限定一段、外面再挑"：数据库读满这一段就停，凑够 limit 封也提前停，不会为了找一个词把整个邮箱翻一遍。
 */
export function segmentQuery(db: Db, needle: string, before: string | undefined, limit: number, segment: number) {
  const recent = db
    .select({ ...rowColumns, hit: matches(needle).as("hit") })
    .from(messages)
    .where(searchable(before))
    .orderBy(...newestFirst)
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
export function edgeQuery(db: Db, before: string | undefined, segment: number) {
  return db
    .select({ id: messages.id, receivedAt: messages.receivedAt })
    .from(messages)
    .where(searchable(before))
    .orderBy(...newestFirst)
    .limit(2)
    .offset(segment - 1);
}

/**
 * 搜一段，回这一段里对得上的邮件。nextBefore 是"继续往前搜"该从哪封之前开始；没有了就是 null。
 * 凑够一页（limit 封）时，从这一页最后一封之后接着搜；没凑够，说明这一段整个查完了，从这一段的最后一封之后接着搜。
 */
export async function searchMessages(
  db: Db,
  { q, before, limit }: { q: string; before?: string | undefined; limit: number },
  segment: number = SEARCH_SEGMENT.fallback,
) {
  const rows = await segmentQuery(db, searchNeedle(q), before, limit + 1, segment);
  if (rows.length > limit) {
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return { items: page.map(toListItem), nextBefore: last ? cursorOf(last) : null };
  }
  const [scannedLast, after] = await edgeQuery(db, before, segment);
  return { items: rows.map(toListItem), nextBefore: scannedLast && after ? cursorOf(scannedLast) : null };
}

export const searchRoutes = new Hono<AppEnv>().use(requireAuth).get(
  "/",
  queryParams(
    z.object({
      q: z.string().trim().min(1).max(100),
      /** 继续往前搜：上一次回的 nextBefore */
      before: z.string().regex(BEFORE_CURSOR).optional(),
      /** 最多要几封：⌘K 弹窗只要最近几封，结果页要一整页 */
      limit: z.coerce.number().int().min(1).max(PAGE_SIZE).default(PAGE_SIZE),
    }),
  ),
  async (c) => c.json(await searchMessages(c.var.db, c.req.valid("query"), await getSearchSegment(c.var.db))),
);
