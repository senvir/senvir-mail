/** 定时任务入口（第六步实现自动清理；届时在 wrangler.jsonc 里加 Cron 触发器） */
export async function handleScheduled(
  _controller: ScheduledController,
  _env: Env,
  _ctx: ExecutionContext,
): Promise<void> {}
