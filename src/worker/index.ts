// Worker 入口：网页之外的所有服务端能力都从这里导出。
// - fetch：/api/* 接口（Hono）；页面本身是静态资源，不经过这里
// - email：Cloudflare 邮件路由投递进来的邮件
// - scheduled：定时清理
// - RealtimeHub：常驻的 Durable Object，解析邮件、算密码哈希、实时推送
import { app } from "./api";
import { handleEmail } from "./email";
import { handleScheduled } from "./scheduled";

export { ExternalHub } from "./external/hub";
export { RealtimeHub } from "./realtime";

export default {
  fetch: app.fetch,
  email: handleEmail,
  scheduled: handleScheduled,
} satisfies ExportedHandler<Env>;
