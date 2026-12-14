import { Hono } from "hono";
import { z } from "zod";

import { DEPLOY_HOOK } from "../../shared/rules";
import { cancelUpdate, checkForUpdate, getUpdateInfo, removeHook, saveHook, startUpdate } from "../update";
import { type AppEnv, jsonBody, requireAuth } from "./common";

/** 新版本提醒和站内一键更新（做法见 update.ts）。每个接口都回最新的状态，页面直接拿去刷新 */
export const updateRoutes = new Hono<AppEnv>()
  .use(requireAuth)

  .get("/", async (c) => c.json(await getUpdateInfo(c.var.db)))

  /** 现在就问一次上游有没有新版本（设置里的"检查更新"） */
  .post("/check", async (c) => {
    try {
      await checkForUpdate(c.var.db);
    } catch (cause) {
      console.error("update check failed", cause);
      return c.json({ error: "check_failed" as const }, 502);
    }
    return c.json(await getUpdateInfo(c.var.db));
  })

  /** 存下 Cloudflare 的部署钩子网址（只认官方格式） */
  .patch("/hook", jsonBody(z.object({ url: z.string().trim().regex(DEPLOY_HOOK) })), async (c) => {
    await saveHook(c.var.db, c.req.valid("json").url);
    return c.json(await getUpdateInfo(c.var.db));
  })

  /** 不再用站内更新：钩子和"要升到哪个版本"一起清掉（正在更新时不让） */
  .delete("/hook", async (c) => {
    if ((await removeHook(c.var.db)) === "in_progress") return c.json({ error: "in_progress" as const }, 409);
    return c.json(await getUpdateInfo(c.var.db));
  })

  /** 更新到最新版本：记下目标版本，再叫 Cloudflare 重新构建 */
  .post("/", async (c) => {
    const result = await startUpdate(c.var.db);
    if (result === "hook_failed") return c.json({ error: result }, 502);
    if (result !== "ok") return c.json({ error: result }, 409);
    return c.json(await getUpdateInfo(c.var.db));
  })

  /** 放弃一次没成功的更新（等够时间、判定没成功之后才允许） */
  .post("/cancel", async (c) => {
    const result = await cancelUpdate(c.var.db);
    if (result !== "ok") return c.json({ error: result }, 409);
    return c.json(await getUpdateInfo(c.var.db));
  });
