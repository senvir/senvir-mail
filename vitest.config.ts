import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

// 后端测试跑在本地的 Workers 运行时（Miniflare）里，绑定按 wrangler.jsonc 来，
// 每次测试前把 drizzle/ 里的迁移应用到本地 D1。
export default defineConfig(async () => {
  const migrations = await readD1Migrations("./drizzle");
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.jsonc" },
        miniflare: { bindings: { TEST_MIGRATIONS: migrations } },
      }),
    ],
    // 正式构建时这个名字从 wrangler 配置里读（见 vite.config.ts）；测试里用一个固定的假名字
    define: { __WORKER_NAME__: JSON.stringify("test-worker") },
    test: {
      include: ["src/worker/**/*.test.ts"],
      setupFiles: ["./src/worker/test/apply-migrations.ts"],
    },
  };
});
