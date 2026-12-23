import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/**
 * 演示版后台的冒烟测试（demo/smoke.test.mjs）用的配置：在 Node 里跑，不进 Workers 运行时。
 * define 和 alias 要和 vite.config.ts 里演示版的打包设置一致，只是版本号这类值用固定的。
 * 跑：vitest run --config demo/vitest.config.ts（pnpm test 里已经带上）。
 */
export default defineConfig({
  root: fileURLToPath(new URL("..", import.meta.url)),
  define: {
    __WORKER_NAME__: JSON.stringify("senvir-mail-demo"),
    __APP_VERSION__: JSON.stringify("1.2.3"),
    __UPSTREAM_REPO__: JSON.stringify("upstream-owner/upstream-repo"),
    __REPO_URL__: JSON.stringify(""),
    __DEMO__: true,
  },
  resolve: {
    alias: { "cloudflare:workers": fileURLToPath(new URL("./worker/cloudflare-workers.ts", import.meta.url)) },
  },
  test: { include: ["demo/smoke.test.mjs"], testTimeout: 30_000, hookTimeout: 30_000 },
});
