import { sql } from "drizzle-orm";

import { randomToken } from "../../shared/random";
import { sha256Hex } from "../crypto";
import { type Db, getDb } from "../db";
import { type ExternalProvider, externalAccounts } from "../db/schema";
import { checkedAccount, type ExternalAccountRow, NO_SUBSCRIPTION, patchExternalAccount } from "./accounts";
import type { ExternalStore } from "./core";
import { type ExternalAdapter, ExternalError, type ExternalTokens, type RequestBudget } from "./types";

/**
 * 推送：给每个号向对方订阅"新信到了"的通知，对方一收到信就打到我们的接收地址，几秒内就能收进来。
 * 收不到推送（本机、不是 HTTPS、对方连不上、被 Access 拦了）不影响收信：定时检查照常跑，这里只记下原因。
 */

/** 管理员最近一次打开站点用的地址（取自他的请求），建订阅的接收地址就是它。存在 ExternalHub 自己的存储里 */
export const ORIGIN_KEY = "external.origin";

type PushReason = "local" | "not_https" | "access" | "unreachable" | "failed";

/** 对方的通知打到哪里（在 /api/open/ 下，挂了 Access 的站点沿用开放 API 的放行规则） */
const hookPath = (provider: ExternalProvider) => `/api/open/hooks/${provider}`;

/** 订阅到期前这么久开始续：兜底检查最长隔一天，这样总能赶在到期前续上 */
const RENEW_LEAD_MS = 3 * 86_400_000;
/** 建订阅失败后，同一个地址隔这么久才再试（站点地址变了会马上试） */
const RETRY_MS = 3_600_000;

const PRIVATE_IPV4 = /^(0|10|127)\.|^169\.254\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\./;

/** 这个站点地址对方连得到吗：本机、局域网的连不到；不是 HTTPS 的对方不收。连得到时是 null */
export function originProblem(origin: string): "local" | "not_https" | null {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return "local";
  }
  const host = url.hostname;
  const isLocal =
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.startsWith("[") ||
    !host.includes(".") ||
    PRIVATE_IPV4.test(host);
  if (isLocal) return "local";
  return url.protocol === "https:" ? null : "not_https";
}

/** 对方这一类的错：网络、限流、令牌过期、额度用完，都不是"推送不行"，下次检查再试 */
const isTransient = (cause: ExternalError) =>
  cause.code === "network" ||
  cause.code === "server" ||
  cause.code === "rate_limited" ||
  cause.code === "unauthorized" ||
  cause.code === "budget";

/** 对方说校验没过时，自己请求一次自己的接收地址，看是被 Access 拦了，还是真的连不上 */
async function diagnose(origin: string, provider: ExternalProvider, budget: RequestBudget): Promise<PushReason> {
  if (!budget.take()) return "failed";
  try {
    const res = await fetch(`${origin}${hookPath(provider)}?validationToken=probe`, {
      method: "POST",
      redirect: "manual",
      signal: AbortSignal.timeout(8000),
    });
    if (res.status === 200 && (await res.text()) === "probe") return "failed";
    if ((res.status >= 300 && res.status < 400) || res.status === 401 || res.status === 403) return "access";
    return "unreachable";
  } catch {
    return "unreachable";
  }
}

/**
 * 检查完一个号之后，顺手把它的订阅理顺：
 * - 站点地址是本机或不是 HTTPS：不建，旧的删掉，记下原因；
 * - 没有订阅：建一条；地址变了：删旧的再建；
 * - 快到期（或刚重新授权）：续；微软那边已经没了就重建；
 * - reauthorize：对方说要重新授权，没快到期时用刚换的新令牌 reauthorize，快到期时续一下（续也算重新授权）。
 * 出了任何临时性的错都不往外抛、不改状态，下次检查再来。
 * 返回 false 只有一种情况：订阅在，要做的续订或重新授权没做成（请求额度不够、对方暂时出错），得留着下次再来；
 * 其余（做成了、没有订阅可授权、推送本来就用不了）都是 true。
 */
export async function syncPush(
  store: ExternalStore,
  env: Env,
  account: ExternalAccountRow,
  tokens: ExternalTokens,
  adapter: ExternalAdapter,
  budget: RequestBudget,
  reauthorize: boolean,
  now = Date.now(),
): Promise<boolean> {
  if (!adapter.canPush()) return true;
  const origin = await store.get<string>(ORIGIN_KEY);
  if (!origin) return true;
  const db = getDb(env);
  const patch = (changes: Parameters<typeof patchExternalAccount>[2]) => patchExternalAccount(db, account.id, changes);
  const token = tokens.accessToken;
  let subscriptionId = account.subscriptionId;

  /** 删掉对方那边的旧订阅：尽力而为，删不掉也不挡路（它自己会到期，通知打过来也核对不上，直接丢） */
  const drop = async () => {
    if (!subscriptionId) return;
    if (budget.take()) await adapter.deleteSubscription(token, subscriptionId).catch(() => undefined);
    await patch(NO_SUBSCRIPTION);
    subscriptionId = null;
  };

  const problem = originProblem(origin);
  if (problem) {
    await drop();
    if (account.pushReason !== problem || account.pushOrigin !== origin) {
      await patch({ pushReason: problem, pushOrigin: origin });
    }
    return true;
  }
  if (subscriptionId && account.pushOrigin !== origin) await drop();

  if (subscriptionId) {
    const renew = (account.subscriptionExpiresAt?.getTime() ?? 0) - now < RENEW_LEAD_MS;
    if (!renew && !reauthorize) return true;
    if (!budget.take()) return false;
    try {
      if (renew) await patch({ subscriptionExpiresAt: await adapter.renewSubscription(token, subscriptionId) });
      else await adapter.reauthorizeSubscription(token, subscriptionId);
      return true;
    } catch (cause) {
      if (!(cause instanceof ExternalError)) throw cause;
      if (isTransient(cause)) return false;
      // 对方那边已经没有这条订阅（或者不认了）：丢掉，往下重建
      await patch(NO_SUBSCRIPTION);
      subscriptionId = null;
    }
  }

  // 建过但没成（地址没挂到公网、被 Access 拦了…）：同一个地址隔一阵再试
  if (
    account.pushReason &&
    account.pushOrigin === origin &&
    account.pushTriedAt &&
    now - account.pushTriedAt.getTime() < RETRY_MS
  ) {
    return true;
  }
  if (!budget.take()) return true;
  const clientState = randomToken(24);
  try {
    const created = await adapter.createSubscription(token, {
      url: `${origin}${hookPath(adapter.provider)}`,
      clientState,
    });
    // 只存 clientState 的哈希：原文只在建订阅时发给对方，之后靠它核对通知，数据库被导出也伪造不出通知
    await patch({
      subscriptionId: created.id,
      subscriptionSecret: await sha256Hex(clientState),
      subscriptionExpiresAt: created.expiresAt,
      pushOrigin: origin,
      pushReason: null,
      pushTriedAt: new Date(now),
    });
  } catch (cause) {
    if (!(cause instanceof ExternalError)) throw cause;
    if (isTransient(cause)) return true;
    const reason = await diagnose(origin, adapter.provider, budget);
    await patch({ pushReason: reason, pushOrigin: origin, pushTriedAt: new Date(now) });
  }
  return true;
}

interface PushSummary {
  /** none：还没有号；pending：还没试过；ok：推送正常；fallback：收不到推送，已改用定时检查 */
  state: "none" | "pending" | "ok" | "fallback";
  reason: PushReason | null;
  /** 推送正常的号数、收不到推送的号数 */
  ok: number;
  failed: number;
}

/** 设置页"收信方式"里的推送状态：所有会检查的号合起来看。当前站点地址本身就连不到时，不用等每个号试过 */
export async function pushSummary(db: Db, origin: string | undefined): Promise<PushSummary> {
  const rows = await db
    .select({
      has: sql<number>`${externalAccounts.subscriptionId} IS NOT NULL`,
      reason: externalAccounts.pushReason,
      origin: externalAccounts.pushOrigin,
    })
    .from(externalAccounts)
    .where(checkedAccount);
  if (rows.length === 0) return { state: "none", reason: null, ok: 0, failed: 0 };
  const problem = origin ? originProblem(origin) : null;
  if (problem) return { state: "fallback", reason: problem, ok: 0, failed: rows.length };

  // 地址变了、还没按新地址试过的号不算数
  const reasons = new Map<PushReason, number>();
  let ok = 0;
  for (const row of rows) {
    if (row.origin !== origin) continue;
    if (row.reason) reasons.set(row.reason as PushReason, (reasons.get(row.reason as PushReason) ?? 0) + 1);
    else if (row.has) ok += 1;
  }
  const failed = [...reasons.values()].reduce((sum, n) => sum + n, 0);
  if (failed > 0) {
    const [top] = [...reasons].sort((a, b) => b[1] - a[1]);
    return { state: "fallback", reason: top?.[0] ?? "failed", ok, failed };
  }
  return { state: ok > 0 ? "ok" : "pending", reason: null, ok, failed: 0 };
}
