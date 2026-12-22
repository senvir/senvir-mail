import { eq } from "drizzle-orm";

import { fromBase64, toBase64 } from "../crypto";
import { getDb } from "../db";
import { type ExternalProvider, type ExternalStatus, messages } from "../db/schema";
import { hub } from "../realtime";
import { bucketOf } from "../storage";
import { findExternalAccountId, getExternalAccount, patchExternalAccount, saveExternalAccount } from "./accounts";
import { adapterFor } from "./adapters";
import { type ExternalAdapter, ExternalError, type ExternalSyncState, type ExternalTokens } from "./types";

/**
 * 外部邮箱的公共逻辑：输码登录会话、令牌加密、检查一个号。
 * Durable Object（hub.ts）只负责排队和转发，把它的存储传进来；测试里也能直接拿内存存储调这里。
 */

const TOKEN_KEY = "external.tokenKey";
const SESSION_PREFIX = "external.session.";
/** 访问令牌快到点（还剩这么多毫秒）就先换新的 */
const EXPIRY_SKEW_MS = 60_000;

/** Durable Object 存储里用得到的那几样（DurableObjectStorage 满足它；测试里用 Map 假装） */
export interface ExternalStore {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
  delete(keys: string | string[]): Promise<unknown>;
  list<T>(options: { prefix: string }): Promise<Map<string, T>>;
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

export type DevicePollPublic =
  | { status: "pending"; interval: number }
  | { status: "expired" }
  | { status: "error"; code: string }
  | { status: "done"; address: string; reauthorized: boolean };

export interface ExternalCheckResult {
  /** 这次收进了几封新信 */
  added: number;
  /** 有几封没收进来（解析或入库失败，已经跳过） */
  failed: number;
  /** 检查完这个号的状态 */
  status: ExternalStatus;
  /** 状态不正常时的原因代码；正常是 null */
  reason: string | null;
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

/** 顺手删掉已经过期的输码登录会话 */
async function pruneSessions(store: ExternalStore, now = Date.now()): Promise<void> {
  const sessions = await store.list<DeviceSession>({ prefix: SESSION_PREFIX });
  const stale = [...sessions].filter(([, session]) => session.expiresAt <= now).map(([key]) => key);
  if (stale.length > 0) await store.delete(stale);
}

/** 输码登录第一步：向微软要一个码，存下设备码（只在服务端）和过期时间，只把页面要用的部分回出去 */
export async function deviceStart(
  store: ExternalStore,
  provider: ExternalProvider,
  clientId: string,
): Promise<DeviceStartPublic> {
  await pruneSessions(store);
  const login = await adapterFor(provider).startDeviceLogin(clientId);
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
  queue?: ExternalQueue,
): Promise<DevicePollPublic> {
  const key = SESSION_PREFIX + sessionId;
  const session = await store.get<DeviceSession>(key);
  if (!session) return { status: "expired" };
  if (Date.now() > session.expiresAt) {
    await store.delete(key);
    return { status: "expired" };
  }
  const adapter = adapterFor(session.provider);
  const result = await adapter.pollDeviceLogin(session.clientId, session.deviceCode, session.interval);
  if (result.status === "pending") {
    if (result.interval !== session.interval) await store.put(key, { ...session, interval: result.interval });
    return result;
  }
  await store.delete(key);
  if (result.status !== "done") return result;
  const db = getDb(env);
  const save = async (): Promise<DevicePollPublic> => {
    const tokenCipher = await seal(store, result.tokens);
    const saved = await saveExternalAccount(db, {
      address: result.address,
      accountId: result.accountId,
      clientId: session.clientId,
      tokenCipher,
      categoryId,
    });
    if ("error" in saved) return { status: "error", code: saved.error };
    return { status: "done", address: saved.address, reauthorized: saved.reauthorized };
  };
  if (!queue) return save();
  // 同一个号的保存和检查排同一个队：检查做到一半时重新授权，不会让旧检查最后把新令牌/状态盖掉
  const existingId = await findExternalAccountId(db, { address: result.address, accountId: result.accountId });
  return queue(existingId === null ? `new:${result.address.toLowerCase()}` : accountQueueKey(existingId), save);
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
): Promise<ExternalTokens> {
  if (!force && tokens.expiresAt > Date.now() + EXPIRY_SKEW_MS) return tokens;
  const refreshed = await adapter.refreshTokens(clientId, tokens.refreshToken);
  await patchExternalAccount(getDb(env), accountId, { tokenCipher: await seal(store, refreshed) });
  return refreshed;
}

/**
 * 检查一个号：收它收件箱和垃圾箱里接入之后的新信，收进 SenvirMail。
 * 同一个号同时只会有一个检查在跑（排队在 hub.ts 里做）；失败时记下状态和原因，不往外抛。
 */
export async function checkAccount(store: ExternalStore, env: Env, accountId: number): Promise<ExternalCheckResult> {
  const db = getDb(env);
  const account = await getExternalAccount(db, accountId);
  if (!account) return { added: 0, failed: 0, status: "error", reason: "not_found" };
  const adapter = adapterFor(account.provider);
  const fail = async (status: ExternalStatus, reason: string): Promise<ExternalCheckResult> => {
    await patchExternalAccount(db, accountId, { status, statusReason: reason });
    return { added: 0, failed: 0, status, reason };
  };

  let tokens: ExternalTokens;
  try {
    tokens = await open<ExternalTokens>(store, account.tokenCipher);
  } catch {
    // 解不开（密钥换了或密文坏了）：只能重新授权
    return fail("reauth", "invalid_grant");
  }
  let state: ExternalSyncState = { inboxDelta: account.inboxDelta, junkDelta: account.junkDelta };
  let retriedAuth = false;
  let resynced = false;
  let forceRefresh = false;
  let lastMailAt = account.lastMailAt;

  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      tokens = await accessTokenFor(store, env, accountId, account.clientId, tokens, adapter, forceRefresh);
      forceRefresh = false;
      const changes = await adapter.fetchNewMessages(tokens.accessToken, state, account.createdAt);
      const keepRaw = bucketOf(env) !== null;
      let added = 0;
      let failed = 0;
      for (const mail of changes.messages) {
        // 一封信解析或入库失败只跳过这一封、记个数，不让整个号卡在这封信上：delta 位置照常往前存
        try {
          // 已经收过的（改动过标记的旧信、上次中途失败重试时重复拿到的）不再取原信
          const seen = await db
            .select({ id: messages.id })
            .from(messages)
            .where(eq(messages.externalId, mail.id))
            .get();
          if (seen) continue;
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
        } catch (cause) {
          // 令牌/权限、网络、限流、同步位置失效要交给外层重试或重新同步；其余（这封信取不到、解析不了、存不进）跳过
          if (
            cause instanceof ExternalError &&
            (cause.code === "unauthorized" ||
              cause.code === "resync" ||
              cause.code === "network" ||
              cause.code === "rate_limited" ||
              cause.code === "invalid_grant")
          ) {
            throw cause;
          }
          failed += 1;
        }
      }
      if (failed > 0) console.error(`external: skipped ${failed} message(s) that failed to import`);
      await patchExternalAccount(db, accountId, {
        inboxDelta: changes.state.inboxDelta,
        junkDelta: changes.state.junkDelta,
        status: "ok",
        statusReason: null,
        lastMailAt,
      });
      return { added, failed, status: "ok", reason: null };
    } catch (cause) {
      if (cause instanceof ExternalError) {
        if (cause.code === "unauthorized" && !retriedAuth) {
          retriedAuth = true;
          forceRefresh = true;
          continue;
        }
        if (cause.code === "resync" && !resynced) {
          resynced = true;
          state = { inboxDelta: null, junkDelta: null };
          continue;
        }
        if (cause.code === "invalid_grant") return fail("reauth", "invalid_grant");
        if (cause.code === "network") return fail("error", "network");
        if (cause.code === "rate_limited") return fail("error", "rate_limited");
        if (cause.code === "http") return fail("error", "http");
      }
      // 不记错误对象：数据库错误里可能带着地址或令牌密文
      console.error("external: check failed unexpectedly");
      return fail("error", "unknown");
    }
  }
  return fail("error", "unknown");
}
