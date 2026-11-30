import { DurableObject } from "cloudflare:workers";

import { getDb } from "./db";
import { messages } from "./db/schema";
import { parseMail } from "./mail/parse";
import { hashPassword, type PasswordRecord, verifyPassword } from "./password";

export interface IngestMeta {
  addressId: number;
  /** 收件地址（小写） */
  to: string;
  /** 信封上的发件人，邮件头里没有发件人时用它 */
  from: string;
  rawSize: number;
}

/**
 * 后台唯一的常驻服务（Durable Object），全站只用一个实例（名字见 hub()）。
 * 现在干两件"费 CPU"的事：解析收到的邮件、算管理员密码的哈希——
 * 免费套餐的普通 Worker 每次只有 10 ms CPU，这两件事都会超，放在这里不会（见 docs/pm/mvp/poc-report.md）。
 * 第四步在这里加实时推送（WebSocket Hibernation）：邮件入库后顺手广播，不用多一次请求。
 */
export class RealtimeHub extends DurableObject<Env> {
  /**
   * 解析一封邮件并入库。收信入口把原文的流直接传进来，不在那边读进内存。
   * 出错就往外抛：收信入口跟着失败，Cloudflare 会回"临时失败"，发件方过一阵自动重试。
   */
  async ingest(meta: IngestMeta, raw: ReadableStream<Uint8Array>): Promise<{ id: number }> {
    const parsed = await parseMail(raw, meta.from);
    const row = await getDb(this.env)
      .insert(messages)
      .values({
        ...parsed,
        addressId: meta.addressId,
        toAddr: meta.to,
        rawSize: meta.rawSize,
        receivedAt: new Date(),
      })
      .returning({ id: messages.id })
      .get();
    return row;
  }

  hashPassword(password: string): Promise<PasswordRecord> {
    return hashPassword(password);
  }

  verifyPassword(password: string, record: PasswordRecord): Promise<boolean> {
    return verifyPassword(password, record);
  }
}

/** 取那个唯一的实例 */
export function hub(env: Env) {
  return env.REALTIME.get(env.REALTIME.idFromName("hub"));
}
