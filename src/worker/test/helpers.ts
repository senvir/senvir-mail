import { env, exports } from "cloudflare:workers";

/** 每个测试开始前清空业务数据（不动迁移记录），测试之间互不影响 */
export async function clearData(): Promise<void> {
  await env.DB.batch(
    ["messages", "addresses", "domains", "used_addresses", "anon_rate", "sessions", "login_throttle", "settings"].map(
      (table) => env.DB.prepare(`DELETE FROM ${table}`),
    ),
  );
}

export interface Client {
  get(path: string): Promise<Response>;
  send(method: "POST" | "PATCH" | "DELETE", path: string, body?: unknown): Promise<Response>;
  /** 自己拼请求（比如连 WebSocket），cookie 和来源 IP 照样带上 */
  call(path: string, init?: RequestInit): Promise<Response>;
}

export const ORIGIN = "https://mail.test";

/** 一个会记住 cookie 的简易客户端。headers 是每次请求都带的头（比如匿名页的设备钥匙） */
export function client(ip = "203.0.113.1", headers: Record<string, string> = {}): Client {
  let cookie = "";
  const call = async (path: string, init: RequestInit = {}) => {
    const res = await exports.default.fetch(`${ORIGIN}/api${path}`, {
      ...init,
      headers: { ...headers, ...init.headers, "cf-connecting-ip": ip, ...(cookie ? { cookie } : {}) },
    });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0] ?? "";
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

export const PASSWORD = "correct horse battery";

/** 设好密码并登录的客户端 */
export async function adminClient(): Promise<Client> {
  const c = client();
  const res = await c.send("POST", "/auth/setup", { password: PASSWORD });
  if (res.status !== 200) throw new Error(`setup failed: ${res.status}`);
  return c;
}

/** 建一个域名和它下面的一个长期邮箱，返回两者的 id */
export async function seedMailbox(c: Client, localPart = "hello", domain = "example.com") {
  const d = await c.send("POST", "/domains", { name: domain, purpose: "long" });
  const { domain: created } = await d.json<{ domain: { id: number } }>();
  const m = await c.send("POST", "/mailboxes", { localPart, domainId: created.id });
  const { mailbox } = await m.json<{ mailbox: { id: number; address: string } }>();
  return { domainId: created.id, mailboxId: mailbox.id, address: mailbox.address };
}

/** 模拟 Cloudflare 邮件路由交过来的一封信 */
export function fakeEmail(to: string, raw: string, from = "sender@remote.test") {
  const bytes = new TextEncoder().encode(raw);
  let rejected: string | null = null;
  const message = {
    from,
    to,
    headers: new Headers(),
    rawSize: bytes.byteLength,
    raw: new Blob([bytes]).stream(),
    setReject(reason: string) {
      rejected = reason;
    },
    forward: async () => ({ messageId: "" }),
    reply: async () => ({ messageId: "" }),
  } as unknown as ForwardableEmailMessage;
  return { message, rejectedWith: () => rejected };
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
