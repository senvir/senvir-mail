import { runCleanup } from "./cleanup";
import { getDb } from "./db";
import { checkForUpdateIfDue } from "./update";

/** 定时任务入口：每小时跑一轮自动清理，顺便看看有没有新版本（时间表在 wrangler.jsonc 的 triggers 里） */
export async function handleScheduled(
  _controller: ScheduledController,
  env: Env,
  ctx: ExecutionContext,
): Promise<void> {
  // 问新版本一天才真问一次。和清理各走各的：任何一边出了问题，都不连累另一边
  ctx.waitUntil(checkForUpdateIfDue(getDb(env)).catch((cause) => console.error("update check failed", cause)));
  const removed = await runCleanup(env);
  console.log("cleanup", JSON.stringify(removed));
}
