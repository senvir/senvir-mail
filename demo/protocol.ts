/** 页面和演示后台（专用 Web Worker）之间传的消息。两边都从这里拿类型，改一处两边一起变 */

/** 演示版的管理员密码：第一次开机时设上，需要输密码确认的操作（比如新建开放 API 密钥）在输入框下面写出来 */
export const DEMO_PASSWORD = "demo-password";

export type Headers = [name: string, value: string][];

/** 被拦下的功能分哪一类（弹窗里写的原因不一样）：要连外部服务的；开两步验证 */
export type BlockReason = "external" | "totp";

export type ToWorker =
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
  | { kind: "ready" }
  | { kind: "fatal"; message: string }
  | FetchReply
  | { kind: "ws-message"; id: number; data: string }
  | { kind: "ws-close"; id: number; code: number; reason: string }
  /** 有功能被拦下了：后台往外部服务发的请求，或者按路径拦下的请求（页面据此弹出"演示版里不能用这个功能"的小窗） */
  | { kind: "blocked"; url: string; reason: BlockReason };
