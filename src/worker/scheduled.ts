import { runCleanup } from "./cleanup";

/** 定时任务入口：每小时跑一轮自动清理（时间表在 wrangler.jsonc 的 triggers 里） */
export async function handleScheduled(
  _controller: ScheduledController,
  env: Env,
  _ctx: ExecutionContext,
): Promise<void> {
  const removed = await runCleanup(env);
  console.log("cleanup", JSON.stringify(removed));
}
