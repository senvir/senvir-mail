import { Hono } from "hono";
import { z } from "zod";

import { INBOX_CATEGORY_ID, MEMO_MAX } from "../../shared/rules";
import { categoryExists } from "../categories";
import { getExternalAccount, listExternalAccounts, setExternalMemo } from "../external/accounts";
import { externalHub } from "../external/hub";
import { OUTLOOK_CLIENT_ID } from "../external/outlook/adapter";
import { ExternalError } from "../external/types";
import { type AppEnv, idParam, jsonBody, requireAuth } from "./common";

/** 输码登录的会话编号：ExternalHub 生成的 UUID */
const SESSION_ID = /^[0-9a-f-]{36}$/;

/**
 * 设置页「外部邮箱」：已接入的号列表、输码登录、立即检查、改备注。
 * 这里不碰令牌、也不直接请求微软：都交给 ExternalHub（见 external/hub.ts）。
 */
export const externalRoutes = new Hono<AppEnv>()
  // 这个页签的接口出错时只记一句不带参数的通用错误，返回通用错误：
  // 不记错误对象，数据库错误里可能带着 SQL 参数（账号地址、令牌密文）
  .onError((_err, c) => {
    console.error("external mailbox request failed");
    return c.json({ error: "internal" as const }, 500);
  })
  .use(requireAuth)

  .get("/", async (c) => c.json({ accounts: await listExternalAccounts(c.var.db) }))

  /** 输码登录第一步：向微软要个码，回给页面显示 */
  .post("/device", async (c) => {
    try {
      const started = await externalHub(c.env).deviceStart("outlook", OUTLOOK_CLIENT_ID);
      return c.json(started);
    } catch (cause) {
      if (cause instanceof ExternalError) return c.json({ error: "microsoft_unavailable" as const }, 502);
      throw cause;
    }
  })

  /** 输码登录第二步：页面隔几秒问一次；登录好了就在这一步建好账号（同一个号算重新授权） */
  .post(
    "/device/:id/poll",
    jsonBody(z.object({ categoryId: z.number().int().positive().default(INBOX_CATEGORY_ID) })),
    async (c) => {
      const sessionId = c.req.param("id");
      if (!SESSION_ID.test(sessionId)) return c.json({ error: "not_found" as const }, 404);
      const { categoryId } = c.req.valid("json");
      if (!(await categoryExists(c.var.db, categoryId))) return c.json({ error: "category_not_found" as const }, 404);
      return c.json(await externalHub(c.env).devicePoll(sessionId, categoryId));
    },
  )

  /** 立即检查一个号：收它收件箱和垃圾箱里接入之后的新信 */
  .post("/:id/check", async (c) => {
    const id = idParam(c.req.param("id"));
    if (id === null) return c.json({ error: "not_found" as const }, 404);
    if (!(await getExternalAccount(c.var.db, id))) return c.json({ error: "not_found" as const }, 404);
    return c.json(await externalHub(c.env).check(id));
  })

  /** 行内改备注 */
  .patch("/:id", jsonBody(z.object({ memo: z.string().trim().max(MEMO_MAX) })), async (c) => {
    const id = idParam(c.req.param("id"));
    if (id === null || !(await setExternalMemo(c.var.db, id, c.req.valid("json").memo))) {
      return c.json({ error: "not_found" as const }, 404);
    }
    return c.json({ ok: true });
  });
