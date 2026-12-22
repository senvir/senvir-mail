import { type Context, Hono } from "hono";
import { z } from "zod";

import { INBOX_CATEGORY_ID, MEMO_MAX } from "../../shared/rules";
import { categoryExists } from "../categories";
import { getExternalAccount, listExternalAccounts, setExternalMemo } from "../external/accounts";
import { externalHub } from "../external/hub";
import { OUTLOOK_CLIENT_ID } from "../external/outlook/adapter";
import { pushSummary } from "../external/push";
import { ExternalError } from "../external/types";
import { type AppEnv, idParam, jsonBody, requireAuth } from "./common";

/** 输码登录的会话编号：ExternalHub 生成的 UUID */
const SESSION_ID = /^[0-9a-f-]{36}$/;

/**
 * 管理员这次是从哪个地址打开站点的：微软的推送通知要打到这里，所以订阅用它。
 * 通过隧道或反向代理访问时，Worker 看到的可能是 http，真正的协议在 x-forwarded-proto 里
 */
export function originOf(requestUrl: string, forwardedProto: string | undefined): string {
  const url = new URL(requestUrl);
  const forwarded = forwardedProto?.split(",")[0]?.trim().toLowerCase();
  const protocol = forwarded === "https" || forwarded === "http" ? forwarded : url.protocol.slice(0, -1);
  return `${protocol}://${url.host}`;
}

const siteOrigin = (c: Context) => originOf(c.req.url, c.req.header("x-forwarded-proto"));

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

  /** "收信方式"：推送是否正常、兜底检查间隔、上一轮检查的结果。顺便把这次的站点地址告诉 ExternalHub（订阅用它） */
  .get("/receiving", async (c) => {
    // 推送状态按 ExternalHub 记着的站点地址算，不按这次请求的地址（同时开着两个网址时，两边看到的是同一个状态）
    const { origin, lastRun } = await externalHub(c.env).receiving(siteOrigin(c));
    return c.json({ push: await pushSummary(c.var.db, origin), lastRun });
  })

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
      return c.json(await externalHub(c.env).devicePoll(sessionId, categoryId, siteOrigin(c)));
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
