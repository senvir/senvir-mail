import { eq, lt } from "drizzle-orm";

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

const PASSWORD_KEY = "admin.password";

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

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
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

/** 现在是否被限制登录。被限制时返回还要等多少秒。 */
export async function lockedFor(db: Db, key: string, now = new Date()): Promise<number> {
  const row = await db
    .select({ lockedUntil: loginThrottle.lockedUntil })
    .from(loginThrottle)
    .where(eq(loginThrottle.ip, key))
    .get();
  const until = row?.lockedUntil?.getTime() ?? 0;
  return until > now.getTime() ? Math.ceil((until - now.getTime()) / 1000) : 0;
}

/** 记一次密码输错。返回还能再试几次；用完时进入锁定，返回 0。 */
export async function recordLoginFailure(db: Db, key: string, now = new Date()): Promise<number> {
  const row = await db.select().from(loginThrottle).where(eq(loginThrottle.ip, key)).get();
  const inWindow = row !== undefined && now.getTime() - row.windowStart.getTime() < LOGIN_WINDOW_MS;
  const fails = (inWindow ? row.fails : 0) + 1;
  const locked = fails >= MAX_LOGIN_FAILS;
  const next = {
    // 锁定后计数清零：解锁后重新给满次数
    fails: locked ? 0 : fails,
    windowStart: inWindow ? row.windowStart : now,
    lockedUntil: locked ? new Date(now.getTime() + LOGIN_WINDOW_MS) : null,
  };
  await db
    .insert(loginThrottle)
    .values({ ip: key, ...next })
    .onConflictDoUpdate({ target: loginThrottle.ip, set: next });
  return locked ? 0 : MAX_LOGIN_FAILS - fails;
}

export async function clearLoginFailures(db: Db, key: string): Promise<void> {
  await db.delete(loginThrottle).where(eq(loginThrottle.ip, key));
}
