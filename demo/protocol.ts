/** 页面和演示后台（专用 Web Worker）之间传的消息。两边都从这里拿类型，改一处两边一起变 */

export type Headers = [name: string, value: string][];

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
  /** 后台往外部服务发的请求被拦下了（页面据此弹出"演示版里不能用这个功能"的小窗） */
  | { kind: "blocked"; url: string };
