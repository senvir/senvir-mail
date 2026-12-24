import { runCleanup } from "./cleanup";
import { getDb } from "./db";
import { externalHub } from "./external/hub";
import { wakeDue } from "./mail/snooze";
import { checkForUpdateIfDue } from "./update";

/** 定时任务入口：每小时跑一轮自动清理，顺便放回到点的提醒、看看有没有新版本（时间表在 wrangler.jsonc 的 triggers 里） */
export async function handleScheduled(
  _controller: ScheduledController,
  env: Env,
  ctx: ExecutionContext,
): Promise<void> {
  // 问新版本一天才真问一次。和清理各走各的：任何一边出了问题，都不连累另一边
  ctx.waitUntil(checkForUpdateIfDue(getDb(env)).catch((cause) => console.error("update check failed", cause)));
  // 到点的提醒平时在有人打开页面时就放回去了；这里兜底，没人开页面也照样放回去（自动清理会跳过还在"提醒中"的邮件）
  await wakeDue(getDb(env)).catch((cause) => console.error("wake snoozed failed", cause));
  // 外部邮箱的兜底检查靠它自己的闹钟；这里每小时叫一声，闹钟万一断了能接上
  ctx.waitUntil(
    externalHub(env)
      .wake()
      .catch(() => console.error("external wake failed")),
  );
  const removed = await runCleanup(env);
  console.log("cleanup", JSON.stringify(removed));
}
