// 只在测试里存在的绑定（vitest.config.ts 注入）
declare namespace Cloudflare {
  interface Env {
    TEST_MIGRATIONS: import("cloudflare:test").D1Migration[];
  }
}
