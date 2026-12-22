import { DurableObject } from "cloudflare:workers";

import type { ExternalProvider } from "../db/schema";
import {
  type DevicePollPublic,
  type DeviceStartPublic,
  type ExternalCheckResult,
  type ExternalStore,
  ensureTokenKey,
  type ImportInput,
  type ImportResult,
  type StartError,
  type UrlStartPublic,
} from "./core";
import { ExternalService, type LastRun, type PushEvent } from "./service";
import { ExternalError } from "./types";

export type {
  DevicePollPublic,
  DeviceStartPublic,
  ExternalCheckResult,
  ImportInput,
  ImportResult,
  LastRun,
  PushEvent,
  StartError,
  UrlStartPublic,
};

/**
 * 管外部邮箱的常驻服务（Durable Object），全站只用一个实例（名字见 externalHub()）。
 * 固定在一个机房，所有发给微软的请求都从这里出去；同一个号的检查和保存令牌排队一个一个来，免得互相覆盖或把刷新令牌用废。
 * 具体逻辑在 core.ts（输码登录会话、令牌加密、查新信）和 service.ts（调度、推送事件），
 * 令牌加密的钥匙存在这个服务自己的存储里；定时兜底检查用它自带的闹钟，不占 Worker 的定时任务名额。
 */
export class ExternalHub extends DurableObject<Env> {
  private service: ExternalService;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.service = new ExternalService(ctx.storage as ExternalStore, env, async (at) => {
      // 只往前挪：已经定得更早的闹钟不动它，别让一连串事件把闹钟越推越晚
      const current = await ctx.storage.getAlarm();
      if (current === null || at < current) await ctx.storage.setAlarm(at);
    });
    // 第一次用时才生成加密钥匙；在它准备好之前挡住别的请求，免得并发时生成两把
    ctx.blockConcurrencyWhile(async () => {
      await ensureTokenKey(ctx.storage);
    });
  }

  /** 不该往外抛原始错误：数据库错误可能带着地址、令牌密文，只留一句通用的 */
  private async guarded<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (cause) {
      if (cause instanceof ExternalError) throw cause;
      console.error("external hub request failed");
      throw new Error("external mailbox failed");
    }
  }

  deviceStart(provider: ExternalProvider, clientId: string): Promise<DeviceStartPublic | StartError> {
    return this.guarded(() => this.service.deviceStart(provider, clientId));
  }

  /** 复制网址授权：生成授权网址 */
  urlStart(provider: ExternalProvider, clientId: string): Promise<UrlStartPublic | StartError> {
    return this.guarded(() => this.service.urlStart(provider, clientId));
  }

  /** 复制网址授权：用户把跳回的整段网址粘回来，换令牌、建号（同一个号算重新授权） */
  urlFinish(sessionId: string, pasted: string, categoryId: number, origin?: string): Promise<DevicePollPublic> {
    return this.guarded(() => this.service.urlFinish(sessionId, pasted, categoryId, origin));
  }

  /** 暂停收信 / 恢复收信 / 删除：和这个号的检查排同一个队 */
  pause(accountId: number): Promise<boolean> {
    return this.guarded(() => this.service.pause(accountId));
  }

  resume(accountId: number): Promise<boolean> {
    return this.guarded(() => this.service.resume(accountId));
  }

  remove(accountId: number): Promise<{ deleted: number } | null> {
    return this.guarded(() => this.service.remove(accountId));
  }

  /** 批量暂停 / 恢复 / 删除：状态一次改完，微软那边的订阅在后台一轮几个慢慢删 */
  pauseMany(ids: number[]): Promise<number> {
    return this.guarded(() => this.service.pauseMany(ids));
  }

  resumeMany(ids: number[]): Promise<number> {
    return this.guarded(() => this.service.resumeMany(ids));
  }

  removeMany(ids: number[]): Promise<{ accounts: number; deleted: number }> {
    return this.guarded(() => this.service.removeMany(ids));
  }

  /** 批量导入的一行：向微软验证令牌、建号 */
  importToken(provider: ExternalProvider, input: ImportInput, origin?: string): Promise<ImportResult> {
    return this.guarded(() => this.service.importToken(provider, input, origin));
  }

  devicePoll(sessionId: string, categoryId: number, origin?: string): Promise<DevicePollPublic> {
    return this.guarded(() => this.service.devicePoll(sessionId, categoryId, origin));
  }

  /** 立即检查一个号：同一个号的检查排队串行做，重新授权保存令牌也排进同一个队 */
  check(accountId: number): Promise<ExternalCheckResult> {
    return this.guarded(() => this.service.check(accountId));
  }

  /** 设置页"收信方式"：记下站点地址，返回记着的地址和上一轮检查的结果 */
  receiving(origin: string): Promise<{ origin: string; lastRun: LastRun | null }> {
    return this.guarded(() => this.service.receiving(origin));
  }

  /**
   * 微软推送来的通知（接收地址的路由已经核对过 clientState）：只把这些号标成"马上该查"就返回，
   * 真正的检查在后台做（waitUntil 让这个服务做完再休息），接收地址 3 秒内回得了话，也不受请求时限的约束。
   */
  notify(events: PushEvent[]): Promise<void> {
    return this.guarded(() =>
      this.service.notify(events, async (work) => {
        this.ctx.waitUntil(work.catch(() => console.error("external: push handling failed")));
      }),
    );
  }

  /** 每小时的定时任务顺手叫一声：闹钟万一断了，这里接上 */
  wake(): Promise<void> {
    return this.guarded(() => this.service.wake());
  }

  /** 兜底定时检查：闹钟醒来，处理到点的几个号 */
  async alarm(): Promise<void> {
    await this.service.alarm();
  }
}

/** 取那个唯一的实例：所有外部邮箱的请求都从这里进 */
export function externalHub(env: Env) {
  return env.EXTERNAL.get(env.EXTERNAL.idFromName("hub"));
}
