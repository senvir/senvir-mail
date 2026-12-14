/** 程序的版本号，构建时从 package.json 读进来（见 vite.config.ts），显示在"设置 → 通用" */
declare const __APP_VERSION__: string;
/** 这个程序（Worker）的名字，构建时从 wrangler.jsonc 读进来：用来拼出它在 Cloudflare 后台的链接 */
declare const __WORKER_NAME__: string;
/** 上游仓库（"owner/repo"），构建时从 package.json 的 repository 读进来（见 vite.config.ts）：设置页的文档、路线图、反馈链接指向它 */
declare const __UPSTREAM_REPO__: string;
