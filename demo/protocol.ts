/** 页面和演示后台（专用 Web Worker）之间传的消息。两边都从这里拿类型，改一处两边一起变 */

/**
 * 演示版的管理员密码：第一次开机时设上，需要输密码确认的操作（比如新建开放 API 密钥）在输入框下面写出来。
 * 不要改：老访客的存档里留着第一次开机时设上的密码，改了以后页面上写的新密码在他们那里就登不进去、确认不了。
 */
export const DEMO_PASSWORD = "demo-password";

export type Headers = [name: string, value: string][];

/** 被拦下的功能分哪一类（弹窗里写的原因不一样）：要连外部服务的；开两步验证 */
export type BlockReason = "external" | "totp";

/** 数据存在哪：浏览器自己的存储里（关掉再开还在），还是只在内存里（浏览器存不了数据，关掉页面就恢复） */
export type StorageKind = "browser" | "memory";

/** 后台开不了机时，是哪一类原因：程序没下好或没法运行；浏览器里存的数据读不出来 */
export type BootFailure = "download" | "archive";

/** 错误的一句话写法："名称: 消息"，加载失败的画面最下面写的就是它，所以名称和消息都不能是空的 */
export const describeError = (cause: unknown) => {
  const error = cause instanceof Error ? cause : new Error(String(cause));
  return `${error.name || "Error"}: ${error.message || "(no details)"}`;
};

export type ToWorker =
  /** 页面下好的 SQLite WASM：后台拿到它才开机 */
  | { kind: "init"; wasm: ArrayBuffer }
  /** 另一个标签页要接手：等手上的请求处理完，关掉库、放开浏览器里的数据文件，好了回 released，放不开回 release-failed */
  | { kind: "release" }
  /** 清掉浏览器里存的全部数据（存档读不出来、要重置的时候），好了回 wiped */
  | { kind: "wipe" }
  | { kind: "fetch"; id: number; method: string; path: string; headers: Headers; body: ArrayBuffer | null }
  | { kind: "ws-open"; id: number }
  | { kind: "ws-send"; id: number; data: string }
  | { kind: "ws-close"; id: number };

export type FetchReply = {
  kind: "fetch";
  id: number;
  status: number;
  statusText: string;
  headers: Headers;
  body: ArrayBuffer;
};

export type ToPage =
  /** 放样例数据的进度：放好了几封，一共几封 */
  | { kind: "progress"; done: number; total: number }
  /** recovered：存档升级或读取失败，已经清掉重放了新样例 */
  | { kind: "ready"; storage: StorageKind; recovered: boolean }
  | { kind: "fatal"; reason: BootFailure; error: string }
  | { kind: "released" }
  /** 关了库，但放不开浏览器里的数据文件：页面不能把存档交给另一个标签页 */
  | { kind: "release-failed"; error: string }
  | { kind: "wiped" }
  | FetchReply
  | { kind: "ws-message"; id: number; data: string }
  | { kind: "ws-close"; id: number; code: number; reason: string }
  /** 有功能被拦下了：后台往外部服务发的请求，或者按路径拦下的请求（页面据此弹出"演示版里不能用这个功能"的小窗） */
  | { kind: "blocked"; url: string; reason: BlockReason };
