import { Hono } from "hono";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";

import { apiKeyRoutes } from "./routes/api-keys";
import { authRoutes } from "./routes/auth";
import { categoryRoutes } from "./routes/categories";
import { cloudflareRoutes } from "./routes/cloudflare";
import { type AppEnv, withDb } from "./routes/common";
import { domainRoutes } from "./routes/domains";
import { externalRoutes } from "./routes/external";
import { forwardTargetRoutes } from "./routes/forward-targets";
import { hookRoutes } from "./routes/hooks";
import { mailboxRoutes } from "./routes/mailboxes";
import { messageRoutes } from "./routes/messages";
import { openRoutes } from "./routes/open";
import { realtimeRoutes } from "./routes/realtime";
import { savedSearchRoutes } from "./routes/saved-searches";
import { searchRoutes } from "./routes/search";
import { settingsRoutes } from "./routes/settings";
import { setupRoutes } from "./routes/setup";
import { storageRoutes } from "./routes/storage";
import { unclaimedRoutes } from "./routes/unclaimed";
import { updateRoutes } from "./routes/update";

export const app = new Hono<AppEnv>().basePath("/api");

app.onError((err, c) => {
  // 中间件主动拒绝的请求（比如 csrf 回的 403）原样交出去，只有意外的错误才算 500
  if (err instanceof HTTPException) return err.getResponse();
  console.error(err);
  return c.json({ error: "internal" as const }, 500);
});

const routes = app
  .use(withDb)
  // 微软的推送通知：不带密钥也不带来源头，靠订阅时的 clientState 核对。要排在 /open 前面，不然会被它的密钥检查拦下
  .route("/open/hooks", hookRoutes)
  // 给脚本用的开放接口：只认请求头里的密钥，浏览器不会自己带上它，下面的跨站保护在这里没用，
  // 反而会挡掉脚本发的、不带来源头的 POST。路由按注册顺序执行，它排在 csrf() 前面、自己回完响应，csrf() 就轮不到它
  .route("/open", openRoutes)
  // 别的网站用表单偷偷往这里提交时挡掉（接口本身只收 JSON，这是第二道保险）
  .use(csrf())
  .get("/health", async (c) => {
    // 读 wrangler 的迁移记录表，确认部署时数据库结构已自动更新
    const { results } = await c.env.DB.prepare("SELECT name FROM d1_migrations ORDER BY id").all<{ name: string }>();
    return c.json({ ok: true, migrations: results.map((r) => r.name) });
  })
  .route("/auth", authRoutes)
  .route("/domains", domainRoutes)
  .route("/categories", categoryRoutes)
  .route("/mailboxes", mailboxRoutes)
  .route("/external", externalRoutes)
  .route("/messages", messageRoutes)
  .route("/search", searchRoutes)
  .route("/saved-searches", savedSearchRoutes)
  .route("/settings", settingsRoutes)
  .route("/storage", storageRoutes)
  .route("/setup", setupRoutes)
  .route("/update", updateRoutes)
  .route("/cloudflare", cloudflareRoutes)
  .route("/forward-targets", forwardTargetRoutes)
  .route("/unclaimed", unclaimedRoutes)
  .route("/realtime", realtimeRoutes)
  .route("/api-keys", apiKeyRoutes);

/** 前端用 hono/client 拿到的接口类型 */
export type AppType = typeof routes;
