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
        // 附件存储（R2）不在 wrangler.jsonc 里（它是可选的），测试里单独给一个模拟的
        miniflare: { bindings: { TEST_MIGRATIONS: migrations }, r2Buckets: ["MAIL_BUCKET"] },
      }),
    ],
    // 正式构建时这几个值从 wrangler 配置、package.json、git 里读（见 vite.config.ts）；测试里用固定的假值，
    // 版本号也不跟着 package.json 走，免得每次发版都要改测试
    define: {
      __WORKER_NAME__: JSON.stringify("test-worker"),
      __APP_VERSION__: JSON.stringify("1.2.3"),
      __UPSTREAM_REPO__: JSON.stringify("upstream-owner/upstream-repo"),
      __REPO_URL__: JSON.stringify("https://github.com/my-owner/my-mail"),
      __DEMO__: false,
    },
    test: {
      include: ["src/worker/**/*.test.ts", "src/web/lib/**/*.test.ts"],
      setupFiles: ["./src/worker/test/apply-migrations.ts"],
    },
  };
});
