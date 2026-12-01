import { Hono } from "hono";

import { getAnonConfig, hashKeys, parseKeys } from "../anon";
import { throttleKey } from "../auth";
import { ADMIN_TAG, anonTag, hub, ipTag, TAGS_HEADER, WS_PROTOCOL } from "../realtime";
import { anonAccess } from "./anon";
import type { AppEnv } from "./common";

/** 钥匙借"子协议"这个头带上来（浏览器的 WebSocket 没法自己加别的头），每把钥匙前面加这个前缀 */
const KEY_PREFIX = "k.";

/**
 * 页面连实时推送的入口。这里只核对"你是谁、能听什么"，核对完把连接交给常驻服务（Durable Object）挂着。
 * - 后台页面：凭登录 cookie，听所有地址的新邮件；
 * - 匿名页的访客：要输过口令，再凭设备钥匙，只听自己名下地址的新邮件。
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

  const db = c.var.db;
  const access = await anonAccess(c, db, await getAnonConfig(db));
  let tags: string[];
  if (access === "admin") {
    tags = [ADMIN_TAG];
  } else if (access === "visitor") {
    const keys = parseKeys(
      offered
        .filter((part) => part.startsWith(KEY_PREFIX))
        .map((part) => part.slice(KEY_PREFIX.length))
        .join("."),
    );
    if (keys.length === 0) return c.json({ error: "invalid_input" as const }, 400);
    // 多带一个按来源 IP 的标签：常驻服务靠它限制同一个来源能开几条连接
    tags = [...(await hashKeys(keys)).map(anonTag), ipTag(throttleKey(c.req.header("cf-connecting-ip")))];
  } else {
    return c.json({ error: "unauthorized" as const }, 401);
  }

  // 重新拼一个请求交过去：只带"升级成 WebSocket"和核对出来的频道，cookie、钥匙都不往后传
  return hub(c.env).fetch("https://hub/connect", {
    headers: { Upgrade: "websocket", [TAGS_HEADER]: tags.join(",") },
  });
});
