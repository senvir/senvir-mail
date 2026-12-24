import { createExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";

import { app } from "../api";

/** 每个测试开始前清空业务数据（不动迁移记录），测试之间互不影响 */
export async function clearData(): Promise<void> {
  await env.DB.batch(
    [
      "api_key_addresses",
      "api_keys",
      "messages",
      "external_accounts",
      "addresses",
      "forward_targets",
      "domains",
      "used_addresses",
      "sessions",
      "login_throttle",
      "settings",
      "saved_searches",
      // 放在 messages 后面：删邮件时触发器会往这张表里记东西
      "raw_orphans",
    ].map((table) => env.DB.prepare(`DELETE FROM ${table}`)),
  );
  // 收件箱（id=1）是迁移建好的内置分类，不能删；自建的清掉，收件箱的保留天数也恢复成默认
  await env.DB.batch([
    env.DB.prepare("DELETE FROM categories WHERE id <> 1"),
    env.DB.prepare("UPDATE categories SET retention_days = NULL WHERE id = 1"),
  ]);
}

/**
 * 换掉几项环境的 env：没接附件存储（MAIL_BUCKET: undefined）、把数据库上限调得很小之类。
 * 没换的那些（数据库、常驻服务）还是原来的。
 */
export const envWith = (overrides: Partial<Env>): Env =>
  // 用"定义属性"而不是赋值：赋值会顺着原型落到真的 env 上，把别的测试也改了
  Object.create(
    env,
    Object.fromEntries(Object.entries(overrides).map(([name, value]) => [name, { value, enumerable: true }])),
  );

/** 记下请求发给数据库的每条 SQL 和参数；查询本身照常交给真的数据库 */
export const spyDb = () => {
  const calls: { sql: string; params: unknown[] }[] = [];
  const DB = {
    prepare: (sql: string) => ({
      bind: (...params: unknown[]) => {
        calls.push({ sql, params });
        return env.DB.prepare(sql).bind(...params);
      },
    }),
    batch: (statements: D1PreparedStatement[]) => env.DB.batch(statements),
  } as unknown as D1Database;
  return { DB, calls };
};

/** spyDb 记下的读邮件的查询，按发出的先后，各自的查询计划（一条一段文字） */
export const readPlans = (calls: ReturnType<typeof spyDb>["calls"]) =>
  Promise.all(
    calls
      .filter(({ sql }) => /^select/i.test(sql) && /from "?messages"?/i.test(sql))
      .map(async ({ sql, params }) => {
        const { results } = await env.DB.prepare(`EXPLAIN QUERY PLAN ${sql}`)
          .bind(...params)
          .all<{ detail: string }>();
        return results.map((row) => row.detail).join("\n");
      }),
  );

export interface Client {
  get(path: string): Promise<Response>;
  send(method: "POST" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<Response>;
  /** 自己拼请求（比如连 WebSocket），cookie 和来源 IP 照样带上 */
  call(path: string, init?: RequestInit): Promise<Response>;
}

export const ORIGIN = "https://mail.test";

/**
 * 一个会记住 cookie 的简易客户端。headers 是每次请求都带的头（比如匿名页的设备钥匙）。
 * customEnv 给了的话，接口就在这份环境里跑（用 envWith 造），用来测"没接附件存储"这类情况。
 */
export function client(ip = "203.0.113.1", headers: Record<string, string> = {}, customEnv?: Env): Client {
  const jar = new Map<string, string>();
  const call = async (path: string, init: RequestInit = {}) => {
    const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
    const request = new Request(`${ORIGIN}/api${path}`, {
      ...init,
      headers: { ...headers, ...init.headers, "cf-connecting-ip": ip, ...(cookie ? { cookie } : {}) },
    });
    const res = customEnv
      ? await app.fetch(request, customEnv, createExecutionContext())
      : await exports.default.fetch(request);
    for (const set of res.headers.getSetCookie()) {
      const [pair = "", ...attrs] = set.split(";");
      const at = pair.indexOf("=");
      const name = pair.slice(0, at);
      const value = pair.slice(at + 1);
      // 服务端删 cookie 的写法：值留空，或者 Max-Age=0
      if (value === "" || attrs.some((attr) => /^\s*max-age=0$/i.test(attr))) jar.delete(name);
      else jar.set(name, value);
    }
    return res;
  };
  return {
    call,
    get: (path) => call(path),
    send: (method, path, body) =>
      call(path, {
        method,
        headers: { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
  };
}

/** 接口返回的错误码（响应里没有就是 undefined） */
export const errorOf = async (res: Response) => (await res.json<{ error?: string }>()).error;

export const PASSWORD = "correct horse battery";

/** 设好密码并登录的客户端 */
export async function adminClient(): Promise<Client> {
  const c = client();
  const res = await c.send("POST", "/auth/setup", { password: PASSWORD });
  if (res.status !== 200) throw new Error(`setup failed: ${res.status}`);
  return c;
}

/** 密码已经设过之后，在另一份环境（用 envWith 造）里登录的管理员 */
export async function adminOn(customEnv: Env): Promise<Client> {
  const c = client(undefined, undefined, customEnv);
  const res = await c.send("POST", "/auth/login", { password: PASSWORD });
  if (res.status !== 200) throw new Error(`login failed: ${res.status}`);
  return c;
}

/** 登记一个域名，返回它的 id */
export async function addDomain(admin: Client, name: string) {
  const res = await admin.send("POST", "/domains", { name });
  return (await res.json<{ domain: { id: number } }>()).domain.id;
}

/** 建一个域名和它下面的一个长期邮箱，返回两者的 id */
export async function seedMailbox(c: Client, localPart = "hello", domain = "example.com") {
  const d = await c.send("POST", "/domains", { name: domain });
  const { domain: created } = await d.json<{ domain: { id: number } }>();
  const m = await c.send("POST", "/mailboxes", { localPart, domainId: created.id });
  const { mailbox } = await m.json<{ mailbox: { id: number; address: string } }>();
  return { domainId: created.id, mailboxId: mailbox.id, address: mailbox.address };
}

/** 模拟 Cloudflare 邮件路由交过来的一封信。forwardFails：让转发报错（比如目标没验证） */
export function fakeEmail(to: string, raw: string, from = "sender@remote.test", opts: { forwardFails?: boolean } = {}) {
  const bytes = new TextEncoder().encode(raw);
  let rejected: string | null = null;
  const forwarded: string[] = [];
  const message = {
    from,
    to,
    headers: new Headers(),
    rawSize: bytes.byteLength,
    raw: new Blob([bytes]).stream(),
    setReject(reason: string) {
      rejected = reason;
    },
    forward: async (rcptTo: string) => {
      if (opts.forwardFails) throw new Error("destination address not verified");
      forwarded.push(rcptTo);
      return { messageId: "" };
    },
    reply: async () => ({ messageId: "" }),
  } as unknown as ForwardableEmailMessage;
  return { message, rejectedWith: () => rejected, forwardedTo: () => forwarded };
}

/** 假的 Cloudflare：测试里所有发往 api.cloudflare.com 的请求都由它来答（用 vi.spyOn 接到 fetch 上） */
export interface FakeCloudflare {
  /** 唯一有效的密钥；别的一律按"无效密钥"答 */
  token: string;
  zones: { id: string; name: string; status: string; account: { id: string; name: string } }[];
  routing: Record<string, { enabled: boolean; status: string }>;
  catchAll: Record<string, { enabled: boolean; actions: { type: string; value?: string[] }[] }>;
  addresses: { id: string; email: string; verified: string | null }[];
  /** 让某些请求报错：键是"方法 路径"（路径可以只写结尾），值是 [HTTP 状态码, Cloudflare 错误码, 原话] */
  errors: Record<string, [status: number, code: number, message: string]>;
  /** 收到过的请求："方法 路径" */
  calls: string[];
  handle(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

export const CF_ZONE = "0123456789abcdef0123456789abcdef";
export const CF_ACCOUNT = "fedcba9876543210fedcba9876543210";
export const CF_TOKEN_OK = "good-token-good-token-good-token-1234";

export function fakeCloudflare(): FakeCloudflare {
  const ok = (result: unknown) => Response.json({ success: true, errors: [], result, result_info: { total_pages: 1 } });
  const fail = (status: number, code: number, message: string) =>
    Response.json({ success: false, errors: [{ code, message }], result: null }, { status });
  const cf: FakeCloudflare = {
    token: CF_TOKEN_OK,
    zones: [{ id: CF_ZONE, name: "example.com", status: "active", account: { id: CF_ACCOUNT, name: "Test" } }],
    routing: {},
    catchAll: {},
    addresses: [],
    errors: {},
    calls: [],
    async handle(input, init) {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.hostname !== "api.cloudflare.com") throw new Error(`unexpected fetch: ${url.href}`);
      const method = init?.method ?? "GET";
      const path = url.pathname.replace("/client/v4", "");
      const call = `${method} ${path}`;
      cf.calls.push(call);
      const auth = (init?.headers as Record<string, string> | undefined)?.authorization;
      if (auth !== `Bearer ${cf.token}`) return fail(403, 9109, "Invalid access token");
      const error = Object.entries(cf.errors).find(([rule]) => {
        const [ruleMethod = "", rulePath = ""] = rule.split(" ");
        return ruleMethod === method && path.endsWith(rulePath);
      });
      if (error) return fail(...error[1]);

      const zone = /^\/zones\/([0-9a-f]{32})(\/.*)?$/.exec(path);
      if (path === "/zones") return ok(cf.zones);
      if (zone) {
        const [, id = "", rest = ""] = zone;
        const found = cf.zones.find((item) => item.id === id);
        if (!found) return fail(404, 1001, "Invalid zone identifier");
        if (rest === "") return ok(found);
        if (rest === "/email/routing") return ok(cf.routing[id] ?? { enabled: false, status: "unconfigured" });
        if (rest === "/email/routing/dns" && method === "POST") {
          cf.routing[id] = { enabled: true, status: "ready" };
          return ok(cf.routing[id]);
        }
        if (rest === "/email/routing/rules/catch_all") {
          if (method === "PUT") cf.catchAll[id] = JSON.parse(String(init?.body));
          return ok(cf.catchAll[id] ?? { enabled: false, actions: [{ type: "drop" }] });
        }
      }
      if (path === `/accounts/${CF_ACCOUNT}/email/routing/addresses`) {
        if (method === "POST") {
          const { email } = JSON.parse(String(init?.body)) as { email: string };
          const created = { id: `addr-${cf.addresses.length + 1}`, email, verified: null };
          cf.addresses.push(created);
          return ok(created);
        }
        return ok(cf.addresses);
      }
      return fail(404, 7003, `No route for ${call}`);
    },
  };
  return cf;
}

/** 拼一封最简单的邮件原文 */
export function rawMail(opts: { subject: string; text?: string; html?: string; from?: string; to?: string }): string {
  const head = [
    `From: ${opts.from ?? "Example Sender <sender@remote.test>"}`,
    `To: ${opts.to ?? "hello@example.com"}`,
    `Subject: ${opts.subject}`,
    "Message-ID: <test@remote.test>",
    "MIME-Version: 1.0",
  ];
  if (opts.html !== undefined && opts.text !== undefined) {
    return [
      ...head,
      'Content-Type: multipart/alternative; boundary="b1"',
      "",
      "--b1",
      "Content-Type: text/plain; charset=utf-8",
      "",
      opts.text,
      "--b1",
      "Content-Type: text/html; charset=utf-8",
      "",
      opts.html,
      "--b1--",
      "",
    ].join("\r\n");
  }
  const type = opts.html !== undefined ? "text/html" : "text/plain";
  return [...head, `Content-Type: ${type}; charset=utf-8`, "", opts.html ?? opts.text ?? "", ""].join("\r\n");
}
