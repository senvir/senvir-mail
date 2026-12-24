import { fromBase64, toBase64 } from "../../shared/base64";
import type { ClientProblem } from "../../shared/rules";
import { getDb, idIn } from "../db";
import { type ExternalProvider, type ExternalStatus, messages } from "../db/schema";
import { hub } from "../realtime";
import { bucketOf } from "../storage";
import {
  type ExternalAccountRow,
  findExternalAccountId,
  getExternalAccount,
  NO_PUSH,
  patchExternalAccount,
  saveExternalAccount,
} from "./accounts";
import { adapterFor } from "./adapters";
import { syncPush } from "./push";
import {
  type DevicePollResult,
  type ExternalAdapter,
  ExternalError,
  type ExternalSyncState,
  type ExternalTokens,
  type QueryCounter,
  RequestBudget,
} from "./types";

/**
 * 外部邮箱的公共逻辑：输码登录会话、令牌加密、检查一个号。
 * Durable Object（hub.ts）只负责排队和转发，把它的存储传进来；测试里也能直接拿内存存储调这里。
 */

const TOKEN_KEY = "external.tokenKey";
const SESSION_PREFIX = "external.session.";
/** 复制网址授权的会话（授权网址的 PKCE 校验串和 state）：10 分钟内有效 */
const URL_SESSION_PREFIX = "external.url.";
const URL_SESSION_MS = 10 * 60_000;
/** 某个文件夹的增量位置失效后重新收：从上一次同步的时间再往前留这么久的余量（重复的信有 external_id 唯一索引兜着） */
const RESYNC_MARGIN_MS = 5 * 60_000;
/**
 * "从头查"最多往前翻这么久：一是还没有增量位置的第一次查，二是增量位置失效（410）后重新查，
 * 不把一大堆旧信灌进来，验证码这类信隔一天就没用了。
 * 增量位置还有效的普通检查不受它限制：那是接着上次的位置往后给，隔多久都一封不漏（见 fetchNewMessages）
 */
const CATCH_UP_MAX_MS = 24 * 3_600_000;
/**
 * 增量位置还有效时，收信时间早于"上次同步往前这么久"的信，当作旧信的变动，不收：
 * 旧信在 Outlook 里被标已读、被挪动，也会重新出现在增量里。如果它早就在 SenvirMail 里彻底删掉了（清空回收站、保留天数清掉），
 * 去重查不到它，就会被当成新信收回来。留 1 小时的余量：上次同步之后到的信、同步时正在路上的信，收信时间都比这晚
 */
const OLD_CHANGE_MARGIN_MS = 3_600_000;
/** 访问令牌快到点（还剩这么多毫秒）就先换新的 */
const EXPIRY_SKEW_MS = 60_000;
/**
 * 一次调用（闹钟醒来、一次通知、一次"立即检查"）最多发这么多个对外请求。
 * Workers 免费版是 50 个，留几个余量；D1、DO、R2 的调用另算，不在里面。
 */
export const MAX_OUTBOUND = 45;
/** 一次调用最多查这么多次 D1（免费版是 50 次，和对外请求各算各的），同样留几个余量 */
export const MAX_QUERIES = 45;
/** 检查一个号最坏要用这么多次 D1 查询（读账号、查已收过的信、存结果、理顺订阅、排下次检查）；剩得比这少就不开始 */
export const CHECK_QUERIES = 10;
/** 对方让等多久：下限防止 Retry-After: 0 之类让我们几秒就重试，上限一小时；没说等多久时用默认的 */
const RATE_LIMIT_MIN_MS = 30_000;
const RATE_LIMIT_MAX_MS = 3_600_000;
const RATE_LIMIT_DEFAULT_MS = 120_000;
/** 一条语句里最多查这么多封信有没有收过（编号都放进一个 JSON 参数里） */
const SEEN_CHUNK = 200;

/** Durable Object 存储里用得到的那几样（DurableObjectStorage 满足它；测试里用 Map 假装） */
export interface ExternalStore {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  delete(keys: string | string[]): Promise<unknown>;
  list<T>(options: { prefix: string; limit?: number }): Promise<Map<string, T>>;
}

interface DeviceSession {
  provider: ExternalProvider;
  clientId: string;
  deviceCode: string;
  interval: number;
  expiresAt: number;
}

export interface DeviceStartPublic {
  sessionId: string;
  userCode: string;
  verificationUri: string;
  expiresIn: number;
  interval: number;
  message: string;
}

/** 向微软要码（或要授权网址）没成：编号有问题（界面指向「高级」）或者微软暂时连不上。作为数据返回，不抛出（跨 DO 的异常认不出类型） */
export type StartError = { error: ClientProblem | "microsoft_unavailable" };

export interface UrlStartPublic {
  sessionId: string;
  /** 用户要打开的授权网址 */
  url: string;
  /** 多少秒内要把跳回的网址粘回来 */
  expiresIn: number;
}

export type DevicePollPublic =
  | { status: "pending"; interval: number }
  | { status: "expired" }
  | { status: "error"; code: string }
  /**
   * accountId 是账号表里的编号：重新授权时界面靠它认出登录的是不是要修的那个号；
   * paused：这个号现在还是暂停的（暂停的号重新授权只换令牌，不替用户恢复收信），界面据此提示去点"恢复收信"
   */
  | { status: "done"; address: string; reauthorized: boolean; accountId: number; paused: boolean };

export interface ExternalCheckResult {
  /** 这次收进了几封新信 */
  added: number;
  /** 有几封没收进来（解析或入库失败，已经跳过） */
  failed: number;
  /** 检查完这个号的状态 */
  status: ExternalStatus;
  /** 状态不正常时的原因代码；正常是 null */
  reason: string | null;
  /** 这一轮的请求额度用完了，还有信没收完：马上再来一轮接着收 */
  more: boolean;
  /** 微软说请求太多时，要等多久再查（毫秒）。这种情况不改号的状态，也不算出错 */
  retryAfterMs?: number;
}

interface CheckOptions {
  /** 这一轮的对外请求额度；不给就新开一份 */
  budget?: RequestBudget;
  /** 先强制换一次令牌：手动"立即检查"用，授权被撤销了马上能看出来（不然要等访问令牌过期，约一小时） */
  refresh?: boolean;
  /** 微软通知说要重新授权：强制换新令牌，并把这个号的订阅重新授权 */
  reauthorize?: boolean;
  /** 重新授权真的办完了（或者已经没有订阅要授权了）才调；额度不够、对方暂时出错没办成时不调，调用方得留着这件事 */
  onReauthorized?: () => Promise<unknown>;
  /** 这一轮的 D1 查询额度（env 里的数据库已经按它记数了）；不给就不限 */
  queries?: QueryCounter;
  /** 检查成功时下次什么时候查（参数：还有没有信没收完）：并进存检查结果的那次更新，不用再单独写一次；不给就不排 */
  nextCheckAt?: (more: boolean) => Promise<Date>;
}

/** 同一个号的检查和（重新）授权保存排队一串一串做 */
export type ExternalQueue = <T>(key: string, run: () => Promise<T>) => Promise<T>;

/** 按编号排队的简单队列：同一个 key 上一个还没完，下一个等着；出错了不影响后面的 */
export class SerialQueues {
  private tails = new Map<string, Promise<unknown>>();

  run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(task);
    this.tails.set(key, next);
    const done = () => {
      if (this.tails.get(key) === next) this.tails.delete(key);
    };
    next.then(done, done);
    return next;
  }
}

/** 号的状态变了：告诉开着的页面重新拉红点、页签数字和列表。通知不出去不影响收信，也不往日志里带参数 */
export async function announceExternal(env: Env): Promise<void> {
  try {
    await hub(env).announceExternal();
  } catch {
    console.error("external: could not announce a change");
  }
}

/** 某个号在队列里的名字：检查和新保存都用它 */
export const accountQueueKey = (accountId: number) => `account:${accountId}`;

/** 同一个存储只生成一把钥匙：并发的第一次加密共用同一个 Promise，不会各生成一把 */
const keys = new WeakMap<ExternalStore, Promise<CryptoKey>>();

/** 第一次用时生成一把随机的 AES-GCM 密钥，存在这个服务的存储里，之后一直用它 */
function tokenKey(store: ExternalStore): Promise<CryptoKey> {
  let pending = keys.get(store);
  if (!pending) {
    pending = (async () => {
      let stored = await store.get<string>(TOKEN_KEY);
      if (!stored) {
        const raw = crypto.getRandomValues(new Uint8Array(32));
        stored = toBase64(raw);
        await store.put(TOKEN_KEY, stored);
      }
      return crypto.subtle.importKey("raw", fromBase64(stored), "AES-GCM", false, ["encrypt", "decrypt"]);
    })();
    keys.set(store, pending);
    pending.catch(() => {
      if (keys.get(store) === pending) keys.delete(store);
    });
  }
  return pending;
}

/** 提前把加密钥匙准备好（ExternalHub 在接请求前用 blockConcurrencyWhile 调它） */
export async function ensureTokenKey(store: ExternalStore): Promise<void> {
  await tokenKey(store);
}

/** 加密成一段 base64：前 12 字节是随机 iv，后面是密文 */
async function seal(store: ExternalStore, value: unknown): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    await tokenKey(store),
    new TextEncoder().encode(JSON.stringify(value)),
  );
  const bytes = new Uint8Array(12 + data.byteLength);
  bytes.set(iv);
  bytes.set(new Uint8Array(data), 12);
  return toBase64(bytes);
}

async function open<T>(store: ExternalStore, cipher: string): Promise<T> {
  const bytes = fromBase64(cipher);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: bytes.slice(0, 12) },
    await tokenKey(store),
    bytes.slice(12),
  );
  return JSON.parse(new TextDecoder().decode(plain)) as T;
}

/** 顺手删掉已经过期的登录会话（输码和复制网址两种） */
async function pruneSessions(store: ExternalStore, now = Date.now()): Promise<void> {
  const stale: string[] = [];
  for (const prefix of [SESSION_PREFIX, URL_SESSION_PREFIX]) {
    const sessions = await store.list<{ expiresAt: number }>({ prefix });
    for (const [key, session] of sessions) if (session.expiresAt <= now) stale.push(key);
  }
  if (stale.length > 0) await store.delete(stale);
}

/** 向微软要码（要授权网址）出的错：编号有问题单独说，其余都当微软暂时连不上；不是 ExternalError 的照常往外抛 */
function startFailure(cause: unknown): StartError {
  if (!(cause instanceof ExternalError)) throw cause;
  return { error: cause.code === "client" ? (cause.message as ClientProblem) : "microsoft_unavailable" };
}

/** 取一个登录会话（输码和复制网址都一样）；没有或已经过期（顺手删掉）都是 null */
async function liveSession<T extends { expiresAt: number }>(store: ExternalStore, key: string): Promise<T | null> {
  const session = await store.get<T>(key);
  if (!session) return null;
  if (Date.now() > session.expiresAt) {
    await store.delete(key);
    return null;
  }
  return session;
}

/** 输码登录第一步：向微软要一个码，存下设备码（只在服务端）和过期时间，只把页面要用的部分回出去 */
export async function deviceStart(
  store: ExternalStore,
  provider: ExternalProvider,
  clientId: string,
): Promise<DeviceStartPublic | StartError> {
  await pruneSessions(store);
  let login: Awaited<ReturnType<ExternalAdapter["startDeviceLogin"]>>;
  try {
    login = await adapterFor(provider).startDeviceLogin(clientId);
  } catch (cause) {
    return startFailure(cause);
  }
  const sessionId = crypto.randomUUID();
  const session: DeviceSession = {
    provider,
    clientId,
    deviceCode: login.deviceCode,
    interval: login.interval,
    expiresAt: Date.now() + login.expiresIn * 1000,
  };
  await store.put(SESSION_PREFIX + sessionId, session);
  return {
    sessionId,
    userCode: login.userCode,
    verificationUri: login.verificationUri,
    expiresIn: login.expiresIn,
    interval: login.interval,
    message: login.message,
  };
}

/**
 * 输码登录第二步：页面隔几秒来问一次，每次去微软问一下登录好没有。
 * 还在等（authorization_pending）就原样回 pending；登录好了就加密存下令牌、建好（或更新）账号。
 */
export async function devicePoll(
  store: ExternalStore,
  env: Env,
  sessionId: string,
  categoryId: number,
  queue: ExternalQueue,
): Promise<DevicePollPublic> {
  const key = SESSION_PREFIX + sessionId;
  const session = await liveSession<DeviceSession>(store, key);
  if (!session) return { status: "expired" };
  const adapter = adapterFor(session.provider);
  const result = await adapter.pollDeviceLogin(session.clientId, session.deviceCode, session.interval);
  if (result.status === "pending") {
    if (result.interval !== session.interval) await store.put(key, { ...session, interval: result.interval });
    return result;
  }
  await store.delete(key);
  if (result.status !== "done") return result;
  return completeLogin(store, env, session.provider, session.clientId, result, categoryId, queue);
}

/**
 * 登录好了（输码或复制网址都一样）：加密存下令牌，建号；同一个号（按账号 ID 认，没有再按地址认）就是重新授权。
 * 重新授权要重建推送订阅：用刚拿到的新令牌把旧订阅删掉、清掉订阅记录，下一次检查会建一条新的；
 * 旧订阅删不掉（微软那边早就没了）也不挡路，它自己会到期，通知打过来核对不上就丢掉。
 */
async function completeLogin(
  store: ExternalStore,
  env: Env,
  provider: ExternalProvider,
  clientId: string,
  login: Extract<DevicePollResult, { status: "done" }>,
  categoryId: number,
  queue: ExternalQueue,
  /** 批量导入：这个号第一次（重新授权时是下一次）检查排在几秒之后、再随机错开一段，不一下子去建一大批订阅；也不逐个叫页面刷新 */
  bulk?: { firstCheckMs: number; spreadMs: number },
): Promise<DevicePollPublic> {
  const db = getDb(env);
  const save = async (): Promise<DevicePollPublic> => {
    const tokenCipher = await seal(store, login.tokens);
    const saved = await saveExternalAccount(db, {
      address: login.address,
      accountId: login.accountId,
      clientId,
      tokenCipher,
      categoryId,
      nextCheckAt: bulk ? new Date(Date.now() + bulk.firstCheckMs + Math.random() * bulk.spreadMs) : undefined,
      guardLogin: bulk !== undefined,
    });
    if ("error" in saved) return { status: "error", code: saved.error };
    let paused = false;
    if (saved.reauthorized) {
      const account = await getExternalAccount(db, saved.accountId);
      paused = account?.status === "paused";
      if (account?.subscriptionId) {
        await adapterFor(provider)
          .deleteSubscription(login.tokens.accessToken, account.subscriptionId)
          .catch(() => undefined);
      }
      await patchExternalAccount(db, saved.accountId, NO_PUSH);
    }
    if (!bulk) await announceExternal(env);
    return {
      status: "done",
      address: saved.address,
      reauthorized: saved.reauthorized,
      accountId: saved.accountId,
      paused,
    };
  };
  // 同一个号的保存和检查排同一个队：检查做到一半时重新授权，不会让旧检查最后把新令牌/状态盖掉
  const existingId = await findExternalAccountId(db, { address: login.address, accountId: login.accountId, clientId });
  return queue(existingId === null ? `new:${login.address.toLowerCase()}` : accountQueueKey(existingId), save);
}

interface UrlSession {
  provider: ExternalProvider;
  clientId: string;
  verifier: string;
  state: string;
  expiresAt: number;
}

/** 复制网址授权第一步：生成授权网址，校验串和 state 只存在服务端，页面只拿到网址 */
export async function urlStart(
  store: ExternalStore,
  provider: ExternalProvider,
  clientId: string,
): Promise<UrlStartPublic | StartError> {
  await pruneSessions(store);
  let login: Awaited<ReturnType<ExternalAdapter["startUrlLogin"]>>;
  try {
    login = await adapterFor(provider).startUrlLogin(clientId);
  } catch (cause) {
    return startFailure(cause);
  }
  const sessionId = crypto.randomUUID();
  const session: UrlSession = {
    provider,
    clientId,
    verifier: login.verifier,
    state: login.state,
    expiresAt: Date.now() + URL_SESSION_MS,
  };
  await store.put(URL_SESSION_PREFIX + sessionId, session);
  return { sessionId, url: login.url, expiresIn: URL_SESSION_MS / 1000 };
}

/**
 * 复制网址授权第二步：用户把登录后跳到的整段网址粘回来，取出授权码换令牌，之后和输码登录一样建号。
 * 网址不对（没有授权码、不是这次的）、授权码用过了，会话都留着，到期之前可以重新贴；只有成功才删
 */
export async function urlFinish(
  store: ExternalStore,
  env: Env,
  sessionId: string,
  pasted: string,
  categoryId: number,
  queue: ExternalQueue,
): Promise<DevicePollPublic> {
  const key = URL_SESSION_PREFIX + sessionId;
  const session = await liveSession<UrlSession>(store, key);
  if (!session) return { status: "expired" };
  const result = await adapterFor(session.provider).finishUrlLogin(session.clientId, pasted, session);
  if (result.status !== "done") return result;
  await store.delete(key);
  return completeLogin(store, env, session.provider, session.clientId, result, categoryId, queue);
}

/** 导入的一行：邮箱、行里的应用编号和刷新令牌（密码在页面上就丢了，不会送到这里）、整批选的分类 */
export interface ImportInput {
  address: string;
  clientId: string;
  refreshToken: string;
  categoryId: number;
}

/** 一行没导成的原因（界面按语言翻成白话；应用编号的几种和别处一样指向「高级」） */
type ImportFailure =
  | "invalid_token"
  | "interaction_required"
  | "no_mail_scope"
  | "address_conflict"
  | "login_account"
  | "rate_limited"
  | "unavailable"
  | "rejected"
  | "unknown"
  | ClientProblem;

/**
 * 一行的结果：created 新接入，updated 这个号之前接过、只更新了令牌（分类不变；paused 是它现在还是暂停的）；
 * address 是实际存下的地址。failed 的 retryAfterSec：微软说请求太多时要等几秒
 */
export type ImportResult =
  | { status: "created"; address: string }
  | { status: "updated"; address: string; paused: boolean }
  | { status: "failed"; reason: ImportFailure; retryAfterSec?: number };

/** 导入的号第一次检查（和建订阅）排在 5 秒之后，再在两分钟里随机错开：一批号不会同时去建订阅 */
const IMPORT_FIRST_CHECK_MS = 5_000;
const IMPORT_SPREAD_MS = 120_000;

function importFailure(cause: unknown): ImportFailure {
  if (!(cause instanceof ExternalError)) throw cause;
  switch (cause.code) {
    case "invalid_grant":
      return cause.message === "interaction_required" ? "interaction_required" : "invalid_token";
    case "no_mail_scope":
      return "no_mail_scope";
    case "client":
      return cause.message as ClientProblem;
    case "rate_limited":
      return "rate_limited";
    case "network":
    case "server":
      return "unavailable";
    case "http":
      return "rejected";
    default:
      return "unknown";
  }
}

/**
 * 批量导入的一行：用行里的刷新令牌向微软换一次新令牌来验证，换得动就和输码登录一样建号（已经接过的号只更新令牌）。
 * 页面一行一行慢慢交过来，每行最多一个对外请求加（重新授权时）一个删旧订阅。
 * 导入的令牌一般拿不到 id_token，地址以行里的为准；拿到了就用它的（别名也能认出是同一个号）
 */
export async function importAccount(
  store: ExternalStore,
  env: Env,
  provider: ExternalProvider,
  input: ImportInput,
  queue: ExternalQueue,
): Promise<ImportResult> {
  let login: Awaited<ReturnType<ExternalAdapter["importToken"]>>;
  try {
    login = await adapterFor(provider).importToken(input.clientId, input.refreshToken);
  } catch (cause) {
    const reason = importFailure(cause);
    const wait = cause instanceof ExternalError ? cause.retryAfterMs : undefined;
    return {
      status: "failed",
      reason,
      ...(reason === "rate_limited" && wait !== undefined ? { retryAfterSec: Math.ceil(wait / 1000) } : {}),
    };
  }
  const done = await completeLogin(
    store,
    env,
    provider,
    input.clientId,
    { status: "done", tokens: login.tokens, address: login.address ?? input.address, accountId: login.accountId },
    input.categoryId,
    queue,
    { firstCheckMs: IMPORT_FIRST_CHECK_MS, spreadMs: IMPORT_SPREAD_MS },
  );
  if (done.status === "done") {
    return done.reauthorized
      ? { status: "updated", address: done.address, paused: done.paused }
      : { status: "created", address: done.address };
  }
  const known = done.status === "error" && (done.code === "address_conflict" || done.code === "login_account");
  return { status: "failed", reason: known ? (done.code as ImportFailure) : "unknown" };
}

/** 号已经删掉了：删号前记下的订阅，要用当时的令牌去微软那边删 */
export interface OrphanSubscription {
  provider: ExternalProvider;
  clientId: string;
  tokenCipher: string;
  subscriptionId: string;
}

/**
 * 删掉一个已经不存在的号留在微软那边的订阅。访问令牌还能用就直接用，过期了换一次（号没了，换来的新令牌不用存）。
 * 尽力而为：出什么错都不往外抛——订阅自己会到期，通知打过来也核对不上。调用前要先确认至少还剩 2 个对外请求额度
 */
export async function releaseOrphan(store: ExternalStore, orphan: OrphanSubscription, budget: RequestBudget) {
  try {
    const adapter = adapterFor(orphan.provider);
    let tokens = await open<ExternalTokens>(store, orphan.tokenCipher);
    if (tokens.expiresAt <= Date.now() + EXPIRY_SKEW_MS) {
      if (!budget.take()) return;
      tokens = await adapter.refreshTokens(orphan.clientId, tokens.refreshToken);
    }
    if (!budget.take()) return;
    await adapter.deleteSubscription(tokens.accessToken, orphan.subscriptionId);
  } catch {
    // 不记错误对象：里面可能带着账号地址
    console.error("external: could not delete subscription");
  }
}

/**
 * 删掉微软那边的订阅（暂停、删除时用）：尽力而为，令牌用不了、微软连不上都不挡路——
 * 订阅自己会到期，通知打过来也核对不上（订阅记录已经清了），直接丢掉。额度用完就不去删。
 */
export async function releaseSubscription(
  store: ExternalStore,
  env: Env,
  account: ExternalAccountRow,
  budget: RequestBudget,
): Promise<void> {
  if (!account.subscriptionId) return;
  try {
    const adapter = adapterFor(account.provider);
    const tokens = await accessTokenFor(
      store,
      env,
      account.id,
      account.clientId,
      await open<ExternalTokens>(store, account.tokenCipher),
      adapter,
      false,
      budget,
    );
    if (!budget.take()) return;
    await adapter.deleteSubscription(tokens.accessToken, account.subscriptionId);
  } catch {
    // 不记错误对象：里面可能带着账号地址
    console.error("external: could not delete subscription");
  }
}

/** 令牌还能用就接着用；过期了（或 force）就用刷新令牌换一对新的，马上加密写回 D1 */
async function accessTokenFor(
  store: ExternalStore,
  env: Env,
  accountId: number,
  clientId: string,
  tokens: ExternalTokens,
  adapter: ExternalAdapter,
  force: boolean,
  budget: RequestBudget,
): Promise<ExternalTokens> {
  if (!force && tokens.expiresAt > Date.now() + EXPIRY_SKEW_MS) return tokens;
  if (!budget.take()) throw new ExternalError("budget");
  const refreshed = await adapter.refreshTokens(clientId, tokens.refreshToken);
  await patchExternalAccount(getDb(env), accountId, { tokenCipher: await seal(store, refreshed) });
  return refreshed;
}

/** 某封暂时没收进来的信：存在 DO 存储里，之后每次检查先重试它 */
interface PendingMail {
  id: string;
  /** 对方收到这封信的时间（毫秒时间戳） */
  receivedAt: number;
  from: string;
  junk: boolean;
  /** 已经失败了几次：第一次失败算 1，之后每次重试失败加 1 */
  failures: number;
}

const PENDING_PREFIX = "external.pending.";
/** 第一次失败之后再重试这么多次，还失败就放弃（一共试 MAX_RETRIES + 1 次） */
const MAX_RETRIES = 5;
/** Durable Object 一次最多删 128 个键 */
const STORE_DELETE_MAX = 128;

/** 一个号的待重试信存成一封一个键：攒多了也不会撞上 Durable Object 单个值 128 KiB 的上限 */
const pendingPrefix = (accountId: number) => `${PENDING_PREFIX}${accountId}.`;

export async function deleteKeys(store: ExternalStore, keys: readonly string[]): Promise<void> {
  for (let i = 0; i < keys.length; i += STORE_DELETE_MAX) await store.delete(keys.slice(i, i + STORE_DELETE_MAX));
}

/** 清掉这些号的待重试信（号删除时用） */
export async function clearPending(store: ExternalStore, accountIds: readonly number[]): Promise<void> {
  for (const id of accountIds) await deleteKeys(store, [...(await store.list({ prefix: pendingPrefix(id) })).keys()]);
}

/**
 * 一个号的待重试信：检查开始时读进内存，过程中只改内存，flush 时把改动一次写回存储（一封一个键），
 * 不是每动一封就整份重写。信按收信时间排，重试也按这个顺序
 */
class PendingList {
  private changed = new Set<string>();

  private constructor(
    private store: ExternalStore,
    private prefix: string,
    private mails: Map<string, PendingMail>,
  ) {}

  static async load(store: ExternalStore, accountId: number): Promise<PendingList> {
    const prefix = pendingPrefix(accountId);
    const stored = [...(await store.list<PendingMail>({ prefix })).values()];
    stored.sort((a, b) => a.receivedAt - b.receivedAt || (a.id < b.id ? -1 : 1));
    return new PendingList(store, prefix, new Map(stored.map((mail) => [mail.id, mail])));
  }

  get size(): number {
    return this.mails.size;
  }

  has(id: string): boolean {
    return this.mails.has(id);
  }

  /** 现在列表里的信（一份拷贝，边遍历边改也行） */
  all(): PendingMail[] {
    return [...this.mails.values()];
  }

  set(mail: PendingMail): void {
    this.mails.set(mail.id, mail);
    this.changed.add(mail.id);
  }

  remove(id: string): void {
    if (this.mails.delete(id)) this.changed.add(id);
  }

  async flush(): Promise<void> {
    const changed = [...this.changed];
    this.changed.clear();
    const gone: string[] = [];
    const writes: Promise<void>[] = [];
    for (const id of changed) {
      const mail = this.mails.get(id);
      if (mail) writes.push(this.store.put(`${this.prefix}${id}`, mail));
      else gone.push(`${this.prefix}${id}`);
    }
    await Promise.all(writes);
    await deleteKeys(this.store, gone);
  }
}

/** 这些错说明这一轮检查本身没做成（令牌、网络、限流、对方 5xx、同步位置失效），要交给外层重试，不能当这封信坏了 */
function isTransient(cause: unknown): boolean {
  return (
    cause instanceof ExternalError &&
    (cause.code === "unauthorized" ||
      cause.code === "resync" ||
      cause.code === "network" ||
      cause.code === "rate_limited" ||
      cause.code === "invalid_grant" ||
      cause.code === "server")
  );
}

/** 这些外部编号的信已经收过了吗：一批编号一条语句查完，返回收过的那些 */
async function seenIds(db: ReturnType<typeof getDb>, ids: readonly string[]): Promise<Set<string>> {
  const seen = new Set<string>();
  for (let i = 0; i < ids.length; i += SEEN_CHUNK) {
    const rows = await db
      .select({ id: messages.externalId })
      .from(messages)
      .where(idIn(messages.externalId, ids.slice(i, i + SEEN_CHUNK)));
    for (const row of rows) if (row.id) seen.add(row.id);
  }
  return seen;
}

/**
 * 检查一个号：收它收件箱和垃圾箱里接入之后的新信，收进 SenvirMail，顺手理顺它的推送订阅。
 * 同一个号同时只会有一个检查在跑（排队在 service.ts 里做）；失败时记下状态和原因，不往外抛。
 *
 * 一封信的失败分四种：
 * - 对方 5xx、网络：这一轮不前进（不存新的增量位置），下次检查再试；
 * - 对方说请求太多（429、503）：同上，但不改号的状态、不算出错，等对方说的那么久再查；
 * - 404（信已经被删或移走）：直接放弃；
 * - 其余（解析失败、入库失败、别的 4xx）：记进这个号在 DO 存储里的待重试列表，增量位置照常前进，
 *   之后每次检查先重试；重试满 MAX_RETRIES 次还失败才放弃，算进失败数。
 *
 * 一次调用的对外请求有额度（budget）：用完了，没取的信也记进待重试列表（不算失败），
 * 结果里 more 为 true，由外面马上再排一轮接着收，不会超额。
 */
export async function checkAccount(
  store: ExternalStore,
  env: Env,
  accountId: number,
  options: CheckOptions = {},
): Promise<ExternalCheckResult> {
  const db = getDb(env);
  const budget = options.budget ?? new RequestBudget(MAX_OUTBOUND);
  const account = await getExternalAccount(db, accountId);
  if (!account) return { added: 0, failed: 0, status: "error", reason: "not_found", more: false };
  // 暂停的号不查（用户自己选的）；需要重新授权的号令牌已经不能用，查也是白查。两样都不碰微软、不改状态
  if (account.status === "paused" || account.status === "reauth") {
    return { added: 0, failed: 0, status: account.status, reason: account.statusReason, more: false };
  }
  // 微软说过要等：没到时间，不管是闹钟、推送通知还是手动点的，都不去碰它
  const waitMs = (account.backoffUntil?.getTime() ?? 0) - Date.now();
  if (waitMs > 0) {
    return { added: 0, failed: 0, status: "error", reason: "rate_limited", more: false, retryAfterMs: waitMs };
  }
  // 这一轮的 D1 查询额度不够检查一个号：不开始，状态不动，马上再排一轮
  if (options.queries && options.queries.left < CHECK_QUERIES) {
    return { added: 0, failed: 0, status: account.status, reason: null, more: true };
  }
  const adapter = adapterFor(account.provider);
  let added = 0;
  let failed = 0;
  let more = false;
  let lastMailAt = account.lastMailAt;
  const fail = async (status: ExternalStatus, reason: string): Promise<ExternalCheckResult> => {
    await patchExternalAccount(db, accountId, { status, statusReason: reason });
    // 状态变了（尤其是变成需要重新授权）：让开着的页面马上重新拉红点和列表
    if (account.status !== status) await announceExternal(env);
    return { added, failed, status, reason, more: false };
  };

  const saveLastMail = async () => {
    if (lastMailAt !== account.lastMailAt) await patchExternalAccount(db, accountId, { lastMailAt });
  };
  /** 已经收进来的信的进度先存下（最近新信时间），号的状态不动，马上再排一轮 */
  const outOfBudget = async (): Promise<ExternalCheckResult> => {
    await pending.flush();
    await saveLastMail();
    return { added, failed, status: account.status, reason: null, more: true };
  };

  let tokens: ExternalTokens;
  try {
    tokens = await open<ExternalTokens>(store, account.tokenCipher);
  } catch {
    // 解不开（密钥换了或密文坏了）：只能重新授权
    return fail("reauth", "invalid_grant");
  }
  const state: ExternalSyncState = { inboxDelta: account.inboxDelta, junkDelta: account.junkDelta };
  const pending = await PendingList.load(store, accountId);
  let retriedAuth = false;
  let forceRefresh = options.reauthorize === true || options.refresh === true;
  // 手动"立即检查"先换令牌只是为了早点发现授权被撤销：换的时候碰上网络错误、对方 5xx，手里的访问令牌还没过期就接着用它收信
  let softRefresh = options.refresh === true && options.reauthorize !== true;
  // 从什么时候起收：接入时间；恢复收信后是恢复那一刻
  const joined = account.sinceAt ?? account.createdAt;
  // 增量位置还有效时只收这个时间之后的信：接入时间，和上次同步往前 1 小时，取晚的（断开多久都一样，这段时间的新信都比它晚）
  const since = new Date(Math.max(joined.getTime(), (account.syncedAt?.getTime() ?? 0) - OLD_CHANGE_MARGIN_MS));
  // 从头查（还没有增量位置、或者增量位置失效了）的起点不早于现在往前 24 小时
  const start = new Date(Math.max(joined.getTime(), Date.now() - CATCH_UP_MAX_MS));
  // 某个文件夹的增量位置失效时，那个文件夹从上一次同步往前一点重新收（同样不早于上面的起点）
  const resync = new Date(Math.max(start.getTime(), (account.syncedAt ?? joined).getTime() - RESYNC_MARGIN_MS));
  const checkStartedAt = new Date();
  const keepRaw = bucketOf(env) !== null;

  // 待重试的信里已经收过的（上一轮取到一半挂了之类）直接去掉：一条语句查完，不用一封封查
  if (pending.size > 0) {
    const seen = await seenIds(
      db,
      pending.all().map((item) => item.id),
    );
    for (const id of seen) pending.remove(id);
  }

  for (;;) {
    try {
      try {
        tokens = await accessTokenFor(store, env, accountId, account.clientId, tokens, adapter, forceRefresh, budget);
      } catch (cause) {
        const transient = cause instanceof ExternalError && (cause.code === "network" || cause.code === "server");
        if (!(softRefresh && transient && tokens.expiresAt > Date.now() + EXPIRY_SKEW_MS)) throw cause;
      }
      forceRefresh = false;
      softRefresh = false;

      /** 取原信并入库（调用前已经查过它没收过；真有漏网的，入库时的唯一索引还会挡住） */
      const importOne = async (mail: { id: string; receivedAt: Date; from: string; junk: boolean }) => {
        if (!budget.take()) throw new ExternalError("budget");
        const raw = await adapter.fetchRawMessage(tokens.accessToken, mail.id);
        const row = await hub(env).ingest(
          {
            addressId: account.addressId,
            to: account.address,
            from: mail.from,
            rawSize: Number(raw.headers.get("content-length")) || 0,
            keepRaw,
            receivedAt: mail.receivedAt,
            externalId: mail.id,
            fromJunk: mail.junk,
          },
          raw.body as ReadableStream<Uint8Array>,
        );
        if (row.id !== null) {
          added += 1;
          if (!lastMailAt || mail.receivedAt.getTime() > lastMailAt.getTime()) lastMailAt = mail.receivedAt;
        }
      };

      // 先重试之前没进来的信
      for (const item of pending.all()) {
        try {
          await importOne({
            id: item.id,
            receivedAt: new Date(item.receivedAt),
            from: item.from,
            junk: item.junk,
          });
          pending.remove(item.id);
        } catch (cause) {
          if (cause instanceof ExternalError && cause.code === "budget") {
            // 额度用完了：剩下的原样留着，下一轮接着取
            more = true;
            break;
          }
          if (cause instanceof ExternalError && cause.code === "not_found") {
            // 信已经被删或移走：直接放弃，不进失败数
            pending.remove(item.id);
            continue;
          }
          if (isTransient(cause)) throw cause;
          const failures = item.failures + 1;
          const gaveUp = failures > MAX_RETRIES;
          if (gaveUp) failed += 1;
          if (gaveUp) pending.remove(item.id);
          else pending.set({ ...item, failures });
        }
      }

      // 查新信至少要两个请求（收件箱、垃圾箱各一个）；额度不够就留给下一轮，号的状态和增量位置都不动
      if (budget.left < 2) return await outOfBudget();
      const changes = await adapter.fetchNewMessages(tokens.accessToken, state, since, budget.take, { start, resync });
      if (changes.incomplete) more = true;
      // 这一批新信里已经收过的（比如在 Outlook 里改了已读又出现在增量里）：一条语句查完，不去取原信
      const seenNew = await seenIds(
        db,
        changes.messages.map((mail) => mail.id),
      );
      for (const mail of changes.messages) {
        if (seenNew.has(mail.id)) continue;
        try {
          await importOne(mail);
        } catch (cause) {
          const noBudget = cause instanceof ExternalError && cause.code === "budget";
          if (cause instanceof ExternalError && cause.code === "not_found") {
            // 信已经被删或移走：直接放弃
            continue;
          }
          if (isTransient(cause)) throw cause;
          if (noBudget) more = true;
          // 先记进待重试列表，不丢也不卡住后面的信；额度用完的不算失败，下一轮直接取
          if (!pending.has(mail.id)) {
            pending.set({
              id: mail.id,
              receivedAt: mail.receivedAt.getTime(),
              from: mail.from,
              junk: mail.junk,
              failures: noBudget ? 0 : 1,
            });
          }
        }
      }

      if (failed > 0) console.error(`external: gave up on ${failed} message(s) after retries`);
      // 待重试的信先落到存储里，再前进增量位置：反过来的话中途挂了，没收进来的信就再也没人提了
      await pending.flush();
      await patchExternalAccount(db, accountId, {
        inboxDelta: changes.state.inboxDelta,
        junkDelta: changes.state.junkDelta,
        status: "ok",
        statusReason: null,
        lastMailAt,
        backoffUntil: null,
        // 两个文件夹都查完了（没有因为额度中断）：记下这个时间，以后某个文件夹的增量位置失效时从它往前一点重新收
        ...(changes.incomplete ? {} : { syncedAt: checkStartedAt }),
        nextCheckAt: await options.nextCheckAt?.(more),
      });
      if (account.status !== "ok") await announceExternal(env);
      // 理顺推送订阅：出什么错都不影响这次检查
      const settled = await syncPush(store, env, account, tokens, adapter, budget, options.reauthorize === true).catch(
        () => {
          console.error("external: push setup failed");
          return false;
        },
      );
      // 删标记失败不能把已经完成的检查算成出错：标记留着，下一轮再补删
      if (options.reauthorize && settled) {
        await options.onReauthorized?.().catch(() => {
          console.error("external: reauthorization mark cleanup failed");
        });
      }
      return { added, failed, status: "ok", reason: null, more };
    } catch (cause) {
      // 不管这一轮怎么收场，已经攒下的待重试变动都要存住
      await pending.flush();
      if (cause instanceof ExternalError) {
        if (cause.code === "budget") return outOfBudget();
        if (cause.code === "unauthorized" && !retriedAuth) {
          retriedAuth = true;
          forceRefresh = true;
          softRefresh = false;
          continue;
        }
        if (cause.code === "invalid_grant") {
          // 微软要求验证身份（interaction_required）单独写原因，其余都是撤销授权、改了密码、太久没用
          return fail("reauth", cause.message === "interaction_required" ? "interaction_required" : "invalid_grant");
        }
        if (cause.code === "network") return fail("error", "network");
        if (cause.code === "rate_limited") {
          // 微软说请求太多：不改号的状态、不算出错，按它说的时间推迟下一次
          await saveLastMail();
          const wait = Math.min(
            Math.max(cause.retryAfterMs ?? RATE_LIMIT_DEFAULT_MS, RATE_LIMIT_MIN_MS),
            RATE_LIMIT_MAX_MS,
          );
          return { added, failed, status: "error", reason: "rate_limited", more: false, retryAfterMs: wait };
        }
        if (cause.code === "server" || cause.code === "http" || cause.code === "not_found" || cause.code === "resync") {
          return fail("error", "http");
        }
      }
      // 不记错误对象：数据库错误里可能带着地址或令牌密文
      console.error("external: check failed unexpectedly");
      return fail("error", "unknown");
    }
  }
}
