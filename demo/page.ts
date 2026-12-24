import wasmUrl from "@sqlite.org/sqlite-wasm/sqlite3.wasm?url";
import {
  type BlockReason,
  type BootFailure,
  describeError,
  type FetchReply,
  type ToPage,
  type ToWorker,
} from "./protocol";
import { getBoot, setBoot } from "./state";
import workerUrl from "./worker/index.ts?worker&url";

/**
 * 演示版页面这一头：下载并启动浏览器里的后台（专用 Web Worker），再把页面发给 /api/* 的请求和实时推送的连接都转给它。
 * 页面代码（src/web）发请求、连实时推送的写法不用改：它照常调 fetch、new WebSocket，只是这两样被换掉了。
 * 同一时间只有一个标签页能用存档：靠一把 Web Locks 的锁和一个广播频道，后打开的标签页接手，先开的让出去。
 * 要在页面代码之前执行（见 index.html 里的顺序）。
 */

/** window 上的 "demo-blocked" 事件带的内容：哪一类功能被拦下了 */
export interface BlockedDetail {
  reason: BlockReason;
}

const LOCK = "senvir-mail-demo";
/** 通知别的标签页"我要接手了"。同一个频道对象发出的消息，自己收不到 */
const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel(LOCK) : undefined;

let worker: Worker | undefined;
const send = (message: ToWorker, transfer: Transferable[] = []) => worker?.postMessage(message, transfer);

let nextId = 0;
const replies = new Map<number, { resolve: (reply: FetchReply) => void; reject: (cause: Error) => void }>();
const sockets = new Map<number, DemoWebSocket>();

let failed: Error | null = null;
let markReady!: () => void;
let markFailed!: (cause: Error) => void;
/** 后台开好机（数据库就绪、已自动登录）才算 ready；页面发的请求都等它，欢迎说明也等它 */
const ready = new Promise<void>((resolve, reject) => {
  markReady = resolve;
  markFailed = reject;
});
ready.catch(() => {}); // 错误在 fail() 里打印；这里只是不让它变成"未处理的 rejection"

/** 后台不能用了（开机失败、运行中崩了、让给了别的标签页）：等着回音的请求都报错，以后的 /api/* 请求也直接报错，不会一直挂着 */
function stop(cause: Error) {
  failed ??= cause;
  markFailed(cause);
  for (const reply of replies.values()) reply.reject(cause);
  replies.clear();
}

function fail(cause: Error) {
  console.error("[demo] the in-browser backend failed:", cause);
  stop(cause);
}

/** 加载画面还在的时候出了错，就换成"打不开"的说明；已经能用了、或者让给别的标签页了，晚到的错只留在控制台 */
function showFailure(reason: "old" | BootFailure, error: string) {
  if (getBoot().phase === "loading") setBoot({ phase: "failed", reason, error });
}

function showProgress(next: { download?: number; prepare?: number }) {
  const boot = getBoot();
  if (boot.phase === "loading") setBoot({ ...boot, ...next });
}

/** 拿着锁的时候才有：调用它就放锁。没拿到（还在排队）、已经让出去了，或者不用锁（内存库），就是空的 */
let unlock: (() => void) | undefined;
/** 让位时等后台回话：true 是可以放手了（文件放开了），false 是文件没放开 */
let released: ((handOver: boolean) => void) | undefined;
let wiped: (() => void) | undefined;

function onWorkerMessage({ data }: MessageEvent<ToPage>) {
  switch (data.kind) {
    case "progress":
      return showProgress({ prepare: data.done / data.total });
    case "ready":
      if (getBoot().phase !== "loading") return; // 开机的时候已经让给另一个标签页了
      markReady();
      setBoot({ phase: "ready", storage: data.storage, recovered: data.recovered });
      // 数据不存盘的话，另一个标签页开着也不冲突，不用占着锁。放了锁就不再让位：让了，内存里的改动就丢了
      if (data.storage === "memory") {
        unlock?.();
        unlock = undefined;
      }
      return;
    case "fatal":
      fail(new Error(data.error));
      return showFailure(data.reason, data.error);
    case "released":
      return released?.(true);
    case "release-failed":
      console.error("[demo] the saved data could not be released:", data.error);
      return released?.(false);
    case "wiped":
      return wiped?.();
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
}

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

/**
 * 加载画面的"下载演示程序"那一段要知道一共多少字节：后台程序和 WASM 解压后的大小，打包时写进了页面
 * （服务器压缩传输时，Content-Length 是压缩后的大小，和读到的字节数对不上）。
 */
const sizes = JSON.parse(
  document.querySelector<HTMLMetaElement>('meta[name="demo-download-bytes"]')?.content ?? "{}",
) as Record<string, number>;
const sizeOf = (url: string) => sizes[new URL(url, location.href).pathname.split("/").pop() ?? ""] ?? 0;

/** 下载一个文件，边下边报读到了多少字节 */
async function download(url: string, onBytes: (count: number) => void) {
  const response = await nativeFetch(url);
  if (!response.ok || !response.body)
    throw new Error(`HTTP ${response.status}: ${new URL(url, location.href).pathname}`);
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  const reader = response.body.getReader();
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    chunks.push(part.value);
    onBytes(part.value.byteLength);
  }
  return new Blob(chunks);
}

/** 下载后台程序和 SQLite 的 WASM，下完启动后台。后台程序下好后，Worker 再取它就是读缓存，WASM 直接交给后台 */
async function run() {
  try {
    const total = sizeOf(workerUrl) + sizeOf(wasmUrl);
    let loaded = 0;
    const onBytes = (count: number) => {
      loaded += count;
      showProgress({ download: total ? Math.min(loaded / total, 1) : 0 });
    };
    const [, wasm] = await Promise.all([download(workerUrl, onBytes), download(wasmUrl, onBytes)]);
    const bytes = await wasm.arrayBuffer();
    showProgress({ download: 1 });
    if (getBoot().phase !== "loading") return; // 下载的时候，已经让给另一个标签页了
    worker = new Worker(workerUrl, { type: "module" });
    worker.onmessage = onWorkerMessage;
    worker.onerror = (event) => {
      const error = `WorkerError: ${event.message || "the demo worker could not run"}`;
      fail(new Error(error));
      showFailure("download", error);
    };
    send({ kind: "init", wasm: bytes }, [bytes]);
  } catch (cause) {
    fail(cause instanceof Error ? cause : new Error(String(cause)));
    showFailure("download", describeError(cause));
  }
}

/** 这个标签页不再用演示版了：等着回音的请求都报错，画面换成"已在另一个标签页里打开"和"在这里继续" */
function showOtherTab() {
  stop(new Error("The demo is open in another tab"));
  setBoot({ phase: "other-tab" });
}

/** 另一个标签页要接手：让后台关库、放开浏览器里的数据文件，再放锁 */
async function yieldToNewerTab() {
  const giveBack = unlock;
  if (!giveBack) return;
  unlock = undefined;
  showOtherTab();
  if (worker) {
    const handOver = await new Promise<boolean>((resolve) => {
      released = resolve;
      // 后台卡住了也不能一直等：关掉它，新标签页挂存储时会重试几次
      setTimeout(() => resolve(true), 3000);
      send({ kind: "release" });
    });
    if (!handOver) {
      // 文件没放开：不能把存档交出去。锁留着，下次再有标签页要接手时再试一次
      unlock = giveBack;
      return;
    }
    worker.terminate();
    worker = undefined;
  }
  giveBack();
}

/** 还在排队等锁的时候，用来放弃排队；已经拿到锁了就是空的 */
let leaveQueue: (() => void) | undefined;

/** 别的标签页喊"我要接手"：拿着锁的让位；还在排队的不排了，这样最后打开的那个总能拿到 */
function onTakeover() {
  if (leaveQueue) return leaveQueue();
  void yieldToNewerTab();
}

/** "存档读不出来"的画面上的按钮：让后台清掉浏览器里存的全部数据，再重新载入页面。后台不回话也不等了 */
export async function resetArchiveAndReload() {
  await new Promise<void>((resolve) => {
    wiped = resolve;
    setTimeout(resolve, 5000);
    send({ kind: "wipe" });
  });
  location.reload();
}

/** 能不能用 ES 模块写的 Worker（演示版的后台是）：构造 Worker 时，支持的浏览器会读 type 这个选项 */
function supportsModuleWorker() {
  let supported = false;
  const script = URL.createObjectURL(new Blob([""]));
  try {
    new Worker(script, {
      get type(): WorkerType {
        supported = true;
        return "module";
      },
    }).terminate();
  } catch {
    // 构造本身出错也无所谓，只看 type 有没有被读到
  } finally {
    URL.revokeObjectURL(script);
  }
  return supported;
}

async function start() {
  // 缺 WebAssembly、Web Worker 或者模块 Worker 就真的跑不了；只缺浏览器里存数据的功能（OPFS）不算太旧，后台会退到内存库
  const missing = [
    typeof WebAssembly !== "object" && "WebAssembly",
    typeof Worker !== "function" ? "Web Workers" : !supportsModuleWorker() && "module Web Workers",
  ].filter(Boolean);
  if (missing.length > 0) {
    const error = `UnsupportedBrowserError: this browser has no ${missing.join(" or ")}`;
    fail(new Error(error));
    return showFailure("old", error);
  }
  // shortcut: 没有 Web Locks 就不协调多个标签页（Safari 15.4 以前，那些版本也存不了数据），哪天要支持它们再补
  if (!navigator.locks) return void run();
  // 先通知别的标签页让位，再排队要锁：拿到锁的标签页才启动后台。
  // 排队等了 3 秒还没拿到（拿着锁的那个没有回应），或者有更晚打开的标签页在喊接手，就不排了，显示"已在另一个标签页里打开"
  channel?.postMessage("takeover");
  const queue = new AbortController();
  leaveQueue = () => {
    leaveQueue = undefined;
    queue.abort();
    showOtherTab();
  };
  const impatient = setTimeout(() => leaveQueue?.(), 3000);
  try {
    await navigator.locks.request(
      LOCK,
      { signal: queue.signal },
      () =>
        new Promise<void>((resolve) => {
          clearTimeout(impatient);
          leaveQueue = undefined;
          unlock = resolve;
          void run();
        }),
    );
  } catch (cause) {
    if (!(cause instanceof Error && cause.name === "AbortError")) throw cause;
  }
}

channel?.addEventListener("message", onTakeover);
start().catch((cause) => {
  showFailure("download", describeError(cause));
  fail(cause instanceof Error ? cause : new Error(String(cause)));
});
