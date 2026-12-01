import { and, eq, inArray, isNull, lt, type SQL, sql } from "drizzle-orm";

import {
  CLEANUP_DAYS,
  CLEANUP_DEFAULTS,
  CLEANUP_RULES,
  type CleanupRule,
  type CleanupSwitches,
  TRASH_DAYS,
} from "../shared/rules";
import { type Db, getDb, getSetting, setSetting } from "./db";
import { addresses, messages } from "./db/schema";
import { mailOfKind } from "./routes/messages";
import { sweepRawOrphans } from "./storage";

/**
 * 自动清理：定时把"到期"的邮件彻底删掉（规则和天数见 shared/rules.ts）。
 *
 * 什么不会被自动删：
 * - 加了星标的邮件（已经在回收站里的除外：那是用户自己删的）；
 * - 长期邮箱里没读过的邮件。匿名地址和未认领地址的邮件大多没人点开，"没读过"在那里不算"想留着"，到期照删。
 */

const CLEANUP_KEY = "cleanup";

export async function getCleanup(db: Db): Promise<CleanupSwitches> {
  return { ...CLEANUP_DEFAULTS, ...(await getSetting<Partial<CleanupSwitches>>(db, CLEANUP_KEY, {})) };
}

export async function saveCleanup(db: Db, patch: Partial<CleanupSwitches>): Promise<void> {
  await setSetting(db, CLEANUP_KEY, { ...(await getCleanup(db)), ...patch });
}

/** 回收站里的邮件放满几天后清空（管理员在设置里定的） */
const TRASH_DAYS_KEY = "cleanup.trashDays";

export const getTrashDays = (db: Db): Promise<number> => getSetting(db, TRASH_DAYS_KEY, TRASH_DAYS.fallback);

export const saveTrashDays = (db: Db, days: number): Promise<void> => setSetting(db, TRASH_DAYS_KEY, days);

const DAY_MS = 86_400_000;

/**
 * 每条规则一次最多删这么多封，一小时跑一次。故意定得不大：
 * 免费套餐的数据库每天只能写 10 万行，删一封邮件连同它的索引要算五六行；一下子删太多会把额度用光，新邮件就存不进来了。
 * 积压得多的话分很多次慢慢删完，不影响正常使用。
 */
const BATCH = 100;

/** 跑一轮清理。返回每条规则这次删了几封（没开的规则是 0） */
export async function runCleanup(env: Env, now = Date.now()): Promise<Record<CleanupRule, number>> {
  const db = getDb(env);
  const [on, trashDays] = await Promise.all([getCleanup(db), getTrashDays(db)]);
  const days = { ...CLEANUP_DAYS, trash: trashDays };
  const before = (rule: CleanupRule) => new Date(now - days[rule] * DAY_MS);
  const kept = (rule: CleanupRule, ...more: SQL[]) =>
    and(isNull(messages.deletedAt), lt(messages.receivedAt, before(rule)), eq(messages.isStarred, false), ...more);
  const due: Record<CleanupRule, SQL | undefined> = {
    trash: lt(messages.deletedAt, before("trash")),
    anon: kept("anon", mailOfKind(db, "anon")),
    unclaimed: kept("unclaimed", mailOfKind(db, "unclaimed")),
    longRead: kept("longRead", eq(messages.isRead, true), mailOfKind(db, "long")),
  };

  const removed: Record<CleanupRule, number> = { trash: 0, anon: 0, unclaimed: 0, longRead: 0 };
  for (const rule of CLEANUP_RULES) {
    if (!on[rule]) continue;
    const rows = await db
      .delete(messages)
      .where(inArray(messages.id, db.select({ id: messages.id }).from(messages).where(due[rule]).limit(BATCH)))
      .returning({ id: messages.id });
    removed[rule] = rows.length;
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
