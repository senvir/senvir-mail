import { and, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";

import { EXTERNAL_INTERVAL } from "../../shared/rules";
import { getDb, getSetting } from "../db";
import type { ExternalProvider } from "../db/schema";
import { externalAccounts } from "../db/schema";
import { patchExternalAccount } from "./accounts";
import {
  accountQueueKey,
  checkAccount,
  type DevicePollPublic,
  type DeviceStartPublic,
  devicePoll,
  deviceStart,
  type ExternalCheckResult,
  type ExternalStore,
  MAX_OUTBOUND,
  SerialQueues,
} from "./core";
import { ORIGIN_KEY } from "./push";
import { RequestBudget } from "./types";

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

/** 闹钟一次醒来最多处理几个号（再叠上请求额度的限制） */
const MAX_ACCOUNTS_PER_RUN = 8;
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

/** 设置里存着的兜底检查间隔（分钟）；没存或存坏了用默认值 */
export async function readInterval(db: ReturnType<typeof getDb>): Promise<number> {
  const value = await getSetting<unknown>(db, EXTERNAL_INTERVAL_KEY, EXTERNAL_INTERVAL.fallback);
  return typeof value === "number" && value >= EXTERNAL_INTERVAL.min && value <= EXTERNAL_INTERVAL.max
    ? value
    : EXTERNAL_INTERVAL.fallback;
}

/** 检查完之后，隔多久再查这个号：间隔 减去 0–20% 的随机量 */
export function nextDelayMs(intervalMinutes: number, random: () => number = Math.random): number {
  return Math.round(intervalMinutes * 60_000 * (1 - JITTER * random()));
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
    /** 把闹钟定到这个时间（毫秒时间戳） */
    private setAlarm: (at: number) => Promise<void>,
  ) {}

  deviceStart(provider: ExternalProvider, clientId: string): Promise<DeviceStartPublic> {
    return deviceStart(this.store, provider, clientId);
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

  /** 立即检查一个号 */
  async check(accountId: number): Promise<ExternalCheckResult> {
    const result = await this.run(accountId, new RequestBudget(MAX_OUTBOUND));
    await this.rearm(EVENT_GAP_MS);
    return result;
  }

  /**
   * 管理员这一次用的站点地址（取自他的请求）。变了的话，建订阅用的接收地址就变了，
   * 已经建过订阅的号要删了重建：让它们在半分钟内各自错开，下一轮检查时处理。
   */
  async noteOrigin(origin: string): Promise<void> {
    if ((await this.store.get<string>(ORIGIN_KEY)) === origin) return;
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

  /** 设置页"收信方式"要的：顺带记下站点地址，再给上一轮检查的结果 */
  async receiving(origin: string): Promise<{ lastRun: LastRun | null }> {
    await this.noteOrigin(origin);
    return { lastRun: await this.lastRun(await readInterval(getDb(this.env))) };
  }

  /**
   * 微软推送来的通知（路由已经核对过 clientState）：
   * - 新信到了、漏了通知：马上查这个号；一连串通知只排一次；
   * - 订阅被撤：丢掉旧订阅记录，查的时候会重新建；
   * - 要重新授权：换新令牌并重新授权订阅。
   */
  async notify(events: readonly PushEvent[]): Promise<void> {
    const budget = new RequestBudget(MAX_OUTBOUND);
    for (const event of events) {
      const id = event.accountId;
      if (event.kind === "created" || event.kind === "missed") {
        if (this.waiting.has(id)) continue;
        this.waiting.add(id);
      }
      if (event.kind === "subscriptionRemoved") {
        await patchExternalAccount(getDb(this.env), id, {
          subscriptionId: null,
          subscriptionSecret: null,
          subscriptionExpiresAt: null,
        });
      }
      await this.run(id, budget, {
        reauthorize: event.kind === "reauthorizationRequired",
        started: () => this.waiting.delete(id),
      }).catch(() => undefined);
    }
    await this.rearm(EVENT_GAP_MS);
  }

  /** 闹钟醒来：处理到点的几个号，然后把闹钟定到下一个要查的时间。任何出错都不让闹钟断掉 */
  async alarm(): Promise<void> {
    try {
      await this.runDue();
    } catch {
      console.error("external: scheduled run failed");
    }
    await this.rearm(RUN_GAP_MS);
  }

  /** 找出下次检查时间已到的号，一个一个查（有请求额度和个数的上限）；查完各自往后排 */
  async runDue(now = Date.now()): Promise<{ accounts: number; added: number; failed: number }> {
    const db = getDb(this.env);
    const budget = new RequestBudget(MAX_OUTBOUND);
    const due = await db
      .select({ id: externalAccounts.id })
      .from(externalAccounts)
      .where(
        and(
          inArray(externalAccounts.status, ["ok", "error"]),
          or(isNull(externalAccounts.nextCheckAt), lte(externalAccounts.nextCheckAt, new Date(now))),
        ),
      )
      .orderBy(sql`coalesce(${externalAccounts.nextCheckAt}, 0)`)
      .limit(MAX_ACCOUNTS_PER_RUN);

    const record: RunRecord = { at: Date.now(), ids: [], failedIds: [], added: 0 };
    for (const { id } of due) {
      if (budget.left < MIN_ACCOUNT_BUDGET) break;
      record.ids.push(id);
      try {
        const result = await this.run(id, budget);
        record.added += result.added;
        // 微软说请求太多、推迟再查的不算失败
        if (result.status !== "ok" && result.reason !== "rate_limited") record.failedIds.push(id);
      } catch {
        record.failedIds.push(id);
      }
    }
    if (record.ids.length > 0) await this.recordRun(record, await readInterval(db));
    return { accounts: record.ids.length, added: record.added, failed: record.failedIds.length };
  }

  /** 把闹钟定到最早要查的那个号的时间（至少 gapMs 之后）；没有要查的号就不定 */
  async rearm(gapMs: number): Promise<void> {
    const row = await getDb(this.env)
      .select({ at: sql<number | null>`min(coalesce(${externalAccounts.nextCheckAt}, 0))` })
      .from(externalAccounts)
      .where(inArray(externalAccounts.status, ["ok", "error"]))
      .get();
    if (row?.at == null) return;
    await this.setAlarm(Math.max(row.at, Date.now() + gapMs));
  }

  /** 查一个号（同一个号排队），查完排好它的下次检查时间 */
  private async run(
    accountId: number,
    budget: RequestBudget,
    options: { reauthorize?: boolean; started?: () => void } = {},
  ): Promise<ExternalCheckResult> {
    return this.queues.run(accountQueueKey(accountId), async () => {
      options.started?.();
      let result: ExternalCheckResult;
      try {
        result = await checkAccount(this.store, this.env, accountId, { budget, reauthorize: options.reauthorize });
      } catch (cause) {
        // 没预料到的错：也要把下次检查往后排，不然闹钟会一直围着它转
        await this.scheduleNext(accountId, { added: 0, failed: 0, status: "error", reason: "unknown", more: false });
        throw cause;
      }
      await this.scheduleNext(accountId, result);
      return result;
    });
  }

  private async scheduleNext(accountId: number, result: ExternalCheckResult): Promise<void> {
    const db = getDb(this.env);
    // 需要重新授权的号不再查，等重新授权后才恢复
    if (result.status === "reauth") return patchExternalAccount(db, accountId, { nextCheckAt: null });
    const delay = result.retryAfterMs ?? (result.more ? MORE_DELAY_MS : nextDelayMs(await readInterval(db)));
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
