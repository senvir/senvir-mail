import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { INBOX_CATEGORY_ID } from "../shared/rules";
import { handleEmail } from "./email";
import {
  accountQueueKey,
  checkAccount,
  devicePoll,
  deviceStart,
  type ExternalStore,
  ensureTokenKey,
  SerialQueues,
} from "./external/core";
import type { ExternalHub } from "./external/hub";
import { REJECT_UNKNOWN } from "./mail/recipient";
import { hub } from "./realtime";
import { type Client, clearData, client, envWith, fakeEmail, PASSWORD, rawMail } from "./test/helpers";

// 微软的接口全部用假 fetch 答（只在测试里）。令牌和账号地址不打印。
const AUTHORITY = "login.microsoftonline.com";
const GRAPH_HOST = "graph.microsoft.com";

const base64url = (value: string) => btoa(value).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** 假 id_token：头和签名占位，中间一段是明文的 claim（适配器只读明文） */
const idToken = (email: string, oid = "oid-1") =>
  `${base64url(JSON.stringify({ alg: "none" }))}.${base64url(JSON.stringify({ email, oid, preferred_username: email }))}.sig`;

interface FakeMicrosoft {
  /** 设备码轮询时微软怎么答 */
  poll: "pending" | "slow_down" | "expired" | "denied" | "ok";
  email: string;
  oid: string;
  devicecodeCalls: number;
  tokenCalls: URLSearchParams[];
  refreshCalls: string[];
  graphCalls: { url: string; auth: string | null; prefer: string | null }[];
  rawCalls: string[];
  onRefresh: ((refreshToken: string) => { status: number; body: unknown }) | null;
  onDelta: ((url: string, auth: string | null) => { status?: number; body: unknown }) | null;
  onRaw: ((id: string) => Response) | null;
  /** 让 delta 请求卡在这里：用来测同一个号的检查和重新授权谁先谁后 */
  onDeltaGate: Promise<void> | null;
  onDeltaStart: (() => void) | null;
  handle(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

const freshMicrosoft = (): FakeMicrosoft => {
  const ms: FakeMicrosoft = {
    poll: "pending",
    email: "person@outlook.com",
    oid: "oid-1",
    devicecodeCalls: 0,
    tokenCalls: [],
    refreshCalls: [],
    graphCalls: [],
    rawCalls: [],
    onRefresh: null,
    onDelta: null,
    onRaw: null,
    onDeltaGate: null,
    onDeltaStart: null,
    async handle(input, init) {
      const url = new URL(input instanceof Request ? input.url : String(input));
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      if (url.hostname === AUTHORITY) {
        if (url.pathname.endsWith("/devicecode")) {
          ms.devicecodeCalls += 1;
          return Response.json({
            device_code: `dev-${ms.devicecodeCalls}`,
            user_code: `CODE${ms.devicecodeCalls}`,
            verification_uri: "https://www.microsoft.com/link",
            expires_in: 900,
            interval: 5,
            message: "go to link",
          });
        }
        if (url.pathname.endsWith("/token")) {
          const params = new URLSearchParams(String(init?.body ?? ""));
          ms.tokenCalls.push(params);
          if (params.get("grant_type") === "urn:ietf:params:oauth:grant-type:device_code") {
            if (ms.poll === "pending") return Response.json({ error: "authorization_pending" }, { status: 400 });
            if (ms.poll === "slow_down") return Response.json({ error: "slow_down" }, { status: 400 });
            if (ms.poll === "expired") return Response.json({ error: "expired_token" }, { status: 400 });
            if (ms.poll === "denied") return Response.json({ error: "access_denied" }, { status: 400 });
            return Response.json({
              access_token: "at-1",
              refresh_token: "rt-1",
              expires_in: 3600,
              token_type: "Bearer",
              scope: "Mail.Read",
              id_token: idToken(ms.email, ms.oid),
            });
          }
          if (params.get("grant_type") === "refresh_token") {
            const token = params.get("refresh_token") ?? "";
            ms.refreshCalls.push(token);
            if (ms.onRefresh) {
              const answer = ms.onRefresh(token);
              return Response.json(answer.body, { status: answer.status });
            }
            const n = ms.refreshCalls.length;
            return Response.json({ access_token: `access-r${n}`, refresh_token: `refresh-r${n}`, expires_in: 3600 });
          }
        }
      }
      if (url.hostname === GRAPH_HOST) {
        ms.graphCalls.push({ url: url.href, auth: headers.get("authorization"), prefer: headers.get("prefer") });
        if (url.pathname.endsWith("/$value")) {
          const id = decodeURIComponent(
            url.pathname.slice(url.pathname.indexOf("/me/messages/") + "/me/messages/".length, -"/$value".length),
          );
          ms.rawCalls.push(id);
          return ms.onRaw ? ms.onRaw(id) : new Response("missing", { status: 404 });
        }
        if (url.pathname.includes("/messages/delta")) {
          ms.onDeltaStart?.();
          if (ms.onDeltaGate) await ms.onDeltaGate;
          const answer = ms.onDelta?.(url.href, headers.get("authorization"));
          if (!answer) return Response.json({ error: { code: "notConfigured" } }, { status: 500 });
          return Response.json(answer.body, { status: answer.status ?? 200 });
        }
      }
      throw new Error(`unexpected fetch: ${url.href}`);
    },
  };
  return ms;
};

/** 内存里假装 Durable Object 的存储：每个测试一套新的钥匙和登录会话 */
class MemoryStore implements ExternalStore {
  private map = new Map<string, unknown>();
  puts: string[] = [];
  async get<T>(key: string) {
    return this.map.get(key) as T | undefined;
  }
  async put<T>(key: string, value: T) {
    this.puts.push(key);
    this.map.set(key, value);
  }
  async delete(keys: string | string[]) {
    for (const key of Array.isArray(keys) ? keys : [keys]) this.map.delete(key);
  }
  async list<T>({ prefix }: { prefix: string }) {
    return new Map([...this.map].filter(([key]) => key.startsWith(prefix)) as [string, T][]);
  }
}

/** 测试里替掉真正的 ExternalHub（它跑在另一个隔离环境里，测试里的假 fetch 进不去）：逻辑和排队都一样 */
class MemoryHub {
  private store = new MemoryStore();
  private queues = new SerialQueues();
  deviceStart(provider: "outlook", clientId: string) {
    return deviceStart(this.store, provider, clientId);
  }
  devicePoll(sessionId: string, categoryId: number) {
    return devicePoll(this.store, env, sessionId, categoryId, (key, run) => this.queues.run(key, run));
  }
  check(accountId: number) {
    return this.queues.run(accountQueueKey(accountId), () => checkAccount(this.store, env, accountId));
  }
}

let ms: FakeMicrosoft;
let admin: Client;

beforeEach(async () => {
  await clearData();
  ms = freshMicrosoft();
  vi.spyOn(globalThis, "fetch").mockImplementation(ms.handle);
  const memoryHub = new MemoryHub();
  const fakeNamespace = {
    idFromName: () => "hub",
    get: () => memoryHub,
  } as unknown as DurableObjectNamespace<ExternalHub>;
  admin = client("203.0.113.1", {}, envWith({ EXTERNAL: fakeNamespace }));
  const setup = await admin.send("POST", "/auth/setup", { password: PASSWORD });
  expect(setup.status).toBe(200);
});

afterEach(() => {
  vi.restoreAllMocks();
});

interface StartBody {
  sessionId: string;
  userCode: string;
  verificationUri: string;
  expiresIn: number;
  interval: number;
}

/** 走一遍输码登录把号接上 */
async function connect(admin: Client, opts: { categoryId?: number; email?: string; oid?: string } = {}) {
  ms.poll = "ok";
  if (opts.email) ms.email = opts.email;
  if (opts.oid) ms.oid = opts.oid;
  const start = await admin.send("POST", "/external/device");
  expect(start.status).toBe(200);
  const started = await start.json<StartBody>();
  const res = await admin.send("POST", `/external/device/${started.sessionId}/poll`, {
    categoryId: opts.categoryId ?? INBOX_CATEGORY_ID,
  });
  expect(res.status).toBe(200);
  return { started, polled: await res.json<Record<string, unknown>>() };
}

interface AccountRow {
  id: number;
  addressId: number;
  address: string;
  status: string;
  statusReason: string | null;
  categoryId: number | null;
  messages: number;
  unread: number;
  lastMailAt: number | null;
  memo: string;
}

const accountsOf = async (admin: Client) =>
  (await (await admin.get("/external")).json<{ accounts: AccountRow[] }>()).accounts;

const dbAccount = () =>
  env.DB.prepare("SELECT id, address_id, created_at FROM external_accounts").first<{
    id: number;
    address_id: number;
    created_at: number;
  }>();

const deltaItem = (id: string, receivedAt: Date, from = "no-reply@site.test") => ({
  "@odata.type": "#microsoft.graph.message",
  id,
  receivedDateTime: receivedAt.toISOString(),
  from: { emailAddress: { address: from } },
});

const deltaResponse = (value: unknown[], link: string) => ({ body: { value, "@odata.deltaLink": link } });

describe("输码登录", () => {
  it("弹窗拿到码和网址；等登录时 pending、slow_down 都不算失败；登录好了建号", async () => {
    const start = await admin.send("POST", "/external/device");
    expect(start.status).toBe(200);
    const started = await start.json<StartBody & Record<string, unknown>>();
    expect(started).toMatchObject({
      userCode: "CODE1",
      verificationUri: "https://www.microsoft.com/link",
      expiresIn: 900,
      interval: 5,
    });
    // 设备码只在服务端，不回给页面
    expect(JSON.stringify(started)).not.toContain("dev-1");

    const poll = (pollBody: unknown) => admin.send("POST", `/external/device/${started.sessionId}/poll`, pollBody);

    // 还在等：authorization_pending 原样回 pending
    ms.poll = "pending";
    const pending = await poll({ categoryId: INBOX_CATEGORY_ID });
    expect(pending.status).toBe(200);
    expect(await pending.json()).toEqual({ status: "pending", interval: 5 });
    expect(await accountsOf(admin)).toHaveLength(0);

    // 微软让慢一点：间隔 +5，并且记在这个会话上
    ms.poll = "slow_down";
    expect(await (await poll({ categoryId: INBOX_CATEGORY_ID })).json()).toEqual({ status: "pending", interval: 10 });
    ms.poll = "pending";
    expect(await (await poll({ categoryId: INBOX_CATEGORY_ID })).json()).toEqual({ status: "pending", interval: 10 });

    // 登录好了：建号，选好的分类生效
    const custom = await admin.send("POST", "/categories", { name: "验证码" });
    const categoryId = (await custom.json<{ category: { id: number } }>()).category.id;
    ms.poll = "ok";
    ms.email = "Person@Outlook.com";
    const done = await poll({ categoryId });
    expect(done.status).toBe(200);
    const doneBody = await done.json<Record<string, unknown>>();
    expect(doneBody).toMatchObject({ status: "done", address: "person@outlook.com", reauthorized: false });
    // 令牌不回给页面
    expect(JSON.stringify(doneBody)).not.toContain("at-1");
    expect(JSON.stringify(doneBody)).not.toContain("rt-1");

    const accounts = await accountsOf(admin);
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({
      address: "person@outlook.com",
      categoryId,
      status: "ok",
      messages: 0,
      unread: 0,
      lastMailAt: null,
    });

    // 地址挂在占位域下（kind = external），domain 列表里看不到占位域
    const row = await env.DB.prepare(
      "SELECT a.kind, d.name AS domain FROM addresses a JOIN domains d ON d.id = a.domain_id WHERE a.address = ?",
    )
      .bind("person@outlook.com")
      .first<{ kind: string; domain: string }>();
    expect(row).toEqual({ kind: "external", domain: "external.invalid" });
    const domains = await (await admin.get("/domains")).json<{ domains: { name: string }[] }>();
    expect(domains.domains.map((d) => d.name)).toEqual([]);

    // 库里只有密文，没有明文令牌
    const sealed = await env.DB.prepare("SELECT token_cipher FROM external_accounts").first<{ token_cipher: string }>();
    expect(sealed?.token_cipher).not.toContain("at-1");
    expect(sealed?.token_cipher).not.toContain("rt-1");
    expect(sealed?.token_cipher).not.toContain("person@outlook.com");
  });

  it("码过期能换新码", async () => {
    const first = await (await admin.send("POST", "/external/device")).json<StartBody>();
    ms.poll = "expired";
    const expired = await admin.send("POST", `/external/device/${first.sessionId}/poll`, { categoryId: 1 });
    expect(await expired.json()).toEqual({ status: "expired" });
    // 过期后再问还是 expired（会话已经丢了）
    expect(
      await (await admin.send("POST", `/external/device/${first.sessionId}/poll`, { categoryId: 1 })).json(),
    ).toEqual({ status: "expired" });

    // 换一个新码：拿到的是新的码和会话，之前那个已经失效
    const second = await (await admin.send("POST", "/external/device")).json<StartBody>();
    expect(second.userCode).toBe("CODE2");
    expect(second.sessionId).not.toBe(first.sessionId);
    ms.poll = "ok";
    const done = await admin.send("POST", `/external/device/${second.sessionId}/poll`, { categoryId: 1 });
    expect(await done.json()).toMatchObject({ status: "done", address: "person@outlook.com" });
  });

  it("用户拒绝授权时报错", async () => {
    const started = await (await admin.send("POST", "/external/device")).json<StartBody>();
    ms.poll = "denied";
    const res = await admin.send("POST", `/external/device/${started.sessionId}/poll`, { categoryId: 1 });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "error", code: "access_denied" });
    expect(await accountsOf(admin)).toHaveLength(0);
  });

  it("同一个号再接一次算重新授权：不会多出一个号，分类不变，状态恢复", async () => {
    const custom = await admin.send("POST", "/categories", { name: "验证码" });
    const categoryId = (await custom.json<{ category: { id: number } }>()).category.id;
    await connect(admin, { categoryId });

    // 让它变成"需要重新授权"
    ms.onDelta = () => ({ status: 401, body: {} });
    ms.onRefresh = () => ({ status: 400, body: { error: "invalid_grant" } });
    const account = (await accountsOf(admin))[0];
    await admin.send("POST", `/external/${account?.id}/check`);
    expect((await accountsOf(admin))[0]?.status).toBe("reauth");

    // 再输码登录同一个号
    ms.onDelta = null;
    ms.onRefresh = null;
    const { polled } = await connect(admin, { categoryId: INBOX_CATEGORY_ID, email: "PERSON@outlook.com" });
    expect(polled).toMatchObject({ status: "done", address: "person@outlook.com", reauthorized: true });

    const accounts = await accountsOf(admin);
    expect(accounts).toHaveLength(1);
    expect(accounts[0]).toMatchObject({ address: "person@outlook.com", categoryId, status: "ok", statusReason: null });
    const addressCount = await env.DB.prepare(
      "SELECT count(*) AS n FROM addresses WHERE address = 'person@outlook.com'",
    ).first<{ n: number }>();
    expect(addressCount?.n).toBe(1);
  });

  it("按微软账号 ID 认号：用别名登录同一个号算重新授权；没有账号 ID 的按地址认", async () => {
    await connect(admin, { email: "person@outlook.com" });
    const first = (await accountsOf(admin))[0];
    const stored = await env.DB.prepare("SELECT account_id FROM external_accounts").first<{
      account_id: string | null;
    }>();
    expect(stored?.account_id).toBe("oid-1");

    // 同一个微软账号（oid 相同）用别名登录：不会多出一个号，地址还是原来的
    const { polled } = await connect(admin, { email: "alias@outlook.com" });
    expect(polled).toMatchObject({ status: "done", address: "person@outlook.com", reauthorized: true });
    const accounts = await accountsOf(admin);
    expect(accounts).toHaveLength(1);
    expect(accounts[0]?.id).toBe(first?.id);
    const alias = await env.DB.prepare(
      "SELECT count(*) AS n FROM addresses WHERE address = 'alias@outlook.com'",
    ).first<{
      n: number;
    }>();
    expect(alias?.n).toBe(0);

    // 没有存过账号 ID 的号（比如批量导入的）：按地址认出来，并补上这次拿到的账号 ID
    await env.DB.prepare("UPDATE external_accounts SET account_id = NULL").run();
    const again = await connect(admin, { email: "person@outlook.com", oid: "oid-2" });
    expect(again.polled).toMatchObject({ status: "done", address: "person@outlook.com", reauthorized: true });
    expect(await accountsOf(admin)).toHaveLength(1);
    const updated = await env.DB.prepare("SELECT account_id FROM external_accounts").first<{
      account_id: string | null;
    }>();
    expect(updated?.account_id).toBe("oid-2");
  });
});

describe("立即检查", () => {
  it("收收件箱和垃圾箱里接入之后的新信；同一封不收两次；收信时间用 Outlook 的时间", async () => {
    await connect(admin);
    const account = (await accountsOf(admin))[0];
    const stored = await dbAccount();
    expect(account && stored).toBeTruthy();
    const since = (stored?.created_at ?? 0) + 1000;
    const junkAt = since + 2000;
    const inboxDelta = "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=inbox-1";
    const junkDelta = "https://graph.microsoft.com/v1.0/me/mailFolders/junkemail/messages/delta?$deltatoken=junk-1";

    ms.onDelta = (url) => {
      if (url.includes("/junkemail/")) return deltaResponse([deltaItem("junk-1", new Date(junkAt))], junkDelta);
      return deltaResponse(
        [
          deltaItem("inbox-1", new Date(since)),
          // 接入之前的旧信不收
          deltaItem("old-1", new Date((stored?.created_at ?? 0) - 60_000)),
          // 删掉的信不收
          { "@removed": { reason: "deleted" }, id: "gone-1" },
        ],
        inboxDelta,
      );
    };
    ms.onRaw = (id) =>
      new Response(
        rawMail({
          from: "Site <no-reply@site.test>",
          subject: id === "junk-1" ? "垃圾箱里的验证码" : "登录验证码",
          text: id === "junk-1" ? "验证码 654321" : "验证码 123456",
        }),
        { headers: { "content-type": "text/plain" } },
      );

    const res = await admin.send("POST", `/external/${account?.id}/check`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ added: 2, failed: 0, status: "ok", reason: null });

    const rows = (
      await env.DB.prepare(
        "SELECT subject, code, received_at, from_junk, external_id, address_id FROM messages ORDER BY received_at",
      ).all<{
        subject: string;
        code: string | null;
        received_at: number;
        from_junk: number | null;
        external_id: string | null;
        address_id: number;
      }>()
    ).results;
    expect(rows).toEqual([
      {
        subject: "登录验证码",
        code: "123456",
        received_at: since,
        from_junk: 0,
        external_id: "inbox-1",
        address_id: account?.addressId,
      },
      {
        subject: "垃圾箱里的验证码",
        code: "654321",
        received_at: junkAt,
        from_junk: 1,
        external_id: "junk-1",
        address_id: account?.addressId,
      },
    ]);
    // 旧信和被删的信没有去取原信；取原信时带了不可变 ID 的请求头
    expect([...ms.rawCalls].sort()).toEqual(["inbox-1", "junk-1"]);
    expect(ms.graphCalls.every((call) => call.prefer === 'IdType="ImmutableId"')).toBe(true);
    expect(ms.graphCalls.some((call) => call.url.includes("$filter=receivedDateTime"))).toBe(true);

    // 列表和详情接口：地址类型是 external，带着是不是垃圾箱来的；时间用 Outlook 收到的时间
    const list = await (await admin.get(`/messages?scope=category:${INBOX_CATEGORY_ID}`)).json<{
      items: { id: number; subject: string; addressKind: string; fromJunk: boolean; receivedAt: number }[];
    }>();
    expect(list.items.map((item) => [item.subject, item.addressKind, item.fromJunk, item.receivedAt])).toEqual([
      ["垃圾箱里的验证码", "external", true, junkAt],
      ["登录验证码", "external", false, since],
    ]);
    const detail = await (await admin.get(`/messages/${list.items[1]?.id}`)).json<{
      message: { addressKind: string; fromJunk: boolean; code: string };
    }>();
    expect(detail.message).toMatchObject({ addressKind: "external", fromJunk: false, code: "123456" });

    // 账号列表：封数、未读、最近新信时间（用 Outlook 的时间）
    expect((await accountsOf(admin))[0]).toMatchObject({ messages: 2, unread: 2, lastMailAt: junkAt });

    // 再点一次：增量位置已经存下来了，没有新信
    ms.onDelta = (url) =>
      deltaResponse(
        [],
        url.includes("/junkemail/")
          ? "https://graph.microsoft.com/v1.0/me/mailFolders/junkemail/messages/delta?$deltatoken=junk-2"
          : "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=inbox-2",
      );
    const again = await (await admin.send("POST", `/external/${account?.id}/check`)).json();
    expect(again).toEqual({ added: 0, failed: 0, status: "ok", reason: null });
    expect(ms.graphCalls.some((call) => call.url === inboxDelta)).toBe(true);
    expect(ms.graphCalls.some((call) => call.url === junkDelta)).toBe(true);

    // 同一封已经收过的信又出现在增量结果里（比如在 Outlook 里改了已读）：不会收第二份，也不去取原信
    const rawBefore = ms.rawCalls.length;
    ms.onDelta = (url) =>
      deltaResponse(
        [deltaItem("inbox-1", new Date(since))],
        url.includes("/junkemail/")
          ? "https://graph.microsoft.com/v1.0/me/mailFolders/junkemail/messages/delta?$deltatoken=junk-3"
          : "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=inbox-3",
      );
    expect(await (await admin.send("POST", `/external/${account?.id}/check`)).json()).toEqual({
      added: 0,
      failed: 0,
      status: "ok",
      reason: null,
    });
    expect(ms.rawCalls.length).toBe(rawBefore);
    const total = await env.DB.prepare("SELECT count(*) AS n FROM messages").first<{ n: number }>();
    expect(total?.n).toBe(2);
  });

  it("访问令牌被拒时换新令牌重试，新的刷新令牌马上存回去；刷新令牌失效要求重新授权", async () => {
    await connect(admin);
    const account = (await accountsOf(admin))[0];
    // 第一次的访问令牌被拒（401）：用刷新令牌换新的，拿到 access-r1 / refresh-r1 后再试
    ms.onDelta = (url, auth) =>
      auth === "Bearer at-1"
        ? { status: 401, body: {} }
        : {
            body: {
              value: [],
              "@odata.deltaLink": url.includes("/junkemail/")
                ? "https://graph.microsoft.com/v1.0/me/mailFolders/junkemail/messages/delta?$deltatoken=j-1"
                : "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=i-1",
            },
          };
    expect(await (await admin.send("POST", `/external/${account?.id}/check`)).json()).toEqual({
      added: 0,
      failed: 0,
      status: "ok",
      reason: null,
    });
    expect(ms.refreshCalls).toEqual(["rt-1"]);

    // 库里存的是轮换后的新刷新令牌：下一次再被拒时用的是 refresh-r1
    ms.onDelta = (_url, auth) =>
      auth === "Bearer access-r1"
        ? { status: 401, body: {} }
        : {
            body: {
              value: [],
              "@odata.deltaLink": _url.includes("/junkemail/")
                ? "https://graph.microsoft.com/v1.0/me/mailFolders/junkemail/messages/delta?$deltatoken=j-2"
                : "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=i-2",
            },
          };
    ms.onRefresh = (token) => {
      if (token !== "refresh-r1") return { status: 400, body: { error: "invalid_grant" } };
      return {
        status: 200,
        body: { access_token: "at-2", refresh_token: "rt-2", expires_in: 3600 },
      };
    };
    expect(await (await admin.send("POST", `/external/${account?.id}/check`)).json()).toEqual({
      added: 0,
      failed: 0,
      status: "ok",
      reason: null,
    });
    expect(ms.refreshCalls).toEqual(["rt-1", "refresh-r1"]);

    // 刷新令牌也失效了（改了密码、撤销了授权）：状态变成需要重新授权
    ms.onRefresh = () => ({ status: 400, body: { error: "invalid_grant" } });
    ms.onDelta = () => ({ status: 401, body: {} });
    expect(await (await admin.send("POST", `/external/${account?.id}/check`)).json()).toEqual({
      added: 0,
      failed: 0,
      status: "reauth",
      reason: "invalid_grant",
    });
    expect((await accountsOf(admin))[0]).toMatchObject({ status: "reauth", statusReason: "invalid_grant" });
  });

  it("Graph 5xx 是暂时性错误：这一轮不前进 delta 位置，下次检查再试", async () => {
    await connect(admin);
    const account = (await accountsOf(admin))[0];
    const stored = await dbAccount();
    const t0 = (stored?.created_at ?? 0) + 1000;
    const inboxLink = "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=i-1";
    const junkLink = "https://graph.microsoft.com/v1.0/me/mailFolders/junkemail/messages/delta?$deltatoken=j-1";
    const goodRaw = () =>
      new Response(rawMail({ subject: "恢复了", text: "验证码 888888", from: "Site <no-reply@site.test>" }));
    const inboxOk = (url: string) => {
      if (url.includes("/junkemail/")) return deltaResponse([], junkLink);
      return deltaResponse([deltaItem("srv-1", new Date(t0))], inboxLink);
    };
    ms.onDelta = inboxOk;

    for (const status of [500, 502, 504]) {
      ms.onRaw = () => new Response("boom", { status });
      const res = await (await admin.send("POST", `/external/${account?.id}/check`)).json();
      expect(res).toEqual({ added: 0, failed: 0, status: "error", reason: "http" });
      const delta = await env.DB.prepare("SELECT inbox_delta FROM external_accounts").first<{
        inbox_delta: string | null;
      }>();
      expect(delta?.inbox_delta).toBeNull();
    }
    // 增量接口本身 502 也一样不前进
    ms.onDelta = (url) => (url.includes("/junkemail/") ? deltaResponse([], junkLink) : { status: 502, body: {} });
    expect(await (await admin.send("POST", `/external/${account?.id}/check`)).json()).toEqual({
      added: 0,
      failed: 0,
      status: "error",
      reason: "http",
    });

    // 微软恢复后，下次检查从原来的位置重新查，把这封信收进来
    ms.onDelta = inboxOk;
    ms.onRaw = () => goodRaw();
    expect(await (await admin.send("POST", `/external/${account?.id}/check`)).json()).toEqual({
      added: 1,
      failed: 0,
      status: "ok",
      reason: null,
    });
    const delta = await env.DB.prepare("SELECT inbox_delta FROM external_accounts").first<{
      inbox_delta: string | null;
    }>();
    expect(delta?.inbox_delta).toBe(inboxLink);
  });

  it("暂时失败的信记进待重试，下次检查先补收，成功后从列表移除", async () => {
    await connect(admin);
    const account = (await accountsOf(admin))[0];
    const stored = await dbAccount();
    const t0 = (stored?.created_at ?? 0) + 1000;
    const inboxLink = "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=i-1";
    const junkLink = "https://graph.microsoft.com/v1.0/me/mailFolders/junkemail/messages/delta?$deltatoken=j-1";
    ms.onDelta = (url) =>
      url.includes("/junkemail/")
        ? deltaResponse([], junkLink)
        : deltaResponse([deltaItem("retry-1", new Date(t0)), deltaItem("good-1", new Date(t0 + 1))], inboxLink);
    const huge = `Subject: hi\r\nX-Padding: ${"a".repeat(2.2 * 1024 * 1024)}\r\n\r\nbody`;
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    ms.onRaw = (id) => {
      if (id === "retry-1") return new Response(huge);
      return new Response(rawMail({ subject: "好信", text: "验证码 333333", from: "Site <no-reply@site.test>" }));
    };
    const first = await (await admin.send("POST", `/external/${account?.id}/check`)).json();
    expect(first).toEqual({ added: 1, failed: 0, status: "ok", reason: null });
    // delta 位置照常前进，后面的信不受影响
    const delta = await env.DB.prepare("SELECT inbox_delta FROM external_accounts").first<{
      inbox_delta: string | null;
    }>();
    expect(delta?.inbox_delta).toBe(inboxLink);
    // 日志里不记地址、令牌和信的内容
    const logged = errors.mock.calls
      .flat()
      .map((arg) => String(arg))
      .join("\n");
    expect(logged).not.toContain("person@outlook.com");
    expect(logged).not.toContain("at-1");

    // 下次检查：先重试列表里的信（这次成功了），再查 delta 里的新信
    ms.onDelta = (url) => {
      if (url.includes("/junkemail/")) {
        return deltaResponse(
          [],
          "https://graph.microsoft.com/v1.0/me/mailFolders/junkemail/messages/delta?$deltatoken=j-2",
        );
      }
      if (url.includes("i-1")) {
        return deltaResponse(
          [deltaItem("new-1", new Date(t0 + 2))],
          "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=i-2",
        );
      }
      return deltaResponse([], inboxLink);
    };
    const rawCalls: string[] = [];
    ms.onRaw = (id) => {
      rawCalls.push(id);
      return new Response(rawMail({ subject: id, text: "验证码 444444", from: "Site <no-reply@site.test>" }));
    };
    const second = await (await admin.send("POST", `/external/${account?.id}/check`)).json();
    expect(second).toEqual({ added: 2, failed: 0, status: "ok", reason: null });
    expect(rawCalls[0]).toBe("retry-1");
    expect(rawCalls).toContain("new-1");
    const rows = await env.DB.prepare("SELECT external_id FROM messages").all<{ external_id: string }>();
    expect(rows.results.map((row) => row.external_id).sort()).toEqual(["good-1", "new-1", "retry-1"]);

    // 再查一次：已经成功的信不再重试
    rawCalls.length = 0;
    ms.onDelta = (url) =>
      deltaResponse(
        [],
        url.includes("/junkemail/")
          ? "https://graph.microsoft.com/v1.0/me/mailFolders/junkemail/messages/delta?$deltatoken=j-3"
          : "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=i-3",
      );
    expect(await (await admin.send("POST", `/external/${account?.id}/check`)).json()).toEqual({
      added: 0,
      failed: 0,
      status: "ok",
      reason: null,
    });
    expect(rawCalls).toEqual([]);
  });

  it("暂时失败的信重试满 5 次还失败才放弃，算进失败数", async () => {
    await connect(admin);
    const account = (await accountsOf(admin))[0];
    const stored = await dbAccount();
    const t0 = (stored?.created_at ?? 0) + 1000;
    let round = 1;
    ms.onDelta = (url) => {
      if (url.includes("/junkemail/")) {
        return deltaResponse(
          [],
          "https://graph.microsoft.com/v1.0/me/mailFolders/junkemail/messages/delta?$deltatoken=j",
        );
      }
      if (url.includes("$filter=receivedDateTime")) {
        return deltaResponse(
          [deltaItem("bad-1", new Date(t0))],
          "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=i-1",
        );
      }
      round += 1;
      return deltaResponse(
        [],
        `https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=i-${round}`,
      );
    };
    ms.onRaw = () => new Response("bad", { status: 400 });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const check = async () => (await admin.send("POST", `/external/${account?.id}/check`)).json();

    // 第一次失败：进待重试列表，还不算放弃
    expect(await check()).toEqual({ added: 0, failed: 0, status: "ok", reason: null });
    expect(ms.rawCalls).toHaveLength(1);
    // 重试 1 到 4 次：还在列表里
    for (let i = 0; i < 4; i++) {
      expect(await check()).toEqual({ added: 0, failed: 0, status: "ok", reason: null });
    }
    expect(ms.rawCalls).toHaveLength(5);
    // 第 5 次重试还失败：放弃，算进失败数
    expect(await check()).toEqual({ added: 0, failed: 1, status: "ok", reason: null });
    expect(ms.rawCalls).toHaveLength(6);
    // 之后不再重试
    expect(await check()).toEqual({ added: 0, failed: 0, status: "ok", reason: null });
    expect(ms.rawCalls).toHaveLength(6);
    const logged = errors.mock.calls
      .flat()
      .map((arg) => String(arg))
      .join("\n");
    expect(logged).not.toContain("person@outlook.com");
    expect(logged).not.toContain("at-1");
  });

  it("取信返回 404 直接放弃，不进待重试也不算失败", async () => {
    await connect(admin);
    const account = (await accountsOf(admin))[0];
    const stored = await dbAccount();
    const t0 = (stored?.created_at ?? 0) + 1000;
    ms.onDelta = (url) =>
      url.includes("/junkemail/")
        ? deltaResponse([], "https://graph.microsoft.com/v1.0/me/mailFolders/junkemail/messages/delta?$deltatoken=j-1")
        : deltaResponse(
            [deltaItem("gone-1", new Date(t0)), deltaItem("good-1", new Date(t0 + 1))],
            "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=i-1",
          );
    ms.onRaw = (id) =>
      id === "gone-1"
        ? new Response("missing", { status: 404 })
        : new Response(rawMail({ subject: "好信", text: "验证码 999999", from: "Site <no-reply@site.test>" }));
    expect(await (await admin.send("POST", `/external/${account?.id}/check`)).json()).toEqual({
      added: 1,
      failed: 0,
      status: "ok",
      reason: null,
    });
    expect(ms.rawCalls.filter((id) => id === "gone-1")).toHaveLength(1);

    ms.onDelta = (url) =>
      deltaResponse(
        [],
        url.includes("/junkemail/")
          ? "https://graph.microsoft.com/v1.0/me/mailFolders/junkemail/messages/delta?$deltatoken=j-2"
          : "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=i-2",
      );
    expect(await (await admin.send("POST", `/external/${account?.id}/check`)).json()).toEqual({
      added: 0,
      failed: 0,
      status: "ok",
      reason: null,
    });
    expect(ms.rawCalls.filter((id) => id === "gone-1")).toHaveLength(1);

    // 待重试里的信之后变成 404：也直接拿掉，不再重试也不计失败
    ms.onDelta = (url) =>
      url.includes("/junkemail/")
        ? deltaResponse([], "https://graph.microsoft.com/v1.0/me/mailFolders/junkemail/messages/delta?$deltatoken=j-3")
        : url.includes("i-2")
          ? deltaResponse(
              [deltaItem("later-1", new Date(t0 + 2))],
              "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=i-3",
            )
          : deltaResponse([], "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=i-4");
    ms.onRaw = () => new Response("bad", { status: 403 });
    expect(await (await admin.send("POST", `/external/${account?.id}/check`)).json()).toEqual({
      added: 0,
      failed: 0,
      status: "ok",
      reason: null,
    });
    ms.onDelta = (url) =>
      deltaResponse(
        [],
        url.includes("/junkemail/")
          ? "https://graph.microsoft.com/v1.0/me/mailFolders/junkemail/messages/delta?$deltatoken=j-4"
          : "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=i-4",
      );
    ms.onRaw = () => new Response("missing", { status: 404 });
    expect(await (await admin.send("POST", `/external/${account?.id}/check`)).json()).toEqual({
      added: 0,
      failed: 0,
      status: "ok",
      reason: null,
    });
    expect(ms.rawCalls.filter((id) => id === "later-1")).toHaveLength(2);
    expect(await (await admin.send("POST", `/external/${account?.id}/check`)).json()).toEqual({
      added: 0,
      failed: 0,
      status: "ok",
      reason: null,
    });
    expect(ms.rawCalls.filter((id) => id === "later-1")).toHaveLength(2);
  });

  it("增量位置失效（410 或 syncStateNotFound）后从接入时间重新查", async () => {
    await connect(admin);
    const account = (await accountsOf(admin))[0];
    const stored = await dbAccount();
    const t0 = (stored?.created_at ?? 0) + 1000;
    const inboxOld = "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=old-inbox";
    const junkOld = "https://graph.microsoft.com/v1.0/me/mailFolders/junkemail/messages/delta?$deltatoken=old-junk";

    ms.onDelta = (url) => deltaResponse([], url.includes("/junkemail/") ? junkOld : inboxOld);
    expect(await (await admin.send("POST", `/external/${account?.id}/check`)).json()).toEqual({
      added: 0,
      failed: 0,
      status: "ok",
      reason: null,
    });

    // 410：清掉增量位置，按接入时间重新查
    ms.onDelta = (url) => {
      if (url === inboxOld) return { status: 410, body: {} };
      if (url.includes("/junkemail/")) {
        return deltaResponse(
          [],
          "https://graph.microsoft.com/v1.0/me/mailFolders/junkemail/messages/delta?$deltatoken=j-2",
        );
      }
      return deltaResponse(
        [deltaItem("after-410", new Date(t0))],
        "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=inbox-2",
      );
    };
    ms.onRaw = () =>
      new Response(rawMail({ subject: "410 后", text: "验证码 555555", from: "Site <no-reply@site.test>" }));
    expect(await (await admin.send("POST", `/external/${account?.id}/check`)).json()).toEqual({
      added: 1,
      failed: 0,
      status: "ok",
      reason: null,
    });
    expect(
      ms.graphCalls.filter((call) => call.url.includes("/inbox/") && call.url.includes("$filter=receivedDateTime"))
        .length,
    ).toBeGreaterThanOrEqual(2);

    // 400 + syncStateNotFound：同样重新查
    const inbox2 = "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=inbox-2";
    ms.onDelta = (url) => {
      if (url === inbox2) return { status: 400, body: { error: { code: "syncStateNotFound" } } };
      if (url.includes("/junkemail/")) {
        return deltaResponse(
          [],
          "https://graph.microsoft.com/v1.0/me/mailFolders/junkemail/messages/delta?$deltatoken=j-3",
        );
      }
      return deltaResponse(
        [deltaItem("after-sync-state", new Date(t0))],
        "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=inbox-3",
      );
    };
    expect(await (await admin.send("POST", `/external/${account?.id}/check`)).json()).toEqual({
      added: 1,
      failed: 0,
      status: "ok",
      reason: null,
    });
  });

  it("增量结果有下一页（@odata.nextLink）时接着翻完，再存最后的 deltaLink", async () => {
    await connect(admin);
    const account = (await accountsOf(admin))[0];
    const stored = await dbAccount();
    const t0 = (stored?.created_at ?? 0) + 1000;
    const page2 = "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$skiptoken=page-2";
    ms.onDelta = (url) => {
      if (url.includes("/junkemail/")) {
        return deltaResponse(
          [],
          "https://graph.microsoft.com/v1.0/me/mailFolders/junkemail/messages/delta?$deltatoken=j-1",
        );
      }
      if (url === page2) {
        return deltaResponse(
          [deltaItem("page-2-mail", new Date(t0 + 1))],
          "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=i-1",
        );
      }
      return { body: { value: [deltaItem("page-1-mail", new Date(t0))], "@odata.nextLink": page2 } };
    };
    ms.onRaw = () =>
      new Response(rawMail({ subject: "翻页", text: "验证码 666666", from: "Site <no-reply@site.test>" }));
    expect(await (await admin.send("POST", `/external/${account?.id}/check`)).json()).toEqual({
      added: 2,
      failed: 0,
      status: "ok",
      reason: null,
    });
    expect(ms.graphCalls.some((call) => call.url === page2)).toBe(true);
    const rows = await env.DB.prepare("SELECT external_id FROM messages ORDER BY received_at").all<{
      external_id: string;
    }>();
    expect(rows.results.map((row) => row.external_id)).toEqual(["page-1-mail", "page-2-mail"]);
  });

  it("绕过预检查直接入库同一封外部的信：唯一索引挡住，只收一份", async () => {
    await connect(admin);
    const account = (await accountsOf(admin))[0];
    const raw = () =>
      new Response(rawMail({ subject: "重复", text: "验证码 777777", from: "Site <no-reply@site.test>" }))
        .body as ReadableStream<Uint8Array>;
    const meta = {
      addressId: account?.addressId ?? 0,
      to: account?.address ?? "",
      from: "no-reply@site.test",
      rawSize: 0,
      keepRaw: false,
      receivedAt: new Date(),
      externalId: "dup-1",
      fromJunk: false,
    };
    const first = await hub(env).ingest(meta, raw());
    const second = await hub(env).ingest(meta, raw());
    expect(first.id).not.toBeNull();
    expect(second).toEqual({ id: null });
    const rows = await env.DB.prepare("SELECT external_id FROM messages").all<{ external_id: string }>();
    expect(rows.results).toEqual([{ external_id: "dup-1" }]);
  });

  it("重新授权保存令牌排在这个号的检查后面，不会被旧检查的失败覆盖", async () => {
    await connect(admin, { email: "person@outlook.com" });
    const account = (await accountsOf(admin))[0];
    let releaseDelta = () => {};
    const deltaGate = new Promise<void>((resolve) => {
      releaseDelta = resolve;
    });
    let deltaStarted = () => {};
    const reached = new Promise<void>((resolve) => {
      deltaStarted = resolve;
    });
    ms.onDeltaStart = deltaStarted;
    ms.onDeltaGate = deltaGate;
    ms.onDelta = () => ({ status: 401, body: {} });
    ms.onRefresh = () => ({ status: 400, body: { error: "invalid_grant" } });

    const checkPromise = admin
      .send("POST", `/external/${account?.id}/check`)
      .then(async (res) => ({ status: res.status, body: await res.json() }));
    await reached;

    // 检查还卡着的时候，同一个号重新输码登录
    ms.poll = "ok";
    ms.email = "person@outlook.com";
    const started = await (await admin.send("POST", "/external/device")).json<StartBody>();
    let pollFinished = false;
    const pollPromise = admin
      .send("POST", `/external/device/${started.sessionId}/poll`, { categoryId: INBOX_CATEGORY_ID })
      .then(async (res) => {
        pollFinished = true;
        return { status: res.status, body: await res.json() };
      });
    await new Promise((resolve) => setTimeout(resolve, 80));
    // 旧检查还没完：新的令牌先不写进去
    expect(pollFinished).toBe(false);

    ms.onDeltaStart = null;
    ms.onDeltaGate = null;
    releaseDelta();
    const checkResult = await checkPromise;
    expect(checkResult.body).toEqual({ added: 0, failed: 0, status: "reauth", reason: "invalid_grant" });
    const pollResult = await pollPromise;
    expect(pollResult.body).toMatchObject({ status: "done", reauthorized: true });
    expect((await accountsOf(admin))[0]).toMatchObject({ status: "ok", statusReason: null });
  });
});

describe("和现有功能的衔接", () => {
  it("开放 API 能按这个地址取验证码；「邮箱管理」和域名列表不显示外部邮箱", async () => {
    await connect(admin);
    const stored = await dbAccount();
    const account = (await accountsOf(admin))[0];
    const t1 = (stored?.created_at ?? 0) + 1000;
    const t2 = t1 + 1000;
    ms.onDelta = (url) =>
      deltaResponse(
        url.includes("/junkemail/") ? [deltaItem("m-2", new Date(t2))] : [deltaItem("m-1", new Date(t1))],
        url.includes("/junkemail/")
          ? "https://graph.microsoft.com/v1.0/me/mailFolders/junkemail/messages/delta?$deltatoken=j-1"
          : "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=i-1",
      );
    ms.onRaw = (id) =>
      new Response(
        rawMail({
          from: "Site <no-reply@site.test>",
          subject: id === "m-2" ? "新验证码" : "旧验证码",
          text: id === "m-2" ? "验证码 222222" : "验证码 111111",
        }),
      );
    expect(await (await admin.send("POST", `/external/${account?.id}/check`)).json()).toMatchObject({
      added: 2,
      failed: 0,
    });

    // 存储页：外部邮箱像普通邮箱一样按地址单独列出，不混进未认领
    const storage = await (await admin.get("/storage")).json<{
      top: { kind: string; id: number | null; address: string | null; count: number }[];
    }>();
    expect(storage.top).toHaveLength(1);
    expect(storage.top[0]).toMatchObject({
      kind: "external",
      id: account?.addressId,
      address: "person@outlook.com",
      count: 2,
    });

    // 开放 API：按这个地址取最新验证码
    const keyRes = await admin.send("POST", "/api-keys", {
      name: "脚本",
      permission: "read",
      scope: "all",
      password: PASSWORD,
    });
    expect(keyRes.status).toBe(200);
    const { key } = await keyRes.json<{ key: string }>();
    const latest = await (
      await admin.call("/open/latest?address=person%40outlook.com", { headers: { authorization: `Bearer ${key}` } })
    ).json<{ found: boolean; code?: string }>();
    expect(latest).toMatchObject({ found: true, code: "222222" });

    // 「邮箱管理」的列表和总数里都没有外部邮箱
    const mailboxes = await (await admin.get("/mailboxes")).json<{ mailboxes: { address: string }[] }>();
    expect(mailboxes.mailboxes).toEqual([]);
    const totals = await (await admin.get("/mailboxes/totals")).json<{ totals: { id: number }[] }>();
    expect(totals.totals).toEqual([]);

    // 占位域也不能用来新建普通邮箱；添了真域名以后照常建
    const noDomain = await admin.send("POST", "/mailboxes", { localPart: "hello", memo: "", categoryId: 1 });
    expect(noDomain.status).toBe(404);
    expect(await noDomain.json()).toEqual({ error: "domain_not_found" });

    // 开放 API 也不能在占位域下新建地址：点名占位域、或者不指定域名（默认会挑占位域）都不行
    const writeRes = await admin.send("POST", "/api-keys", {
      name: "建号",
      permission: "write",
      scope: "all",
      password: PASSWORD,
    });
    expect(writeRes.status).toBe(200);
    const { key: writeKey } = await writeRes.json<{ key: string }>();
    const openCreate = (body: unknown) =>
      admin.call("/open/addresses", {
        method: "POST",
        headers: { authorization: `Bearer ${writeKey}`, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const named = await openCreate({ prefix: "hi", domain: "external.invalid" });
    expect(named.status).toBe(404);
    expect(await named.json()).toEqual({ error: "domain_not_found" });
    const defaulted = await openCreate({ prefix: "hi" });
    expect(defaulted.status).toBe(404);
    expect(await defaulted.json()).toEqual({ error: "domain_not_found" });
    const addressCount = await env.DB.prepare("SELECT count(*) AS n FROM addresses").first<{ n: number }>();
    expect(addressCount?.n).toBe(1);
    const added = await admin.send("POST", "/domains", { name: "example.com" });
    const domainId = (await added.json<{ domain: { id: number } }>()).domain.id;
    const created = await admin.send("POST", "/mailboxes", { localPart: "hello", domainId, memo: "", categoryId: 1 });
    expect(created.status).toBe(201);
    expect((await created.json<{ mailbox: { address: string } }>()).mailbox.address).toBe("hello@example.com");
    const domains = await (await admin.get("/domains")).json<{ domains: { name: string }[] }>();
    expect(domains.domains.map((d) => d.name)).toEqual(["example.com"]);
  });

  it("Cloudflare 收信入口不收外部邮箱地址的来信，也不把占位域当引导测试域", async () => {
    await connect(admin);
    const mail = fakeEmail("setup-check@external.invalid", rawMail({ subject: "hi", text: "hi" }));
    await handleEmail(mail.message, env, {} as ExecutionContext);
    expect(mail.rejectedWith()).toBe(REJECT_UNKNOWN);
    const setup = await (await admin.get("/setup")).json<{ testMail: unknown }>();
    expect(setup.testMail).toBeNull();

    const direct = fakeEmail("person@outlook.com", rawMail({ subject: "hi", text: "hi" }));
    await handleEmail(direct.message, env, {} as ExecutionContext);
    expect(direct.rejectedWith()).toBe(REJECT_UNKNOWN);
    expect((await env.DB.prepare("SELECT count(*) AS n FROM messages").first<{ n: number }>())?.n).toBe(0);
  });
});

describe("加密钥匙和出错处理", () => {
  it("第一次并发加密只用一把钥匙，不会生成两把", async () => {
    const store = new MemoryStore();
    await Promise.all([ensureTokenKey(store), ensureTokenKey(store), ensureTokenKey(store)]);
    expect(store.puts).toHaveLength(1);
    await ensureTokenKey(store);
    expect(store.puts).toHaveLength(1);
  });

  it("DO 抛错时只记一句通用错误、返回通用错误，不把错误原文带出来", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = {
      idFromName: () => "hub",
      get: () => ({
        deviceStart: async () => {
          throw new Error("LEAK person@outlook.com token-cipher");
        },
        devicePoll: async () => {
          throw new Error("LEAK person@outlook.com token-cipher");
        },
        check: async () => {
          throw new Error("LEAK person@outlook.com token-cipher");
        },
      }),
    } as unknown as DurableObjectNamespace<ExternalHub>;
    const c = client("203.0.113.9", {}, envWith({ EXTERNAL: broken }));
    expect((await c.send("POST", "/auth/login", { password: PASSWORD })).status).toBe(200);
    const res = await c.send("POST", `/external/device/${crypto.randomUUID()}/poll`, { categoryId: 1 });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "internal" });
    const logged = errors.mock.calls
      .flat()
      .map((arg) => String(arg))
      .join("\n");
    expect(logged).not.toContain("LEAK");
    expect(logged).not.toContain("person@outlook.com");
    expect(logged).toContain("external mailbox request failed");
  });
});
