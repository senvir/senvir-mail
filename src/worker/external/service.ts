import { and, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";

import { EXTERNAL_INTERVAL } from "../../shared/rules";
import { type Db, getDb, getSetting } from "../db";
import type { ExternalProvider } from "../db/schema";
import { externalAccounts } from "../db/schema";
import {
  deleteExternalAddress,
  deleteExternalAddresses,
  externalMessageCount,
  externalMessageCountMany,
  externalSubscriptionsOf,
  getExternalAccount,
  patchExternalAccount,
  pauseExternalAccounts,
  resumeExternalAccounts,
} from "./accounts";
import {
  accountQueueKey,
  announceExternal,
  CHECK_QUERIES,
  checkAccount,
  type DevicePollPublic,
  type DeviceStartPublic,
  devicePoll,
  deviceStart,
  type ExternalCheckResult,
  type ExternalStore,
  type ImportInput,
  type ImportResult,
  importAccount,
  MAX_OUTBOUND,
  MAX_QUERIES,
  type OrphanSubscription,
  pendingKey,
  releaseOrphan,
  releaseSubscription,
  SerialQueues,
  type StartError,
  type UrlStartPublic,
  urlFinish,
  urlStart,
} from "./core";
import { ORIGIN_KEY, originProblem } from "./push";
import { countQueries, QueryCounter, RequestBudget } from "./types";

/**
 * 外部邮箱的调度和事件处理（ExternalHub 这个 Durable Object 的里子）：
 * - 兜底定时检查：每个号各有一个"下次检查时间"，闹钟醒来只处理到点的几个号，处理完各自往后排；
 * - 微软推送来的通知、"立即检查"，和定时检查走同一条路（同一个号排队一个一个来）；
 * - 记下最近几轮检查的结果，给设置页的"上一轮检查"。
 * 不依赖 Durable Object 本身（闹钟通过 setAlarm 传进来），测试里用内存存储直接跑它。
 */

/** 设置里"兜底检查间隔（分钟）"存在这个键下 */
export const EXTERNAL_INTERVAL_KEY = "external.interval";
const RUNS_KEY = "external.runs";

/** 闹钟一次醒来最多处理几个号（再叠上对外请求和 D1 查询两份额度的限制） */
const MAX_ACCOUNTS_PER_RUN = 5;
/** 开始处理一个号时，至少还剩这么多请求额度（刷新令牌、两个文件夹、建订阅、再取一封信） */
const MIN_ACCOUNT_BUDGET = 5;
/** 还有信没收完时，隔多久再来一轮 */
const MORE_DELAY_MS = 5_000;
/** 闹钟连着响的最小间隔：号多、有积压时一轮一轮慢慢来，不一下子刷一大批号 */
const RUN_GAP_MS = 5_000;
/** 接入、检查完这类事件之后重新定闹钟，最快这么久后响 */
const EVENT_GAP_MS = 500;
/** 站点地址变了：要重建订阅的号，在这么久之内随机错开各自的检查时间 */
const ORIGIN_SPREAD_MS = 30_000;
/** 下次检查在设定间隔的 80%–100% 之间随机：只往短里错，"最晚等这么久"始终成立，各个号的检查时间也慢慢散开 */
const JITTER = 0.2;
/** 批量恢复的号，第一次检查（也是重建订阅的时候）在这么久之内随机错开 */
const RESUME_SPREAD_MS = 120_000;
/** 批量暂停、删除之后，去微软那边删订阅的善后活：每一轮最多做几个号，一轮一轮慢慢来，不一下子刷一大批号 */
const RELEASE_PREFIX = "external.release.";
const RELEASES_PER_RUN = 5;

/** 留给后台去微软那边善后的订阅：暂停的号（号还在，令牌和订阅以号当前的为准）、删掉的号（令牌是删之前记下的） */
type ReleaseJob = { kind: "account"; accountId: number } | ({ kind: "orphan" } & OrphanSubscription);

/** 设置里存着的兜底检查间隔（分钟）；没存或存坏了用默认值 */
export async function readInterval(db: Db): Promise<number> {
  const value = await getSetting<unknown>(db, EXTERNAL_INTERVAL_KEY, EXTERNAL_INTERVAL.fallback);
  return typeof value === "number" && value >= EXTERNAL_INTERVAL.min && value <= EXTERNAL_INTERVAL.max
    ? value
    : EXTERNAL_INTERVAL.fallback;
}

/** 检查完之后，隔多久再查这个号：间隔 减去 0–20% 的随机量 */
export function nextDelayMs(intervalMinutes: number, random: () => number = Math.random): number {
  return Math.round(intervalMinutes * 60_000 * (1 - JITTER * random()));
}

/**
 * 间隔改短了：已经排得比"现在 + 新间隔"更晚的下次检查压回来，各自在新间隔的 80%–100% 里随机错开（别全挤在同一刻）。
 * 正在等微软限流的号不动。
 */
export async function capNextChecks(db: Db, intervalMinutes: number, now = Date.now()): Promise<void> {
  const span = intervalMinutes * 60_000;
  await db.run(sql`UPDATE external_accounts
    SET next_check_at = ${now} + cast(${span} * (0.8 + 0.2 * (abs(random()) % 1000000) / 1000000.0) as integer)
    WHERE status IN ('ok', 'error') AND next_check_at > ${now + span}
      AND (backoff_until IS NULL OR backoff_until <= ${now})`);
}

/**
 * 一次调用（闹钟醒来、一次通知、一次"立即检查"）的额度：对外请求和 D1 查询各一份。
 * 数据库按它记数；间隔设置也只读一次。
 */
class Quota {
  readonly budget = new RequestBudget(MAX_OUTBOUND);
  readonly queries = new QueryCounter(MAX_QUERIES);
  readonly env: Env;
  private minutes?: Promise<number>;

  constructor(env: Env) {
    this.env = countQueries(env, this.queries);
  }

  interval(): Promise<number> {
    this.minutes ??= readInterval(getDb(this.env));
    return this.minutes;
  }

  /** 再开始处理一个号够不够额度 */
  get enough(): boolean {
    return this.budget.left >= MIN_ACCOUNT_BUDGET && this.queries.left >= CHECK_QUERIES;
  }
}

/** 微软推送来的一件事：哪个号、什么事 */
export interface PushEvent {
  accountId: number;
  kind: "created" | "missed" | "reauthorizationRequired" | "subscriptionRemoved";
}

/** 一次闹钟醒来处理的结果；一个号一条记录 */
interface RunRecord {
  at: number;
  ids: number[];
  failedIds: number[];
  added: number;
}

export interface LastRun {
  /** 最近一次检查是什么时候（毫秒时间戳） */
  at: number;
  /** 统计的是最近多少分钟（就是兜底检查的间隔），里面查了几个号、收进几封、几个失败 */
  minutes: number;
  accounts: number;
  added: number;
  failed: number;
}

export class ExternalService {
  private queues = new SerialQueues();
  /** 已经排上队、还没开始的"推送触发的检查"：一连串通知只排一次 */
  private waiting = new Set<number>();

  constructor(
    private store: ExternalStore,
    private env: Env,
    /** 保证闹钟不晚于这个时间（毫秒时间戳）：已经定得更早的闹钟不用动 */
    private setAlarm: (at: number) => Promise<void>,
  ) {}

  deviceStart(provider: ExternalProvider, clientId: string): Promise<DeviceStartPublic | StartError> {
    return deviceStart(this.store, provider, clientId);
  }

  urlStart(provider: ExternalProvider, clientId: string): Promise<UrlStartPublic | StartError> {
    return urlStart(this.store, provider, clientId);
  }

  async urlFinish(sessionId: string, pasted: string, categoryId: number, origin?: string): Promise<DevicePollPublic> {
    if (origin) await this.noteOrigin(origin);
    const result = await urlFinish(this.store, this.env, sessionId, pasted, categoryId, (key, run) =>
      this.queues.run(key, run),
    );
    if (result.status === "done") await this.rearm(EVENT_GAP_MS);
    return result;
  }

  async devicePoll(sessionId: string, categoryId: number, origin?: string): Promise<DevicePollPublic> {
    if (origin) await this.noteOrigin(origin);
    const result = await devicePoll(this.store, this.env, sessionId, categoryId, (key, run) =>
      this.queues.run(key, run),
    );
    // 刚接入（或重新授权）的号"马上就该查"，闹钟赶紧排上
    if (result.status === "done") await this.rearm(EVENT_GAP_MS);
    return result;
  }

  /** 立即检查一个号：先强制换一次令牌，授权被撤销了马上能看出来 */
  async check(accountId: number): Promise<ExternalCheckResult> {
    const quota = new Quota(this.env);
    const result = await this.run(accountId, quota, { refresh: true });
    await this.rearm(RUN_GAP_MS, quota.env);
    return result;
  }

  /**
   * 暂停收信：删掉微软那边的订阅、不再检查。和检查排同一个队，正在做的检查做完再暂停，不会被它的结果盖回"正常"。
   * 返回 false 表示没有这个号
   */
  pause(accountId: number): Promise<boolean> {
    return this.queues.run(accountQueueKey(accountId), async () => {
      const quota = new Quota(this.env);
      const db = getDb(quota.env);
      const account = await getExternalAccount(db, accountId);
      if (!account) return false;
      if (account.status === "paused") return true;
      await releaseSubscription(this.store, quota.env, account, quota.budget);
      await patchExternalAccount(db, accountId, {
        status: "paused",
        statusReason: null,
        nextCheckAt: null,
        backoffUntil: null,
        subscriptionId: null,
        subscriptionSecret: null,
        subscriptionExpiresAt: null,
        pushReason: null,
        pushTriedAt: null,
      });
      await announceExternal(this.env);
      return true;
    });
  }

  /**
   * 恢复收信：从恢复那一刻起收，暂停期间的信不补（增量位置清掉，起点设成现在）；订阅在马上要做的那次检查里重建。
   * 返回 false 表示没有这个号
   */
  resume(accountId: number): Promise<boolean> {
    return this.queues.run(accountQueueKey(accountId), async () => {
      const db = getDb(this.env);
      const account = await getExternalAccount(db, accountId);
      if (!account) return false;
      if (account.status !== "paused") return true;
      await patchExternalAccount(db, accountId, {
        status: "ok",
        statusReason: null,
        inboxDelta: null,
        junkDelta: null,
        sinceAt: new Date(),
        syncedAt: null,
        nextCheckAt: new Date(),
      });
      await announceExternal(this.env);
      await this.rearm(EVENT_GAP_MS);
      return true;
    });
  }

  /** 删除一个号：先删微软那边的订阅，再删这个号和它收进来的信（不记进"已用过"名单，以后还能重新接）。返回删掉的邮件数，没有这个号是 null */
  remove(accountId: number): Promise<{ deleted: number } | null> {
    return this.queues.run(accountQueueKey(accountId), async () => {
      const quota = new Quota(this.env);
      const db = getDb(quota.env);
      const account = await getExternalAccount(db, accountId);
      if (!account) return null;
      const deleted = await externalMessageCount(db, account.addressId);
      await releaseSubscription(this.store, quota.env, account, quota.budget);
      await deleteExternalAddress(db, account.addressId);
      await this.store.delete(pendingKey(accountId));
      this.waiting.delete(accountId);
      await announceExternal(this.env);
      return { deleted };
    });
  }

  /** 批量导入的一行：验证令牌、建号（已经接过的更新令牌）。页面一行一行慢慢交过来，这里不攒着 */
  async importToken(provider: ExternalProvider, input: ImportInput, origin?: string): Promise<ImportResult> {
    if (origin) await this.noteOrigin(origin);
    const result = await importAccount(this.store, this.env, provider, input, (key, run) => this.queues.run(key, run));
    if (result.status !== "failed") await this.rearm(EVENT_GAP_MS);
    return result;
  }

  /** 等这些号正在做的检查和保存做完（排在它们后面，什么也不做） */
  private settle(ids: readonly number[]): Promise<unknown> {
    return Promise.all(ids.map((id) => this.queues.run(accountQueueKey(id), async () => undefined)));
  }

  /**
   * 批量暂停：一条语句把状态改成已暂停（页面马上看到），再等这些号正在做的检查做完、压一遍（它们的结果盖不回去）；
   * 微软那边的订阅记成善后的活，后台一轮几个慢慢删。每次调用只查几次 D1、不碰微软。返回暂停了几个
   */
  async pauseMany(ids: readonly number[]): Promise<number> {
    const db = getDb(this.env);
    const paused = await pauseExternalAccounts(db, ids);
    await this.settle(ids);
    const again = await pauseExternalAccounts(db, ids);
    const subscribed = new Set([...paused, ...again].filter((row) => row.subscriptionId).map((row) => row.id));
    for (const accountId of subscribed) {
      await this.store.put<ReleaseJob>(`${RELEASE_PREFIX}account.${accountId}`, { kind: "account", accountId });
    }
    if (paused.length > 0) await announceExternal(this.env);
    await this.rearm(RUN_GAP_MS);
    return paused.length;
  }

  /** 批量恢复：从恢复那一刻起收；第一次检查（顺便重建订阅）在两分钟里随机错开，一批号不会同时去建订阅 */
  async resumeMany(ids: readonly number[]): Promise<number> {
    const resumed = await resumeExternalAccounts(getDb(this.env), ids, RESUME_SPREAD_MS);
    if (resumed > 0) {
      await announceExternal(this.env);
      await this.rearm(EVENT_GAP_MS);
    }
    return resumed;
  }

  /**
   * 批量删除：先把这些号停下、等正在做的检查做完，记下它们在微软那边的订阅（号一删令牌就没了），再删号和信。
   * 号和信这一刻就没了；微软那边的订阅交给后台一轮几个慢慢删。返回删了几个号、几封信
   */
  async removeMany(ids: readonly number[]): Promise<{ accounts: number; deleted: number }> {
    const db = getDb(this.env);
    await pauseExternalAccounts(db, ids);
    await this.settle(ids);
    const deleted = await externalMessageCountMany(db, ids);
    for (const row of await externalSubscriptionsOf(db, ids)) {
      if (!row.subscriptionId) continue;
      await this.store.put<ReleaseJob>(`${RELEASE_PREFIX}orphan.${crypto.randomUUID()}`, {
        kind: "orphan",
        provider: row.provider,
        clientId: row.clientId,
        tokenCipher: row.tokenCipher,
        subscriptionId: row.subscriptionId,
      });
    }
    const accounts = await deleteExternalAddresses(db, ids);
    // 一次最多删 128 个键
    for (let i = 0; i < ids.length; i += 100) {
      await this.store.delete(ids.slice(i, i + 100).map(pendingKey));
    }
    for (const id of ids) this.waiting.delete(id);
    if (accounts > 0) await announceExternal(this.env);
    await this.rearm(RUN_GAP_MS);
    return { accounts, deleted };
  }

  /**
   * 做批量暂停、删除留下的善后：替几个号去微软那边删订阅，一轮最多 RELEASES_PER_RUN 个，额度不够就留给下一轮。
   * 尽力而为：删不掉的订阅自己会到期，通知打过来也核对不上
   */
  private async runReleases(quota: Quota): Promise<void> {
    const jobs = await this.store.list<ReleaseJob>({ prefix: RELEASE_PREFIX, limit: RELEASES_PER_RUN });
    for (const [key, job] of jobs) {
      // 一个号的善后最多 2 个对外请求、3 次 D1 查询
      if (quota.budget.left < 2 || quota.queries.left < CHECK_QUERIES) break;
      if (job.kind === "orphan") await releaseOrphan(this.store, job, quota.budget);
      else await this.releasePaused(job.accountId, quota);
      await this.store.delete(key);
    }
  }

  /** 暂停的号：删微软那边的订阅，再清掉订阅记录。已经恢复、已经删掉、记录已经清掉的就不用做了 */
  private releasePaused(accountId: number, quota: Quota): Promise<void> {
    return this.queues.run(accountQueueKey(accountId), async () => {
      const db = getDb(quota.env);
      const account = await getExternalAccount(db, accountId);
      if (account?.status !== "paused" || !account.subscriptionId) return;
      await releaseSubscription(this.store, quota.env, account, quota.budget);
      await patchExternalAccount(db, accountId, {
        subscriptionId: null,
        subscriptionSecret: null,
        subscriptionExpiresAt: null,
        pushReason: null,
        pushTriedAt: null,
      });
    });
  }

  /**
   * 管理员这一次用的站点地址（取自他的请求），建订阅的接收地址就用它。先到先得、粘住：
   * 只有还没记过、记着的地址本身用不了（本机、不是 HTTPS），或者记着的地址下所有号都建不成订阅时才换。
   * 不然管理员同时开着两个网址，地址会来回翻，订阅跟着一遍遍删了重建。
   * 换了以后，建过订阅的号在半分钟内各自错开，下一轮检查时按新地址重建。
   */
  async noteOrigin(origin: string): Promise<void> {
    const known = await this.store.get<string>(ORIGIN_KEY);
    if (known === origin) return;
    if (known && originProblem(known) === null && !(await this.allFailedAt(known))) return;
    await this.store.put(ORIGIN_KEY, origin);
    await getDb(this.env)
      .update(externalAccounts)
      .set({
        nextCheckAt: sql`cast(${Date.now()} as integer) + (abs(random()) % ${sql.raw(String(ORIGIN_SPREAD_MS))})`,
      })
      .where(
        and(
          inArray(externalAccounts.status, ["ok", "error"]),
          or(isNull(externalAccounts.pushOrigin), ne(externalAccounts.pushOrigin, origin)),
        ),
      );
    await this.rearm(EVENT_GAP_MS);
  }

  /** 记着的这个地址下，所有会检查的号都试过、都建不成订阅（一个号都没有也算） */
  private async allFailedAt(origin: string): Promise<boolean> {
    const row = await getDb(this.env)
      .select({
        total: sql<number>`count(*)`,
        failed: sql<number>`sum(case when ${externalAccounts.pushOrigin} = ${origin} and ${externalAccounts.pushReason} is not null then 1 else 0 end)`,
      })
      .from(externalAccounts)
      .where(inArray(externalAccounts.status, ["ok", "error"]))
      .get();
    return !row || row.total === 0 || row.failed === row.total;
  }

  /** 设置页"收信方式"要的：顺带记下站点地址；返回记着的地址（推送状态按它算）和上一轮检查的结果 */
  async receiving(origin: string): Promise<{ origin: string; lastRun: LastRun | null }> {
    await this.noteOrigin(origin);
    return {
      origin: (await this.store.get<string>(ORIGIN_KEY)) ?? origin,
      lastRun: await this.lastRun(await readInterval(getDb(this.env))),
    };
  }

  /**
   * 微软推送来的通知（路由已经核对过 clientState）：
   * - 新信到了、漏了通知：马上查这个号；一连串通知只排一次；
   * - 订阅被撤：丢掉旧订阅记录，查的时候会重新建；
   * - 要重新授权：换新令牌并重新授权订阅（这一条没赶上额度的话，微软隔一阵会再发一次）。
   * 先把这些号一条语句标成"马上该查"（闹钟兜底），然后把真正的检查交给 defer 去做：
   * ExternalHub 传进来的 defer 只登记后台任务就返回，所以通知接口很快回话，不用等整轮检查跑完。
   */
  async notify(
    events: readonly PushEvent[],
    defer: (work: Promise<void>) => Promise<void> = (work) => work,
  ): Promise<void> {
    const quota = new Quota(this.env);
    await this.markDue(quota.env, events);
    await this.rearm(RUN_GAP_MS, quota.env);
    await defer(this.processPush(quota, events));
  }

  /** 这些号马上该查；订阅被撤的顺便清掉订阅记录（查的时候会重新建） */
  private async markDue(env: Env, events: readonly PushEvent[]): Promise<void> {
    if (events.length === 0) return;
    const removed = JSON.stringify(
      events.filter((event) => event.kind === "subscriptionRemoved").map((event) => event.accountId),
    );
    const all = JSON.stringify(events.map((event) => event.accountId));
    await getDb(env).run(sql`UPDATE external_accounts SET
      next_check_at = ${Date.now()},
      subscription_id = CASE WHEN id IN (SELECT value FROM json_each(${removed})) THEN NULL ELSE subscription_id END,
      subscription_secret = CASE WHEN id IN (SELECT value FROM json_each(${removed})) THEN NULL ELSE subscription_secret END,
      subscription_expires_at = CASE WHEN id IN (SELECT value FROM json_each(${removed})) THEN NULL ELSE subscription_expires_at END
      WHERE id IN (SELECT value FROM json_each(${all}))`);
  }

  /** 一个一个查；额度用完了，剩下的号已经标成"马上该查"，留给闹钟 */
  private async processPush(quota: Quota, events: readonly PushEvent[]): Promise<void> {
    for (const event of events) {
      const id = event.accountId;
      if (!quota.enough) break;
      if (event.kind === "created" || event.kind === "missed") {
        if (this.waiting.has(id)) continue;
        this.waiting.add(id);
      }
      await this.run(id, quota, {
        reauthorize: event.kind === "reauthorizationRequired",
        started: () => this.waiting.delete(id),
      }).catch(() => undefined);
    }
    await this.rearm(RUN_GAP_MS, quota.env);
  }

  /** 闹钟醒来：处理到点的几个号，然后把闹钟定到下一个要查的时间。任何出错都不让闹钟断掉 */
  async alarm(): Promise<void> {
    try {
      // 一次闹钟醒来是一次调用：善后和检查共用同一份额度
      const quota = new Quota(this.env);
      await this.runReleases(quota);
      await this.runDue(Date.now(), quota);
    } catch {
      console.error("external: scheduled run failed");
    }
    await this.rearm(RUN_GAP_MS);
  }

  /** 找出下次检查时间已到的号，一个一个查（有个数上限，对外请求和 D1 查询各有额度）；查完各自往后排 */
  async runDue(
    now = Date.now(),
    quota = new Quota(this.env),
  ): Promise<{ accounts: number; added: number; failed: number }> {
    const db = getDb(quota.env);
    const at = new Date(now);
    const due = await db
      .select({ id: externalAccounts.id })
      .from(externalAccounts)
      .where(
        and(
          inArray(externalAccounts.status, ["ok", "error"]),
          or(isNull(externalAccounts.nextCheckAt), lte(externalAccounts.nextCheckAt, at)),
          // 微软说过要等的号，没到时间不查
          or(isNull(externalAccounts.backoffUntil), lte(externalAccounts.backoffUntil, at)),
        ),
      )
      .orderBy(sql`coalesce(${externalAccounts.nextCheckAt}, 0)`)
      .limit(MAX_ACCOUNTS_PER_RUN);

    const record: RunRecord = { at: Date.now(), ids: [], failedIds: [], added: 0 };
    for (const { id } of due) {
      if (!quota.enough) break;
      record.ids.push(id);
      try {
        const result = await this.run(id, quota);
        record.added += result.added;
        // 微软说请求太多、推迟再查的不算失败
        if (result.status !== "ok" && result.reason !== "rate_limited") record.failedIds.push(id);
      } catch {
        record.failedIds.push(id);
      }
    }
    if (record.ids.length > 0) await this.recordRun(record, await quota.interval());
    return { accounts: record.ids.length, added: record.added, failed: record.failedIds.length };
  }

  /** 每小时的定时任务叫一声：闹钟万一断了，这里接上 */
  wake(): Promise<void> {
    return this.rearm(0);
  }

  /**
   * 保证闹钟不晚于最早要查的那个号的时间（至少 gapMs 之后）；没有要查的号就不定。
   * 在等微软限流的号，要查的时间是限流结束的时候。
   */
  async rearm(gapMs: number, env: Env = this.env): Promise<void> {
    // 还有善后的活没做完，就一轮一轮接着做
    const releasing = (await this.store.list({ prefix: RELEASE_PREFIX, limit: 1 })).size > 0;
    const row = await getDb(env)
      .select({
        at: sql<
          number | null
        >`min(max(coalesce(${externalAccounts.nextCheckAt}, 0), coalesce(${externalAccounts.backoffUntil}, 0)))`,
      })
      .from(externalAccounts)
      .where(inArray(externalAccounts.status, ["ok", "error"]))
      .get();
    const times = [row?.at, releasing ? 0 : null].filter((at): at is number => at != null);
    if (times.length === 0) return;
    await this.setAlarm(Math.max(Math.min(...times), Date.now() + gapMs));
  }

  /** 查一个号（同一个号排队），查完排好它的下次检查时间 */
  private async run(
    accountId: number,
    quota: Quota,
    options: { reauthorize?: boolean; refresh?: boolean; started?: () => void } = {},
  ): Promise<ExternalCheckResult> {
    return this.queues.run(accountQueueKey(accountId), async () => {
      options.started?.();
      let result: ExternalCheckResult;
      try {
        result = await checkAccount(this.store, quota.env, accountId, {
          budget: quota.budget,
          queries: quota.queries,
          reauthorize: options.reauthorize,
          refresh: options.refresh,
        });
      } catch (cause) {
        // 没预料到的错：也要把下次检查往后排，不然闹钟会一直围着它转
        await this.scheduleNext(accountId, quota, {
          added: 0,
          failed: 0,
          status: "error",
          reason: "unknown",
          more: false,
        });
        throw cause;
      }
      await this.scheduleNext(accountId, quota, result);
      return result;
    });
  }

  private async scheduleNext(accountId: number, quota: Quota, result: ExternalCheckResult): Promise<void> {
    const db = getDb(quota.env);
    // 需要重新授权的号、暂停的号不再查，等重新授权、恢复之后才排上
    if (result.status === "reauth" || result.status === "paused") {
      return patchExternalAccount(db, accountId, { nextCheckAt: null });
    }
    // 微软说要等：记下等到什么时候，这段时间里闹钟、通知、立即检查都不碰这个号
    if (result.retryAfterMs !== undefined) {
      const until = new Date(Date.now() + result.retryAfterMs);
      return patchExternalAccount(db, accountId, { nextCheckAt: until, backoffUntil: until });
    }
    const delay = result.more ? MORE_DELAY_MS : nextDelayMs(await quota.interval());
    await patchExternalAccount(db, accountId, { nextCheckAt: new Date(Date.now() + delay) });
  }

  private async recordRun(record: RunRecord, intervalMinutes: number): Promise<void> {
    const keepFrom = record.at - intervalMinutes * 60_000;
    const runs = ((await this.store.get<RunRecord[]>(RUNS_KEY)) ?? []).filter((run) => run.at >= keepFrom);
    await this.store.put(RUNS_KEY, [...runs, record]);
  }

  /** 最近一个间隔（从最近一次检查往前数）里的检查：查了几个号、收进几封、几个号最后一次是失败的 */
  private async lastRun(intervalMinutes: number): Promise<LastRun | null> {
    const runs = (await this.store.get<RunRecord[]>(RUNS_KEY)) ?? [];
    const last = runs.at(-1);
    if (!last) return null;
    const outcome = new Map<number, boolean>();
    let added = 0;
    for (const run of runs) {
      if (run.at < last.at - intervalMinutes * 60_000) continue;
      added += run.added;
      for (const id of run.ids) outcome.set(id, run.failedIds.includes(id));
    }
    return {
      at: last.at,
      minutes: intervalMinutes,
      accounts: outcome.size,
      added,
      failed: [...outcome.values()].filter(Boolean).length,
    };
  }
}
