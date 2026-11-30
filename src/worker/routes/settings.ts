import { Hono } from "hono";
import { z } from "zod";

import { getSetting, setSetting } from "../db";
import { type AppEnv, jsonBody, requireAuth } from "./common";

const BLOCK_REMOTE_IMAGES = "reading.blockRemoteImages";

/** 跟着账号走的设置（存在服务端）。语言和深浅色是每台设备自己的，存在浏览器里，不在这儿 */
export const settingsRoutes = new Hono<AppEnv>()
  .use(requireAuth)

  .get("/", async (c) => {
    return c.json({
      /** 屏蔽邮件里的远程图片，默认开 */
      blockRemoteImages: await getSetting(c.var.db, BLOCK_REMOTE_IMAGES, true),
    });
  })

  .patch("/", jsonBody(z.object({ blockRemoteImages: z.boolean() })), async (c) => {
    const { blockRemoteImages } = c.req.valid("json");
    await setSetting(c.var.db, BLOCK_REMOTE_IMAGES, blockRemoteImages);
    return c.json({ blockRemoteImages });
  });
