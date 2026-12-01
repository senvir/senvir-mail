import { zValidator } from "@hono/zod-validator";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import type { ZodType } from "zod";

import {
  checkSession,
  clearLoginFailures,
  getPasswordRecord,
  LOGIN_WINDOW_MS,
  SESSION_COOKIE,
  takeLoginAttempt,
  throttleKey,
} from "../auth";
import { type ActiveKey, CF_COOKIE, markSavedKeyInvalid, openActiveKey, sealActiveKey } from "../cfkey";
import { CloudflareError } from "../cloudflare";
import { type Db, getDb } from "../db";
import { hub } from "../realtime";

export type AppEnv = { Bindings: Env; Variables: { db: Db } };

export const withDb = createMiddleware<AppEnv>(async (c, next) => {
  c.set("db", getDb(c.env));
  await next();
});

/** 发一个只有服务端能读的 cookie（登录状态、"输过口令了"都用它） */
export function setHttpOnlyCookie(c: Context, name: string, value: string, expiresAt: Date) {
  setCookie(c, name, value, {
    path: "/",
    httpOnly: true,
    // 本地开发是 http，带 Secure 的 cookie 有的浏览器不收
    secure: new URL(c.req.url).protocol === "https:",
    sameSite: "Lax",
    expires: expiresAt,
  });
}

export function setSessionCookie(c: Context, token: string, expiresAt: Date) {
  setHttpOnlyCookie(c, SESSION_COOKIE, token, expiresAt);
}

export function clearSessionCookie(c: Context) {
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
}

export function sessionToken(c: Context): string | undefined {
  return getCookie(c, SESSION_COOKIE);
}

/** 后台接口都要先登录 */
export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  const token = sessionToken(c);
  const session = token ? await checkSession(c.var.db, token) : null;
  if (!token || !session) return c.json({ error: "unauthorized" as const }, 401);
  if (session.renewed) setSessionCookie(c, token, session.expiresAt);
  await next();
});

/** 一次密码核对没通过时回给页面什么：还有机会就说还剩几次，没有了就说要等多久 */
export function passwordAttemptFailed(
  c: Context,
  attempt: { remaining: number },
  error: "wrong_password" | "wrong_code" | "wrong_reset_code",
) {
  if (attempt.remaining === 0) return c.json({ error: "locked" as const, retryAfter: LOGIN_WINDOW_MS / 1000 }, 429);
  return c.json({ error, remaining: attempt.remaining }, 401);
}

/**
 * 做要紧的事（存取 Cloudflare 密钥、开关两步验证）之前，再核对一次管理员密码。
 * 和登录共用同一套"连续输错就锁 15 分钟"的计数，所以拿到登录状态的人也没法在这里无限次地猜密码。
 * 返回 null 表示密码对；否则返回的就是该直接回给页面的报错。
 */
export async function confirmPassword(c: Context<AppEnv>, password: string) {
  const db = c.var.db;
  const record = await getPasswordRecord(db);
  if (!record) return c.json({ error: "not_set_up" as const }, 409);
  const key = throttleKey(c.req.header("cf-connecting-ip"));
  const attempt = await takeLoginAttempt(db, key);
  if (!attempt.allowed) return c.json({ error: "locked" as const, retryAfter: attempt.retryAfter }, 429);
  if (!(await hub(c.env).verifyPassword(password, record))) {
    return passwordAttemptFailed(c, attempt, "wrong_password");
  }
  await clearLoginFailures(db, key);
  return null;
}

/** 请求里带着的"正在用的 Cloudflare 密钥"（封在 cookie 里的那把）。没有、过期了、换过登录都是 null */
export function activeKey(c: Context<AppEnv>): Promise<ActiveKey | null> {
  return openActiveKey(c.var.db, getCookie(c, CF_COOKIE), sessionToken(c));
}

/** 把一把密钥设成"正在用"，ttl 毫秒后作废 */
export async function setActiveKey(c: Context<AppEnv>, token: string, fromSaved: boolean, ttl: number) {
  const session = sessionToken(c);
  if (!session) return;
  const expiresAt = Date.now() + ttl;
  const value = await sealActiveKey(c.var.db, { token, fromSaved, expiresAt }, session);
  setHttpOnlyCookie(c, CF_COOKIE, value, new Date(expiresAt));
}

export function clearActiveKey(c: Context) {
  deleteCookie(c, CF_COOKIE, { path: "/" });
}

/**
 * Cloudflare 那边报错时回给页面什么。
 * - 密钥本身不能用了：丢掉正在用的这把；它要是来自保存的那把，把保存的标成失效，页面会提示换一把。
 * - 密钥没有这项权限 / 别的错：把 Cloudflare 的原话带回去，方便照着查。
 * 不是 Cloudflare 的错就原样抛出去。
 */
export async function cloudflareFailed(c: Context<AppEnv>, cause: unknown, key: ActiveKey | null) {
  if (!(cause instanceof CloudflareError)) throw cause;
  if (cause.badToken) {
    if (key?.fromSaved) await markSavedKeyInvalid(c.var.db);
    if (key) clearActiveKey(c);
    return c.json({ error: "bad_token" as const }, 400);
  }
  if (cause.forbidden) return c.json({ error: "token_forbidden" as const, detail: cause.detail }, 403);
  return c.json({ error: "cloudflare_failed" as const, detail: cause.detail }, 502);
}

const invalid = (c: Context) => c.json({ error: "invalid_input" as const }, 400);

/** 校验请求体（JSON）。不合格统一回 400 */
export const jsonBody = <T extends ZodType>(schema: T) =>
  zValidator("json", schema, (result, c) => {
    if (!result.success) return invalid(c);
  });

/** 校验网址上的查询参数 */
export const queryParams = <T extends ZodType>(schema: T) =>
  zValidator("query", schema, (result, c) => {
    if (!result.success) return invalid(c);
  });

/** 网址里的数字 id；不是正整数时返回 null */
export function idParam(value: string | undefined): number | null {
  return value && /^[1-9]\d{0,15}$/.test(value) ? Number(value) : null;
}
