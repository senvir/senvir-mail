/**
 * 新版本提醒和站内一键更新。
 *
 * 怎么知道有没有新版本：问上游仓库"最新发布"的页面（github.com/<仓库>/releases/latest），它会跳转到
 * /releases/tag/vX.Y.Z，读这个跳转就够了。不用 api.github.com：它对匿名请求每小时只给 60 次，共用出口的 Worker 们会互相挤占。
 *
 * 怎么更新：管理员在 Cloudflare 里给这个 Worker 建一个"部署钩子"，把网址存进来。点"更新"时：
 *   1. 先把"要升到哪个版本"（update.target）写进数据库；
 *   2. 再请求钩子网址，Cloudflare 就按仓库当前的代码重新构建一次；
 *   3. 构建脚本（scripts/deploy.mjs）一开头读到 update.target 比仓库里的版本新，就改去拉那个版本的代码来构建、部署。
 * 所以用户的仓库不用动，也不用碰 git 和命令行。
 *
 * update.target 升级成功后也留着：之后任何一次构建（比如用户自己往仓库推了代码）都不会把站点退回旧版本。
 * 只有"移除钩子"和"取消这次更新"会改它。
 *
 * 不做的事：定时自动升级（升不升由管理员点）；让 Worker 持有能改用户仓库的令牌（钩子只能"重新构建一次"）。
 */

import { UPDATE_CHECK_INTERVAL_MS, UPDATE_TIMEOUT_MS } from "../shared/rules";
import { isNewer, VERSION, versionFromRedirect } from "../shared/version.mjs";
import { type Db, deleteSettings, getSetting, getSettings, setSetting, setSettings, upsertSetting } from "./db";

const LATEST = "update.latest";
const CHECKED_AT = "update.checkedAt";
const HOOK = "update.hook";
/** 这个键名和里面的内容（JSON 字符串形式的版本号）写在 scripts/deploy.mjs 里，改了老站点就升不上来了 */
const TARGET = "update.target";
const REQUESTED_AT = "update.requestedAt";

/** 判断更新状态要看的几项设置，一次读出来 */
const KEYS = [LATEST, CHECKED_AT, HOOK, TARGET, REQUESTED_AT];

/** 问上游、请求钩子，各最多等这么久 */
const FETCH_TIMEOUT_MS = 10_000;

export interface UpdateInfo {
  /** 正在运行的版本 */
  current: string;
  /** 上游最新发布的版本；一次都没问成功过是 null */
  latest: string | null;
  /** 最新版本是不是比正在运行的新 */
  newer: boolean;
  /** 上一次问成功是什么时候（毫秒时间戳） */
  checkedAt: number | null;
  /** 存了部署钩子的话，网址的最后 6 个字，页面上用来认"是哪一个"。整个网址不回给页面 */
  hookTail: string | null;
  /**
   * - idle：没有在更新；
   * - updating：点过"更新"，还在等新版本上线；
   * - stalled：等了 UPDATE_TIMEOUT_MS 还没升上去（构建失败了、排队太久，或者在 Cloudflare 里回滚过）。
   */
  status: "idle" | "updating" | "stalled";
  /** 要升到的版本；status 不是 idle 时才有 */
  target: string | null;
  /** 点"更新"的时间；status 不是 idle 时才有 */
  requestedAt: number | null;
  /** 上游仓库，"owner/repo" */
  upstream: string;
  /** 用户自己的仓库地址；构建时没读到就是空串 */
  repoUrl: string;
}

const asVersion = (value: unknown) => (typeof value === "string" && VERSION.test(value) ? value : null);
const asTime = (value: unknown) => (typeof value === "number" ? value : null);

/** 把读出来的设置（KEYS 那几项）翻成页面要的样子 */
function toUpdateInfo(stored: Map<string, unknown>, now: number): UpdateInfo {
  const latest = asVersion(stored.get(LATEST));
  const target = asVersion(stored.get(TARGET));
  const requestedAt = asTime(stored.get(REQUESTED_AT));
  const hook = stored.get(HOOK);
  const pending = target !== null && requestedAt !== null && isNewer(target, __APP_VERSION__);
  const status = !pending ? "idle" : now - requestedAt < UPDATE_TIMEOUT_MS ? "updating" : "stalled";
  return {
    current: __APP_VERSION__,
    latest,
    newer: latest !== null && isNewer(latest, __APP_VERSION__),
    checkedAt: asTime(stored.get(CHECKED_AT)),
    hookTail: typeof hook === "string" ? hook.slice(-6) : null,
    status,
    target: pending ? target : null,
    requestedAt: pending ? requestedAt : null,
    upstream: __UPSTREAM_REPO__,
    repoUrl: __REPO_URL__,
  };
}

export async function getUpdateInfo(db: Db): Promise<UpdateInfo> {
  return toUpdateInfo(await getSettings(db, KEYS), Date.now());
}

/** 问上游现在最新发布的是哪一版。拿不到（没网、被限流、仓库里还没发过版）就抛错 */
async function fetchLatest(): Promise<string> {
  const res = await fetch(`https://github.com/${__UPSTREAM_REPO__}/releases/latest`, {
    redirect: "manual",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  await res.body?.cancel();
  const latest = versionFromRedirect(res.headers.get("location"));
  if (!latest) throw new Error(`no release found (HTTP ${res.status})`);
  return latest;
}

/** 现在就问一次上游，问成功了记下来；失败时什么都不改，抛错 */
export async function checkForUpdate(db: Db, now = Date.now()): Promise<void> {
  const latest = await fetchLatest();
  await setSettings(db, [
    [LATEST, latest],
    [CHECKED_AT, now],
  ]);
}

/** 定时任务用：距上次问成功不到一天就不问。失败了不记，下一轮（一小时后）接着问 */
export async function checkForUpdateIfDue(db: Db, now = Date.now()): Promise<void> {
  const checkedAt = asTime(await getSetting<unknown>(db, CHECKED_AT, null));
  if (checkedAt !== null && now - checkedAt < UPDATE_CHECK_INTERVAL_MS) return;
  await checkForUpdate(db, now);
}

export function saveHook(db: Db, url: string): Promise<void> {
  return setSetting(db, HOOK, url);
}

/**
 * 不再用站内更新：钩子和"要升到哪个版本"一起清掉，之后的构建回到按仓库里的代码来。
 * 正在更新时不让：构建可能已经排上队了，这时清掉目标版本等于偷偷取消，而取消只在"没成功"之后才允许。
 */
export async function removeHook(db: Db): Promise<"ok" | "in_progress"> {
  if ((await getUpdateInfo(db)).status === "updating") return "in_progress";
  await deleteSettings(db, [HOOK, TARGET, REQUESTED_AT]);
  return "ok";
}

export type StartResult = "ok" | "no_hook" | "no_update" | "in_progress" | "hook_failed";

/** 点了"更新"：记下要升到哪一版，再叫 Cloudflare 重新构建一次 */
export async function startUpdate(db: Db): Promise<StartResult> {
  const now = Date.now();
  const stored = await getSettings(db, KEYS);
  const info = toUpdateInfo(stored, now);
  const hook = stored.get(HOOK);
  if (typeof hook !== "string" || !hook) return "no_hook";
  if (info.latest === null || !info.newer) return "no_update";
  if (info.status === "updating") return "in_progress";

  // 先写再请求：构建一开始就会来读 update.target，晚写了它就读不到
  // shortcut: 读和写不是一步完成的；两个人同时点，最坏是其中一次没生效，再点一次就行。要严格防，就改成带条件的写入
  await setSettings(db, [
    [TARGET, info.latest],
    [REQUESTED_AT, now],
  ]);
  try {
    const res = await fetch(hook, { method: "POST", signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    await res.body?.cancel();
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return "ok";
  } catch (cause) {
    // 钩子网址等于一把钥匙（拿到的人能随意触发构建），日志里只留错误名和信息；信息里万一带了网址，也抹掉
    const reason = cause instanceof Error ? `${cause.name}: ${cause.message}` : String(cause);
    console.error("deploy hook failed", reason.replaceAll(hook, "<deploy hook>"));
    // 没叫成构建，就别留着一个"正在更新"的假状态：库里原来有什么就恢复成什么，原来没有才删。
    // 要用库里的原始值，不能用 info 里的：info 在"没在更新"时把目标版本显示成 null，
    // 可库里可能还留着上一次升级成功的目标版本，删掉它，之后的构建就会把站点退回仓库里的旧版本
    const restore = (key: string) =>
      stored.has(key) ? upsertSetting(db, key, stored.get(key)) : deleteSettings(db, [key]);
    await db.batch([restore(TARGET), restore(REQUESTED_AT)]);
    return "hook_failed";
  }
}

export type CancelResult = "ok" | "nothing" | "too_early";

/**
 * 放弃一次没成功的更新。"要升到哪个版本"改回正在运行的这一版：之后任何一次构建都停在这一版，不会再去追那个没升上的版本。
 * 还在等的时候不让取消（构建可能马上就上线了），要等到判定为没成功（stalled）。
 */
export async function cancelUpdate(db: Db): Promise<CancelResult> {
  const { status } = await getUpdateInfo(db);
  if (status === "idle") return "nothing";
  if (status === "updating") return "too_early";
  await db.batch([upsertSetting(db, TARGET, __APP_VERSION__), deleteSettings(db, [REQUESTED_AT])]);
  return "ok";
}
