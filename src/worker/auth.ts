import { eq, lt, sql } from "drizzle-orm";

import { randomToken, sha256Hex } from "./crypto";
import { type Db, getSetting } from "./db";
import { loginThrottle, sessions, settings } from "./db/schema";
import type { PasswordRecord } from "./password";

/** 登录状态的 cookie 名 */
export const SESSION_COOKIE = "sm_session";
/** 登录后保持 30 天 */
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** 离过期不到 29 天（也就是上次续期已过一天）时顺手续期，常用的人不会被踢出去 */
const SESSION_RENEW_BELOW_MS = SESSION_TTL_MS - 24 * 60 * 60 * 1000;

/** 连续输错几次后暂时不让登录 */
export const MAX_LOGIN_FAILS = 5;
/** 计数窗口和锁定时长都是 15 分钟 */
export const LOGIN_WINDOW_MS = 15 * 60 * 1000;

export const PASSWORD_KEY = "admin.password";

export function getPasswordRecord(db: Db): Promise<PasswordRecord | null> {
  return getSetting<PasswordRecord | null>(db, PASSWORD_KEY, null);
}

/** 第一次设置密码。已经有密码时不会覆盖，返回 false。 */
export async function savePasswordIfUnset(db: Db, record: PasswordRecord): Promise<boolean> {
  const inserted = await db
    .insert(settings)
    .values({ key: PASSWORD_KEY, value: JSON.stringify(record) })
    .onConflictDoNothing()
    .returning({ key: settings.key });
  return inserted.length > 0;
}

export interface SessionInfo {
  token: string;
  expiresAt: Date;
}

export async function createSession(db: Db, now = new Date()): Promise<SessionInfo> {
  const token = randomToken();
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
  await db.insert(sessions).values({ tokenHash: await sha256Hex(token), createdAt: now, expiresAt });
  // 顺手清掉过期的会话，免得表越攒越多
  await db.delete(sessions).where(lt(sessions.expiresAt, now));
  return { token, expiresAt };
}

/**
 * 校验登录令牌。有效时返回过期时间；快到期的会自动续到 30 天后（renewed 为 true 时要重发 cookie）。
 */
export async function checkSession(
  db: Db,
  token: string,
  now = new Date(),
): Promise<{ expiresAt: Date; renewed: boolean } | null> {
  const tokenHash = await sha256Hex(token);
  const row = await db
    .select({ expiresAt: sessions.expiresAt })
    .from(sessions)
    .where(eq(sessions.tokenHash, tokenHash))
    .get();
  if (!row || row.expiresAt.getTime() <= now.getTime()) return null;
  if (row.expiresAt.getTime() - now.getTime() >= SESSION_RENEW_BELOW_MS) {
    return { expiresAt: row.expiresAt, renewed: false };
  }
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
  await db.update(sessions).set({ expiresAt }).where(eq(sessions.tokenHash, tokenHash));
  return { expiresAt, renewed: true };
}

export async function deleteSession(db: Db, token: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.tokenHash, await sha256Hex(token)));
}

/**
 * 限流用的"来源"：IPv4 用完整地址；IPv6 取前 64 位，因为一个用户通常拿到的是一整段，换后半段就能绕过。
 */
export function throttleKey(ip: string | undefined): string {
  if (!ip) return "unknown";
  if (!ip.includes(":")) return ip;
  const [head = "", tail = ""] = ip.toLowerCase().split("::");
  const groups = head.split(":").filter(Boolean);
  const tailGroups = tail.split(":").filter(Boolean);
  // 把 "::" 省略掉的 0 补回来，再取前 4 组
  const full = [
    ...groups,
    ...Array<string>(Math.max(0, 8 - groups.length - tailGroups.length)).fill("0"),
    ...tailGroups,
  ];
  return `${full.slice(0, 4).join(":")}::/64`;
}

export type LoginAttempt =
  /** 可以试这一次。remaining：这次要是错了，还能再试几次（0 = 这是最后一次，错了就锁定） */
  | { allowed: true; remaining: number }
  /** 正被限制着，retryAfter 秒后才能再试 */
  | { allowed: false; retryAfter: number };

/**
 * 核对密码（或口令）之前先来这里"领一次机会"；核对通过后调 clearLoginFailures 把记录清掉。
 *
 * 先记数、再核对，而且"加一并读回"是同一条语句：同时发来一大堆猜测，也只有前 5 个能真的去核对。
 * （先核对、错了再记数的话，一起发来的那一批全都能试到。）
 *
 * 表里的 fails 是这一轮已经领走了几次：领到第 5 次时就把锁定时间定好，这一次仍然可以去核对；
 * 锁定期间再来的只会让 fails 超过 5，一律不放行。锁定到期或者一轮（15 分钟）过完，下一次来重新从 1 数。
 */
export async function takeLoginAttempt(db: Db, key: string, now = new Date()): Promise<LoginAttempt> {
  const at = now.getTime();
  const { fails, windowStart, lockedUntil } = loginThrottle;
  const locked = sql`${lockedUntil} > ${at}`;
  // 只在没被锁着的时候才看这个：上一次锁定已经到期，或者这一轮已经过完
  const fresh = sql`(${lockedUntil} IS NOT NULL OR ${windowStart} <= ${at - LOGIN_WINDOW_MS})`;
  const row = await db
    .insert(loginThrottle)
    .values({ ip: key, fails: 1, windowStart: now, lockedUntil: null })
    .onConflictDoUpdate({
      target: loginThrottle.ip,
      set: {
        fails: sql`CASE WHEN ${locked} THEN ${fails} + 1 WHEN ${fresh} THEN 1 ELSE ${fails} + 1 END`,
        windowStart: sql`CASE WHEN ${locked} THEN ${windowStart} WHEN ${fresh} THEN ${at} ELSE ${windowStart} END`,
        lockedUntil: sql`CASE WHEN ${locked} THEN ${lockedUntil} WHEN ${fresh} THEN NULL WHEN ${fails} + 1 >= ${MAX_LOGIN_FAILS} THEN ${at + LOGIN_WINDOW_MS} ELSE NULL END`,
      },
    })
    .returning({ fails, lockedUntil })
    .get();
  if (row.fails <= MAX_LOGIN_FAILS) return { allowed: true, remaining: MAX_LOGIN_FAILS - row.fails };
  return { allowed: false, retryAfter: Math.max(1, Math.ceil(((row.lockedUntil?.getTime() ?? at) - at) / 1000)) };
}

export async function clearLoginFailures(db: Db, key: string): Promise<void> {
  await db.delete(loginThrottle).where(eq(loginThrottle.ip, key));
}
