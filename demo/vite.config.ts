import { cpSync, existsSync, readFileSync, renameSync, rmdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/**
 * 演示版的打包：页面（src/web）加浏览器里的后台（src/worker 加 demo/worker 里的替身）一起打进静态文件，
 * 不用 @cloudflare/vite-plugin，也不碰正式版的 vite.config.ts。
 * 构建：pnpm demo:build；本机预览：pnpm demo:preview。产物在 demo/dist。
 */

const root = fileURLToPath(new URL("..", import.meta.url));
const outDir = fileURLToPath(new URL("./dist", import.meta.url));
const { version, repository } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  version: string;
  repository: string;
};

export default defineConfig({
  // 根目录必须是仓库根：Tailwind 只扫描根目录下的文件，页面的样式类都在 src/web 里
  root,
  plugins: [
    // 和 vite.config.ts 里的设置一致（重新生成的路由树不会有任何变化）
    tanstackRouter({
      target: "react",
      autoCodeSplitting: true,
      routesDirectory: "./src/web/routes",
      generatedRouteTree: "./src/web/routeTree.gen.ts",
    }),
    react(),
    tailwindcss(),
    {
      // 入口页面在 demo/ 里，打出来的路径是 demo/index.html；挪到产物的根上，静态托管才能直接用。
      // 放在文件写完之后做，而且找不到就跳过：打包本身失败时，报的还是真正的原因，不会被这里的"找不到文件"盖住
      name: "demo-index-at-root",
      apply: "build",
      writeBundle() {
        const built = `${outDir}/demo/index.html`;
        if (!existsSync(built)) return;
        renameSync(built, `${outDir}/index.html`);
        rmdirSync(`${outDir}/demo`);
      },
    },
    {
      // 加载画面的进度条要知道"后台程序 + WASM 一共多少字节"，写进页面（见 page.ts）：只记 .js 和 .wasm 这两类产物文件的名字和大小
      name: "demo-download-bytes",
      apply: "build",
      transformIndexHtml: {
        order: "post",
        handler: (_html, { bundle }) => [
          {
            tag: "meta",
            attrs: {
              name: "demo-download-bytes",
              content: JSON.stringify(
                Object.fromEntries(
                  Object.values(bundle ?? {}).flatMap((file) =>
                    file.type === "asset" && /\.(js|wasm)$/.test(file.fileName)
                      ? [[file.fileName.split("/").pop(), Buffer.byteLength(file.source)]]
                      : [],
                  ),
                ),
              ),
            },
            injectTo: "head",
          },
        ],
      },
    },
    {
      // demo/static 里的文件原样放进产物根目录：样例邮件里的说明页和图片（sample/，网址不能带哈希，存档里的旧邮件还指着它们），
      // 和静态托管读的 _headers（不让搜索引擎收录；assets/ 下带哈希的文件长期缓存，后台程序的脚本第二次取才直接读缓存）
      name: "demo-sample-files",
      apply: "build",
      writeBundle() {
        cpSync(fileURLToPath(new URL("./static", import.meta.url)), outDir, { recursive: true });
      },
    },
  ],
  define: {
    __WORKER_NAME__: JSON.stringify("senvir-mail-demo"),
    __APP_VERSION__: JSON.stringify(version),
    __UPSTREAM_REPO__: JSON.stringify(repository.replace(/^github:/, "")),
    __REPO_URL__: JSON.stringify(""),
    __DEMO__: true,
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("../src/web", import.meta.url)),
      // src/worker 的两个常驻服务从这里拿 DurableObject 基类
      "cloudflare:workers": fileURLToPath(new URL("./worker/cloudflare-workers.ts", import.meta.url)),
    },
  },
  worker: { format: "es" },
  build: {
    outDir,
    emptyOutDir: true,
    rolldownOptions: { input: fileURLToPath(new URL("./index.html", import.meta.url)) },
  },
  preview: { port: 5186, strictPort: true },
});
