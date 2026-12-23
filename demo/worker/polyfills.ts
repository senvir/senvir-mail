/**
 * 浏览器里没有、Workers 才有的两个全局对象。必须比 src/worker 的代码先执行（index.ts 里最先 import 它）。
 */

// 登录和再次确认密码用它比较哈希（src/worker/password.ts）
Object.defineProperty(crypto.subtle, "timingSafeEqual", {
  value: (a: ArrayBufferView, b: ArrayBufferView): boolean => {
    const x = new Uint8Array(a.buffer, a.byteOffset, a.byteLength);
    const y = new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
    let diff = x.length ^ y.length;
    for (let i = 0; i < x.length; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
    return diff === 0;
  },
});

// 实时推送的常驻服务启动时用它登记"心跳的一问一答"（src/worker/realtime.ts）
Object.defineProperty(globalThis, "WebSocketRequestResponsePair", {
  value: class {
    constructor(
      readonly request: string,
      readonly response: string,
    ) {}
  },
});
