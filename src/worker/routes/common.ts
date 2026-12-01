import { zValidator } from "@hono/zod-validator";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { createMiddleware } from "hono/factory";
import type { ZodType } from "zod";

import { checkSession, SESSION_COOKIE } from "../auth";
import { type Db, getDb } from "../db";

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
