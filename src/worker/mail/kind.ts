import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";

import type { Db } from "../db";
import { addresses, messages } from "../db/schema";

/**
 * 条件："属于未认领地址的邮件"。
 * 列表页和自动清理都用它，所以放在邮件本身这边，不放路由里——自动清理不该反过来依赖网页的接口。
 */
export const unclaimedMail = (db: Db) =>
  inArray(messages.addressId, db.select({ id: addresses.id }).from(addresses).where(eq(addresses.kind, "unclaimed")));

/** 条件："属于某个分类里邮箱的邮件"（按邮箱所属的分类算，不看单封信）。正式邮箱和接进来的外部邮箱都算 */
export const mailInCategory = (db: Db, categoryId: number) =>
  inArray(
    messages.addressId,
    db
      .select({ id: addresses.id })
      .from(addresses)
      .where(and(inArray(addresses.kind, ["mailbox", "external"]), eq(addresses.categoryId, categoryId))),
  );

/** 条件："在归档页里"。又归档又在稍后提醒的，只算提醒中 */
export const archivedMail = and(isNotNull(messages.archivedAt), isNull(messages.snoozedUntil));

/** 条件："在稍后提醒页里" */
export const snoozedMail = isNotNull(messages.snoozedUntil);

/** 条件："还在收信列表里"：没归档，也没在稍后提醒 */
export const activeMail = and(isNull(messages.archivedAt), isNull(messages.snoozedUntil));

/**
 * 条件："收信列表里的未读邮件"：没读过，没进回收站，没归档，也没在稍后提醒。t 是查询里 messages 表的名字或别名（代码里写死的）。
 * 手写成字面量，要和只含这类邮件的小索引 messages_unread_active_idx 的定义（db/schema.ts、drizzle/0012_snooze.sql）一模一样：
 * 强制走这个索引的语句（数未读数、取一个范围里的未读邮件编号）里，SQLite 要认出条件和索引一致才肯用；
 * 用 Drizzle 的 eq 会把 0 当参数传，认不出来，多一个、少一个条件也一样，都会报错。改这里就要连索引一起改。
 */
export const unreadActiveMail = (t: string) =>
  sql.raw(`${t}.is_read = 0 AND ${t}.deleted_at IS NULL AND ${t}.archived_at IS NULL AND ${t}.snoozed_until IS NULL`);

/**
 * 一个地址的未读数（放在查 addresses 表的语句里用）。
 * 手写表名和列名：Drizzle 在单表查询里会省掉表名前缀，子查询里的 "id" 就指错表了。
 * 指定用"只含未读邮件"的那个小索引：数未读时只碰未读的那几行，不会把邮箱里的邮件全读一遍
 * （D1 按读了多少行计费）。未读的条件要和索引的定义一模一样，见 unreadActiveMail。
 * 归档的、稍后提醒中的邮件不算未读：这两个条件也写在索引的定义里，所以它们不会被读到。
 */
export const unreadCount = sql<number>`(SELECT count(*) FROM messages m INDEXED BY messages_unread_active_idx WHERE m.address_id = addresses.id AND ${unreadActiveMail("m")})`;

/** 一个地址的邮件数和最近来信时间（不算回收站里的）。同样放在查 addresses 表的语句里用 */
export const mailCount = sql<number>`(SELECT count(*) FROM messages m WHERE m.address_id = addresses.id AND m.deleted_at IS NULL)`;
export const lastMailAt = sql<
  number | null
>`(SELECT max(m.received_at) FROM messages m WHERE m.address_id = addresses.id AND m.deleted_at IS NULL)`;
