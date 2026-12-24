import { zValidator } from "@hono/zod-validator";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import { type ZodType, z } from "zod";

import { ADDRESS_BATCH_MAX, INBOX_CATEGORY_ID, PASSWORD_MAX } from "../../shared/rules";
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
import { sweepRawOrphans } from "../storage";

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

/**
 * 这个请求带着的登录状态；没登录、过期了都是 null。
 * 快到期的登录会顺手续上，新的到期时间在这里就发回给浏览器。
 */
export async function currentSession(c: Context, db: Db) {
  const token = sessionToken(c);
  const session = token ? await checkSession(db, token) : null;
  if (token && session?.renewed) setSessionCookie(c, token, session.expiresAt);
  return session;
}

/** 后台接口都要先登录 */
export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  if (!(await currentSession(c, c.var.db))) return c.json({ error: "unauthorized" as const }, 401);
  await next();
});

/**
 * 核对密码、验证码、口令这类东西之前，先来这里"领一次机会"（规则见 auth.ts 的 takeLoginAttempt）。用法：
 *
 *   const attempt = await takeAttempt(c, db);
 *   if (attempt.locked) return attempt.locked;              // 正被限制着，不用核对了
 *   if (!对上了) return attempt.failed("wrong_password");   // 说还能试几次；这要是最后一次，直接说要等多久
 *   await attempt.passed();                                 // 对上了：输错的次数清零
 *
 * 登录、再次确认密码、解开密钥、重置都共用同一份计数。scope 给了就单独计数。
 */
export async function takeAttempt(c: Context, db: Db, scope = "") {
  const key = scope + throttleKey(c.req.header("cf-connecting-ip"));
  const attempt = await takeLoginAttempt(db, key);
  const remaining = attempt.allowed ? attempt.remaining : 0;
  return {
    locked: attempt.allowed ? null : c.json({ error: "locked" as const, retryAfter: attempt.retryAfter }, 429),
    failed: (error: "wrong_password" | "wrong_code" | "wrong_reset_code") =>
      remaining === 0
        ? c.json({ error: "locked" as const, retryAfter: LOGIN_WINDOW_MS / 1000 }, 429)
        : c.json({ error, remaining }, 401),
    passed: () => clearLoginFailures(db, key),
  };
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
  const attempt = await takeAttempt(c, db);
  if (attempt.locked) return attempt.locked;
  if (!(await hub(c.env).verifyPassword(password, record))) return attempt.failed("wrong_password");
  await attempt.passed();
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

/**
 * 删过邮件（或者连带删掉了邮件）之后调一下：把它们留在附件存储里的原文也删掉。
 * 不让这次请求等它；这里没删完、没删成的，定时任务会接着删（名单在 raw_orphans 表里，丢不了）。
 */
export function sweepAfterDelete(c: Context, db: Db) {
  c.executionCtx.waitUntil(
    sweepRawOrphans(c.env as Env, db).catch((cause) => console.error("could not sweep raw messages", cause)),
  );
}

/** 邮箱管理里多选后一次处理的那批地址 id */
export const addressIds = z.array(z.number().int().positive()).min(1).max(ADDRESS_BATCH_MAX);

/** 请求里带的管理员密码（登录、确认身份用） */
export const password = z.string().min(1).max(PASSWORD_MAX);

/** 上移 / 下移（分类、常用搜索排序）的请求体 */
export const moveBody = z.object({ direction: z.enum(["up", "down"]) });

/** 放进哪个分类；不填放收件箱 */
export const categoryIdOrInbox = z.number().int().positive().default(INBOX_CATEGORY_ID);

/** 网址里的数字 id；不是正整数时返回 null */
export function idParam(value: string | undefined): number | null {
  return value && /^[1-9]\d{0,15}$/.test(value) ? Number(value) : null;
}
