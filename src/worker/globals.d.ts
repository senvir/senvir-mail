/**
 * 这个 Worker 自己的名字，构建时从 wrangler 配置的 name 读进来（见 vite.config.ts / vitest.config.ts）。
 * 运行时没有办法问出自己叫什么；而"任意前缀都收"的规则要写明交给哪个 Worker，
 * 一键部署时用户又可以改名，所以只能在构建那一刻记下来。
 */
declare const __WORKER_NAME__: string;

/** 正在运行的版本号，构建时从 package.json 读进来（和页面里的 __APP_VERSION__ 是同一个值） */
declare const __APP_VERSION__: string;

/** 上游仓库，"owner/repo"：问"有没有新版本"、拉新版本的代码都找它（见 vite.config.ts） */
declare const __UPSTREAM_REPO__: string;

/** 这份代码是从用户的哪个 GitHub 仓库构建的（形如 https://github.com/owner/repo）；读不到时是空串（见 vite.config.ts） */
declare const __REPO_URL__: string;

/**
 * 可有可无的绑定和变量。它们不写在 wrangler.jsonc 里，`wrangler types` 生成不出来，所以在这里补上。
 */
interface OptionalEnv {
  /**
   * 附件存储（R2 桶），存原始邮件。账号开通了 R2，部署时才会接上（见 scripts/deploy.mjs）；
   * 没接上时程序照常收信、看信，只是附件下载不了。
   */
  MAIL_BUCKET?: R2Bucket;
  /** 数据库容量上限（MB）。不设就按免费套餐的 500 MB 算；付费套餐、或者开发时想看"快满了"的样子，可以改它 */
  DB_LIMIT_MB?: string;
  /** 设成 "1" 时多出几个只给开发和验收用的入口（比如立即跑一次自动清理）。正式部署不要设 */
  DEV_TOOLS?: string;
}

interface Env extends OptionalEnv {}

declare namespace Cloudflare {
  interface Env extends OptionalEnv {}
}
