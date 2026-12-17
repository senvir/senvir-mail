import { Hono } from "hono";

import { WS_PROTOCOL } from "../../shared/realtime";
import { ADMIN_TAG, hub, TAGS_HEADER } from "../realtime";
import { type AppEnv, currentSession } from "./common";

/**
 * 页面连实时推送的入口。这里只核对"登录了没有"，核对完把连接交给常驻服务（Durable Object）挂着。
 * 登录后的页面听所有地址的新邮件。
 */
export const realtimeRoutes = new Hono<AppEnv>().get("/", async (c) => {
  if (c.req.header("upgrade")?.toLowerCase() !== "websocket") {
    return c.json({ error: "expected_websocket" as const }, 426);
  }
  // WebSocket 不受浏览器同源规则保护，别的网站也能带着 cookie 连过来，所以要自己看来源
  const origin = c.req.header("origin");
  if (!origin || !URL.canParse(origin) || new URL(origin).host !== new URL(c.req.url).host) {
    return c.json({ error: "forbidden" as const }, 403);
  }
  const offered = (c.req.header("sec-websocket-protocol") ?? "").split(",").map((part) => part.trim());
  if (!offered.includes(WS_PROTOCOL)) return c.json({ error: "invalid_input" as const }, 400);
  if (!(await currentSession(c, c.var.db))) return c.json({ error: "unauthorized" as const }, 401);

  // 重新拼一个请求交过去：只带"升级成 WebSocket"和频道，cookie 不往后传
  return hub(c.env).fetch("https://hub/connect", {
    headers: { Upgrade: "websocket", [TAGS_HEADER]: ADMIN_TAG },
  });
});
