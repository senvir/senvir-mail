import { Hono } from "hono";
import { z } from "zod";

import { SETUP_STEPS } from "../../shared/rules";
import { clearTestMail, getSetup, getTestMail, SETUP_DONE, saveSetup } from "../setup";
import { type AppEnv, clearActiveKey, jsonBody, requireAuth } from "./common";

/** 首次引导的进度。第 1 步（设密码）在登录接口那边，设完才进得来这里 */
export const setupRoutes = new Hono<AppEnv>()
  .use(requireAuth)

  /** 走到第几步了、测试邮件收到没有。第 6 步等测试邮件时，页面隔几秒来问一次 */
  .get("/", async (c) => {
    const db = c.var.db;
    const [setup, testMail] = await Promise.all([getSetup(db), getTestMail(db)]);
    return c.json({ ...(setup ?? SETUP_DONE), testMail });
  })

  /** 记下走到第几步（也可以退回前面的步骤），刷新页面后从这里接着走 */
  .patch("/", jsonBody(z.object({ step: z.number().int().min(2).max(SETUP_STEPS) })), async (c) => {
    const db = c.var.db;
    const setup = await getSetup(db);
    if (!setup || setup.done) return c.json({ error: "setup_done" as const }, 409);
    await saveSetup(db, { step: c.req.valid("json").step, done: false });
    return c.json({ ok: true });
  })

  /**
   * 引导走完（或者中途选了"以后再说"）。正在用的 Cloudflare 密钥到此作废：
   * 没勾"记住"的那把只存在于它里面，这样就是用完即弃；勾了的那把以后要用，输一次管理员密码。
   */
  .post("/finish", async (c) => {
    const db = c.var.db;
    await saveSetup(db, SETUP_DONE);
    await clearTestMail(db);
    clearActiveKey(c);
    return c.json({ ok: true });
  });
