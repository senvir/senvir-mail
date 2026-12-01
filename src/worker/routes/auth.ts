import { Hono } from "hono";
import { z } from "zod";

import { PASSWORD_MIN } from "../../shared/rules";
import {
  checkSession,
  clearLoginFailures,
  createSession,
  deleteSession,
  getPasswordRecord,
  LOGIN_WINDOW_MS,
  savePasswordIfUnset,
  takeLoginAttempt,
  throttleKey,
} from "../auth";
import { hub } from "../realtime";
import { type AppEnv, clearSessionCookie, jsonBody, sessionToken, setSessionCookie } from "./common";

/** 上限只是为了不让人拿超长字符串来耗 CPU */
const newPassword = z.string().min(PASSWORD_MIN).max(256);

export const authRoutes = new Hono<AppEnv>()
  /** 页面一打开先问这个：设过密码没有、现在登录着没有 */
  .get("/state", async (c) => {
    const db = c.var.db;
    const record = await getPasswordRecord(db);
    const token = sessionToken(c);
    const session = record && token ? await checkSession(db, token) : null;
    if (token && session?.renewed) setSessionCookie(c, token, session.expiresAt);
    return c.json({ setupDone: record !== null, authed: session !== null });
  })

  /** 第一次打开时设置管理员密码。只在还没有密码时能用，设完直接算登录 */
  .post("/setup", jsonBody(z.object({ password: newPassword })), async (c) => {
    const db = c.var.db;
    if (await getPasswordRecord(db)) return c.json({ error: "already_set_up" as const }, 409);
    const record = await hub(c.env).hashPassword(c.req.valid("json").password);
    // 两个人同时来设密码时，只有先写进去的那个算数
    if (!(await savePasswordIfUnset(db, record))) return c.json({ error: "already_set_up" as const }, 409);
    const session = await createSession(db);
    setSessionCookie(c, session.token, session.expiresAt);
    return c.json({ ok: true });
  })

  .post("/login", jsonBody(z.object({ password: z.string().min(1).max(256) })), async (c) => {
    const db = c.var.db;
    const key = throttleKey(c.req.header("cf-connecting-ip"));
    const record = await getPasswordRecord(db);
    if (!record) return c.json({ error: "not_set_up" as const }, 409);

    // 先领一次机会再核对：被限制期间直接拒绝，不去算哈希
    const attempt = await takeLoginAttempt(db, key);
    if (!attempt.allowed) return c.json({ error: "locked" as const, retryAfter: attempt.retryAfter }, 429);

    if (!(await hub(c.env).verifyPassword(c.req.valid("json").password, record))) {
      if (attempt.remaining === 0) {
        return c.json({ error: "locked" as const, retryAfter: LOGIN_WINDOW_MS / 1000 }, 429);
      }
      return c.json({ error: "wrong_password" as const, remaining: attempt.remaining }, 401);
    }

    await clearLoginFailures(db, key);
    const session = await createSession(db);
    setSessionCookie(c, session.token, session.expiresAt);
    return c.json({ ok: true });
  })

  .post("/logout", async (c) => {
    const token = sessionToken(c);
    if (token) await deleteSession(c.var.db, token);
    clearSessionCookie(c);
    return c.json({ ok: true });
  });
