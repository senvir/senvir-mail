import { Hono } from "hono";

export const app = new Hono<{ Bindings: Env }>().basePath("/api");

const routes = app.get("/health", async (c) => {
  // 读 wrangler 的迁移记录表，确认部署时数据库结构已自动更新
  const { results } = await c.env.DB.prepare("SELECT name FROM d1_migrations ORDER BY id").all<{ name: string }>();
  return c.json({ ok: true, migrations: results.map((r) => r.name) });
});

/** 前端用 hono/client 拿到的接口类型 */
export type AppType = typeof routes;
