import { inArray } from "drizzle-orm";

import { randomToken } from "../shared/random";
import { FILES_LIMIT_GB, STORAGE_FULL_RATIO, STORAGE_WARN_RATIO, type StorageLevel } from "../shared/rules";
import { type Db, getSetting, IDS_PER_STATEMENT, setSetting } from "./db";
import { rawOrphans } from "./db/schema";

/**
 * 存储：数据库用了多少、快满了没有；原始邮件在附件存储（R2）里的存、取、删。
 *
 * 附件存储是可选的：账号开通了 R2，部署时才会接上（scripts/deploy.mjs）。没接上时 bucketOf() 是 null，
 * 用到它的地方都要能照常往下走。
 */

/** 免费套餐一个数据库最大 500 MB */
const DB_LIMIT_DEFAULT_MB = 500;
const MB = 1024 * 1024;

/**
 * 附件存储给这个程序用多少 GB（管理员在设置里定的，默认是 R2 每月免费的 10 GB）。
 * 超过不会停：Cloudflare 按量收费，原文照常保存，所以这个数只用来显示和提醒。
 */
const FILES_LIMIT_KEY = "storage.filesLimitGb";

export const getFilesLimitGb = (db: Db): Promise<number> => getSetting(db, FILES_LIMIT_KEY, FILES_LIMIT_GB.fallback);

export const saveFilesLimitGb = (db: Db, gb: number): Promise<void> => setSetting(db, FILES_LIMIT_KEY, gb);

export const gbToBytes = (gb: number) => gb * 1024 * MB;

export const bucketOf = (env: Env): R2Bucket | null => env.MAIL_BUCKET ?? null;

/** 给一封新邮件的原文起个存放位置 */
export const newRawKey = () => `raw/${randomToken(12)}`;

function dbLimit(env: Env): number {
  const custom = Number(env.DB_LIMIT_MB);
  return (Number.isFinite(custom) && custom > 0 ? custom : DB_LIMIT_DEFAULT_MB) * MB;
}

export const levelOf = (used: number, limit: number): StorageLevel =>
  used >= limit * STORAGE_FULL_RATIO ? "full" : used >= limit * STORAGE_WARN_RATIO ? "warn" : "ok";

export interface DbUsage {
  used: number;
  limit: number;
  level: StorageLevel;
}

/**
 * 数据库现在用了多少。D1 每次查询的回执里都带着"查完之后数据库有多大"，所以随便查一句就知道了。
 * 这个数会跟着删除降下来（2026-12-01 在真账号上试过：写入 6 MB 后删掉大半，读数从 6.0 MB 降到 1.0 MB），
 * 所以写满之后腾出空间就能恢复收信。
 */
export async function dbUsage(env: Env): Promise<DbUsage> {
  const result = await env.DB.prepare("SELECT 1").run();
  const used = result.meta.size_after ?? 0;
  const limit = dbLimit(env);
  return { used, limit, level: levelOf(used, limit) };
}

/**
 * 把已经没有邮件指着的原文从附件存储里删掉（名单见 raw_orphans 表）。一次最多删 max 个，返回删了几个。
 * 先删文件、删成了再划掉名单：中途断了，下次接着删同一批，文件不会漏删。没接附件存储时什么都不做，名单留着。
 */
export async function sweepRawOrphans(env: Env, db: Db, max = 1000): Promise<number> {
  const bucket = bucketOf(env);
  if (!bucket) return 0;
  const rows = await db.select({ key: rawOrphans.key }).from(rawOrphans).limit(max);
  if (rows.length === 0) return 0;
  const keys = rows.map((row) => row.key);
  // R2 一次最多删 1000 个；删一个本来就不在的文件不算错
  await bucket.delete(keys);
  for (let i = 0; i < keys.length; i += IDS_PER_STATEMENT) {
    await db.delete(rawOrphans).where(inArray(rawOrphans.key, keys.slice(i, i + IDS_PER_STATEMENT)));
  }
  return keys.length;
}
