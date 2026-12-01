import { DurableObject } from "cloudflare:workers";

import { getDb } from "./db";
import { messages } from "./db/schema";
import { parseMail } from "./mail/parse";
import { hashPassword, type PasswordRecord, verifyPassword } from "./password";
import { lockSecret, type SecretBox, unlockSecret } from "./secretbox";

export interface IngestMeta {
  addressId: number;
  /** 收件地址（小写） */
  to: string;
  /** 信封上的发件人，邮件头里没有发件人时用它 */
  from: string;
  rawSize: number;
  /** 访客生成的匿名地址：归属的那把设备钥匙的摘要。有的话，新邮件也通知那台设备 */
  ownerKeyHash: string | null;
}

/** 推给页面的消息：某个地址来了一封新邮件。只带编号，内容由页面自己再取（顺带过一遍权限） */
export interface MailEvent {
  type: "mail";
  addressId: number;
  id: number;
}

/** 页面和服务器约定的 WebSocket 子协议名。钥匙也是借这个头带上来的（见 routes/realtime.ts） */
export const WS_PROTOCOL = "sm.v1";
/** 收件箱页面只需要听，唯一会发的是心跳 */
export const WS_PING = "ping";
export const WS_PONG = "pong";
/** 转给 Durable Object 时，用这个头告诉它这条连接要听哪些频道 */
export const TAGS_HEADER = "x-sm-tags";
/** 后台页面听的频道：所有地址的新邮件 */
export const ADMIN_TAG = "admin";
/** 匿名页听的频道：一把设备钥匙名下地址的新邮件 */
export const anonTag = (keyHash: string) => `anon:${keyHash}`;
/** 访客的连接另外按来源 IP 归一组，只用来数数（见下面的上限），不往里发消息 */
export const ipTag = (ip: string) => `ip:${ip}`;
/** 同一个频道（同一把钥匙、同一个来源 IP、后台）最多同时连这么多条，防止有人开一大堆连接 */
const MAX_SOCKETS_PER_TAG = 50;
/**
 * 所有访客的连接加起来最多这么多条。每把随机钥匙都是一个新频道，光按频道数拦不住有人换着钥匙不停地连；
 * 连满以后新来的访客页面连不上实时推送，会自己退回定时刷新，照样能用。后台的连接不占这个数。
 */
const MAX_VISITOR_SOCKETS = 200;

/**
 * 后台唯一的常驻服务（Durable Object），全站只用一个实例（名字见 hub()）。干三件事：
 * - 解析收到的邮件、算管理员密码的哈希：这两件"费 CPU"，免费套餐的普通 Worker 每次只有 10 ms，会超（见 docs/pm/mvp/poc-report.md）；
 * - 实时推送：页面连上来的 WebSocket 都挂在这里。用的是"可休眠"的连接，没有消息时这个服务可以睡着，连接不断，也不计费。
 */
export class RealtimeHub extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // 心跳由运行时直接回，不用叫醒这个服务，也不算请求
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(WS_PING, WS_PONG));
  }

  /** 页面的 WebSocket 连接从这里接进来。谁能连、听哪些频道，外面的接口已经核对过了 */
  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") return new Response("expected websocket", { status: 426 });
    const tags = (request.headers.get(TAGS_HEADER) ?? "").split(",").filter(Boolean);
    if (tags.length === 0) return new Response("no channel", { status: 400 });
    const tooMany =
      tags.some((tag) => this.ctx.getWebSockets(tag).length >= MAX_SOCKETS_PER_TAG) ||
      (!tags.includes(ADMIN_TAG) &&
        this.ctx.getWebSockets().length - this.ctx.getWebSockets(ADMIN_TAG).length >= MAX_VISITOR_SOCKETS);
    if (tooMany) return new Response("too many connections", { status: 429 });
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server, tags);
    return new Response(null, { status: 101, webSocket: client, headers: { "Sec-WebSocket-Protocol": WS_PROTOCOL } });
  }

  /** 页面除了心跳不该发别的。发了就断开，免得有人靠乱发消息把这个服务一直叫醒 */
  override webSocketMessage(ws: WebSocket): void {
    ws.close(1008, "unexpected message");
  }

  override webSocketClose(ws: WebSocket, code: number, reason: string): void {
    try {
      // 1005 / 1006 是"没给理由就断了"，不能原样回过去
      ws.close(code === 1005 || code === 1006 ? 1000 : code, reason);
    } catch {
      // 对面已经断干净了，不用再回
    }
  }

  private broadcast(tags: readonly string[], event: MailEvent): void {
    const text = JSON.stringify(event);
    for (const tag of tags) {
      for (const ws of this.ctx.getWebSockets(tag)) {
        try {
          ws.send(text);
        } catch {
          // 这条连接正好断了：页面重连后会自己补拉一次列表
        }
      }
    }
  }

  /**
   * 解析一封邮件并入库，然后通知开着的页面。收信入口把原文的流直接传进来，不在那边读进内存。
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
    this.broadcast([ADMIN_TAG, ...(meta.ownerKeyHash ? [anonTag(meta.ownerKeyHash)] : [])], {
      type: "mail",
      addressId: meta.addressId,
      id: row.id,
    });
    return row;
  }

  hashPassword(password: string): Promise<PasswordRecord> {
    return hashPassword(password);
  }

  verifyPassword(password: string, record: PasswordRecord): Promise<boolean> {
    return verifyPassword(password, record);
  }

  /** 用管理员密码给 Cloudflare 密钥加锁 / 开锁。和算密码哈希一样费 CPU，所以也放在这里做 */
  lockSecret(password: string, plain: string): Promise<SecretBox> {
    return lockSecret(password, plain);
  }

  unlockSecret(password: string, box: SecretBox): Promise<string | null> {
    return unlockSecret(password, box);
  }
}

/** 取那个唯一的实例 */
export function hub(env: Env) {
  return env.REALTIME.get(env.REALTIME.idFromName("hub"));
}
