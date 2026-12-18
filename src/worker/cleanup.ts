import { and, eq, inArray, isNull, lt, type SQL, sql } from "drizzle-orm";

import {
  CLEANUP_DAYS,
  CLEANUP_DEFAULTS,
  CLEANUP_RULES,
  type CleanupRule,
  type CleanupSwitches,
  TRASH_DAYS,
} from "../shared/rules";
import { type Db, getDb, getSetting } from "./db";
import { addresses, categories, messages } from "./db/schema";
import { mailInCategory, unclaimedMail } from "./mail/kind";
import { sweepRawOrphans } from "./storage";

/**
 * 自动清理：定时把"到期"的邮件彻底删掉。
 *
 * - 回收站、未认领地址按设置页里的开关和天数；
 * - 正式邮箱按所属分类的保留天数（分类里设了"不删"就永远不自动删）。
 * 加了星标的邮件都不会被自动删（已经在回收站里的除外：那是用户自己删的）。
 */

export const CLEANUP_KEY = "cleanup";

/** 存着的开关和默认值合起来，只认现在还在的规则。读取的地方都走它，免得默认值在两边各写一份 */
export const cleanupOf = (stored: unknown): CleanupSwitches => {
  const value = (stored ?? {}) as Partial<CleanupSwitches>;
  return Object.fromEntries(
    CLEANUP_RULES.map((rule) => [rule, value[rule] ?? CLEANUP_DEFAULTS[rule]]),
  ) as CleanupSwitches;
};

export async function getCleanup(db: Db): Promise<CleanupSwitches> {
  return cleanupOf(await getSetting(db, CLEANUP_KEY, {}));
}

/** 回收站里的邮件放满几天后清空（管理员在设置里定的） */
export const TRASH_DAYS_KEY = "cleanup.trashDays";

export const getTrashDays = (db: Db): Promise<number> => getSetting(db, TRASH_DAYS_KEY, TRASH_DAYS.fallback);

const DAY_MS = 86_400_000;

/**
 * 每条规则一次最多删这么多封，一小时跑一次。故意定得不大：
 * 免费套餐的数据库每天只能写 10 万行，删一封邮件连同它的索引要算五六行；一下子删太多会把额度用光，新邮件就存不进来了。
 * 积压得多的话分很多次慢慢删完，不影响正常使用。
 */
const BATCH = 100;

/** 跑一轮清理。返回这一轮删了几封（按规则分别数；分类的保留天数合在 retention 里） */
export async function runCleanup(
  env: Env,
  now = Date.now(),
): Promise<Record<CleanupRule, number> & { retention: number }> {
  const db = getDb(env);
  const [on, trashDays, cats] = await Promise.all([
    getCleanup(db),
    getTrashDays(db),
    db.select({ id: categories.id, retentionDays: categories.retentionDays }).from(categories),
  ]);
  const days = { ...CLEANUP_DAYS, trash: trashDays };
  const before = (rule: CleanupRule) => new Date(now - days[rule] * DAY_MS);
  /** 到期的邮件：不在回收站、没在"稍后提醒"里、到了截止时间、没加星标（再加各自的范围条件） */
  const dueMail = (cutoff: Date, ...more: SQL[]) =>
    and(
      isNull(messages.deletedAt),
      isNull(messages.snoozedUntil),
      lt(messages.receivedAt, cutoff),
      eq(messages.isStarred, false),
      ...more,
    );
  const due: Record<CleanupRule, SQL | undefined> = {
    trash: lt(messages.deletedAt, before("trash")),
    unclaimed: dueMail(before("unclaimed"), unclaimedMail(db)),
  };

  const removed: Record<CleanupRule, number> & { retention: number } = { trash: 0, unclaimed: 0, retention: 0 };
  const deleteBatch = (where: SQL | undefined) =>
    db
      .delete(messages)
      .where(inArray(messages.id, db.select({ id: messages.id }).from(messages).where(where).limit(BATCH)))
      .returning({ id: messages.id });
  for (const rule of CLEANUP_RULES) {
    if (!on[rule]) continue;
    removed[rule] = (await deleteBatch(due[rule])).length;
  }

  // 分类的保留天数：每个分类单独定，不跟着设置页的开关走
  for (const category of cats) {
    if (category.retentionDays === null) continue;
    const cutoff = new Date(now - category.retentionDays * DAY_MS);
    removed.retention += (await deleteBatch(dueMail(cutoff, mailInCategory(db, category.id)))).length;
  }

  if (on.unclaimed) {
    // 邮件都删光了的未认领地址也拿掉，不然"未认领"里会留下一堆空地址。
    // 刚建的不动：地址是收信时先建的，邮件紧跟着才入库，别正好卡在这中间把它删了。
    // 表名手写：Drizzle 在单表查询里会省掉表名前缀，子查询里的 "id" 就指错表了
    const empty = and(
      eq(addresses.kind, "unclaimed"),
      lt(addresses.createdAt, new Date(now - DAY_MS)),
      sql`NOT EXISTS (SELECT 1 FROM messages m WHERE m.address_id = addresses.id)`,
    );
    await db
      .delete(addresses)
      .where(inArray(addresses.id, db.select({ id: addresses.id }).from(addresses).where(empty).limit(BATCH)));
  }

  // 删掉的邮件留在附件存储里的原文（也包括平时手动删除后还没来得及清的）
  await sweepRawOrphans(env, db);
  return removed;
}
