import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";

import type { Db } from "../db";
import { addresses, messages } from "../db/schema";

/**
 * 条件："属于未认领地址的邮件"。
 * 列表页和自动清理都用它，所以放在邮件本身这边，不放路由里——自动清理不该反过来依赖网页的接口。
 */
export const unclaimedMail = (db: Db) =>
  inArray(messages.addressId, db.select({ id: addresses.id }).from(addresses).where(eq(addresses.kind, "unclaimed")));

/** 条件："属于某个分类里邮箱的邮件"（按邮箱所属的分类算，不看单封信） */
export const mailInCategory = (db: Db, categoryId: number) =>
  inArray(
    messages.addressId,
    db
      .select({ id: addresses.id })
      .from(addresses)
      .where(and(eq(addresses.kind, "mailbox"), eq(addresses.categoryId, categoryId))),
  );

/** 条件："在归档页里"。又归档又在稍后提醒的，只算提醒中 */
export const archivedMail = and(isNotNull(messages.archivedAt), isNull(messages.snoozedUntil));

/** 条件："在稍后提醒页里" */
export const snoozedMail = isNotNull(messages.snoozedUntil);

/** 条件："还在收信列表里"：没归档，也没在稍后提醒 */
export const activeMail = and(isNull(messages.archivedAt), isNull(messages.snoozedUntil));
