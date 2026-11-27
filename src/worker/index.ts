// Worker 入口：网页之外的所有服务端能力都从这里导出。
// - fetch：/api/* 接口（Hono）；页面本身是静态资源，不经过这里
// - email：Cloudflare 邮件路由投递进来的邮件（第三步实现）
// - scheduled：定时清理（第六步实现）
// - RealtimeHub：实时推送用的 Durable Object（第四步实现）
import { app } from "./api";
import { handleEmail } from "./email";
import { handleScheduled } from "./scheduled";

export { RealtimeHub } from "./realtime";

export default {
  fetch: app.fetch,
  email: handleEmail,
  scheduled: handleScheduled,
} satisfies ExportedHandler<Env>;
