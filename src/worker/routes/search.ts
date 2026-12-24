import { and, eq, gt, gte, isNull, lt, type SQL, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";

import { SEARCH_NUMBER_MAX, SEARCH_PLACE, SEARCH_SEGMENT, SEARCH_TEXT_MAX } from "../../shared/rules";
import type { Db } from "../db";
import { messages } from "../db/schema";
import { activeMail, archivedMail, mailInCategory, snoozedMail, unclaimedMail } from "../mail/kind";
import { wakeDue } from "../mail/snooze";
import { type AppEnv, queryParams, requireAuth } from "./common";
import {
  anyContains,
  BEFORE_CURSOR,
  beforeCursor,
  contains,
  getSearchSegment,
  NEWEST_FIRST_SQL,
  narrowScope,
  PAGE_SIZE,
  PROBE_ROWS,
  scopeIds,
  searchNeedle,
  segmentPage,
  textMatchAll,
  viaIds,
  viaIndex,
} from "./messages";

/** 文字条件：去掉首尾空白，不能空，最多 SEARCH_TEXT_MAX 个字 */
const text = z.string().trim().min(1).max(SEARCH_TEXT_MAX);
/** 毫秒时间戳、字节数：非负整数，上限见 SEARCH_NUMBER_MAX */
const count = z.coerce.number().int().min(0).max(SEARCH_NUMBER_MAX);
const flag = z.literal("1");

const searchQuery = z.object({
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

export const searchRoutes = new Hono<AppEnv>().use(requireAuth).get("/", queryParams(searchQuery), async (c) => {
  const db = c.var.db;
  // 到点的提醒先放回收件箱再查，"提醒中"的标记和筛选才是准的；读"一次查多少封"的设置和它不相干，一起发
  const [, segment] = await Promise.all([wakeDue(db), getSearchSegment(db)]);
  return c.json(await searchMessages(db, c.req.valid("query"), segment));
});
