import { Hono } from "hono";
import { z } from "zod";

import { PASSWORD_MIN, TOTP_CODE } from "../../shared/rules";
import {
  checkSession,
  clearLoginFailures,
  createSession,
  deleteSession,
  getPasswordRecord,
  PASSWORD_KEY,
  savePasswordIfUnset,
  takeLoginAttempt,
  throttleKey,
} from "../auth";
import { getSettings } from "../db";
import type { PasswordRecord } from "../password";
import { hub } from "../realtime";
import { applyReset, matchesReset, pendingReset, RESET_MARK_KEY } from "../reset";
import { beginSetup, SETUP_DONE, SETUP_KEY, type SetupState, saveSetup } from "../setup";
import { checkTotpCode, getTotp, newTotpSecret, removeTotp, saveTotp, TOTP_KEY, type TotpRecord } from "../totp";
import {
  type AppEnv,
  clearActiveKey,
  clearSessionCookie,
  confirmPassword,
  jsonBody,
  passwordAttemptFailed,
  requireAuth,
  sessionToken,
  setSessionCookie,
} from "./common";

/** 上限只是为了不让人拿超长字符串来耗 CPU */
const newPassword = z.string().min(PASSWORD_MIN).max(256);
const password = z.string().min(1).max(256);
const code = z.string().trim().regex(TOTP_CODE);

/** 库里记着的"上次重置用过的那个值"的摘要；没重置过是 null */
const appliedResetMark = (stored: Map<string, unknown>) => (stored.get(RESET_MARK_KEY) as string | undefined) ?? null;

export const authRoutes = new Hono<AppEnv>()
  /**
   * 页面一打开先问这个，决定显示哪个画面：
   * - hasPassword：设过管理员密码没有；authed：现在登录着没有；totp：登录要不要验证码；
   * - onboarding：该显示首次引导的话，是第几步（1 = 全新部署，从设密码开始）；不用显示是 null；
   * - reset：是不是有一次"忘记密码"的重置在等着（见 reset.ts），是的话登录页多出一个重置表单。
   */
  .get("/state", async (c) => {
    const db = c.var.db;
    const stored = await getSettings(db, [PASSWORD_KEY, TOTP_KEY, SETUP_KEY, RESET_MARK_KEY]);
    const record = (stored.get(PASSWORD_KEY) as PasswordRecord | undefined) ?? null;
    const totp = (stored.get(TOTP_KEY) as TotpRecord | undefined) ?? null;
    let setup = (stored.get(SETUP_KEY) as SetupState | undefined) ?? null;

    // 引导功能上线以前就在用的站点：有密码、没有引导记录。记成"已走完"，以后重置密码也不会把它当成全新部署
    if (record && !setup) {
      setup = SETUP_DONE;
      await saveSetup(db, setup);
    }

    const token = sessionToken(c);
    const session = record && token ? await checkSession(db, token) : null;
    if (token && session?.renewed) setSessionCookie(c, token, session.expiresAt);
    const authed = session !== null;
    const onboarding = !setup ? 1 : !setup.done && authed ? setup.step : null;
    const reset = (await pendingReset(c.env, appliedResetMark(stored))) !== null;
    return c.json({ hasPassword: record !== null, authed, totp: totp !== null, onboarding, reset });
  })

  /**
   * 设置管理员密码：全新部署的第一步。只在还没有密码时能用，设完直接算登录。
   * （用数据库命令手动清掉密码之后也是走这里重新设；平常的"忘记密码"走下面的 /reset，不经过"没有密码"这个状态。）
   */
  .post("/setup", jsonBody(z.object({ password: newPassword })), async (c) => {
    const db = c.var.db;
    if (await getPasswordRecord(db)) return c.json({ error: "already_set_up" as const }, 409);
    const record = await hub(c.env).hashPassword(c.req.valid("json").password);
    // 两个人同时来设密码时，只有先写进去的那个算数
    if (!(await savePasswordIfUnset(db, record))) return c.json({ error: "already_set_up" as const }, 409);
    await beginSetup(db);
    const session = await createSession(db);
    setSessionCookie(c, session.token, session.expiresAt);
    return c.json({ ok: true });
  })

  .post("/login", jsonBody(z.object({ password, code: code.optional() })), async (c) => {
    const db = c.var.db;
    const input = c.req.valid("json");
    const key = throttleKey(c.req.header("cf-connecting-ip"));
    const record = await getPasswordRecord(db);
    if (!record) return c.json({ error: "not_set_up" as const }, 409);

    // 先领一次机会再核对：被限制期间直接拒绝，不去算哈希
    const attempt = await takeLoginAttempt(db, key);
    if (!attempt.allowed) return c.json({ error: "locked" as const, retryAfter: attempt.retryAfter }, 429);

    if (!(await hub(c.env).verifyPassword(input.password, record))) {
      return passwordAttemptFailed(c, attempt, "wrong_password" as const);
    }
    // 开了两步验证：密码对了还要验证码也对。验证码错（或没填）同样算一次失败，猜验证码和猜密码一样会被锁
    const totp = await getTotp(db);
    if (totp) {
      const counter = input.code ? checkTotpCode(totp.secret, input.code, totp.lastCounter) : null;
      if (counter === null) return passwordAttemptFailed(c, attempt, "wrong_code" as const);
      await saveTotp(db, { ...totp, lastCounter: counter });
    }

    await clearLoginFailures(db, key);
    const session = await createSession(db);
    setSessionCookie(c, session.token, session.expiresAt);
    return c.json({ ok: true });
  })

  /**
   * 忘记密码 / 丢了两步验证时的重置（办法见 reset.ts）：填对在 Cloudflare 后台设的那串字，就换成新密码并直接登录。
   * 那串字猜错和密码输错共用一套次数限制，免得有人趁重置等着的那一会儿来猜。
   */
  .post("/reset", jsonBody(z.object({ code: z.string().min(1).max(256), password: newPassword })), async (c) => {
    const db = c.var.db;
    const input = c.req.valid("json");
    const mark = await pendingReset(c.env, appliedResetMark(await getSettings(db, [RESET_MARK_KEY])));
    if (!mark) return c.json({ error: "no_reset" as const }, 409);

    const attempt = await takeLoginAttempt(db, throttleKey(c.req.header("cf-connecting-ip")));
    if (!attempt.allowed) return c.json({ error: "locked" as const, retryAfter: attempt.retryAfter }, 429);
    if (!(await matchesReset(mark, input.code))) return passwordAttemptFailed(c, attempt, "wrong_reset_code" as const);

    // 重置会把所有登录状态和输错次数一起清掉，所以这里不用再单独清一次
    await applyReset(db, mark, await hub(c.env).hashPassword(input.password));
    clearActiveKey(c);
    const session = await createSession(db);
    setSessionCookie(c, session.token, session.expiresAt);
    return c.json({ ok: true });
  })

  .post("/logout", async (c) => {
    const token = sessionToken(c);
    if (token) await deleteSession(c.var.db, token);
    clearSessionCookie(c);
    clearActiveKey(c);
    return c.json({ ok: true });
  })

  /**
   * 开启两步验证的第一步：生成一串新密钥给验证器 App 扫。这时还什么都没存——
   * 页面要把这串密钥连同 App 里显示的验证码一起交回来（下面的 enable），证明 App 确实加上了，才真的开启。
   * 不用登录就能调：引导第 1 步要在密码还没设之前把二维码显示出来，而这里只是造一串随机数，什么都不读、不写。
   */
  .post("/totp/start", (c) => c.json(newTotpSecret(new URL(c.req.url).host)))

  .post(
    "/totp/enable",
    requireAuth,
    jsonBody(z.object({ password, secret: z.string().regex(/^[A-Z2-7]{16,64}$/), code })),
    async (c) => {
      const db = c.var.db;
      const input = c.req.valid("json");
      if (await getTotp(db)) return c.json({ error: "totp_already_on" as const }, 409);
      const denied = await confirmPassword(c, input.password);
      if (denied) return denied;
      const counter = checkTotpCode(input.secret, input.code, 0);
      if (counter === null) return c.json({ error: "wrong_code" as const }, 400);
      await saveTotp(db, { secret: input.secret, lastCounter: counter });
      return c.json({ ok: true });
    },
  )

  .post("/totp/disable", requireAuth, jsonBody(z.object({ password })), async (c) => {
    const denied = await confirmPassword(c, c.req.valid("json").password);
    if (denied) return denied;
    await removeTotp(c.var.db);
    return c.json({ ok: true });
  });
