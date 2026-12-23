/** 程序的版本号，构建时从 package.json 读进来（见 vite.config.ts），显示在"设置 → 通用" */
declare const __APP_VERSION__: string;
/** 这个程序（Worker）的名字，构建时从 wrangler.jsonc 读进来：用来拼出它在 Cloudflare 后台的链接 */
declare const __WORKER_NAME__: string;
/** 上游仓库（"owner/repo"），构建时从 package.json 的 repository 读进来（见 vite.config.ts）：设置页的文档、路线图、反馈链接指向它 */
declare const __UPSTREAM_REPO__: string;
/** 是不是演示版的打包：演示版是 true，其余都是 false。构建时写死（见 vite.config.ts、demo/vite.config.ts），所以 `__DEMO__ ? … : …` 在正式版里会被整个删掉 */
declare const __DEMO__: boolean;
