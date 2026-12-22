import { DurableObject } from "cloudflare:workers";

import type { ExternalProvider } from "../db/schema";
import {
  accountQueueKey,
  checkAccount,
  type DevicePollPublic,
  type DeviceStartPublic,
  devicePoll,
  deviceStart,
  type ExternalCheckResult,
  type ExternalStore,
  ensureTokenKey,
  SerialQueues,
} from "./core";
import { ExternalError } from "./types";

export type { DevicePollPublic, DeviceStartPublic, ExternalCheckResult };

/**
 * 管外部邮箱的常驻服务（Durable Object），全站只用一个实例（名字见 externalHub()）。
 * 固定在一个机房，所有发给微软的请求都从这里出去；同一个号的检查和保存令牌排队一个一个来，免得互相覆盖或把刷新令牌用废。
 * 具体逻辑在 core.ts（输码登录会话、令牌加密、查新信），令牌加密的钥匙存在这个服务自己的存储里。
 */
export class ExternalHub extends DurableObject<Env> {
  private queues = new SerialQueues();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // 第一次用时才生成加密钥匙；在它准备好之前挡住别的请求，免得并发时生成两把
    ctx.blockConcurrencyWhile(async () => {
      await ensureTokenKey(ctx.storage);
    });
  }

  private get store(): ExternalStore {
    return this.ctx.storage;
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

  deviceStart(provider: ExternalProvider, clientId: string): Promise<DeviceStartPublic> {
    return this.guarded(() => deviceStart(this.store, provider, clientId));
  }

  devicePoll(sessionId: string, categoryId: number): Promise<DevicePollPublic> {
    return this.guarded(() =>
      devicePoll(this.store, this.env, sessionId, categoryId, (key, run) => this.queues.run(key, run)),
    );
  }

  /** 立即检查一个号：同一个号的检查排队串行做，重新授权保存令牌也排进同一个队 */
  check(accountId: number): Promise<ExternalCheckResult> {
    return this.guarded(() =>
      this.queues.run(accountQueueKey(accountId), () => checkAccount(this.store, this.env, accountId)),
    );
  }
}

/** 取那个唯一的实例：所有外部邮箱的请求都从这里进 */
export function externalHub(env: Env) {
  return env.EXTERNAL.get(env.EXTERNAL.idFromName("hub"));
}
