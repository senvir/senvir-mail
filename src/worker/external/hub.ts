import { DurableObject } from "cloudflare:workers";

import type { ExternalProvider } from "../db/schema";
import {
  checkAccount,
  type DevicePollPublic,
  type DeviceStartPublic,
  devicePoll,
  deviceStart,
  type ExternalCheckResult,
  type ExternalStore,
} from "./core";

export type { DevicePollPublic, DeviceStartPublic, ExternalCheckResult };

/**
 * 管外部邮箱的常驻服务（Durable Object），全站只用一个实例（名字见 externalHub()）。
 * 固定在一个机房，所有发给微软的请求都从这里出去；同一个号的检查排队一个一个来，免得并发刷新令牌时把对方的刷新令牌用废。
 * 具体逻辑在 core.ts（输码登录会话、令牌加密、查新信），令牌加密的钥匙存在这个服务自己的存储里。
 */
export class ExternalHub extends DurableObject<Env> {
  private queues = new Map<number, Promise<unknown>>();

  private get store(): ExternalStore {
    return this.ctx.storage;
  }

  deviceStart(provider: ExternalProvider, clientId: string): Promise<DeviceStartPublic> {
    return deviceStart(this.store, provider, clientId);
  }

  devicePoll(sessionId: string, categoryId: number): Promise<DevicePollPublic> {
    return devicePoll(this.store, this.env, sessionId, categoryId);
  }

  /** 立即检查一个号：同一个号的检查排队串行做 */
  check(accountId: number): Promise<ExternalCheckResult> {
    const previous = this.queues.get(accountId) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(() => checkAccount(this.store, this.env, accountId));
    this.queues.set(accountId, next);
    return next;
  }
}

/** 取那个唯一的实例：所有外部邮箱的请求都从这里进 */
export function externalHub(env: Env) {
  return env.EXTERNAL.get(env.EXTERNAL.idFromName("hub"));
}
