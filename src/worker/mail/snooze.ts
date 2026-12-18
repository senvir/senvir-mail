import { and, isNotNull, lte, sql } from "drizzle-orm";

import type { Db } from "../db";
import { messages } from "../db/schema";

/** 设置里"稍后提醒"两个常用时间（早上、晚些时候）的存放位置；值是从零点起的分钟数，默认值在 shared/rules.ts */
export const SNOOZE_MORNING_KEY = "snooze.morning";
export const SNOOZE_EVENING_KEY = "snooze.evening";

/**
 * 把到点的提醒放回去：回到原来的分类，收信时间改成到点的时间（所以排在最上面），变成未读；归档的一并放回分类。
 * 真正的收信时间记进 originalReceivedAt，再次提醒时保留第一次的。
 * 只有这一条语句，谁来调都一样：列表和未读数的请求开头、定时任务里、搜索前——不靠定时任务准点（它每小时才跑一次）。
 * SET 右边读到的都是修改前的值，所以 originalReceivedAt 拿到的是旧的 receivedAt。
 */
export const wakeDue = (db: Db, now = Date.now()) =>
  db
    .update(messages)
    .set({
      originalReceivedAt: sql`coalesce(${messages.originalReceivedAt}, ${messages.receivedAt})`,
      receivedAt: sql`${messages.snoozedUntil}`,
      snoozedUntil: null,
      archivedAt: null,
      isRead: false,
    })
    .where(and(isNotNull(messages.snoozedUntil), lte(messages.snoozedUntil, new Date(now))));
