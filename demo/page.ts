import type { BlockReason, FetchReply, ToPage, ToWorker } from "./protocol";

/**
 * 演示版页面这一头：启动浏览器里的后台（专用 Web Worker），再把页面发给 /api/* 的请求和实时推送的连接都转给它。
 * 页面代码（src/web）发请求、连实时推送的写法不用改：它照常调 fetch、new WebSocket，只是这两样被换掉了。
 * 要在页面代码之前执行（见 index.html 里的顺序）。
 */

/** window 上的 "demo-blocked" 事件带的内容：哪一类功能被拦下了 */
export interface BlockedDetail {
  reason: BlockReason;
}

const worker = new Worker(new URL("./worker/index.ts", import.meta.url), { type: "module" });
const send = (message: ToWorker, transfer: Transferable[] = []) => worker.postMessage(message, transfer);

let nextId = 0;
const replies = new Map<number, { resolve: (reply: FetchReply) => void; reject: (cause: Error) => void }>();
const sockets = new Map<number, DemoWebSocket>();

let failed: Error | null = null;
let markReady!: () => void;
let markFailed!: (cause: Error) => void;
/** 后台开好机（数据库就绪、已自动登录）才算 ready；页面发的请求都等它，欢迎说明也等它 */
export const ready = new Promise<void>((resolve, reject) => {
  markReady = resolve;
  markFailed = reject;
});
ready.catch(() => {}); // 错误在 fail() 里打印；这里只是不让它变成"未处理的 rejection"

/** 后台开机失败、或者运行中崩了：等着回音的请求都报错，以后的 /api/* 请求也直接报错，不会一直挂着 */
function fail(cause: Error) {
  console.error("[demo] the in-browser backend failed:", cause);
  failed ??= cause;
  markFailed(cause);
  for (const reply of replies.values()) reply.reject(cause);
  replies.clear();
}

worker.onerror = (event) => fail(new Error(event.message || "demo worker crashed"));
worker.onmessage = ({ data }: MessageEvent<ToPage>) => {
  switch (data.kind) {
    case "ready":
      return markReady();
    case "fatal":
      return fail(new Error(data.message));
    case "fetch":
      replies.get(data.id)?.resolve(data);
      return void replies.delete(data.id);
    case "ws-message":
      return sockets.get(data.id)?.onmessage?.({ data: data.data });
    case "ws-close": {
      const socket = sockets.get(data.id);
      sockets.delete(data.id);
      if (socket) socket.readyState = DemoWebSocket.CLOSED;
      return socket?.onclose?.();
    }
    case "blocked":
      console.warn("[demo] blocked:", data.url);
      return void window.dispatchEvent(
        new CustomEvent<BlockedDetail>("demo-blocked", { detail: { reason: data.reason } }),
      );
  }
};

const nativeFetch = window.fetch.bind(window);
window.fetch = async (input, init) => {
  const request = new Request(input, init);
  const url = new URL(request.url);
  if (url.origin !== location.origin || !url.pathname.startsWith("/api/")) return nativeFetch(request);
  await ready;
  if (failed) throw failed;
  const id = nextId++;
  const body = request.method === "GET" || request.method === "HEAD" ? null : await request.arrayBuffer();
  const reply = new Promise<FetchReply>((resolve, reject) => replies.set(id, { resolve, reject }));
  send(
    { kind: "fetch", id, method: request.method, path: url.pathname + url.search, headers: [...request.headers], body },
    body ? [body] : [],
  );
  const { status, statusText, headers, body: out } = await reply;
  return new Response([204, 205, 304].includes(status) ? null : out, { status, statusText, headers });
};

/** 实时推送的假连接：只做 src/web/lib/realtime.ts 用到的那几样（OPEN、onopen/onmessage/onclose、send、close） */
class DemoWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 3;
  readyState: number = DemoWebSocket.CONNECTING;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private readonly id = nextId++;

  constructor() {
    sockets.set(this.id, this);
    // 和真连接一样，onopen 是异步触发的
    ready.then(
      () => {
        if (this.readyState !== DemoWebSocket.CONNECTING) return;
        this.readyState = DemoWebSocket.OPEN;
        send({ kind: "ws-open", id: this.id });
        this.onopen?.();
      },
      () => this.onerror?.(),
    );
  }

  send(data: string) {
    send({ kind: "ws-send", id: this.id, data });
  }

  close() {
    if (this.readyState === DemoWebSocket.CLOSED) return;
    this.readyState = DemoWebSocket.CLOSED;
    sockets.delete(this.id);
    send({ kind: "ws-close", id: this.id });
    this.onclose?.();
  }
}
window.WebSocket = DemoWebSocket as unknown as typeof WebSocket;
