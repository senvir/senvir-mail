import { defineConfig } from "drizzle-kit";

// 只用 drizzle-kit 生成迁移 SQL；执行迁移交给 `wrangler d1 migrations apply`（deploy 脚本里先迁移再部署）
export default defineConfig({
  dialect: "sqlite",
  schema: "./src/worker/db/schema.ts",
  out: "./drizzle",
});
