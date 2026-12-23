import "./polyfills";

import type { Database } from "@sqlite.org/sqlite-wasm";
import { app } from "../../src/worker/api";
import { createSession, SESSION_COOKIE } from "../../src/worker/auth";
import { getDb } from "../../src/worker/db";
import { type BlockReason, DEMO_PASSWORD, type ToPage, type ToWorker, type Headers as WireHeaders } from "../protocol";
import { openDatabase, wipeDatabase } from "./db";
import { createEnv } from "./durable";
import { seed } from "./seed";
import { simulateMail } from "./simulate";

/**
 * 演示版的后台：专用 Web Worker，里面跑的就是 src/worker/api.ts 导出的那个 app，
 * 数据库、附件存储、两个常驻服务换成浏览器里的替身（见 db.ts、bucket.ts、durable.ts）。
 * 页面发来的 /api/* 请求和实时推送连接，由 ../page.ts 转进来。
 */

interface Scope {
  location: { origin: string; href: string };
  postMessage(message: ToPage, transfer?: ArrayBuffer[]): void;
  onmessage: ((event: { data: ToWorker }) => void) | null;
}
const scope = globalThis as unknown as Scope;
const post = (message: ToPage, transfer?: ArrayBuffer[]) => scope.postMessage(message, transfer);

/** 后台往外部服务发请求被拦下时抛的错：看起来和断网一样（fetch 断网抛的就是 TypeError），但认得出来 */
class DemoBlockedError extends TypeError {
  override readonly name = "DemoBlockedError";
}

// 外发请求的统一关口：不是发给本站的，一律拦下并通知页面。以后后台新加的外部调用也走这里，自动被拦
const nativeFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = ((input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input), scope.location.href);
  if (url.origin === scope.location.origin) return nativeFetch(input, init);
  post({ kind: "blocked", url: url.href, reason: "external" });
  return Promise.reject(new DemoBlockedError(`outbound request blocked: ${url.host}`));
}) as typeof fetch;

/**
 * 按路径拦下的功能（上面那道关口之外的第二层）：它们在连外部服务之前就先返回了（没有密钥、要先确认密码），
 * 或者根本不碰外部服务（两步验证），关口看不到。新加这类功能时在这里补一行
 */
function blockedReason(method: string, pathname: string): BlockReason | null {
  if (/^\/api\/auth\/totp\//.test(pathname)) return "totp";
  const external =
    (method === "POST" && pathname === "/api/forward-targets") ||
    (method !== "GET" && /^\/api\/cloudflare\/key(\/|$)/.test(pathname)) ||
    (method === "POST" && /^\/api\/external\/(device|url|import|\d+\/check)(\/|$)/.test(pathname));
  return external ? "external" : null;
}

let db: Database;
let env: Env;
/** 正在重置：库已经（或马上要）清掉，页面马上会重新载入；这期间别的请求一律回 503，不去碰已经关掉的库 */
let resetting = false;
let realtime: ReturnType<typeof createEnv>["realtime"];
/** 登录状态：浏览器的 Response 会丢掉 Set-Cookie，所以不靠登录接口发的 cookie，开机时直接建一个会话，每个请求都带上 */
let cookie = "";

const executionCtx = {
  waitUntil: (task: Promise<unknown>) => void task.catch((cause) => console.error(cause)),
} as unknown as ExecutionContext;

async function serve(method: string, path: string, headers: WireHeaders, body: BodyInit | null): Promise<Response> {
  const { pathname } = new URL(path, scope.location.origin);
  if (resetting) return new Response(null, { status: 503 });
  // 演示版自己的两个接口（页面上的"模拟来信"和"重置演示数据"），不属于后台
  if (method === "POST" && pathname === "/api/demo/simulate") {
    const sent = await simulateMail(env);
    return sent ? Response.json(sent) : Response.json({ error: "no_inbox_mailbox" }, { status: 409 });
  }
  if (method === "POST" && pathname === "/api/demo/reset") {
    resetting = true;
    await wipeDatabase(db);
    return Response.json({ ok: true });
  }
  const blocked = blockedReason(method, pathname);
  if (blocked) {
    post({ kind: "blocked", url: pathname, reason: blocked });
    return Response.json({ error: "demo_blocked" }, { status: 403 });
  }
  const request = new Request(scope.location.origin + path, { method, body });
  // Cookie、Origin 是浏览器里禁止脚本设置的请求头，new Request 会悄悄丢掉；这里换一份 Headers，把它们补上
  // （真的浏览器发请求时自己带的就是这些，后台的登录检查和 csrf 检查靠它们）
  const merged = new Headers(headers);
  if (cookie) merged.set("cookie", cookie);
  if (method !== "GET" && method !== "HEAD") {
    merged.set("origin", scope.location.origin);
    merged.set("sec-fetch-site", "same-origin");
  }
  Object.defineProperty(request, "headers", { value: merged });
  const res = await app.fetch(request, env, executionCtx);
  // 退出登录会把当前会话删掉，登录接口发的 cookie 又到不了这里：这两个接口之后都换一个新会话，演示版始终是登录状态
  if (pathname === "/api/auth/logout" || pathname === "/api/auth/login") cookie = await newSession();
  return res;
}

/** 开机时自己调后台接口用：带 JSON 请求体，不是 2xx 就报错 */
async function call<T = unknown>(method: string, path: string, json?: unknown): Promise<T> {
  const res = await serve(
    method,
    path,
    json === undefined ? [] : [["content-type", "application/json"]],
    json === undefined ? null : JSON.stringify(json),
  );
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

async function newSession() {
  return `${SESSION_COOKIE}=${(await createSession(getDb(env))).token}`;
}

async function boot() {
  db = await openDatabase();
  ({ env, realtime } = createEnv(db, post));
  if ((await call<{ hasPassword: boolean }>("GET", "/api/auth/state")).hasPassword) {
    cookie = await newSession();
    return;
  }
  // 第一次开机：设管理员密码、走完设置向导、放样例。放在一个事务里，中途关掉页面也不会留下一半
  db.exec("BEGIN");
  try {
    await call("POST", "/api/auth/setup", { password: DEMO_PASSWORD });
    cookie = await newSession();
    await call("POST", "/api/setup/finish");
    await seed(env, call, { origin: scope.location.origin, password: DEMO_PASSWORD });
    db.exec("COMMIT");
  } catch (cause) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // SQLite 已经自己回滚了：别让"没有进行中的事务"盖住真正的原因
    }
    throw cause;
  }
}

boot().then(
  () => post({ kind: "ready" }),
  (cause) => post({ kind: "fatal", message: cause instanceof Error ? (cause.stack ?? cause.message) : String(cause) }),
);

/** 处理页面转来的一个 /api/* 请求。不管哪一步出错都要回一个结果，不然页面那边的 fetch 会一直等下去 */
async function reply({ id, method, path, headers, body }: Extract<ToWorker, { kind: "fetch" }>) {
  try {
    const res = await serve(method, path, headers, body);
    const out = await res.arrayBuffer();
    post({ kind: "fetch", id, status: res.status, statusText: res.statusText, headers: [...res.headers], body: out }, [
      out,
    ]);
  } catch (cause) {
    console.error("[demo] request failed:", method, path, cause);
    post({ kind: "fetch", id, status: 500, statusText: "", headers: [], body: new ArrayBuffer(0) });
  }
}

// 页面在收到 ready 之后才会发消息，所以这里不用再等 boot
scope.onmessage = ({ data }) => {
  switch (data.kind) {
    case "fetch":
      return void reply(data);
    case "ws-open":
      return realtime.open(data.id);
    case "ws-send":
      return realtime.message(data.id, data.data);
    case "ws-close":
      return realtime.close(data.id);
  }
};
