import { fileURLToPath } from "node:url";
import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { unstable_readConfig } from "wrangler";

// Worker 在运行时问不出自己叫什么，而自动配置收信时要告诉 Cloudflare"把信交给哪个 Worker"。
// 一键部署时用户可以改名（改的就是 wrangler 配置里的 name），所以在构建这一刻把名字读出来写进代码。
const workerName = unstable_readConfig({ config: "./wrangler.jsonc" }).name;
if (!workerName) throw new Error("wrangler.jsonc 里没有 name");

export default defineConfig({
  plugins: [
    // 必须放在 react() 前面：根据 src/web/routes 生成路由树
    tanstackRouter({
      target: "react",
      autoCodeSplitting: true,
      routesDirectory: "./src/web/routes",
      generatedRouteTree: "./src/web/routeTree.gen.ts",
    }),
    react(),
    tailwindcss(),
    cloudflare(),
  ],
  define: { __WORKER_NAME__: JSON.stringify(workerName) },
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src/web", import.meta.url)) },
  },
});
