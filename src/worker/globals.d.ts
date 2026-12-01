/**
 * 这个 Worker 自己的名字，构建时从 wrangler 配置的 name 读进来（见 vite.config.ts / vitest.config.ts）。
 * 运行时没有办法问出自己叫什么；而"任意前缀都收"的规则要写明交给哪个 Worker，
 * 一键部署时用户又可以改名，所以只能在构建那一刻记下来。
 */
declare const __WORKER_NAME__: string;
