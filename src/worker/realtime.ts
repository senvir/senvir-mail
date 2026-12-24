import { DurableObject } from "cloudflare:workers";
import type { Email } from "postal-mime";

import { type RealtimeEvent, WS_PING, WS_PONG, WS_PROTOCOL } from "../shared/realtime";
import { getDb } from "./db";
import { messages } from "./db/schema";
import { attachmentContent, fullBody, parseMail, parseRaw } from "./mail/parse";
import { hashPassword, type PasswordRecord, verifyPassword } from "./password";
import { lockSecret, type SecretBox, unlockSecret } from "./secretbox";
import { bucketOf, newRawKey } from "./storage";

interface IngestMeta {
  addressId: number;
  /** 收件地址（小写） */
  to: string;
  /** 信封上的发件人，邮件头里没有发件人时用它 */
  from: string;
  rawSize: number;
  /** 要不要把原文存进附件存储（接上了才存） */
  keepRaw: boolean;
  /** 收信时间：普通来信不传，用收到的时间；外部邮箱用 Outlook 收到它的时间 */
  receivedAt?: Date;
  /** 外部邮箱对方那封信的编号（去重）；普通来信不传 */
  externalId?: string;
  /** 外部邮箱的这封信是不是在垃圾箱里收到的 */
  fromJunk?: boolean;
}

/** 转给 Durable Object 时，用这个头告诉它这条连接要听哪些频道 */
export const TAGS_HEADER = "x-sm-tags";
/** 登录后的页面听的频道：所有地址的新邮件 */
export const ADMIN_TAG = "admin";
/**
 * 完整正文最多补到这么大（字符数）。再大的（正文里塞了几十兆内嵌图片的那种）就不补了，读信时显示截断的那一份，
 * 要看全可以下载 .eml：这个服务的内存有限，原文、解析结果、拼好的 JSON 要同时放得下。
 */
const FULL_BODY_MAX = 6_000_000;
/** 同一个频道最多同时连这么多条，防止有人开一大堆连接 */
const MAX_SOCKETS_PER_TAG = 50;

/**
 * 后台唯一的常驻服务（Durable Object），全站只用一个实例（名字见 hub()）。干三件事：
 * - 解析收到的邮件、算管理员密码的哈希：这两件"费 CPU"，免费套餐的普通 Worker 每次只有 10 ms，会超；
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
    const tooMany = tags.some((tag) => this.ctx.getWebSockets(tag).length >= MAX_SOCKETS_PER_TAG);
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

  private broadcast(tags: readonly string[], event: RealtimeEvent): void {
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

  /** 外部邮箱有号的状态变了：通知开着的页面重新拉红点、页签数字和列表 */
  announceExternal(): void {
    this.broadcast([ADMIN_TAG], { type: "external" });
  }

  /**
   * 解析一封邮件并入库，然后通知开着的页面。收信入口把原文的流直接传进来，不在那边读进内存。
   * 出错就往外抛：收信入口跟着失败，Cloudflare 会回"临时失败"，发件方过一阵自动重试。
   */
  async ingest(meta: IngestMeta, raw: ReadableStream<Uint8Array>): Promise<{ id: number | null }> {
    const bucket = meta.keepRaw ? bucketOf(this.env) : null;
    // 要存原文就先把整封读进来：R2 要预先知道有多长，解析反正也要整封在手
    const bytes = bucket ? await new Response(raw).arrayBuffer() : null;
    // 先解析、再存原文：解析不了的邮件会往外抛、发件方会一遍遍重发，
    // 要是先存了，每重发一次就在附件存储里多留一份没有邮件指着、也没人去删的文件
    const parsed = await parseMail(bytes ?? raw, meta.from);
    const r2Key = bucket && bytes ? await saveRaw(bucket, bytes) : null;
    let row: { id: number } | undefined;
    try {
      row = await getDb(this.env)
        .insert(messages)
        .values({
          ...parsed,
          addressId: meta.addressId,
          toAddr: meta.to,
          rawSize: bytes?.byteLength ?? meta.rawSize,
          r2Key,
          receivedAt: meta.receivedAt ?? new Date(),
          externalId: meta.externalId ?? null,
          fromJunk: meta.fromJunk ?? null,
        })
        // 同一封外部的信只收一份：external_id 上的唯一索引挡住重复的（推送和检查碰巧都拿到时）
        .onConflictDoNothing()
        .returning({ id: messages.id })
        .get();
    } catch (cause) {
      // 没入成库：这次投递算失败，发件方会重发。刚存的那份原文没有邮件指着它了，顺手删掉
      if (bucket && r2Key) await bucket.delete(r2Key).catch(() => {});
      throw cause;
    }
    if (!row) {
      // 已经收过了：刚存的原文没有邮件指着它，删掉；也不广播
      if (bucket && r2Key) await bucket.delete(r2Key).catch(() => {});
      return { id: null };
    }
    this.broadcast([ADMIN_TAG], {
      type: "mail",
      addressId: meta.addressId,
      id: row.id,
    });
    return row;
  }

  /**
   * 从附件存储里把一封邮件的原文取出来解析。只有"取附件""取完整正文"用得到，由专门的那个实例来做（见 rawReader）。
   * 一封信常常连着要好几样东西（正文里的几张图），所以最近解析的那一封留在内存里，不用每次重新解析。
   */
  private lastRaw: { key: string; email: Email } | null = null;

  private async openRaw(key: string): Promise<Email | null> {
    if (this.lastRaw?.key === key) return this.lastRaw.email;
    const object = await bucketOf(this.env)?.get(key);
    if (!object) return null;
    const email = await parseRaw(await object.arrayBuffer());
    this.lastRaw = { key, email };
    return email;
  }

  /**
   * 原文里第 index 个附件的内容；原文不在了或者没有这个附件是 null。
   * 给的是一条流而不是整块数据：接口那边原样转给浏览器，十几兆的附件也不用在那边过一遍手（那边每次只有 10 ms CPU）。
   */
  async rawAttachment(key: string, index: number): Promise<ReadableStream<Uint8Array> | null> {
    const email = await this.openRaw(key);
    const content = email ? attachmentContent(email, index) : null;
    return content ? new Blob([content]).stream() : null;
  }

  /**
   * 读信接口要返回的那份数据（detail，不含正文），配上原文里没被截断的正文，直接拼成整份 JSON 给出去。
   * 在这里拼而不是交回接口去拼，理由同上：几兆的正文转成 JSON 是重活。
   * 原文不在了，或者正文大得离谱（见 FULL_BODY_MAX），返回 null，读信时就还是显示截断的那一份。
   */
  async rawDetail(key: string, detail: Record<string, unknown>): Promise<ReadableStream<Uint8Array> | null> {
    const email = await this.openRaw(key);
    if (!email) return null;
    const body = fullBody(email);
    if (body.textBody.length + (body.htmlBody?.length ?? 0) > FULL_BODY_MAX) return null;
    return new Response(JSON.stringify({ message: { ...detail, ...body, truncated: false } })).body;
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

/** 把原文存进附件存储，返回存放位置。存不进去（R2 一时出错）不拦着收信：这封信照常入库，只是没有原文，返回 null */
async function saveRaw(bucket: R2Bucket, bytes: ArrayBuffer): Promise<string | null> {
  const key = newRawKey();
  try {
    await bucket.put(key, bytes);
    return key;
  } catch (cause) {
    console.error("could not save the raw message, keeping the mail without it", cause);
    return null;
  }
}

/** 取那个唯一的实例 */
export function hub(env: Env) {
  return env.REALTIME.get(env.REALTIME.idFromName("hub"));
}

/**
 * 专门从原文里取附件、取完整正文的那个实例。和上面那个是同一种服务、不同的实例：
 * 重新解析一封十几兆的邮件要占不少内存和时间，放在另一个实例里，收信和实时推送不会被它拖住。
 */
export function rawReader(env: Env) {
  return env.REALTIME.get(env.REALTIME.idFromName("reader"));
}
