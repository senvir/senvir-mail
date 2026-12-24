import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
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

// "设置 → 通用"里显示的版本号。发版时 release-please 会改 package.json 里的 version
const { version, repository } = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as {
  version: string;
  repository: string;
};

// 上游仓库（"owner/repo"）：问"有没有新版本"、拉新版本的代码都找它，写在 package.json 的 repository 里。
// 测试升级流程时，用环境变量 SENVIR_UPSTREAM_REPO 指到别的仓库（scripts/deploy.mjs 里是同样的写法）
const upstream = process.env.SENVIR_UPSTREAM_REPO || repository.replace(/^github:/, "");
if (!/^[\w.-]+\/[\w.-]+$/.test(upstream)) throw new Error(`上游仓库的写法不对：${upstream}`);

// 这份代码是从用户的哪个 GitHub 仓库构建的，"设置"里靠它给出"去你的仓库升级"的链接。
// 只在 Cloudflare 的构建环境里读（WORKERS_CI）：本地构建时的 origin 是开发者自己的，说明不了什么。
// 站内一键更新时，新版本的代码是拉到临时目录里构建的，那里的 origin 指向上游；
// scripts/deploy.mjs 用 SENVIR_UPGRADE_FROM 把用户仓库的目录传进来，这里改去那个目录读。
// 读不到、或者不是 github.com 上的仓库，就留空，页面上就不放那个链接。
function detectRepoUrl(): string {
  const repoDir = process.env.SENVIR_UPGRADE_FROM;
  let remote = "";
  if (process.env.WORKERS_CI || repoDir) {
    try {
      remote = execFileSync("git", ["-C", repoDir ?? ".", "remote", "get-url", "origin"], { encoding: "utf8" }).trim();
    } catch {
      return "";
    }
  }
  // 地址里可能带着构建用的登录凭据（@ 前面那一段），凭据不能留下来：只取 owner 和 repo 重新拼
  const match = /^https:\/\/(?:[^@/]+@)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(remote);
  return match ? `https://github.com/${match[1]}/${match[2]}` : "";
}

export default defineConfig(({ command, isPreview }) => {
  const dev = command === "serve" && !isPreview;
  // 附件存储（R2）是可选的，不写在 wrangler.jsonc 里，在这里按情况加上：
  // - 部署：scripts/deploy.mjs 确认账号开通了 R2 之后，用 MAIL_BUCKET_NAME 把桶名传进来；
  // - 本地开发：默认带一个模拟的桶（数据在 .wrangler 里）。想看"没接附件存储"的样子，用 MAIL_BUCKET_NAME=off pnpm dev。
  const bucketName = process.env.MAIL_BUCKET_NAME ?? (dev ? `${workerName}-files` : "off");
  return {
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
      cloudflare({
        config: {
          ...(bucketName !== "off" && { r2_buckets: [{ binding: "MAIL_BUCKET", bucket_name: bucketName }] }),
          // 本地开发时打开"立即清理一次"这类只给开发和验收用的入口
          ...(dev && { vars: { DEV_TOOLS: "1" } }),
        },
      }),
    ],
    // 开发时用 cloudflared 这类临时隧道把本机暴露出去测微软推送：放行隧道域名的请求（正式构建和部署不受影响）
    server: { allowedHosts: [".trycloudflare.com"] },
    define: {
      __WORKER_NAME__: JSON.stringify(workerName),
      __APP_VERSION__: JSON.stringify(version),
      __UPSTREAM_REPO__: JSON.stringify(upstream),
      __REPO_URL__: JSON.stringify(detectRepoUrl()),
      // 只有演示版的打包（demo/vite.config.ts）是 true
      __DEMO__: false,
    },
    resolve: {
      alias: { "@": fileURLToPath(new URL("./src/web", import.meta.url)) },
    },
  };
});
