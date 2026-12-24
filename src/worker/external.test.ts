import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { INBOX_CATEGORY_ID } from "../shared/rules";
import { sha256Hex } from "./crypto";
import { getDb } from "./db";
import { handleEmail } from "./email";
import { listExternalAccounts, saveExternalAccount } from "./external/accounts";
import { checkAccount, type ExternalStore, ensureTokenKey } from "./external/core";
import type { ExternalHub } from "./external/hub";
import { ORIGIN_KEY, originProblem, pushSummary } from "./external/push";
import { ExternalService, nextDelayMs } from "./external/service";
import { QueryCounter, RequestBudget } from "./external/types";
import { REJECT_UNKNOWN } from "./mail/recipient";
import { hub } from "./realtime";
import { originOf } from "./routes/external";
import { sweepRawOrphans } from "./storage";
import {
  type Client,
  clearData,
  client,
  envWith,
  fakeEmail,
  PASSWORD,
  rawMail,
  readPlans,
  spyDb,
} from "./test/helpers";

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
  /** 向 /devicecode 要码时带的参数（看用的是哪个应用编号） */
  devicecodeParams: URLSearchParams[];
  /** 自己决定 /devicecode 怎么答；不设就给码 */
  onDeviceCode: (() => { status: number; body: unknown }) | null;
  /** 输码轮询时自己决定怎么答（比如应用编号有问题）；不设就按 poll 来 */
  pollAnswer: { status: number; body: unknown } | null;
  /** 复制网址授权：用授权码换令牌的请求；自己决定怎么答，不设就给令牌 */
  authCodeCalls: URLSearchParams[];
  onAuthCode: ((params: URLSearchParams) => { status: number; body: unknown }) | null;
  tokenCalls: URLSearchParams[];
  refreshCalls: string[];
  graphCalls: { url: string; auth: string | null; prefer: string | null }[];
  /** 对 /subscriptions 的请求（新信订阅）：不算进 graphCalls */
  subCalls: { method: string; path: string; body: Record<string, unknown> | null; auth: string | null }[];
  /** 自己决定订阅接口怎么答；不设就按成功答 */
  onSubscription:
    | ((call: FakeMicrosoft["subCalls"][number]) => { status: number; body?: unknown; headers?: HeadersInit })
    | null;
  rawCalls: string[];
  /** 发出去的对外请求一共多少个（微软所有接口加自己的接收地址）：用来核对每轮不超额 */
  total: number;
  /** 访问自己站点的接收地址（建订阅失败后的自查）怎么答；不设就像连不上 */
  onSelf: (() => Response) | null;
  onRefresh: ((refreshToken: string) => { status: number; body: unknown; headers?: HeadersInit }) | null;
  onDelta: ((url: string, auth: string | null) => { status?: number; body: unknown; headers?: HeadersInit }) | null;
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
    devicecodeParams: [],
    onDeviceCode: null,
    pollAnswer: null,
    authCodeCalls: [],
    onAuthCode: null,
    tokenCalls: [],
    refreshCalls: [],
    graphCalls: [],
    subCalls: [],
    onSubscription: null,
    total: 0,
    onSelf: null,
    rawCalls: [],
    onRefresh: null,
    onDelta: null,
    onRaw: null,
    onDeltaGate: null,
    onDeltaStart: null,
    async handle(input, init) {
      const url = new URL(input instanceof Request ? input.url : String(input));
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      ms.total += 1;
      if (url.hostname === "mail.test") {
        if (ms.onSelf) return ms.onSelf();
        throw new TypeError("fetch failed");
      }
      if (url.hostname === AUTHORITY) {
        if (url.pathname.endsWith("/devicecode")) {
          ms.devicecodeCalls += 1;
          ms.devicecodeParams.push(new URLSearchParams(String(init?.body ?? "")));
          if (ms.onDeviceCode) {
            const answer = ms.onDeviceCode();
            return Response.json(answer.body, { status: answer.status });
          }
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
          if (params.get("grant_type") === "authorization_code") {
            ms.authCodeCalls.push(params);
            if (ms.onAuthCode) {
              const answer = ms.onAuthCode(params);
              return Response.json(answer.body, { status: answer.status });
            }
            return Response.json({
              access_token: "at-url",
              refresh_token: "rt-url",
              expires_in: 3600,
              id_token: idToken(ms.email, ms.oid),
            });
          }
          if (params.get("grant_type") === "urn:ietf:params:oauth:grant-type:device_code") {
            if (ms.pollAnswer) return Response.json(ms.pollAnswer.body, { status: ms.pollAnswer.status });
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
              return Response.json(answer.body, { status: answer.status, headers: answer.headers });
            }
            const n = ms.refreshCalls.length;
            return Response.json({ access_token: `access-r${n}`, refresh_token: `refresh-r${n}`, expires_in: 3600 });
          }
        }
      }
      if (url.hostname === GRAPH_HOST && url.pathname.startsWith("/v1.0/subscriptions")) {
        const method = init?.method ?? "GET";
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
        const call = { method, path: url.pathname, body, auth: headers.get("authorization") };
        ms.subCalls.push(call);
        if (ms.onSubscription) {
          const answer = ms.onSubscription(call);
          return new Response(answer.body === undefined ? null : JSON.stringify(answer.body), {
            status: answer.status,
            headers: answer.headers,
          });
        }
        if (method === "POST" && url.pathname === "/v1.0/subscriptions") {
          return Response.json(
            { id: `sub-${ms.subCalls.length}`, expirationDateTime: body?.expirationDateTime },
            { status: 201 },
          );
        }
        if (method === "PATCH") return Response.json({ expirationDateTime: body?.expirationDateTime });
        return new Response(null, { status: 204 });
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
          return Response.json(answer.body, { status: answer.status ?? 200, headers: answer.headers });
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
  /** 一共写进去多少字节（按 JSON 算）：看有没有"每动一下就整份重写" */
  bytes = 0;
  async get<T>(key: string) {
    return this.map.get(key) as T | undefined;
  }
  async put<T>(key: string, value: T) {
    // Durable Object 单个值最多 128 KiB：超了真的会抛错，假存储也一样
    const size = JSON.stringify(value).length;
    if (size > 128 * 1024) throw new RangeError("value too large");
    this.bytes += size;
    this.puts.push(key);
    this.map.set(key, value);
  }
  async delete(keys: string | string[]) {
    const list = Array.isArray(keys) ? keys : [keys];
    // 一次最多删 128 个键，Durable Object 也是这样
    if (list.length > 128) throw new RangeError("too many keys");
    for (const key of list) this.map.delete(key);
  }
  async list<T>({ prefix, limit }: { prefix: string; limit?: number }) {
    return new Map(
      [...this.map]
        .filter(([key]) => key.startsWith(prefix))
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .slice(0, limit) as [string, T][],
    );
  }
}

let ms: FakeMicrosoft;
let admin: Client;
/** 测试里替掉真正的 ExternalHub（它跑在另一个隔离环境里，测试里的假 fetch 进不去）：逻辑和排队都一样，闹钟只记下时间 */
let store: MemoryStore;
let service: ExternalService;
let alarms: number[];
let hubEnv: Env;

beforeEach(async () => {
  await clearData();
  ms = freshMicrosoft();
  vi.spyOn(globalThis, "fetch").mockImplementation(ms.handle);
  store = new MemoryStore();
  alarms = [];
  service = new ExternalService(store, env, async (at) => {
    alarms.push(at);
  });
  const fakeNamespace = {
    idFromName: () => "hub",
    get: () => service,
  } as unknown as DurableObjectNamespace<ExternalHub>;
  hubEnv = envWith({ EXTERNAL: fakeNamespace });
  admin = client("203.0.113.1", {}, hubEnv);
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
      unread: 0,
      lastMailAt: null,
    });
    // 共用列表里不带封数（每次来信都会重拉它）；封数在单独的接口里
    expect(accounts[0]).not.toHaveProperty("messages");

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
    expect(await res.json()).toEqual({ added: 2, failed: 0, status: "ok", reason: null, more: false });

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

    // 账号列表：未读、最近新信时间（用 Outlook 的时间）；封数单独取，回收站里的不算
    const [listed] = await accountsOf(admin);
    expect(listed).toMatchObject({ unread: 2, lastMailAt: junkAt });
    expect(listed).not.toHaveProperty("messages");
    const totals = async () =>
      (await (await admin.get("/external/totals")).json<{ totals: { id: number; messages: number }[] }>()).totals;
    expect(await totals()).toEqual([{ id: listed?.id, messages: 2 }]);
    await env.DB.prepare("UPDATE messages SET deleted_at = ? WHERE id = (SELECT min(id) FROM messages)")
      .bind(Date.now())
      .run();
    expect(await totals()).toEqual([{ id: listed?.id, messages: 1 }]);
    await env.DB.prepare("UPDATE messages SET deleted_at = NULL").run();

    // 再点一次：增量位置已经存下来了，没有新信
    ms.onDelta = (url) =>
      deltaResponse(
        [],
        url.includes("/junkemail/")
          ? "https://graph.microsoft.com/v1.0/me/mailFolders/junkemail/messages/delta?$deltatoken=junk-2"
          : "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=inbox-2",
      );
    const again = await (await admin.send("POST", `/external/${account?.id}/check`)).json();
    expect(again).toEqual({ added: 0, failed: 0, status: "ok", reason: null, more: false });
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
      more: false,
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
      more: false,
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
      more: false,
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
      more: false,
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
      expect(res).toEqual({ added: 0, failed: 0, status: "error", reason: "http", more: false });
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
      more: false,
    });

    // 微软恢复后，下次检查从原来的位置重新查，把这封信收进来
    ms.onDelta = inboxOk;
    ms.onRaw = () => goodRaw();
    expect(await (await admin.send("POST", `/external/${account?.id}/check`)).json()).toEqual({
      added: 1,
      failed: 0,
      status: "ok",
      reason: null,
      more: false,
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
    expect(first).toEqual({ added: 1, failed: 0, status: "ok", reason: null, more: false });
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
    expect(second).toEqual({ added: 2, failed: 0, status: "ok", reason: null, more: false });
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
      more: false,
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
    expect(await check()).toEqual({ added: 0, failed: 0, status: "ok", reason: null, more: false });
    expect(ms.rawCalls).toHaveLength(1);
    // 重试 1 到 4 次：还在列表里
    for (let i = 0; i < 4; i++) {
      expect(await check()).toEqual({ added: 0, failed: 0, status: "ok", reason: null, more: false });
    }
    expect(ms.rawCalls).toHaveLength(5);
    // 第 5 次重试还失败：放弃，算进失败数
    expect(await check()).toEqual({ added: 0, failed: 1, status: "ok", reason: null, more: false });
    expect(ms.rawCalls).toHaveLength(6);
    // 之后不再重试
    expect(await check()).toEqual({ added: 0, failed: 0, status: "ok", reason: null, more: false });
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
      more: false,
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
      more: false,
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
      more: false,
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
      more: false,
    });
    expect(ms.rawCalls.filter((id) => id === "later-1")).toHaveLength(2);
    expect(await (await admin.send("POST", `/external/${account?.id}/check`)).json()).toEqual({
      added: 0,
      failed: 0,
      status: "ok",
      reason: null,
      more: false,
    });
    expect(ms.rawCalls.filter((id) => id === "later-1")).toHaveLength(2);
  });

  it("增量位置失效（410 或 syncStateNotFound）后，这个文件夹重新查（刚接入时就是从接入时间起）", async () => {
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
      more: false,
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
      more: false,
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
      more: false,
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
      more: false,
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
    // 立即检查先强制换一次令牌（第一次成功）；增量被拒后再换，这次才被微软说失效
    let refreshes = 0;
    ms.onRefresh = () =>
      ++refreshes === 1
        ? { status: 200, body: { access_token: "access-forced", refresh_token: "refresh-forced", expires_in: 3600 } }
        : { status: 400, body: { error: "invalid_grant" } };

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
    expect(checkResult.body).toEqual({ added: 0, failed: 0, status: "reauth", reason: "invalid_grant", more: false });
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

// ───────────────────────────── 推送和定时兜底 ─────────────────────────────

const emptyDelta = (url: string) =>
  deltaResponse(
    [],
    `https://graph.microsoft.com/v1.0/me/mailFolders/${url.includes("/junkemail") ? "junkemail" : "inbox"}/messages/delta?$deltatoken=t`,
  );

const accountRow = () =>
  env.DB.prepare(
    `SELECT id, status, status_reason, next_check_at, subscription_id, subscription_secret, subscription_expires_at,
            push_origin, push_reason, inbox_delta FROM external_accounts ORDER BY id`,
  ).first<{
    id: number;
    status: string;
    status_reason: string | null;
    next_check_at: number | null;
    subscription_id: string | null;
    subscription_secret: string | null;
    subscription_expires_at: number | null;
    push_origin: string | null;
    push_reason: string | null;
    inbox_delta: string | null;
  }>();

/** 接上一个号并跑一轮检查，让它建好订阅；返回订阅用的 clientState（假微软记下的） */
async function connectSubscribed() {
  await connect(admin);
  ms.onDelta = (url) => emptyDelta(url);
  await service.runDue();
  const created = ms.subCalls.find((call) => call.method === "POST" && call.path === "/v1.0/subscriptions");
  return { clientState: String(created?.body?.clientState), created };
}

/** 一个不带密钥、不带登录的客户端（微软的通知就是这样来的），接口跑在假的 ExternalHub 上 */
const microsoft = () => client("198.51.100.7", {}, hubEnv);

const hookBody = (value: Record<string, unknown>[]) => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ value }),
});

/** 通知路由只把号标成马上该查，检查由闹钟来做：等标记做完，再替闹钟响一次 */
const watchNotify = () => {
  const spy = vi.spyOn(service, "notify");
  return {
    spy,
    done: async () => {
      await Promise.all(spy.mock.results.map((result) => result.value));
      await service.alarm();
    },
  };
};

describe("推送：接收地址", () => {
  it("验证请求原样回显 validationToken（纯文本），不要密钥也不要登录，不被跨站保护拦下", async () => {
    const res = await microsoft().call(`/open/hooks/outlook?validationToken=${encodeURIComponent("abc def+1:")}`, {
      method: "POST",
      // 微软的验证请求就是这样：纯文本、没有来源头、没有请求体
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toMatch(/^text\/plain/);
    expect(await res.text()).toBe("abc def+1:");
    // 太长的当成乱发的请求
    const tooLong = await microsoft().call(`/open/hooks/outlook?validationToken=${"a".repeat(5000)}`, {
      method: "POST",
    });
    expect(tooLong.status).toBe(400);
  });

  it("clientState 对不上、订阅编号不认识的通知直接丢掉：回 202，但不会去取信", async () => {
    const { clientState } = await connectSubscribed();
    const watch = watchNotify();
    const callsBefore = ms.total;

    for (const value of [
      { subscriptionId: "sub-1", clientState: "not-the-secret", changeType: "created" },
      { subscriptionId: "sub-unknown", clientState, changeType: "created" },
      { subscriptionId: "sub-1", changeType: "created" },
      { subscriptionId: "sub-1", clientState, changeType: "updated" },
    ]) {
      const res = await microsoft().call("/open/hooks/outlook", hookBody([value]));
      expect(res.status).toBe(202);
    }
    // 格式不对的请求体
    expect((await microsoft().call("/open/hooks/outlook", { method: "POST", body: "not json" })).status).toBe(400);
    await watch.done();
    expect(watch.spy).not.toHaveBeenCalled();
    expect(ms.total).toBe(callsBefore);
  });

  it("正常通知 3 秒内回 202，之后马上去取信；一连串通知只排一次检查", async () => {
    const { clientState } = await connectSubscribed();
    const account = await accountRow();
    const watch = watchNotify();
    ms.onDelta = (url) =>
      url.includes("/junkemail")
        ? emptyDelta(url)
        : deltaResponse(
            [deltaItem("push-1", new Date())],
            "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=t2",
          );
    ms.onRaw = () =>
      new Response(rawMail({ from: "Site <no-reply@site.test>", subject: "推送来的", text: "验证码 246810" }));
    const deltaCalls = () => ms.graphCalls.filter((call) => call.url.includes("/messages/delta")).length;
    const before = deltaCalls();

    const started = Date.now();
    const res = await microsoft().call(
      "/open/hooks/outlook",
      hookBody([
        { subscriptionId: "sub-1", clientState, changeType: "created" },
        { subscriptionId: "sub-1", clientState, changeType: "created" },
        { subscriptionId: "sub-1", clientState, changeType: "created" },
      ]),
    );
    expect(res.status).toBe(202);
    expect(Date.now() - started).toBeLessThan(3000);
    await watch.done();
    expect(watch.spy.mock.calls[0]?.[0]).toEqual([{ accountId: account?.id, kind: "created" }]);

    const mails = await env.DB.prepare("SELECT subject, code, external_id FROM messages").all<{
      subject: string;
      code: string;
      external_id: string;
    }>();
    expect(mails.results).toEqual([{ subject: "推送来的", code: "246810", external_id: "push-1" }]);
    // 收件箱、垃圾箱各查一次就够
    expect(deltaCalls() - before).toBe(2);
  });

  it("missed：补查这个号；reauthorizationRequired：换新令牌再重新授权订阅；subscriptionRemoved：重建订阅", async () => {
    const { clientState } = await connectSubscribed();
    const account = await accountRow();
    const deltaCalls = () => ms.graphCalls.filter((call) => call.url.includes("/messages/delta")).length;
    const send = async (lifecycleEvent: string) => {
      const watch = watchNotify();
      const res = await microsoft().call(
        "/open/hooks/outlook",
        hookBody([{ subscriptionId: account?.subscription_id, clientState, lifecycleEvent }]),
      );
      expect(res.status).toBe(202);
      await watch.done();
      watch.spy.mockRestore();
    };

    // missed：对这个号跑一遍增量查询
    const deltaBefore = deltaCalls();
    await send("missed");
    expect(deltaCalls() - deltaBefore).toBe(2);

    // reauthorizationRequired：强制换一次新令牌，再对这条订阅 reauthorize（不是续期）
    const refreshBefore = ms.refreshCalls.length;
    const subBefore = ms.subCalls.length;
    await send("reauthorizationRequired");
    expect(ms.refreshCalls.length - refreshBefore).toBe(1);
    const reauth = ms.subCalls.slice(subBefore);
    expect(reauth.map((call) => `${call.method} ${call.path}`)).toEqual(["POST /v1.0/subscriptions/sub-1/reauthorize"]);
    expect(reauth[0]?.auth).toBe(`Bearer access-r${ms.refreshCalls.length}`);

    // subscriptionRemoved：旧的记录作废，重新建一条，并把停摆期间的信补查回来
    const subBeforeRemoved = ms.subCalls.length;
    const deltaBeforeRemoved = deltaCalls();
    await send("subscriptionRemoved");
    expect(ms.subCalls.slice(subBeforeRemoved).map((call) => `${call.method} ${call.path}`)).toEqual([
      "POST /v1.0/subscriptions",
    ]);
    expect(deltaCalls() - deltaBeforeRemoved).toBe(2);
    const row = await accountRow();
    expect(row?.subscription_id).toBe(`sub-${ms.subCalls.length}`);
    expect(row?.subscription_id).not.toBe(account?.subscription_id);
  });
});

describe("推送：建订阅、续订阅、收不到推送", () => {
  it("接入后建一条 /me/messages 的订阅，带生命周期通知地址；clientState 只存哈希；站点地址和到期时间存下来", async () => {
    const { clientState, created } = await connectSubscribed();
    expect(created?.body).toMatchObject({
      changeType: "created",
      resource: "/me/messages",
      notificationUrl: "https://mail.test/api/open/hooks/outlook",
      lifecycleNotificationUrl: "https://mail.test/api/open/hooks/outlook",
    });
    expect(clientState.length).toBeGreaterThanOrEqual(16);
    expect(clientState.length).toBeLessThanOrEqual(128);
    // Outlook 邮件订阅最长不到 7 天（10080 分钟）
    const asked = Date.parse(String(created?.body?.expirationDateTime)) - Date.now();
    expect(asked).toBeGreaterThan(5 * 86_400_000);
    expect(asked).toBeLessThan(7 * 86_400_000);

    const row = await accountRow();
    expect(row).toMatchObject({ subscription_id: "sub-1", push_origin: "https://mail.test", push_reason: null });
    expect(row?.subscription_secret).toBe(await sha256Hex(clientState));
    expect(row?.subscription_secret).not.toBe(clientState);

    const view = await (await admin.get("/external/receiving")).json<{ push: Record<string, unknown> }>();
    expect(view.push).toMatchObject({ state: "ok", reason: null, ok: 1, failed: 0 });
  });

  it("订阅快到期（不到三天）时续上；微软说订阅已经没了就重建；站点地址变了就删旧的建新的", async () => {
    await connectSubscribed();
    const soon = Date.now() + 86_400_000;
    await env.DB.prepare("UPDATE external_accounts SET subscription_expires_at = ?").bind(soon).run();
    const id = (await accountRow())?.id as number;

    const subBefore = ms.subCalls.length;
    await service.check(id);
    expect(ms.subCalls.slice(subBefore).map((call) => `${call.method} ${call.path}`)).toEqual([
      "PATCH /v1.0/subscriptions/sub-1",
    ]);
    expect(((await accountRow())?.subscription_expires_at ?? 0) - Date.now()).toBeGreaterThan(5 * 86_400_000);

    // 续的时候微软说没有这条订阅：丢掉记录，重新建一条
    await env.DB.prepare("UPDATE external_accounts SET subscription_expires_at = ?").bind(soon).run();
    ms.onSubscription = (call) =>
      call.method === "PATCH"
        ? { status: 404, body: {} }
        : { status: 201, body: { id: "sub-new", expirationDateTime: call.body?.expirationDateTime } };
    const rebuildFrom = ms.subCalls.length;
    await service.check(id);
    expect(ms.subCalls.slice(rebuildFrom).map((call) => `${call.method} ${call.path}`)).toEqual([
      "PATCH /v1.0/subscriptions/sub-1",
      "POST /v1.0/subscriptions",
    ]);
    expect((await accountRow())?.subscription_id).toBe("sub-new");

    // 站点地址变了（比如从 workers.dev 换到自己的域名）：删掉旧的，按新地址建
    ms.onSubscription = null;
    await store.put(ORIGIN_KEY, "https://other.example.com");
    const moveFrom = ms.subCalls.length;
    await service.check(id);
    const moved = ms.subCalls.slice(moveFrom);
    expect(moved.map((call) => `${call.method} ${call.path}`)).toEqual([
      "DELETE /v1.0/subscriptions/sub-new",
      "POST /v1.0/subscriptions",
    ]);
    expect(moved[1]?.body?.notificationUrl).toBe("https://other.example.com/api/open/hooks/outlook");
    expect((await accountRow())?.push_origin).toBe("https://other.example.com");
  });

  it("本机、不是 HTTPS 的地址：不去建订阅，记下原因，定时检查照常；换成公网地址后自动建", async () => {
    await connect(admin);
    ms.onDelta = (url) => emptyDelta(url);
    // 管理员第一次是在本机打开的（记着的站点地址是本机）
    await store.put(ORIGIN_KEY, "http://localhost:5173");
    await service.runDue();
    expect(ms.subCalls).toHaveLength(0);
    expect(await accountRow()).toMatchObject({
      push_reason: "local",
      push_origin: "http://localhost:5173",
      status: "ok",
    });
    // （测试请求自己的地址是公网的，所以这里直接按本机地址算一遍状态）
    expect(await pushSummary(getDb(env), "http://localhost:5173")).toMatchObject({
      state: "fallback",
      reason: "local",
    });

    // 记着的地址本身用不了，所以换个地址打开就会换成新的。用 x-forwarded-proto 说明是 http：站点地址按它取，不是 HTTPS
    const plain = await (await admin.call("/external/receiving", { headers: { "x-forwarded-proto": "http" } })).json<{
      push: Record<string, unknown>;
    }>();
    expect(plain.push).toMatchObject({ state: "fallback", reason: "not_https" });
    expect(await store.get(ORIGIN_KEY)).toBe("http://mail.test");

    // 管理员改从公网 HTTPS 地址打开设置页：马上有号等着重建，一轮检查后订阅建好
    const view = await (await admin.call("/external/receiving", { headers: { "x-forwarded-proto": "https" } })).json<{
      push: Record<string, unknown>;
    }>();
    expect(view.push).toMatchObject({ state: "pending" });
    await service.runDue(Date.now() + 60_000);
    expect(ms.subCalls.map((call) => call.method)).toEqual(["POST"]);
    expect((await accountRow())?.push_reason).toBeNull();
    const ok = await (await admin.get("/external/receiving")).json<{ push: Record<string, unknown> }>();
    expect(ok.push).toMatchObject({ state: "ok" });
  });

  it("站点地址的判断：本机、局域网、非 HTTPS 的不行；隧道后面的 https 按 x-forwarded-proto 取", () => {
    expect(originProblem("https://mail.example.com")).toBeNull();
    expect(originProblem("https://abc-def.trycloudflare.com")).toBeNull();
    for (const local of [
      "http://localhost:5173",
      "https://localhost",
      "http://127.0.0.1:8787",
      "https://192.168.1.5",
      "https://my-nas.local",
      "http://[::1]:5173",
      "https://10.0.0.8",
    ]) {
      expect(originProblem(local)).toBe("local");
    }
    expect(originProblem("http://mail.example.com")).toBe("not_https");

    expect(originOf("http://abc.trycloudflare.com/api/external/receiving", "https")).toBe(
      "https://abc.trycloudflare.com",
    );
    expect(originOf("http://abc.trycloudflare.com/api/x", "https, http")).toBe("https://abc.trycloudflare.com");
    expect(originOf("https://mail.example.com/api/x", undefined)).toBe("https://mail.example.com");
    expect(originOf("https://mail.example.com/api/x", "ftp")).toBe("https://mail.example.com");
  });

  it("微软校验没过：自己请求一次接收地址，被 Access 拦了记 access，连不上记 unreachable；一小时内不重复试", async () => {
    await connect(admin);
    ms.onDelta = (url) => emptyDelta(url);
    ms.onSubscription = () => ({ status: 400, body: { error: { code: "ValidationError" } } });
    // 自己请求自己：回的是 Access 的跳转
    ms.onSelf = () =>
      new Response(null, { status: 302, headers: { location: "https://team.cloudflareaccess.com/login" } });
    await service.runDue();
    expect(await accountRow()).toMatchObject({ push_reason: "access", subscription_id: null, status: "ok" });
    const blocked = await (await admin.get("/external/receiving")).json<{ push: Record<string, unknown> }>();
    expect(blocked.push).toMatchObject({ state: "fallback", reason: "access", failed: 1 });

    // 一小时内同一个地址不再重复建（定时检查照常跑）
    const postsBefore = ms.subCalls.length;
    await service.runDue(Date.now() + 40 * 60_000);
    expect(ms.subCalls.length).toBe(postsBefore);

    // 一小时后再试一次；这次自己的地址也连不上
    await env.DB.prepare("UPDATE external_accounts SET push_tried_at = ?")
      .bind(Date.now() - 2 * 3_600_000)
      .run();
    ms.onSelf = null;
    await service.check((await accountRow())?.id as number);
    expect((await accountRow())?.push_reason).toBe("unreachable");

    // 自己的地址答得对、微软还是不收：failed
    await env.DB.prepare("UPDATE external_accounts SET push_tried_at = ?")
      .bind(Date.now() - 2 * 3_600_000)
      .run();
    ms.onSelf = () => new Response("probe", { headers: { "content-type": "text/plain" } });
    await service.check((await accountRow())?.id as number);
    expect((await accountRow())?.push_reason).toBe("failed");
  });

  it("令牌、账号地址、clientState 不进日志和错误返回", async () => {
    const logs = [vi.spyOn(console, "error"), vi.spyOn(console, "log"), vi.spyOn(console, "warn")];
    for (const spy of logs) spy.mockImplementation(() => {});
    const { clientState } = await connectSubscribed();
    ms.onSubscription = () => ({ status: 400, body: { error: { code: "ValidationError", message: clientState } } });
    await env.DB.prepare("UPDATE external_accounts SET subscription_id = NULL, push_reason = NULL").run();
    await service.check((await accountRow())?.id as number);
    const everything = JSON.stringify(logs.flatMap((spy) => spy.mock.calls));
    for (const secret of [clientState, "person@outlook.com", "rt-1", "refresh-r1", "access-r1", "at-1"]) {
      expect(everything).not.toContain(secret);
    }
    const receiving = await (await admin.get("/external/receiving")).text();
    for (const secret of [clientState, "sub-1", "https://graph.microsoft.com"]) expect(receiving).not.toContain(secret);
    expect((await microsoft().call("/external/receiving")).status).toBe(401);
  });
});

describe("定时兜底检查", () => {
  it("间隔设置：默认 30，能存 10 到 1440，超出范围提示不合法", async () => {
    expect((await (await admin.get("/settings")).json<{ external: { interval: number } }>()).external).toEqual({
      interval: 30,
      clientId: "",
    });
    for (const interval of [5, 9, 1441, 30.5]) {
      expect((await admin.send("PATCH", "/settings", { external: { interval } })).status).toBe(400);
    }
    for (const interval of [10, 1440]) {
      const res = await admin.send("PATCH", "/settings", { external: { interval } });
      expect(res.status).toBe(200);
      expect((await res.json<{ external: { interval: number } }>()).external.interval).toBe(interval);
    }
  });

  it("下次检查在间隔的 80% 到 100% 之间随机，每个号各自排；间隔改了就按新的排", async () => {
    expect(nextDelayMs(30, () => 0)).toBe(30 * 60_000);
    expect(nextDelayMs(30, () => 1)).toBe(24 * 60_000);
    expect(nextDelayMs(10, () => 0.5)).toBe(9 * 60_000);

    await connect(admin);
    ms.onDelta = (url) => emptyDelta(url);
    const before = Date.now();
    await service.runDue();
    let next = (await accountRow())?.next_check_at ?? 0;
    expect(next - before).toBeGreaterThanOrEqual(24 * 60_000 - 1000);
    expect(next - before).toBeLessThanOrEqual(30 * 60_000 + 1000);

    await admin.send("PATCH", "/settings", { external: { interval: 10 } });
    const second = Date.now();
    await service.runDue(Date.now() + 31 * 60_000);
    next = (await accountRow())?.next_check_at ?? 0;
    expect(next - second).toBeGreaterThanOrEqual(8 * 60_000 - 1000);
    expect(next - second).toBeLessThanOrEqual(10 * 60_000 + 1000);
  });

  it("检查成功只写一次账号：下次检查时间和检查结果并进同一条更新", async () => {
    // 先查一轮把订阅建好，之后的检查不用再动订阅
    await connectSubscribed();
    const spy = spyDb();
    const counted = new ExternalService(store, envWith({ DB: spy.DB }), async () => {});
    const before = Date.now();
    expect(await counted.runDue(Date.now() + 31 * 60_000)).toMatchObject({ accounts: 1, failed: 0 });
    const updates = spy.calls.filter((call) => /^update "external_accounts"/i.test(call.sql));
    expect(updates).toHaveLength(1);
    expect(updates[0]?.sql).toContain('"next_check_at"');
    const next = (await accountRow())?.next_check_at ?? 0;
    expect(next - before).toBeGreaterThanOrEqual(24 * 60_000 - 1000);
    expect(next - before).toBeLessThanOrEqual(30 * 60_000 + 1000);
  });

  it("只查到点的号；没到点的不动；闹钟定在最早的那一个", async () => {
    await connect(admin);
    await connect(admin, { email: "second@outlook.com", oid: "oid-2" });
    ms.onDelta = (url) => emptyDelta(url);
    const [first, second] = (await env.DB.prepare("SELECT id FROM external_accounts ORDER BY id").all<{ id: number }>())
      .results;
    const soon = Date.now() + 5 * 60_000;
    await env.DB.prepare("UPDATE external_accounts SET next_check_at = ? WHERE id = ?").bind(soon, second?.id).run();

    const result = await service.runDue();
    expect(result.accounts).toBe(1);
    const rows = (
      await env.DB.prepare("SELECT id, next_check_at FROM external_accounts ORDER BY id").all<{
        id: number;
        next_check_at: number;
      }>()
    ).results;
    expect(rows[0]?.next_check_at).toBeGreaterThan(Date.now() + 20 * 60_000);
    expect(rows[1]?.next_check_at).toBe(soon);
    void first;

    alarms.length = 0;
    await service.alarm();
    // 两个号都没到点：闹钟定在 soon（没有别的更早的）
    expect(alarms.at(-1)).toBe(soon);
  });

  it("一次闹钟最多处理 5 个号，其余的下一轮接着来", async () => {
    for (let i = 1; i <= 10; i++) await connect(admin, { email: `p${i}@outlook.com`, oid: `oid-p${i}` });
    ms.onDelta = (url) => emptyDelta(url);
    const total = ms.total;
    const first = await service.runDue();
    expect(first.accounts).toBe(5);
    expect(ms.total - total).toBeLessThanOrEqual(45);
    const second = await service.runDue();
    expect(second.accounts).toBe(5);
    expect((await service.runDue()).accounts).toBe(0);
  });

  it("一个号一次来了很多新信：每轮对外请求不超过 45 个，分几轮收完，一封不丢", async () => {
    await connect(admin);
    const total = 70;
    const at = new Date(Date.now() + 1000);
    ms.onDelta = (url) =>
      url.includes("/junkemail")
        ? emptyDelta(url)
        : deltaResponse(
            Array.from({ length: total }, (_, i) => deltaItem(`bulk-${i}`, at)),
            "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=bulk",
          );
    ms.onRaw = (id) => new Response(rawMail({ from: "Site <no-reply@site.test>", subject: id, text: "hi" }));
    // 接入时间在这些信之前
    await env.DB.prepare("UPDATE external_accounts SET created_at = ?")
      .bind(Date.now() - 60_000)
      .run();

    const perRun: number[] = [];
    for (let i = 0; i < 6; i++) {
      const before = ms.total;
      const result = await service.runDue(Date.now() + 60_000);
      perRun.push(ms.total - before);
      if (result.accounts === 0) break;
      ms.onDelta = (url) => emptyDelta(url);
    }
    for (const used of perRun) expect(used).toBeLessThanOrEqual(45);
    expect(perRun.length).toBeGreaterThanOrEqual(2);
    expect(ms.rawCalls.length).toBe(total);
    expect(new Set(ms.rawCalls).size).toBe(total);
    expect((await env.DB.prepare("SELECT count(*) AS n FROM messages").first<{ n: number }>())?.n).toBe(total);
    // 没收完的那一轮，马上（几秒后）再排一轮，不是等一个间隔
    expect([...(await store.list({ prefix: "external.pending." })).keys()]).toEqual([]);
  });

  it("请求额度连查新信的两个请求都不够时：不动号的状态和增量位置，标记没做完", async () => {
    await connect(admin);
    await env.DB.prepare("UPDATE external_accounts SET status = 'error', status_reason = 'network'").run();
    const id = (await accountRow())?.id as number;
    const before = ms.total;
    const result = await checkAccount(store, env, id, { budget: new RequestBudget(1) });
    expect(result).toMatchObject({ more: true, status: "error", reason: null });
    expect(ms.total).toBe(before);
    expect(await accountRow()).toMatchObject({ status: "error", status_reason: "network", inbox_delta: null });
  });

  it("没收完的信：这一轮结束时下次检查排在几秒后，不是一个间隔之后", async () => {
    await connect(admin);
    const at = new Date(Date.now() + 1000);
    ms.onDelta = (url) =>
      url.includes("/junkemail")
        ? emptyDelta(url)
        : deltaResponse(
            Array.from({ length: 60 }, (_, i) => deltaItem(`more-${i}`, at)),
            "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=more",
          );
    ms.onRaw = (id) => new Response(rawMail({ from: "Site <no-reply@site.test>", subject: id, text: "hi" }));
    await env.DB.prepare("UPDATE external_accounts SET created_at = ?")
      .bind(Date.now() - 60_000)
      .run();
    const before = Date.now();
    await service.runDue();
    const next = (await accountRow())?.next_check_at ?? 0;
    expect(next - before).toBeLessThan(15_000);
    expect(next - before).toBeGreaterThan(0);
    // 增量位置照常前进了：下一轮不会重新查一遍
    expect((await accountRow())?.inbox_delta).toContain("deltatoken=more");
  });

  it("429、503 按 Retry-After 推迟，不改号的状态、不算出错", async () => {
    await connect(admin);
    ms.onDelta = () => ({
      status: 429,
      body: { error: { code: "TooManyRequests" } },
      headers: { "retry-after": "120" },
    });
    const id = (await accountRow())?.id as number;
    const before = Date.now();
    const result = await service.check(id);
    expect(result).toMatchObject({ status: "error", reason: "rate_limited", retryAfterMs: 120_000 });
    let row = await accountRow();
    expect(row).toMatchObject({ status: "ok", status_reason: null, inbox_delta: null });
    expect((row?.next_check_at ?? 0) - before).toBeGreaterThanOrEqual(119_000);
    expect((row?.next_check_at ?? 0) - before).toBeLessThan(125_000);

    // （每一步之间把退避清掉，不然下一次检查会因为还在退避里直接不查）
    const clearBackoff = () => env.DB.prepare("UPDATE external_accounts SET backoff_until = NULL").run();
    // 503 同样
    await clearBackoff();
    ms.onDelta = () => ({ status: 503, body: {}, headers: { "retry-after": "45" } });
    expect(await service.check(id)).toMatchObject({ reason: "rate_limited", retryAfterMs: 45_000 });
    // 没给 Retry-After：用默认的等法；给得太长的封顶一小时；给 0 或太短的至少等 30 秒
    await clearBackoff();
    ms.onDelta = () => ({ status: 429, body: {} });
    expect(await service.check(id)).toMatchObject({ retryAfterMs: 120_000 });
    await clearBackoff();
    ms.onDelta = () => ({ status: 429, body: {}, headers: { "retry-after": "999999" } });
    expect(await service.check(id)).toMatchObject({ retryAfterMs: 3_600_000 });
    for (const tooShort of ["0", "3"]) {
      await clearBackoff();
      ms.onDelta = () => ({ status: 429, body: {}, headers: { "retry-after": tooShort } });
      expect(await service.check(id)).toMatchObject({ retryAfterMs: 30_000 });
    }

    // 刷新令牌时被限流也一样：不改状态、不算出错（访问令牌被拒，要换新的，换的时候被限流）
    await clearBackoff();
    ms.onDelta = () => ({ status: 401, body: {} });
    ms.onRefresh = () => ({ status: 429, body: {}, headers: { "retry-after": "45" } });
    expect(await service.check(id)).toMatchObject({ status: "error", reason: "rate_limited", retryAfterMs: 45_000 });
    row = await accountRow();
    expect(row).toMatchObject({ status: "ok", status_reason: null });
  });

  it("上一轮检查：按最近一个间隔统计查了几个号、收进几封、几个失败", async () => {
    expect((await (await admin.get("/external/receiving")).json<{ lastRun: unknown }>()).lastRun).toBeNull();
    await connect(admin);
    ms.onDelta = (url) =>
      url.includes("/junkemail")
        ? emptyDelta(url)
        : deltaResponse(
            [deltaItem("run-1", new Date(Date.now() + 1000))],
            "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=r1",
          );
    ms.onRaw = () => new Response(rawMail({ from: "Site <no-reply@site.test>", subject: "x", text: "hi" }));
    await env.DB.prepare("UPDATE external_accounts SET created_at = ?")
      .bind(Date.now() - 60_000)
      .run();
    const before = Date.now();
    await service.runDue();
    const view = await (await admin.get("/external/receiving")).json<{
      lastRun: { at: number; minutes: number; accounts: number; added: number; failed: number };
    }>();
    expect(view.lastRun.at).toBeGreaterThanOrEqual(before);
    expect(view.lastRun).toMatchObject({ minutes: 30, accounts: 1, added: 1, failed: 0 });

    // 又一轮：这个号这次失败了（网络出错），统计里算一个失败
    ms.onDelta = () => {
      throw new TypeError("offline");
    };
    await service.runDue(Date.now() + 31 * 60_000);
    const failed = await (await admin.get("/external/receiving")).json<{
      lastRun: { accounts: number; added: number; failed: number };
    }>();
    expect(failed.lastRun).toMatchObject({ accounts: 1, added: 1, failed: 1 });
    expect(await accountRow()).toMatchObject({ status: "error", status_reason: "network" });
    // 出错的号也会自己再排下一次
    expect((await accountRow())?.next_check_at).toBeGreaterThan(Date.now());
  });

  it("需要重新授权的号不再定时检查；重新授权后马上恢复", async () => {
    await connect(admin);
    ms.onDelta = () => ({ status: 401, body: {} });
    ms.onRefresh = () => ({ status: 400, body: { error: "invalid_grant" } });
    await service.runDue();
    expect(await accountRow()).toMatchObject({ status: "reauth", next_check_at: null });
    const calls = ms.total;
    expect((await service.runDue(Date.now() + 86_400_000)).accounts).toBe(0);
    expect(ms.total).toBe(calls);

    ms.onDelta = (url) => emptyDelta(url);
    ms.onRefresh = null;
    await connect(admin);
    expect((await accountRow())?.status).toBe("ok");
    expect((await service.runDue()).accounts).toBe(1);
  });
});

// ───────────────────────────── 评审后补的 ─────────────────────────────

const accountIds = async () =>
  (await env.DB.prepare("SELECT id FROM external_accounts ORDER BY id").all<{ id: number }>()).results.map(
    (row) => row.id,
  );

describe("站点地址先到先得、粘住", () => {
  it("两个网址轮流打开设置页，订阅不会反复删了重建，推送状态按记着的地址算", async () => {
    await connectSubscribed();
    const subCalls = ms.subCalls.length;
    for (let i = 0; i < 4; i++) {
      await service.receiving("https://other.example.com");
      await service.receiving("https://mail.test");
    }
    await service.runDue(Date.now() + 60_000);
    await service.check((await accountIds())[0] as number);
    expect(ms.subCalls).toHaveLength(subCalls);
    expect(await store.get(ORIGIN_KEY)).toBe("https://mail.test");
    expect(await accountRow()).toMatchObject({ subscription_id: "sub-1", push_origin: "https://mail.test" });

    // 从另一个地址（这里用 http）打开设置页：看到的还是记着的地址下的状态
    const view = await (await admin.call("/external/receiving", { headers: { "x-forwarded-proto": "http" } })).json<{
      push: Record<string, unknown>;
    }>();
    expect(view.push).toMatchObject({ state: "ok" });
    expect(await store.get(ORIGIN_KEY)).toBe("https://mail.test");
  });

  it("记着的地址下所有号都建不成订阅时才换；只有一部分没成不换；还没记过的直接记", async () => {
    expect(await store.get(ORIGIN_KEY)).toBeUndefined();
    await connectSubscribed();
    await connect(admin, { email: "second@outlook.com", oid: "oid-2" });
    const [first] = await accountIds();
    await env.DB.prepare("UPDATE external_accounts SET push_reason = 'unreachable' WHERE id = ?").bind(first).run();
    await service.noteOrigin("https://other.example.com");
    expect(await store.get(ORIGIN_KEY)).toBe("https://mail.test");

    await env.DB.prepare("UPDATE external_accounts SET push_reason = 'unreachable', push_origin = ?")
      .bind("https://mail.test")
      .run();
    await service.noteOrigin("https://other.example.com");
    expect(await store.get(ORIGIN_KEY)).toBe("https://other.example.com");
  });
});

describe("D1 查询额度", () => {
  /** 6 个号，每个号的收件箱每次查都有 12 封新信 */
  async function sixBusyAccounts() {
    for (let i = 1; i <= 6; i++) await connect(admin, { email: `q${i}@outlook.com`, oid: `oid-q${i}` });
    let n = 0;
    ms.onDelta = (url) =>
      url.includes("/junkemail")
        ? emptyDelta(url)
        : deltaResponse(
            Array.from({ length: 12 }, (_, i) => deltaItem(`busy-${n}-${i}`, new Date(Date.now() + 1000))),
            `https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=busy-${++n}`,
          );
    ms.onRaw = (id) => new Response(rawMail({ from: "Site <no-reply@site.test>", subject: id, text: "hi" }));
  }

  it("闹钟、立即检查、通知每一次调用查 D1 都不超过 45 次（一页信只查一次有没有收过）", async () => {
    await sixBusyAccounts();
    const spy = spyDb();
    const counted = new ExternalService(store, envWith({ DB: spy.DB }), async () => {});

    const perRun: number[] = [];
    for (let i = 0; i < 3; i++) {
      const before = spy.calls.length;
      await counted.runDue(Date.now() + 60_000);
      perRun.push(spy.calls.length - before);
    }
    expect(perRun[0]).toBeGreaterThan(10);
    for (const used of perRun) expect(used).toBeLessThanOrEqual(45);
    // 每封信的"有没有收过"没有一封一封地查
    expect(spy.calls.filter((call) => /external_id/.test(call.sql)).length).toBeLessThanOrEqual(perRun.length * 8);

    const ids = await accountIds();
    let before = spy.calls.length;
    await counted.check(ids[0] as number);
    expect(spy.calls.length - before).toBeLessThanOrEqual(45);

    before = spy.calls.length;
    await counted.notify(ids.map((accountId) => ({ accountId, kind: "created" as const })));
    expect(spy.calls.length - before).toBeLessThanOrEqual(45);
  });

  it("共用的外部邮箱列表（每次来信都会重拉）里只有走索引的未读数，不数全部邮件；封数在单独的接口里按需取", async () => {
    await sixBusyAccounts();
    const spy = spyDb();
    const rows = await listExternalAccounts(getDb(envWith({ DB: spy.DB })));
    expect(rows).toHaveLength(6);
    const plans = (await readPlans(spy.calls)).join("\n");
    expect(plans).toContain("messages_unread_active_idx");
    // 数全部邮件要走 messages_address_idx 把每个号的信都扫一遍：不能出现在这个列表里
    expect(plans).not.toContain("messages_address_idx");
    expect(spy.calls).toHaveLength(1);

    // 单独的接口才数封数（设置页打开时拉一次）
    const totals = (await (await admin.get("/external/totals")).json<{ totals: { messages: number }[] }>()).totals;
    expect(totals).toHaveLength(6);
    expect(totals.every((row) => Number.isInteger(row.messages))).toBe(true);
  });

  it("D1 查询额度不够检查一个号时不开始：不碰微软，状态不动，标记没做完", async () => {
    await connect(admin);
    const id = (await accountIds())[0] as number;
    const before = ms.total;
    const result = await checkAccount(store, env, id, { queries: new QueryCounter(5) });
    expect(result).toMatchObject({ more: true, status: "ok", reason: null });
    expect(ms.total).toBe(before);
  });

  it("通知一次来一堆号：只标成马上该查、不碰微软；闹钟一轮只查几个，额度用完后剩下的留给下一轮", async () => {
    await sixBusyAccounts();
    // 先把它们都排到很久以后
    await env.DB.prepare("UPDATE external_accounts SET next_check_at = ?")
      .bind(Date.now() + 86_400_000)
      .run();
    const ids = await accountIds();
    const outbound = ms.total;
    const dueNow = async () =>
      (
        await env.DB.prepare("SELECT next_check_at FROM external_accounts ORDER BY id").all<{ next_check_at: number }>()
      ).results.filter((row) => row.next_check_at <= Date.now() + 1000).length;
    await service.notify(ids.map((accountId) => ({ accountId, kind: "created" as const })));
    expect(ms.total).toBe(outbound);
    expect(await dueNow()).toBe(ids.length);

    // 闹钟响一次：对外请求额度先用完，没轮到的还停在"现在"，已经查过的排到了以后
    await service.alarm();
    expect(await dueNow()).toBeGreaterThan(0);
    expect(await dueNow()).toBeLessThan(ids.length);
    expect(ms.total - outbound).toBeLessThanOrEqual(45);
    // 再响几次就都查完了
    for (let i = 0; i < 5 && (await dueNow()) > 0; i++) await service.alarm();
    expect(await dueNow()).toBe(0);
  });
});

describe("微软限流时的退避、接收地址的请求体、间隔改动", () => {
  it("在退避里：立即检查、推送通知、到点的检查、换站点地址都不碰这个号；退避过了才查", async () => {
    await connect(admin);
    const id = (await accountIds())[0] as number;
    ms.onDelta = () => ({ status: 429, body: {}, headers: { "retry-after": "120" } });
    await service.check(id);
    const row = await accountRow();
    expect(row?.next_check_at).toBe(
      (await env.DB.prepare("SELECT backoff_until AS b FROM external_accounts").first<{ b: number }>())?.b,
    );
    const calls = ms.total;

    expect(await service.check(id)).toMatchObject({ status: "error", reason: "rate_limited" });
    await service.notify([{ accountId: id, kind: "created" }]);
    await service.notify([{ accountId: id, kind: "missed" }]);
    expect((await service.runDue(Date.now() + 60_000)).accounts).toBe(0);
    // 站点地址换了会把号的检查时间提前，但还在退避里就不会被选中
    await store.put(ORIGIN_KEY, "http://localhost:5173");
    await service.noteOrigin("https://other.example.com");
    expect((await service.runDue(Date.now() + 60_000)).accounts).toBe(0);
    expect(ms.total).toBe(calls);
    // 闹钟定在退避结束的时候，不是现在
    alarms.length = 0;
    await service.alarm();
    const until =
      (await env.DB.prepare("SELECT backoff_until AS b FROM external_accounts").first<{ b: number }>())?.b ?? 0;
    expect(alarms.at(-1)).toBeGreaterThanOrEqual(until);

    // 退避过了：照常检查，成功后退避清掉
    await env.DB.prepare("UPDATE external_accounts SET backoff_until = ?, next_check_at = ?")
      .bind(Date.now() - 1000, Date.now() - 1000)
      .run();
    ms.onDelta = (url) => emptyDelta(url);
    expect((await service.runDue()).accounts).toBe(1);
    expect(ms.total).toBeGreaterThan(calls);
    expect(
      (await env.DB.prepare("SELECT backoff_until AS b FROM external_accounts").first<{ b: number | null }>())?.b,
    ).toBeNull();
  });

  it("立即检查和通知后重新定闹钟也守着最小间隔，有积压时闹钟不会太密", async () => {
    await connect(admin);
    await connect(admin, { email: "second@outlook.com", oid: "oid-2" });
    const [first] = await accountIds();
    ms.onDelta = (url) => emptyDelta(url);
    alarms.length = 0;
    await service.check(first as number);
    // 另一个号还等着（马上该查）：闹钟也要隔几秒再响
    expect((alarms.at(-1) ?? 0) - Date.now()).toBeGreaterThan(4000);
    alarms.length = 0;
    await service.notify([{ accountId: first as number, kind: "created" }]);
    expect((alarms.at(-1) ?? 0) - Date.now()).toBeGreaterThan(4000);
  });

  it("通知只登记就返回：号先标成马上该查、闹钟定在几秒后，真正的检查由闹钟来做", async () => {
    await connectSubscribed();
    const id = (await accountIds())[0] as number;
    await env.DB.prepare("UPDATE external_accounts SET next_check_at = ?")
      .bind(Date.now() + 86_400_000)
      .run();
    ms.onDelta = (url) =>
      url.includes("/junkemail")
        ? emptyDelta(url)
        : deltaResponse(
            [deltaItem("later-1", new Date(Date.now() + 1000))],
            "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=later",
          );
    ms.onRaw = () => new Response(rawMail({ from: "Site <no-reply@site.test>", subject: "后台收的", text: "hi" }));
    await env.DB.prepare("UPDATE external_accounts SET created_at = ?")
      .bind(Date.now() - 60_000)
      .run();

    alarms.length = 0;
    const calls = ms.total;
    await service.notify([{ accountId: id, kind: "created" }]);
    // 登记完就返回了：没碰微软，信还没收，号已经标成马上该查，闹钟定在最小间隔之后
    expect(ms.total).toBe(calls);
    expect((await env.DB.prepare("SELECT count(*) AS n FROM messages").first<{ n: number }>())?.n).toBe(0);
    expect((await accountRow())?.next_check_at).toBeLessThanOrEqual(Date.now());
    expect((alarms.at(-1) ?? 0) - Date.now()).toBeGreaterThan(4000);
    // 闹钟响了：这个号被查，信收进来
    await service.alarm();
    expect((await env.DB.prepare("SELECT count(*) AS n FROM messages").first<{ n: number }>())?.n).toBe(1);
  });

  it("接收地址按实际读到的字节数限请求体：分块传输（没有 content-length）的超大请求也挡得住", async () => {
    const streamOf = (chunks: number) => {
      let sent = 0;
      const chunk = new Uint8Array(64 * 1024).fill(32);
      return new ReadableStream<Uint8Array>({
        pull(controller) {
          if (sent >= chunks) controller.close();
          else {
            controller.enqueue(chunk);
            sent += 1;
          }
        },
      });
    };
    const post = (body: ReadableStream<Uint8Array>) =>
      microsoft().call("/open/hooks/outlook", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        duplex: "half",
      } as RequestInit);
    expect((await post(streamOf(10))).status).toBe(413);
    // 小的、合法的（空白加一个空的通知列表）照常收
    const small = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"value":[]}'));
        controller.close();
      },
    });
    expect((await post(small)).status).toBe(202);
  });

  it("兜底间隔改短：排得比新间隔更晚的下次检查压回来并重新定闹钟；在等微软限流的号不动", async () => {
    await connect(admin);
    await connect(admin, { email: "second@outlook.com", oid: "oid-2" });
    const [first, second] = await accountIds();
    const day = Date.now() + 86_400_000;
    await env.DB.prepare("UPDATE external_accounts SET next_check_at = ?").bind(day).run();
    await env.DB.prepare("UPDATE external_accounts SET backoff_until = ? WHERE id = ?")
      .bind(Date.now() + 3_600_000, second)
      .run();
    alarms.length = 0;

    const res = await admin.send("PATCH", "/settings", { external: { interval: 30 } });
    expect(res.status).toBe(200);
    const rows = (
      await env.DB.prepare("SELECT id, next_check_at FROM external_accounts ORDER BY id").all<{
        id: number;
        next_check_at: number;
      }>()
    ).results;
    const capped = rows.find((row) => row.id === first)?.next_check_at ?? 0;
    expect(capped).toBeLessThanOrEqual(Date.now() + 30 * 60_000 + 1000);
    expect(capped).toBeGreaterThanOrEqual(Date.now() + 24 * 60_000 - 5000);
    expect(rows.find((row) => row.id === second)?.next_check_at).toBe(day);
    // 叫醒了 ExternalHub，闹钟跟着新时间走
    await vi.waitFor(() => expect(alarms.length).toBeGreaterThan(0));
    expect(alarms.at(-1)).toBeLessThanOrEqual(capped);
  });
});

describe("ExternalHub 外壳", () => {
  it("wake 定闹钟、闹钟醒来处理到点的号、notify 只登记并定闹钟、检查由闹钟来做（用解不开的令牌，不碰网络）", async () => {
    const saved = await saveExternalAccount(getDb(env), {
      address: "shell@outlook.com",
      accountId: null,
      clientId: "client",
      tokenCipher: "not-a-cipher",
      categoryId: INBOX_CATEGORY_ID,
    });
    if ("error" in saved) throw new Error(saved.error);
    const stub = env.EXTERNAL.get(env.EXTERNAL.idFromName("hub"));
    const alarmOf = () => runInDurableObject(stub, async (_instance, state) => state.storage.getAlarm());

    await stub.wake();
    expect(await alarmOf()).not.toBeNull();

    // 闹钟醒来：号到点了，令牌解不开 → 需要重新授权，下次检查不再排
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(await accountRow()).toMatchObject({ status: "reauth", next_check_at: null });
    const view = await stub.receiving("https://mail.test");
    expect(view).toMatchObject({ origin: "https://mail.test", lastRun: { accounts: 1, failed: 1 } });

    // notify：只登记就返回，号还没被查；闹钟定好了，响了才查（让号回到"到点"状态，看它被检查）
    await env.DB.prepare("UPDATE external_accounts SET status = 'ok', next_check_at = ?")
      .bind(Date.now() + 86_400_000)
      .run();
    await stub.notify([{ accountId: saved.accountId, kind: "created" }]);
    expect((await accountRow())?.status).toBe("ok");
    expect(await alarmOf()).not.toBeNull();
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect((await accountRow())?.status).toBe("reauth");
  });
});

// ───────────────────────────── 号出问题时能看到、能修 ─────────────────────────────

const deltaLink = (folder: "inbox" | "junkemail", n: number) =>
  `https://graph.microsoft.com/v1.0/me/mailFolders/${folder}/messages/delta?$deltatoken=${n}`;

/** 两个文件夹都给一条空的、位置编号为 n 的增量 */
const emptyDeltaAt = (n: number) => (url: string) =>
  deltaResponse([], deltaLink(url.includes("/junkemail") ? "junkemail" : "inbox", n));

const checkRoute = (id: number) => admin.send("POST", `/external/${id}/check`);
const listRow = async () => (await accountsOf(admin))[0] as AccountRow;
/** 第一个号收进来几封信（单独的接口，不在共用列表里） */
const totalOf = async () =>
  (await (await admin.get("/external/totals")).json<{ totals: { messages: number }[] }>()).totals[0]?.messages;
const countsOf = async () =>
  (await (await admin.get("/mailboxes/counts")).json<{ externalReauth: number }>()).externalReauth;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const revoke = () => {
  ms.onRefresh = () => ({ status: 400, body: { error: "invalid_grant" } });
};

describe("状态判断和提醒", () => {
  it("立即检查先强制换一次令牌：授权被撤销马上变成需要重新授权，访问令牌还没过期也一样；侧栏的数字跟着变", async () => {
    await connect(admin);
    const account = await listRow();
    ms.onDelta = (url) => emptyDelta(url);
    expect(await (await checkRoute(account.id)).json()).toMatchObject({ status: "ok" });
    expect(ms.refreshCalls).toHaveLength(1);
    expect(await countsOf()).toBe(0);

    // 在微软那边撤销授权：访问令牌还没过期，但刷新令牌已经作废；没到下一次换令牌，微软还会放行 Graph
    revoke();
    const graphBefore = ms.graphCalls.length;
    expect(await (await checkRoute(account.id)).json()).toEqual({
      added: 0,
      failed: 0,
      status: "reauth",
      reason: "invalid_grant",
      more: false,
    });
    expect(ms.graphCalls).toHaveLength(graphBefore);
    expect(await listRow()).toMatchObject({ status: "reauth", statusReason: "invalid_grant" });
    expect(await countsOf()).toBe(1);
  });

  it("微软要求验证身份单独写原因；网络错误只是出错：自己重试，不提醒", async () => {
    await connect(admin);
    const account = await listRow();
    ms.onDelta = (url) => emptyDelta(url);
    ms.onRefresh = () => ({ status: 400, body: { error: "interaction_required" } });
    expect(await (await checkRoute(account.id)).json()).toMatchObject({
      status: "reauth",
      reason: "interaction_required",
    });
    expect(await countsOf()).toBe(1);

    // 重新授权恢复；再遇到网络错误：状态是出错，排好下一次检查，红点和数字都不出。
    // （手里的访问令牌还有一分钟以上时会退回用它收信，见后面那条；这里让它快过期，没法再用）
    ms.onRefresh = null;
    await connect(admin);
    expect(await countsOf()).toBe(0);
    ms.onRefresh = () => ({
      status: 200,
      body: { access_token: "short", refresh_token: "short-r", expires_in: 30 },
    });
    await checkRoute(account.id);
    ms.onRefresh = () => {
      throw new TypeError("fetch failed");
    };
    expect(await (await checkRoute(account.id)).json()).toMatchObject({ status: "error", reason: "network" });
    expect(await listRow()).toMatchObject({ status: "error", statusReason: "network" });
    expect(((await accountRow())?.next_check_at ?? 0) > Date.now()).toBe(true);
    expect(await countsOf()).toBe(0);

    // 网络好了：到点的检查自己把它恢复
    ms.onRefresh = null;
    expect((await service.runDue(Date.now() + 3_600_000)).accounts).toBe(1);
    expect(await listRow()).toMatchObject({ status: "ok", statusReason: null });
  });

  it("只有需要重新授权的号才算进提醒：暂停的、出错的、正常的都不算", async () => {
    await connect(admin, { email: "a@outlook.com", oid: "oid-a" });
    await connect(admin, { email: "b@outlook.com", oid: "oid-b" });
    await connect(admin, { email: "c@outlook.com", oid: "oid-c" });
    const [a, b, c] = await accountsOf(admin);
    ms.onDelta = (url) => emptyDelta(url);
    await admin.send("POST", `/external/${a?.id}/pause`);
    await env.DB.prepare("UPDATE external_accounts SET status = 'error', status_reason = 'network' WHERE id = ?")
      .bind(b?.id)
      .run();
    expect(await countsOf()).toBe(0);
    await env.DB.prepare("UPDATE external_accounts SET status = 'reauth' WHERE id = ?").bind(c?.id).run();
    expect(await countsOf()).toBe(1);
    // 没登录的人拿不到这个数
    expect((await microsoft().call("/mailboxes/counts")).status).toBe(401);
  });
});

describe("重新授权", () => {
  it("同一个号按账号 ID 认：换上新令牌、状态恢复；增量位置还有效就接着补上断开期间的信", async () => {
    await connect(admin);
    const account = await listRow();
    ms.onDelta = emptyDeltaAt(1);
    await checkRoute(account.id);
    revoke();
    await checkRoute(account.id);
    expect(await listRow()).toMatchObject({ status: "reauth" });

    // 用别名登录同一个微软账号：认得出是它，地址、分类都不变
    ms.onRefresh = null;
    const { polled } = await connect(admin, { email: "alias@outlook.com" });
    expect(polled).toMatchObject({
      status: "done",
      address: "person@outlook.com",
      reauthorized: true,
      accountId: account.id,
      paused: false,
    });
    expect(await listRow()).toMatchObject({ status: "ok", statusReason: null, categoryId: account.categoryId });
    expect(await accountsOf(admin)).toHaveLength(1);
    expect(await countsOf()).toBe(0);

    // 断开期间来了一封信：接着上次的位置补回来
    const seen: string[] = [];
    ms.onDelta = (url) => {
      seen.push(url);
      return url.includes("/junkemail/")
        ? deltaResponse([], deltaLink("junkemail", 2))
        : deltaResponse([deltaItem("gap-1", new Date())], deltaLink("inbox", 2));
    };
    ms.onRaw = () => new Response(rawMail({ subject: "断开期间", text: "验证码 123456", from: "Site <no@site.test>" }));
    expect((await service.runDue()).added).toBe(1);
    expect(seen).toContain(deltaLink("inbox", 1));
    expect(await totalOf()).toBe(1);
  });

  it("重新授权后增量位置已经失效（410）：断开期间的信从上一次同步往前一点补回来，接入之前的信不收", async () => {
    await connect(admin);
    const account = await listRow();
    ms.onDelta = emptyDeltaAt(1);
    await checkRoute(account.id);
    // 接入是三天前的事，上一次同步是三小时前
    const synced = Date.now() - 3 * 3_600_000;
    await env.DB.prepare("UPDATE external_accounts SET created_at = ?, synced_at = ?")
      .bind(Date.now() - 3 * 86_400_000, synced)
      .run();
    revoke();
    await checkRoute(account.id);
    ms.onRefresh = null;
    await connect(admin);

    ms.onDelta = (url) => {
      if (url === deltaLink("inbox", 1)) return { status: 410, body: {} };
      return url.includes("/junkemail/")
        ? deltaResponse([], deltaLink("junkemail", 2))
        : deltaResponse(
            [
              deltaItem("gap", new Date(synced + 3_600_000)),
              deltaItem("before-last-sync", new Date(synced - 3_600_000)),
              deltaItem("fresh", new Date()),
            ],
            deltaLink("inbox", 2),
          );
    };
    ms.onRaw = () => new Response(rawMail({ subject: "补信", text: "验证码 654321", from: "Site <no@site.test>" }));
    expect((await service.runDue()).added).toBe(2);
    expect([...ms.rawCalls].sort()).toEqual(["fresh", "gap"]);
  });

  it("只有一个文件夹的增量位置失效：只重置它，从上一次同步往前一点重新收；另一个文件夹接着上次的位置查", async () => {
    await connect(admin);
    const account = await listRow();
    ms.onDelta = emptyDeltaAt(1);
    await checkRoute(account.id);
    const synced = Date.now() - 2 * 3_600_000;
    await env.DB.prepare("UPDATE external_accounts SET created_at = ?, synced_at = ?")
      .bind(Date.now() - 3 * 86_400_000, synced)
      .run();

    const urls: string[] = [];
    ms.onDelta = (url) => {
      urls.push(url);
      if (url === deltaLink("junkemail", 1)) return { status: 410, body: {} };
      if (url === deltaLink("inbox", 1)) {
        return deltaResponse([deltaItem("inbox-new", new Date())], deltaLink("inbox", 2));
      }
      return deltaResponse(
        [
          deltaItem("junk-gap", new Date(synced + 30 * 60_000)),
          deltaItem("junk-in-margin", new Date(synced - 60_000)),
          deltaItem("junk-old", new Date(synced - 3_600_000)),
        ],
        deltaLink("junkemail", 2),
      );
    };
    ms.onRaw = () => new Response(rawMail({ subject: "补信", text: "验证码 135790", from: "Site <no@site.test>" }));
    expect(await (await checkRoute(account.id)).json()).toMatchObject({ added: 3, status: "ok" });
    expect([...ms.rawCalls].sort()).toEqual(["inbox-new", "junk-gap", "junk-in-margin"]);
    // 收件箱接着上次的位置查，没有重置；垃圾箱重置了，起点是上一次同步往前五分钟
    expect(urls.filter((url) => url.includes("/inbox/"))).toEqual([deltaLink("inbox", 1)]);
    const filter = urls.find((url) => url.includes("/junkemail/") && url.includes("$filter="));
    const from = Date.parse(decodeURIComponent(filter ?? "").match(/receivedDateTime ge (\S+)/)?.[1] ?? "");
    expect(Math.abs(from - (synced - 5 * 60_000))).toBeLessThan(2000);
    const stored = await env.DB.prepare("SELECT inbox_delta, junk_delta FROM external_accounts").first<{
      inbox_delta: string;
      junk_delta: string;
    }>();
    expect(stored).toEqual({ inbox_delta: deltaLink("inbox", 2), junk_delta: deltaLink("junkemail", 2) });
    // 已经收过的信再碰上也不会收两份
    ms.onDelta = (url) => {
      if (url === deltaLink("junkemail", 2)) return { status: 410, body: {} };
      return url.includes("/junkemail/")
        ? deltaResponse([deltaItem("junk-gap", new Date())], deltaLink("junkemail", 3))
        : deltaResponse([], deltaLink("inbox", 3));
    };
    ms.rawCalls.length = 0;
    expect(await (await checkRoute(account.id)).json()).toMatchObject({ added: 0, status: "ok" });
    expect(ms.rawCalls).toEqual([]);
  });

  it("恢复收信后增量位置失效：重新收的起点不早于恢复那一刻，暂停期间的信还是不补", async () => {
    await connectSubscribed();
    const account = await listRow();
    await admin.send("POST", `/external/${account.id}/pause`);
    await admin.send("POST", `/external/${account.id}/resume`);
    ms.onDelta = emptyDeltaAt(1);
    await service.runDue(Date.now() + 1000);
    const stored = await env.DB.prepare("SELECT since_at FROM external_accounts").first<{ since_at: number }>();
    await env.DB.prepare("UPDATE external_accounts SET synced_at = ?")
      .bind(Date.now() - 3_600_000)
      .run();
    const urls: string[] = [];
    ms.onDelta = (url) => {
      urls.push(url);
      return url === deltaLink("inbox", 1) ? { status: 410, body: {} } : emptyDeltaAt(2)(url);
    };
    await checkRoute(account.id);
    const filter = urls.find((url) => url.includes("/inbox/") && url.includes("$filter="));
    const from = Date.parse(decodeURIComponent(filter ?? "").match(/receivedDateTime ge (\S+)/)?.[1] ?? "");
    expect(from).toBeGreaterThanOrEqual(stored?.since_at ?? Infinity);
  });

  it("登录的是别的号：当作新加一个号（放进同一个分类），原来的号还是需要重新授权", async () => {
    const custom = await admin.send("POST", "/categories", { name: "验证码" });
    const categoryId = (await custom.json<{ category: { id: number } }>()).category.id;
    await connect(admin, { categoryId });
    const account = await listRow();
    ms.onDelta = (url) => emptyDelta(url);
    revoke();
    await checkRoute(account.id);

    ms.onRefresh = null;
    const { polled } = await connect(admin, { email: "other@outlook.com", oid: "oid-2", categoryId });
    expect(polled).toMatchObject({ status: "done", address: "other@outlook.com", reauthorized: false });
    expect(polled.accountId).not.toBe(account.id);
    const rows = await accountsOf(admin);
    expect(rows).toHaveLength(2);
    expect(rows.find((row) => row.id === account.id)).toMatchObject({ status: "reauth" });
    expect(rows.find((row) => row.address === "other@outlook.com")).toMatchObject({ status: "ok", categoryId });
    expect(await countsOf()).toBe(1);
  });

  it("重新授权后重建推送订阅：用新令牌删掉旧的，下一次检查建一条新的", async () => {
    await connectSubscribed();
    const account = await listRow();
    revoke();
    await checkRoute(account.id);
    expect(await listRow()).toMatchObject({ status: "reauth" });
    expect((await accountRow())?.subscription_id).toBe("sub-1");

    ms.onRefresh = null;
    ms.subCalls.length = 0;
    await connect(admin);
    expect(ms.subCalls).toHaveLength(1);
    expect(ms.subCalls[0]).toMatchObject({ method: "DELETE", path: "/v1.0/subscriptions/sub-1", auth: "Bearer at-1" });
    expect((await accountRow())?.subscription_id).toBeNull();

    ms.onDelta = (url) => emptyDelta(url);
    await service.runDue();
    expect(ms.subCalls.filter((call) => call.method === "POST")).toHaveLength(1);
    expect((await accountRow())?.subscription_id).not.toBeNull();
  });

  it("暂停的号重新授权：只换令牌，不替用户恢复收信", async () => {
    await connect(admin);
    const account = await listRow();
    ms.onDelta = (url) => emptyDelta(url);
    expect((await admin.send("POST", `/external/${account.id}/pause`)).status).toBe(200);
    const { polled } = await connect(admin);
    // 弹窗要知道号还停着，提示去点"恢复收信"，不能说"已恢复正常"
    expect(polled).toMatchObject({ status: "done", reauthorized: true, paused: true });
    expect(await listRow()).toMatchObject({ status: "paused", statusReason: null });
    expect((await accountRow())?.next_check_at).toBeNull();
  });
});

describe("暂停和恢复", () => {
  it("暂停：删掉订阅，不再检查；闹钟、推送通知、立即检查都不碰微软，也不会被它们盖回正常", async () => {
    await connectSubscribed();
    const account = await listRow();
    const before = ms.total;
    expect((await admin.send("POST", `/external/${account.id}/pause`)).status).toBe(200);
    expect(ms.subCalls.at(-1)).toMatchObject({ method: "DELETE", path: "/v1.0/subscriptions/sub-1" });
    expect(ms.total - before).toBeLessThanOrEqual(3);
    expect(await accountRow()).toMatchObject({
      status: "paused",
      next_check_at: null,
      subscription_id: null,
      subscription_secret: null,
      subscription_expires_at: null,
    });
    expect(await listRow()).toMatchObject({ status: "paused", statusReason: null });

    const calls = ms.total;
    expect((await service.runDue(Date.now() + 86_400_000)).accounts).toBe(0);
    await service.notify([{ accountId: account.id, kind: "created" }]);
    expect(await (await checkRoute(account.id)).json()).toMatchObject({ status: "paused", added: 0 });
    expect(ms.total).toBe(calls);
    expect(await accountRow()).toMatchObject({ status: "paused", next_check_at: null });
    expect(await countsOf()).toBe(0);
  });

  it("恢复：从恢复那一刻起收，暂停期间的信不补；增量位置清掉，订阅重新建好", async () => {
    await connectSubscribed();
    const account = await listRow();
    await admin.send("POST", `/external/${account.id}/pause`);
    const during = new Date(Date.now() - 1000);
    await sleep(30);
    const resumedAt = Date.now();
    expect((await admin.send("POST", `/external/${account.id}/resume`)).status).toBe(200);
    const stored = await env.DB.prepare("SELECT since_at, inbox_delta, junk_delta FROM external_accounts").first<{
      since_at: number;
      inbox_delta: string | null;
      junk_delta: string | null;
    }>();
    expect(stored?.since_at).toBeGreaterThanOrEqual(resumedAt);
    expect(stored?.inbox_delta).toBeNull();
    expect(stored?.junk_delta).toBeNull();
    expect(await listRow()).toMatchObject({ status: "ok" });

    const urls: string[] = [];
    ms.subCalls.length = 0;
    ms.onDelta = (url) => {
      urls.push(url);
      return url.includes("/junkemail/")
        ? deltaResponse([], deltaLink("junkemail", 3))
        : deltaResponse(
            [deltaItem("paused-mail", during), deltaItem("after-resume", new Date(Date.now() + 1000))],
            deltaLink("inbox", 3),
          );
    };
    ms.onRaw = () => new Response(rawMail({ subject: "恢复后", text: "验证码 111222", from: "Site <no@site.test>" }));
    expect((await service.runDue(Date.now() + 1000)).added).toBe(1);
    expect(ms.rawCalls).toEqual(["after-resume"]);
    // 第一次查带着"恢复之后"的筛选
    const since = Date.parse(
      decodeURIComponent(urls.find((url) => url.includes("$filter=")) ?? "").match(/receivedDateTime ge (\S+)/)?.[1] ??
        "",
    );
    expect(since).toBeGreaterThanOrEqual(resumedAt);
    expect(ms.subCalls.filter((call) => call.method === "POST")).toHaveLength(1);
    expect((await accountRow())?.subscription_id).not.toBeNull();
  });

  it("暂停排在这个号正在做的检查后面：检查的结果不会把暂停盖回正常", async () => {
    await connect(admin);
    const account = await listRow();
    let release = () => {};
    ms.onDeltaGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reached = () => {};
    const delta = new Promise<void>((resolve) => {
      reached = resolve;
    });
    ms.onDeltaStart = reached;
    ms.onDelta = (url) => emptyDelta(url);

    const checking = checkRoute(account.id).then((res) => res.json());
    await delta;
    let paused = false;
    const pausing = admin.send("POST", `/external/${account.id}/pause`).then((res) => {
      paused = true;
      return res;
    });
    await sleep(80);
    expect(paused).toBe(false);
    ms.onDeltaGate = null;
    ms.onDeltaStart = null;
    release();
    expect(await checking).toMatchObject({ status: "ok" });
    expect((await pausing).status).toBe(200);
    expect(await listRow()).toMatchObject({ status: "paused" });
  });
});

describe("改分类和删除", () => {
  /** 接上号、收进 count 封信 */
  async function connectWithMail(count: number) {
    await connect(admin);
    const account = await listRow();
    ms.onDelta = (url) =>
      url.includes("/junkemail/")
        ? deltaResponse([], deltaLink("junkemail", 1))
        : deltaResponse(
            Array.from({ length: count }, (_, n) => deltaItem(`m-${n + 1}`, new Date(Date.now() + n))),
            deltaLink("inbox", 1),
          );
    ms.onRaw = (id) => new Response(rawMail({ subject: `信 ${id}`, text: "验证码 112233", from: "S <no@site.test>" }));
    expect(await (await checkRoute(account.id)).json()).toMatchObject({ added: count });
    return account;
  }

  it("改分类：已经收的信跟着到新分类；分类不存在、号不存在会拒绝", async () => {
    const account = await connectWithMail(2);
    const custom = await admin.send("POST", "/categories", { name: "验证码" });
    const categoryId = (await custom.json<{ category: { id: number } }>()).category.id;
    const inbox = () => admin.get(`/messages?scope=category:${INBOX_CATEGORY_ID}`);
    expect((await (await inbox()).json<{ items: unknown[] }>()).items).toHaveLength(2);

    expect((await admin.send("PATCH", `/external/${account.id}`, { categoryId })).status).toBe(200);
    expect((await listRow()).categoryId).toBe(categoryId);
    expect((await (await inbox()).json<{ items: unknown[] }>()).items).toHaveLength(0);
    expect(
      (await (await admin.get(`/messages?scope=category:${categoryId}`)).json<{ items: unknown[] }>()).items,
    ).toHaveLength(2);

    expect((await admin.send("PATCH", `/external/${account.id}`, { categoryId: 9999 })).status).toBe(404);
    expect((await admin.send("PATCH", "/external/9999", { categoryId })).status).toBe(404);
    // 备注和分类一起改也行
    expect(
      (await admin.send("PATCH", `/external/${account.id}`, { memo: "小号", categoryId: INBOX_CATEGORY_ID })).status,
    ).toBe(200);
    expect(await listRow()).toMatchObject({ memo: "小号", categoryId: INBOX_CATEGORY_ID });
  });

  it("删除：先删微软那边的订阅，信一起删（回收站里的也算），不记进已用过名单；删完还能重新接这个号", async () => {
    await connectSubscribed();
    const account = await listRow();
    ms.onDelta = (url) =>
      url.includes("/junkemail/")
        ? deltaResponse([], deltaLink("junkemail", 1))
        : deltaResponse([deltaItem("m-1", new Date()), deltaItem("m-2", new Date())], deltaLink("inbox", 1));
    ms.onRaw = (id) => new Response(rawMail({ subject: `信 ${id}`, text: "验证码 445566", from: "S <no@site.test>" }));
    await checkRoute(account.id);
    await env.DB.prepare("UPDATE messages SET deleted_at = ? WHERE external_id = 'm-1'").bind(Date.now()).run();

    // 弹窗要写明会删几封：回收站里的也算
    expect(await (await admin.get(`/external/${account.id}/stats`)).json()).toEqual({ messages: 2 });
    const before = ms.total;
    const res = await admin.send("DELETE", `/external/${account.id}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ deleted: 2 });
    expect(ms.subCalls.at(-1)).toMatchObject({ method: "DELETE", path: "/v1.0/subscriptions/sub-1" });
    expect(ms.total - before).toBeLessThanOrEqual(3);

    const count = async (table: string) =>
      (await env.DB.prepare(`SELECT count(*) AS n FROM ${table}`).first<{ n: number }>())?.n;
    expect(await count("external_accounts")).toBe(0);
    expect(await count("messages")).toBe(0);
    expect(await count("addresses WHERE kind = 'external'")).toBe(0);
    // 不走"退役"：以后还能重新接
    expect(await count("used_addresses")).toBe(0);
    expect(await accountsOf(admin)).toHaveLength(0);
    const again = await connect(admin);
    expect(again.polled).toMatchObject({ status: "done", reauthorized: false });
    expect(await accountsOf(admin)).toHaveLength(1);
  });

  it("需要重新授权的号也能删（令牌已经用不了，删不掉微软那边的订阅也不挡路）", async () => {
    await connectSubscribed();
    const account = await listRow();
    revoke();
    await checkRoute(account.id);
    expect((await listRow()).status).toBe("reauth");
    ms.onSubscription = () => ({ status: 401, body: {} });
    expect(await (await admin.send("DELETE", `/external/${account.id}`)).json()).toEqual({ deleted: 0 });
    expect(await accountsOf(admin)).toHaveLength(0);
    expect(await countsOf()).toBe(0);
  });

  it("号不存在时，统计、暂停、恢复、删除都回 404", async () => {
    expect((await admin.get("/external/9999/stats")).status).toBe(404);
    for (const path of ["/external/9999/pause", "/external/9999/resume"]) {
      expect((await admin.send("POST", path)).status).toBe(404);
    }
    expect((await admin.send("DELETE", "/external/9999")).status).toBe(404);
    expect((await microsoft().call("/external/1/stats")).status).toBe(401);
  });
});

describe("复制网址授权", () => {
  const base64urlBytes = (bytes: Uint8Array) =>
    btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");

  interface UrlStart {
    sessionId: string;
    url: string;
    expiresIn: number;
    ownApp: boolean;
  }

  const startUrl = async () => {
    const res = await admin.send("POST", "/external/url");
    expect(res.status).toBe(200);
    const started = await res.json<UrlStart>();
    return { started, state: new URL(started.url).searchParams.get("state") ?? "" };
  };
  const finish = async (sessionId: string, url: string, categoryId = INBOX_CATEGORY_ID) =>
    (await admin.send("POST", `/external/url/${sessionId}/finish`, { url, categoryId })).json<
      Record<string, unknown>
    >();

  it("授权网址带 PKCE（S256）、跳回 https://localhost、10 分钟有效；校验串只在服务端", async () => {
    const { started } = await startUrl();
    const url = new URL(started.url);
    expect(url.origin + url.pathname).toBe("https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: "9e5f94bc-e8a4-4e73-b8be-63364c29d753",
      response_type: "code",
      redirect_uri: "https://localhost",
      response_mode: "query",
      code_challenge_method: "S256",
      prompt: "select_account",
    });
    expect(url.searchParams.get("scope")).toContain("openid");
    expect(url.searchParams.get("scope")).toContain("offline_access");
    expect(started).toMatchObject({ expiresIn: 600, ownApp: false });
    // 页面只拿到网址：校验串不在返回里
    expect(JSON.stringify(started)).not.toContain("verifier");
  });

  it("把跳回的整段网址粘回来：取出授权码换令牌，校验串和授权网址里的挑战对得上，之后和输码登录一样建号", async () => {
    const custom = await admin.send("POST", "/categories", { name: "验证码" });
    const categoryId = (await custom.json<{ category: { id: number } }>()).category.id;
    const { started, state } = await startUrl();
    ms.email = "url.user@outlook.com";
    ms.oid = "oid-url";
    const done = await finish(started.sessionId, `https://localhost/?code=the-code&state=${state}`, categoryId);
    expect(done).toMatchObject({ status: "done", address: "url.user@outlook.com", reauthorized: false });

    const exchange = ms.authCodeCalls[0];
    expect(exchange?.get("code")).toBe("the-code");
    expect(exchange?.get("redirect_uri")).toBe("https://localhost");
    expect(exchange?.get("client_id")).toBe("9e5f94bc-e8a4-4e73-b8be-63364c29d753");
    const verifier = exchange?.get("code_verifier") ?? "";
    expect(verifier.length).toBeGreaterThanOrEqual(43);
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
    expect(new URL(started.url).searchParams.get("code_challenge")).toBe(base64urlBytes(digest));

    expect(await accountsOf(admin)).toEqual([
      expect.objectContaining({ address: "url.user@outlook.com", categoryId, status: "ok" }),
    ]);
    // 会话用完就删：同一个网址不能再用一遍
    expect(await finish(started.sessionId, `https://localhost/?code=again&state=${state}`)).toEqual({
      status: "expired",
    });
  });

  it("网址里没有授权码、不是这次授权的、授权码用过了：都给明确的原因，会话留着可以重新贴", async () => {
    const { started, state } = await startUrl();
    expect(await finish(started.sessionId, "https://localhost/")).toEqual({ status: "error", code: "no_code" });
    expect(await finish(started.sessionId, "随便贴点什么")).toEqual({ status: "error", code: "no_code" });
    expect(await finish(started.sessionId, "https://localhost/?code=x&state=other")).toEqual({
      status: "error",
      code: "state_mismatch",
    });
    expect(await finish(started.sessionId, `https://localhost/?error=access_denied&state=${state}`)).toEqual({
      status: "error",
      code: "access_denied",
    });
    expect(ms.authCodeCalls).toHaveLength(0);

    // 微软说这个授权码用过了或者过期了
    ms.onAuthCode = () => ({
      status: 400,
      body: { error: "invalid_grant", error_description: "AADSTS70000: expired" },
    });
    expect(await finish(started.sessionId, `https://localhost/?code=used&state=${state}`)).toEqual({
      status: "error",
      code: "code_expired",
    });
    // 会话还在：重新授权一次拿到新码，贴上去就成了
    ms.onAuthCode = null;
    expect(await finish(started.sessionId, `https://localhost/?code=fresh&state=${state}`)).toMatchObject({
      status: "done",
    });
  });

  it("超过 10 分钟就过期；同一个号再用复制网址登录算重新授权", async () => {
    const { started, state } = await startUrl();
    const [key, session] = [...(await store.list<{ expiresAt: number }>({ prefix: "external.url." }))][0] ?? [];
    await store.put(key as string, { ...session, expiresAt: Date.now() - 1 });
    expect(await finish(started.sessionId, `https://localhost/?code=late&state=${state}`)).toEqual({
      status: "expired",
    });
    expect(ms.authCodeCalls).toHaveLength(0);

    await connect(admin);
    const account = await listRow();
    revoke();
    ms.onDelta = (url) => emptyDelta(url);
    await checkRoute(account.id);
    ms.onRefresh = null;
    const second = await startUrl();
    expect(await finish(second.started.sessionId, `https://localhost/?code=c2&state=${second.state}`)).toMatchObject({
      status: "done",
      reauthorized: true,
      accountId: account.id,
    });
    expect(await listRow()).toMatchObject({ status: "ok" });
  });

  it("粘贴的内容怎么解析：整段网址、只有 ?code=…、跟在 # 后面、微软给的错误", async () => {
    const { parsePastedRedirect } = await import("./external/outlook/adapter");
    expect(parsePastedRedirect(" https://localhost/?code=a&state=b \n")).toMatchObject({ code: "a", state: "b" });
    expect(parsePastedRedirect("?code=a&state=b")).toMatchObject({ code: "a", state: "b" });
    expect(parsePastedRedirect("code=a&state=b")).toMatchObject({ code: "a", state: "b" });
    expect(parsePastedRedirect("https://localhost/#code=a&state=b")).toMatchObject({ code: "a", state: "b" });
    expect(parsePastedRedirect("https://localhost/?error=access_denied&error_description=no")).toMatchObject({
      code: null,
      error: "access_denied",
      description: "no",
    });
    expect(parsePastedRedirect("https://localhost/")).toMatchObject({ code: null, error: null });
    expect(parsePastedRedirect("")).toMatchObject({ code: null });
  });

  it("接口校验：会话编号不对、网址太长、分类不存在", async () => {
    expect((await admin.send("POST", "/external/url/not-a-session/finish", { url: "x" })).status).toBe(404);
    const { started } = await startUrl();
    expect(
      (await admin.send("POST", `/external/url/${started.sessionId}/finish`, { url: "x".repeat(5000) })).status,
    ).toBe(400);
    expect(
      (await admin.send("POST", `/external/url/${started.sessionId}/finish`, { url: "x", categoryId: 9999 })).status,
    ).toBe(404);
    expect((await microsoft().call("/external/url", { method: "POST" })).status).toBe(403);
  });
});

describe("自己的微软应用编号", () => {
  const OWN = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
  const setting = async () =>
    (await (await admin.get("/settings")).json<{ external: { clientId: string } }>()).external.clientId;

  it("保存时校验格式（不对回 400），大写会存成小写，空字符串是改回用默认的", async () => {
    expect(await setting()).toBe("");
    for (const clientId of ["随便几个字", "1234", `${OWN}-extra`, "g".repeat(36)]) {
      expect((await admin.send("PATCH", "/settings", { external: { clientId } })).status).toBe(400);
    }
    expect(await setting()).toBe("");
    const saved = await admin.send("PATCH", "/settings", { external: { clientId: ` ${OWN.toUpperCase()} ` } });
    expect(saved.status).toBe(200);
    expect(await setting()).toBe(OWN);
    // 间隔和编号各改各的
    await admin.send("PATCH", "/settings", { external: { interval: 45 } });
    expect(await setting()).toBe(OWN);
    await admin.send("PATCH", "/settings", { external: { clientId: "" } });
    expect(await setting()).toBe("");
    // 库里存坏了的值当作没填
    await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES ('external.clientId', ?, ?)")
      .bind(JSON.stringify("garbage"), Date.now())
      .run();
    expect(await setting()).toBe("");
  });

  it("之后的接入和重新授权用自己的编号，每个号记住自己接入时用的；授权页说明跟着换", async () => {
    // 先用默认的接一个号
    await connect(admin, { email: "default@outlook.com", oid: "oid-d" });
    expect(ms.devicecodeParams[0]?.get("client_id")).toBe("9e5f94bc-e8a4-4e73-b8be-63364c29d753");

    await admin.send("PATCH", "/settings", { external: { clientId: OWN } });
    const started = await (await admin.send("POST", "/external/device")).json<{ ownApp: boolean }>();
    expect(started.ownApp).toBe(true);
    expect(ms.devicecodeParams.at(-1)?.get("client_id")).toBe(OWN);
    await connect(admin, { email: "mine@outlook.com", oid: "oid-m" });
    expect(ms.devicecodeParams.at(-1)?.get("client_id")).toBe(OWN);
    expect(
      (await accountsOf(admin)).map((row) => ({
        address: row.address,
        ownApp: (row as AccountRow & { ownApp: boolean }).ownApp,
      })),
    ).toEqual([
      { address: "default@outlook.com", ownApp: false },
      { address: "mine@outlook.com", ownApp: true },
    ]);

    // 把设置改回默认：已经接入的号照旧用各自的编号刷新令牌
    await admin.send("PATCH", "/settings", { external: { clientId: "" } });
    ms.onDelta = (url) => emptyDelta(url);
    ms.refreshCalls.length = 0;
    ms.tokenCalls.length = 0;
    for (const row of await accountsOf(admin)) await checkRoute(row.id);
    const refreshClients = ms.tokenCalls
      .filter((params) => params.get("grant_type") === "refresh_token")
      .map((params) => params.get("client_id"));
    expect(refreshClients).toEqual(["9e5f94bc-e8a4-4e73-b8be-63364c29d753", OWN]);

    // 复制网址授权同样用设置里现在的编号
    await admin.send("PATCH", "/settings", { external: { clientId: OWN } });
    const url = await (await admin.send("POST", "/external/url")).json<{ url: string; ownApp: boolean }>();
    expect(new URL(url.url).searchParams.get("client_id")).toBe(OWN);
    expect(url.ownApp).toBe(true);
  });

  it("微软说编号有问题时翻成白话的几种：编号不存在、没开公共客户端流、账号类型不支持、被停用", async () => {
    const description = (code: string) => `${code}: something about app 0a1b…`;
    const cases: [{ error: string; error_description: string }, string][] = [
      [{ error: "unauthorized_client", error_description: description("AADSTS700016") }, "app_not_found"],
      [{ error: "invalid_client", error_description: description("AADSTS7000218") }, "public_client_off"],
      [{ error: "invalid_request", error_description: description("AADSTS70002") }, "public_client_off"],
      [
        {
          error: "unauthorized_client",
          error_description: "The client does not exist or is not enabled for consumers.",
        },
        "app_unsupported",
      ],
      [{ error: "invalid_request", error_description: description("AADSTS50194") }, "app_unsupported"],
      [{ error: "invalid_client", error_description: description("AADSTS7000112") }, "app_problem"],
      [{ error: "invalid_client", error_description: "no code here" }, "app_problem"],
    ];
    for (const [body, problem] of cases) {
      // 要码的时候：回 400 加原因，页面指向「高级」
      ms.onDeviceCode = () => ({ status: 400, body });
      const res = await admin.send("POST", "/external/device");
      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({ error: problem });
      expect((await admin.send("POST", "/external/url")).status).toBe(200);
      // 登录时微软才说编号有问题（比如没开公共客户端流）：轮询返回同样的原因
      ms.onDeviceCode = null;
      const start = await (await admin.send("POST", "/external/device")).json<StartBody>();
      ms.pollAnswer = { status: 400, body };
      const polled = await (
        await admin.send("POST", `/external/device/${start.sessionId}/poll`, { categoryId: 1 })
      ).json();
      expect(polled).toEqual({ status: "error", code: problem });
      ms.pollAnswer = null;
      // 复制网址换令牌时也一样
      const { started, state } = await (async () => {
        const res2 = await admin.send("POST", "/external/url");
        const body2 = await res2.json<{ sessionId: string; url: string }>();
        return { started: body2, state: new URL(body2.url).searchParams.get("state") ?? "" };
      })();
      ms.onAuthCode = () => ({ status: 400, body });
      const finished = await (
        await admin.send("POST", `/external/url/${started.sessionId}/finish`, {
          url: `https://localhost/?code=c&state=${state}`,
          categoryId: 1,
        })
      ).json();
      expect(finished).toEqual({ status: "error", code: problem });
      ms.onAuthCode = null;
    }
    // 微软自己出问题（5xx）不是编号的错：回 502
    ms.onDeviceCode = () => ({ status: 503, body: {} });
    expect((await admin.send("POST", "/external/device")).status).toBe(502);
    expect(await (await admin.send("POST", "/external/device")).json()).toEqual({ error: "microsoft_unavailable" });
  });
});

describe("敏感信息和额度", () => {
  it("令牌、地址、授权码、校验串不进日志和错误返回", async () => {
    const logs = [vi.spyOn(console, "error"), vi.spyOn(console, "log"), vi.spyOn(console, "warn")];
    for (const spy of logs) spy.mockImplementation(() => {});
    await connectSubscribed();
    const account = await listRow();
    // 换令牌、删订阅、复制网址换令牌都出错
    ms.onSubscription = () => ({ status: 500, body: { error: { message: "person@outlook.com rt-1" } } });
    ms.onAuthCode = () => ({ status: 500, body: { error: "server_error", error_description: "person@outlook.com" } });
    const { started, state } = await (async () => {
      const body = await (await admin.send("POST", "/external/url")).json<{ sessionId: string; url: string }>();
      return { started: body, state: new URL(body.url).searchParams.get("state") ?? "" };
    })();
    const finished = await (
      await admin.send("POST", `/external/url/${started.sessionId}/finish`, {
        url: `https://localhost/?code=secret-code-123&state=${state}`,
        categoryId: 1,
      })
    ).text();
    await admin.send("POST", `/external/${account.id}/pause`);
    const removed = await (await admin.send("DELETE", `/external/${account.id}`)).text();
    const everything = JSON.stringify(logs.flatMap((spy) => spy.mock.calls)) + finished + removed;
    for (const secret of ["person@outlook.com", "rt-1", "at-1", "secret-code-123", state, "oid-1"]) {
      expect(everything).not.toContain(secret);
    }
  });

  it("暂停、恢复、删除每次最多几个对外请求、几次 D1 查询，远低于免费版的 50", async () => {
    await connectSubscribed();
    const account = await listRow();
    const probe = spyDb();
    const counted = envWith({ DB: probe.DB });
    const probeService = new ExternalService(store, counted, async () => {});
    let outbound = ms.total;
    await probeService.pause(account.id);
    expect(ms.total - outbound).toBeLessThanOrEqual(3);
    expect(probe.calls.length).toBeLessThanOrEqual(15);
    outbound = ms.total;
    probe.calls.length = 0;
    await probeService.resume(account.id);
    expect(ms.total - outbound).toBe(0);
    expect(probe.calls.length).toBeLessThanOrEqual(15);
    outbound = ms.total;
    probe.calls.length = 0;
    await probeService.remove(account.id);
    expect(ms.total - outbound).toBeLessThanOrEqual(3);
    expect(probe.calls.length).toBeLessThanOrEqual(15);
  });
});

describe("ExternalHub 外壳：暂停、恢复、删除、复制网址", () => {
  it("新增的方法在真正的 Durable Object 里也通，返回值能跨过去（不碰网络）", async () => {
    const saved = await saveExternalAccount(getDb(env), {
      address: "shell2@outlook.com",
      accountId: null,
      clientId: "client",
      tokenCipher: "not-a-cipher",
      categoryId: INBOX_CATEGORY_ID,
    });
    if ("error" in saved) throw new Error(saved.error);
    const stub = env.EXTERNAL.get(env.EXTERNAL.idFromName("hub"));

    expect(await stub.pause(saved.accountId)).toBe(true);
    expect(await accountRow()).toMatchObject({ status: "paused", next_check_at: null });
    expect(await stub.pause(999_999)).toBe(false);
    expect(await stub.resume(saved.accountId)).toBe(true);
    expect(await accountRow()).toMatchObject({ status: "ok" });
    expect(await stub.resume(999_999)).toBe(false);

    // 复制网址授权：生成网址不碰网络；会话不存在就是过期
    const started = await stub.urlStart("outlook", "00000000-0000-4000-8000-000000000000");
    expect("error" in started).toBe(false);
    if (!("error" in started)) expect(started).toMatchObject({ expiresIn: 600 });
    expect(await stub.urlFinish("not-a-session", "https://localhost/?code=x", INBOX_CATEGORY_ID)).toEqual({
      status: "expired",
    });

    expect(await stub.remove(saved.accountId)).toEqual({ deleted: 0 });
    expect(await stub.remove(saved.accountId)).toBeNull();
    expect(await accountRow()).toBeNull();
  });
});

// ───────────────────────────── 暂时性错误、重新授权、状态推送 ─────────────────────────────

describe("立即检查先换令牌遇到暂时性错误", () => {
  it("网络错误或对方 5xx：手里的访问令牌还没过期就接着用它收信，不标成出错；明确失效才是需要重新授权", async () => {
    await connect(admin);
    const account = await listRow();
    ms.onDelta = (url) => emptyDelta(url);

    ms.onRefresh = () => {
      throw new TypeError("fetch failed");
    };
    ms.graphCalls.length = 0;
    expect(await (await checkRoute(account.id)).json()).toMatchObject({ status: "ok", reason: null });
    expect(ms.refreshCalls).toEqual(["rt-1"]);
    expect(ms.graphCalls.length).toBeGreaterThan(0);
    expect(ms.graphCalls.every((call) => call.auth === "Bearer at-1")).toBe(true);

    ms.onRefresh = () => ({ status: 500, body: {} });
    ms.graphCalls.length = 0;
    expect(await (await checkRoute(account.id)).json()).toMatchObject({ status: "ok", reason: null });
    expect(ms.graphCalls.every((call) => call.auth === "Bearer at-1")).toBe(true);
    expect(await listRow()).toMatchObject({ status: "ok", statusReason: null });
    expect(await countsOf()).toBe(0);

    // 微软明确说授权失效：照旧要重新授权
    revoke();
    expect(await (await checkRoute(account.id)).json()).toMatchObject({ status: "reauth", reason: "invalid_grant" });
  });

  it("手里的访问令牌快过期时没法再用：换令牌碰上网络错误才算出错；对方说请求太多照旧按它说的等", async () => {
    await connect(admin);
    const account = await listRow();
    ms.onDelta = (url) => emptyDelta(url);
    ms.onRefresh = () => ({ status: 200, body: { access_token: "short", refresh_token: "short-r", expires_in: 30 } });
    await checkRoute(account.id);
    ms.onRefresh = () => {
      throw new TypeError("fetch failed");
    };
    expect(await (await checkRoute(account.id)).json()).toMatchObject({ status: "error", reason: "network" });
    // 对方说请求太多（429）：不退回缓存，也不算出错，按它说的等
    await env.DB.prepare("UPDATE external_accounts SET status = 'ok', status_reason = NULL").run();
    ms.onRefresh = () => ({ status: 429, body: {}, headers: { "retry-after": "120" } });
    ms.graphCalls.length = 0;
    expect(await (await checkRoute(account.id)).json()).toMatchObject({ reason: "rate_limited" });
    expect(ms.graphCalls).toHaveLength(0);
  });

  it("自动检查（不是手动立即检查）不强制换令牌，所以也没有退回缓存这回事", async () => {
    await connect(admin);
    ms.onDelta = (url) => emptyDelta(url);
    ms.refreshCalls.length = 0;
    expect((await service.runDue()).accounts).toBe(1);
    expect(ms.refreshCalls).toHaveLength(0);
  });
});

describe("暂停的号重新授权、状态实时推送、账号 ID、删除后的原文", () => {
  it("号的状态变了（变成需要重新授权）时给开着的页面推一条实时消息；状态没变不推", async () => {
    await connect(admin);
    const account = await listRow();
    ms.onDelta = (url) => emptyDelta(url);
    const res = await admin.call("/realtime", {
      headers: { Upgrade: "websocket", Origin: "https://mail.test", "Sec-WebSocket-Protocol": "sm.v1" },
    });
    expect(res.status).toBe(101);
    const socket = res.webSocket;
    if (!socket) throw new Error("no websocket");
    socket.accept();
    const messages: string[] = [];
    socket.addEventListener("message", (event) => {
      messages.push(String(event.data));
    });

    await checkRoute(account.id);
    await sleep(60);
    expect(messages).toEqual([]);

    revoke();
    await checkRoute(account.id);
    await vi.waitFor(() => expect(messages).toEqual([JSON.stringify({ type: "external" })]));

    // 重新授权、暂停、恢复、删除也会推
    ms.onRefresh = null;
    await connect(admin);
    await vi.waitFor(() => expect(messages).toHaveLength(2));
    await admin.send("POST", `/external/${account.id}/pause`);
    await vi.waitFor(() => expect(messages).toHaveLength(3));
    socket.close();
  });

  it("账号 ID 只在应用编号相同时才用来认号：别的应用编号下碰巧一样的 ID 不会认错；同一个地址换了编号照旧按地址认", async () => {
    const OWN = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
    await connect(admin, { email: "a@outlook.com", oid: "same-id" });
    await admin.send("PATCH", "/settings", { external: { clientId: OWN } });
    // 另一个人用自己的编号登录，ID 碰巧一样：是另一个号
    const other = await connect(admin, { email: "b@outlook.com", oid: "same-id" });
    expect(other.polled).toMatchObject({ status: "done", address: "b@outlook.com", reauthorized: false });
    expect(await accountsOf(admin)).toHaveLength(2);
    // 同一个地址换了编号再授权：ID 对不上，按地址认出来，记住新的编号和新的 ID
    const again = await connect(admin, { email: "a@outlook.com", oid: "a-under-own-app" });
    expect(again.polled).toMatchObject({ status: "done", address: "a@outlook.com", reauthorized: true });
    expect(await accountsOf(admin)).toHaveLength(2);
    const stored = await env.DB.prepare(
      "SELECT e.account_id, e.client_id FROM external_accounts e JOIN addresses a ON a.id = e.address_id WHERE a.address = 'a@outlook.com'",
    ).first<{ account_id: string; client_id: string }>();
    expect(stored).toEqual({ account_id: "a-under-own-app", client_id: OWN });
  });

  it("删除后，信在附件存储里的原文记进 raw_orphans，清理之后文件也没了", async () => {
    await connect(admin);
    const account = await listRow();
    ms.onDelta = (url) =>
      url.includes("/junkemail/")
        ? deltaResponse([], deltaLink("junkemail", 1))
        : deltaResponse([deltaItem("m-1", new Date()), deltaItem("m-2", new Date())], deltaLink("inbox", 1));
    ms.onRaw = (id) => new Response(rawMail({ subject: `信 ${id}`, text: "验证码 778899", from: "S <no@site.test>" }));
    expect(await (await checkRoute(account.id)).json()).toMatchObject({ added: 2 });
    const keys = (
      await env.DB.prepare("SELECT r2_key FROM messages WHERE r2_key IS NOT NULL").all<{ r2_key: string }>()
    ).results
      .map((row) => row.r2_key)
      .sort();
    expect(keys).toHaveLength(2);
    expect(await env.MAIL_BUCKET?.get(keys[0] as string)).not.toBeNull();

    // 直接调服务（不经过路由，免得路由顺手把原文清了）：删完留下了待清理的名单
    expect(await service.remove(account.id)).toEqual({ deleted: 2 });
    const orphans = async () =>
      (await env.DB.prepare("SELECT key FROM raw_orphans").all<{ key: string }>()).results.map((row) => row.key).sort();
    expect(await orphans()).toEqual(keys);
    expect(await sweepRawOrphans(env, getDb(env))).toBe(2);
    expect(await orphans()).toEqual([]);
    expect(await env.MAIL_BUCKET?.get(keys[0] as string)).toBeNull();
  });

  it("检查正在进行时重新授权：令牌排在检查后面写，不会被旧检查换来的令牌盖掉", async () => {
    await connect(admin);
    const account = await listRow();
    let release = () => {};
    ms.onDeltaGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reached = () => {};
    const delta = new Promise<void>((resolve) => {
      reached = resolve;
    });
    ms.onDeltaStart = reached;
    ms.onDelta = (url) => emptyDelta(url);

    // 立即检查先换了令牌（存下 refresh-r1），然后卡在查新信上
    const checking = checkRoute(account.id).then((res) => res.json());
    await delta;
    // 这时同一个号重新输码登录（输码登录拿到的是 rt-1）：保存要排在检查后面
    ms.poll = "ok";
    const start = await (await admin.send("POST", "/external/device")).json<StartBody>();
    let saved = false;
    const polling = admin
      .send("POST", `/external/device/${start.sessionId}/poll`, { categoryId: INBOX_CATEGORY_ID })
      .then((res) => {
        saved = true;
        return res.json();
      });
    await sleep(80);
    expect(saved).toBe(false);

    ms.onDeltaGate = null;
    ms.onDeltaStart = null;
    release();
    expect(await checking).toMatchObject({ status: "ok" });
    expect(await polling).toMatchObject({ status: "done", reauthorized: true });

    // 库里最后存的是重新授权拿到的那一份：下一次立即检查换令牌用的是 rt-1，不是旧检查换来的 refresh-r1
    ms.refreshCalls.length = 0;
    await checkRoute(account.id);
    expect(ms.refreshCalls).toEqual(["rt-1"]);
  });
});

// ───────────────────────────── 批量导入、批量操作、补收范围 ─────────────────────────────

/** 卖家号里带的应用编号（不是 Thunderbird 的） */
const SELLER_APP = "11111111-2222-4333-8444-555555555555";

const importLine = (body: Record<string, unknown> = {}) =>
  admin.send("POST", "/external/import", {
    address: "a@outlook.com",
    clientId: SELLER_APP,
    token: "seller-rt-1",
    categoryId: INBOX_CATEGORY_ID,
    ...body,
  });
const imported = async (body: Record<string, unknown> = {}) => (await importLine(body)).json<Record<string, unknown>>();

/** 假微软：按行里的令牌决定怎么答。bad 开头的失效，别的换得动 */
const sellerTokens = (extra: Record<string, unknown> = {}) => {
  ms.onRefresh = (token) =>
    token.startsWith("bad")
      ? { status: 400, body: { error: "invalid_grant", error_description: "AADSTS70000 a@outlook.com" } }
      : {
          status: 200,
          body: { access_token: `at-${token}`, refresh_token: `new-${token}`, expires_in: 3600, ...extra },
        };
};

describe("批量导入：逐行结果", () => {
  beforeEach(() => sellerTokens());

  it("新号成功、已经接过的号只更新令牌、令牌失效的失败；分类和应用编号按行里的来", async () => {
    const custom = await admin.send("POST", "/categories", { name: "批发" });
    const categoryId = (await custom.json<{ category: { id: number } }>()).category.id;

    expect(await imported({ categoryId })).toEqual({ status: "created", address: "a@outlook.com" });
    // 用行里的令牌和应用编号去换，不带 scope；库里存的是加密后的，看不到原文
    expect(ms.tokenCalls.at(-1)?.get("client_id")).toBe(SELLER_APP);
    expect(ms.tokenCalls.at(-1)?.get("refresh_token")).toBe("seller-rt-1");
    expect(ms.tokenCalls.at(-1)?.has("scope")).toBe(false);
    const stored = await env.DB.prepare("SELECT client_id, token_cipher, status FROM external_accounts").first<{
      client_id: string;
      token_cipher: string;
      status: string;
    }>();
    expect(stored).toMatchObject({ client_id: SELLER_APP, status: "ok" });
    expect(stored?.token_cipher).not.toContain("seller-rt-1");
    expect(stored?.token_cipher).not.toContain("new-seller-rt-1");
    expect(await accountsOf(admin)).toMatchObject([{ address: "a@outlook.com", categoryId, status: "ok" }]);

    // 再导一次同一个号（换了令牌）：更新，不会多出一个号，分类不动
    expect(await imported({ token: "seller-rt-2", categoryId: INBOX_CATEGORY_ID })).toEqual({
      status: "updated",
      address: "a@outlook.com",
      paused: false,
    });
    const accounts = await accountsOf(admin);
    expect(accounts).toHaveLength(1);
    expect(accounts[0]?.categoryId).toBe(categoryId);

    // 令牌失效：失败，没有建号
    expect(await imported({ address: "b@outlook.com", token: "bad-token" })).toEqual({
      status: "failed",
      reason: "invalid_token",
    });
    expect(await accountsOf(admin)).toHaveLength(1);
  });

  it("失败的原因分得清：要求验证、授权里没有读邮件、应用编号有问题、请求太多、微软连不上、被拒绝", async () => {
    const reason = async (answer: () => { status: number; body: unknown }) => {
      ms.onRefresh = answer;
      return ((await imported({ address: "x@outlook.com" })) as { reason?: string }).reason;
    };
    expect(await reason(() => ({ status: 400, body: { error: "interaction_required" } }))).toBe("interaction_required");
    expect(await reason(() => ({ status: 400, body: { error: "consent_required" } }))).toBe("invalid_token");
    expect(
      await reason(() => ({
        status: 400,
        body: { error: "unauthorized_client", error_description: "AADSTS700016 not found" },
      })),
    ).toBe("app_not_found");
    expect(await reason(() => ({ status: 429, body: {} }))).toBe("rate_limited");
    // 微软说了要等多久，就带给页面（页面按它说的等、重试一次）；没说就不带
    ms.onRefresh = () => ({ status: 429, body: {}, headers: { "retry-after": "42" } });
    expect(await imported({ address: "x@outlook.com" })).toEqual({
      status: "failed",
      reason: "rate_limited",
      retryAfterSec: 42,
    });
    ms.onRefresh = () => ({ status: 429, body: {} });
    expect(await imported({ address: "x@outlook.com" })).toEqual({ status: "failed", reason: "rate_limited" });
    expect(await reason(() => ({ status: 500, body: {} }))).toBe("unavailable");
    expect(
      await reason(() => {
        throw new TypeError("fetch failed");
      }),
    ).toBe("unavailable");
    expect(await reason(() => ({ status: 400, body: { error: "invalid_request" } }))).toBe("rejected");
    // 刷新得动，但授权里只有收信协议的权限（读不了 Graph 邮件）：导入时就拒绝
    expect(
      await reason(() => ({
        status: 200,
        body: {
          access_token: "a",
          refresh_token: "r",
          expires_in: 3600,
          scope: "https://outlook.office.com/IMAP.AccessAsUser.All",
        },
      })),
    ).toBe("no_mail_scope");
    // 带别的前缀的（outlook.office.com 的旧接口，Graph 调不了）、Mail.Read.Shared 也不行
    for (const scope of ["https://outlook.office.com/Mail.Read", "Mail.Read.Shared openid"]) {
      expect(
        await reason(() => ({
          status: 200,
          body: { access_token: "a", refresh_token: "r", expires_in: 3600, scope },
        })),
      ).toBe("no_mail_scope");
    }
    // 只有 Mail.ReadBasic（读不了正文）也不行
    expect(
      await reason(() => ({
        status: 200,
        body: { access_token: "a", refresh_token: "r", expires_in: 3600, scope: "Mail.ReadBasic User.Read" },
      })),
    ).toBe("no_mail_scope");
    for (const scope of ["Mail.Read User.Read openid", "https://graph.microsoft.com/Mail.ReadWrite offline_access"]) {
      expect(
        await reason(() => ({
          status: 200,
          body: { access_token: "a", refresh_token: "r", expires_in: 3600, scope },
        })),
      ).toBeUndefined();
    }
    expect(await accountsOf(admin)).toHaveLength(1);
  });

  it("地址已经是站内的普通邮箱：失败，不会把它改成外部邮箱", async () => {
    await env.DB.prepare("INSERT INTO domains (name, unknown_policy, created_at) VALUES ('conflict.test', 'reject', ?)")
      .bind(Date.now())
      .run();
    const domain = await env.DB.prepare("SELECT id FROM domains WHERE name = 'conflict.test'").first<{ id: number }>();
    await env.DB.prepare(
      "INSERT INTO addresses (address, domain_id, kind, category_id, created_at) VALUES ('hello@conflict.test', ?, 'mailbox', 1, ?)",
    )
      .bind(domain?.id, Date.now())
      .run();
    expect(await imported({ address: "hello@conflict.test" })).toEqual({
      status: "failed",
      reason: "address_conflict",
    });
    expect(await accountsOf(admin)).toHaveLength(0);
  });

  it("授权里带了 id_token 就用它的地址和账号 ID：别名导入的号认得出是已经接过的那个", async () => {
    await connect(admin, { email: "person@outlook.com", oid: "oid-9" });
    // 导入行写的是别名，令牌属于 person@outlook.com 这个微软账号
    sellerTokens({ id_token: idToken("person@outlook.com", "oid-9") });
    await env.DB.prepare("UPDATE external_accounts SET client_id = ?").bind(SELLER_APP).run();
    expect(await imported({ address: "alias@outlook.com" })).toEqual({
      status: "updated",
      address: "person@outlook.com",
      paused: false,
    });
    expect(await accountsOf(admin)).toHaveLength(1);
  });

  it("令牌授权里的地址不像邮箱（没有 @）：不当真，还是用行里的；暂停的号导入后只换令牌、结果里说它仍是暂停", async () => {
    sellerTokens({ id_token: idToken("not-an-address", "oid-x") });
    expect(await imported({ address: "keep@outlook.com" })).toEqual({ status: "created", address: "keep@outlook.com" });
    const account = await listRow();
    expect(await admin.send("POST", `/external/${account.id}/pause`)).toBeTruthy();
    expect(await imported({ address: "keep@outlook.com", token: "new-token" })).toEqual({
      status: "updated",
      address: "keep@outlook.com",
      paused: true,
    });
    expect(await listRow()).toMatchObject({ status: "paused" });
  });

  it("没有 id_token 的令牌顶不掉登录接入的号（记了账号 ID 的）：没导入、令牌和状态都不动；导入进来的号照常更新", async () => {
    // 输码登录接入的号：记着微软账号 ID
    await connect(admin, { email: "login@outlook.com", oid: "oid-login" });
    const before = await env.DB.prepare("SELECT token_cipher, client_id, status FROM external_accounts").first();
    expect(await imported({ address: "login@outlook.com", token: "someone-elses" })).toEqual({
      status: "failed",
      reason: "login_account",
    });
    expect(await env.DB.prepare("SELECT token_cipher, client_id, status FROM external_accounts").first()).toEqual(
      before,
    );

    // 有 id_token、账号 ID 对得上：认得出就是它，照常更新
    sellerTokens({ id_token: idToken("login@outlook.com", "oid-login") });
    await env.DB.prepare("UPDATE external_accounts SET client_id = ?").bind(SELLER_APP).run();
    expect(await imported({ address: "login@outlook.com" })).toMatchObject({ status: "updated" });

    // 原本就是导入进来的号（没有账号 ID）：再导一次照常更新
    sellerTokens();
    expect(await imported({ address: "bought@outlook.com", token: "first" })).toMatchObject({ status: "created" });
    expect(await imported({ address: "bought@outlook.com", token: "second" })).toMatchObject({ status: "updated" });
  });

  it("导入的号和别的号一样能收信、建订阅", async () => {
    await imported();
    ms.onDelta = (url) =>
      url.includes("/junkemail/")
        ? emptyDelta(url)
        : deltaResponse([deltaItem("imp-1", new Date(Date.now() + 1000))], deltaLink("inbox", 1));
    ms.onRaw = () => new Response(rawMail({ subject: "导入后的信", text: "验证码 778899", from: "S <no@site.test>" }));
    expect((await service.runDue(Date.now() + 130_000)).added).toBe(1);
    // 用的是导入时换来的令牌（access 是刷新后的），不是行里的原文
    expect(ms.graphCalls.at(-1)?.auth).toBe("Bearer at-seller-rt-1");
    expect((await accountRow())?.subscription_id).not.toBeNull();
    expect(await totalOf()).toBe(1);
  });
});

describe("批量导入：校验、保密、错开", () => {
  beforeEach(() => sellerTokens());

  it("请求不合格回 400、分类不存在回 404、没登录回 401；密码不是请求的一部分，传了也被丢掉", async () => {
    for (const body of [
      { address: "no-at-sign" },
      { address: "a@b" },
      { clientId: "not-a-guid" },
      { token: "" },
      { token: "x".repeat(9000) },
      { categoryId: 0 },
    ]) {
      expect((await importLine(body)).status).toBe(400);
    }
    expect((await importLine({ categoryId: 9999 })).status).toBe(404);
    expect((await microsoft().send("POST", "/external/import", { address: "a@outlook.com" })).status).toBe(401);
    expect(ms.refreshCalls).toHaveLength(0);

    // 大写的地址、应用编号存成小写；多传的 password 字段不读也不存
    expect(
      await imported({
        address: "  Mixed@Outlook.com ",
        clientId: SELLER_APP.toUpperCase(),
        password: "Passw0rd-in-line",
      }),
    ).toEqual({ status: "created", address: "mixed@outlook.com" });
    const dump = JSON.stringify(
      await Promise.all(
        ["external_accounts", "addresses", "messages", "settings", "raw_orphans"].map(
          async (table) => (await env.DB.prepare(`SELECT * FROM ${table}`).all()).results,
        ),
      ),
    );
    expect(dump).not.toContain("Passw0rd-in-line");
    expect(dump).toContain(SELLER_APP);
  });

  it("令牌、地址、应用编号、密码不进日志，也不出现在失败和错误的返回里", async () => {
    const logs = [vi.spyOn(console, "error"), vi.spyOn(console, "log"), vi.spyOn(console, "warn")];
    for (const spy of logs) spy.mockImplementation(() => {});
    const replies: string[] = [];
    // 微软拒绝、微软 500、请求不合格、分类不存在、成功，各来一遍
    replies.push(await (await importLine({ token: "bad-secret-token", password: "Passw0rd-in-line" })).text());
    ms.onRefresh = () => ({ status: 500, body: { error_description: "a@outlook.com seller-rt-1" } });
    replies.push(await (await importLine({ password: "Passw0rd-in-line" })).text());
    replies.push(await (await importLine({ address: "broken-address", password: "Passw0rd-in-line" })).text());
    replies.push(await (await importLine({ categoryId: 9999, password: "Passw0rd-in-line" })).text());
    sellerTokens();
    replies.push(await (await importLine({ password: "Passw0rd-in-line" })).text());
    const everything = JSON.stringify(logs.flatMap((spy) => spy.mock.calls)) + replies.join("\n");
    for (const secret of ["bad-secret-token", "seller-rt-1", "Passw0rd-in-line", "broken-address", SELLER_APP]) {
      expect(everything).not.toContain(secret);
    }
    // 失败的回复里也不带地址（页面自己知道是哪一行）
    expect(replies.slice(0, 2).join("\n")).not.toContain("a@outlook.com");
  });

  it("一批号第一次检查（和建订阅）错开：排在 5 秒之后、两分钟里随机，一轮闹钟最多处理 5 个", async () => {
    const started = Date.now();
    for (let i = 1; i <= 12; i++)
      expect(await imported({ address: `m${i}@outlook.com`, token: `rt-${i}` })).toMatchObject({ status: "created" });
    const rows = (
      await env.DB.prepare("SELECT next_check_at FROM external_accounts ORDER BY id").all<{ next_check_at: number }>()
    ).results.map((row) => row.next_check_at);
    for (const at of rows) {
      expect(at).toBeGreaterThanOrEqual(started + 4_900);
      expect(at).toBeLessThanOrEqual(Date.now() + 5_000 + 120_000);
    }
    expect(new Set(rows).size).toBeGreaterThan(8);
    // 闹钟定在最早的那个号，不是马上
    expect(alarms.at(-1)).toBeGreaterThanOrEqual(started + 4_900);

    // 现在还没到点：什么都不查；到点以后一轮最多 5 个、建订阅最多 5 条
    ms.onDelta = (url) => emptyDelta(url);
    expect((await service.runDue(Date.now())).accounts).toBe(0);
    expect(ms.subCalls).toHaveLength(0);
    expect((await service.runDue(Date.now() + 130_000)).accounts).toBeLessThanOrEqual(5);
    expect(ms.subCalls.filter((call) => call.method === "POST").length).toBeLessThanOrEqual(5);
  });

  it("每导一行只有一两个对外请求、十几次 D1 查询，不管之前导了多少个", async () => {
    for (let i = 1; i <= 20; i++) await imported({ address: `n${i}@outlook.com`, token: `rt-${i}` });
    const spy = spyDb();
    const counted = new ExternalService(store, envWith({ DB: spy.DB }), async () => {});
    const outbound = ms.total;
    const input = {
      address: "n21@outlook.com",
      clientId: SELLER_APP,
      refreshToken: "rt-21",
      categoryId: INBOX_CATEGORY_ID,
    };
    expect(await counted.importToken("outlook", input)).toMatchObject({ status: "created" });
    expect(ms.total - outbound).toBeLessThanOrEqual(2);
    expect(spy.calls.length).toBeLessThanOrEqual(20);
    // 更新已经接过的号：多一个删旧订阅（没有订阅就不用）
    spy.calls.length = 0;
    expect(await counted.importToken("outlook", input)).toMatchObject({ status: "updated" });
    expect(spy.calls.length).toBeLessThanOrEqual(20);
  });
});

describe("批量操作", () => {
  /** 接上 n 个号并跑检查，让它们都建好订阅 */
  async function subscribedAccounts(n: number) {
    for (let i = 1; i <= n; i++) await connect(admin, { email: `b${i}@outlook.com`, oid: `oid-b${i}` });
    ms.onDelta = (url) => emptyDelta(url);
    for (let round = 0; round < 12; round++) {
      await service.runDue(Date.now() + 86_400_000);
      const missing = await env.DB.prepare(
        "SELECT count(*) AS n FROM external_accounts WHERE subscription_id IS NULL",
      ).first<{
        n: number;
      }>();
      if (missing?.n === 0) break;
    }
    return accountIds();
  }

  const batch = (body: Record<string, unknown>) => admin.send("POST", "/external/batch", body);
  const rowsOf = async () =>
    (
      await env.DB.prepare(
        "SELECT id, status, next_check_at, subscription_id, since_at, inbox_delta FROM external_accounts ORDER BY id",
      ).all<{
        id: number;
        status: string;
        next_check_at: number | null;
        subscription_id: string | null;
        since_at: number | null;
        inbox_delta: string | null;
      }>()
    ).results;
  const releaseKeys = async () => [...(await store.list({ prefix: "external.release." })).keys()];

  it("批量暂停：一次调用状态全改好、不碰微软、D1 只查几次；订阅交给后台一轮几个删，每轮都不超额", async () => {
    const ids = await subscribedAccounts(14);
    const spy = spyDb();
    const counted = new ExternalService(store, envWith({ DB: spy.DB }), async () => {});
    const outbound = ms.total;
    spy.calls.length = 0;
    expect(await counted.pauseMany(ids)).toBe(14);
    // 页面马上能看到：全是已暂停，不再检查；这一次调用没有碰微软，D1 也只查了几次
    expect(ms.total).toBe(outbound);
    expect(spy.calls.length).toBeLessThanOrEqual(12);
    expect((await rowsOf()).every((row) => row.status === "paused" && row.next_check_at === null)).toBe(true);
    expect((await rowsOf()).filter((row) => row.subscription_id !== null)).toHaveLength(14);
    expect(await releaseKeys()).toHaveLength(14);
    // 已经暂停的再暂停：不算
    expect(await counted.pauseMany(ids)).toBe(0);

    // 后台一轮一轮做完：每轮最多 5 个号，对外请求和 D1 都远低于免费版的 50
    let rounds = 0;
    while ((await releaseKeys()).length > 0 && rounds < 10) {
      const before = { ms: ms.total, d1: spy.calls.length, left: (await releaseKeys()).length };
      await counted.alarm();
      rounds += 1;
      expect(ms.total - before.ms).toBeLessThanOrEqual(10);
      expect(spy.calls.length - before.d1).toBeLessThanOrEqual(45);
      expect(before.left - (await releaseKeys()).length).toBeLessThanOrEqual(5);
    }
    expect(rounds).toBe(3);
    expect((await rowsOf()).every((row) => row.subscription_id === null)).toBe(true);
    expect(ms.subCalls.filter((call) => call.method === "DELETE")).toHaveLength(14);
    // 还有活没做完时闹钟接着定，做完就不再定
    const armed = alarms.length;
    await service.alarm();
    expect(alarms.length).toBe(armed);
  });

  it("批量暂停排在这个号正在做的检查后面：检查的结果不会把暂停盖回正常", async () => {
    const [first] = await subscribedAccounts(2);
    let release = () => {};
    ms.onDeltaGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reached = () => {};
    const delta = new Promise<void>((resolve) => {
      reached = resolve;
    });
    ms.onDeltaStart = reached;
    const checking = checkRoute(first as number).then((res) => res.json());
    await delta;
    let answered = false;
    const pausing = batch({ action: "pause", ids: await accountIds() }).then((res) => {
      answered = true;
      return res;
    });
    await sleep(80);
    expect(answered).toBe(false);
    ms.onDeltaGate = null;
    ms.onDeltaStart = null;
    release();
    expect(await checking).toMatchObject({ status: "ok" });
    expect((await pausing).status).toBe(200);
    expect((await rowsOf()).map((row) => row.status)).toEqual(["paused", "paused"]);
  });

  it("批量恢复：暂停的恢复、其余不动；从恢复那一刻起收，第一次检查在两分钟里错开，调用本身不碰微软", async () => {
    const ids = await subscribedAccounts(8);
    await batch({ action: "pause", ids: ids.slice(0, 7) });
    const resumedAt = Date.now();
    const outbound = ms.total;
    const res = await batch({ action: "resume", ids });
    expect(await res.json()).toEqual({ done: 7 });
    expect(ms.total).toBe(outbound);
    const rows = await rowsOf();
    expect(rows.map((row) => row.status)).toEqual(Array(8).fill("ok"));
    const resumed = rows.slice(0, 7);
    for (const row of resumed) {
      expect(row.inbox_delta).toBeNull();
      expect(row.since_at).toBeGreaterThanOrEqual(resumedAt);
      expect(row.next_check_at).toBeGreaterThanOrEqual(resumedAt);
      expect(row.next_check_at).toBeLessThanOrEqual(Date.now() + 120_000);
    }
    expect(new Set(resumed.map((row) => row.next_check_at)).size).toBeGreaterThan(4);
    // 没暂停的那个没被动过
    expect(rows[7]?.since_at).toBeNull();
    // 订阅还没来得及删就恢复了：不影响，号照常收信
    expect((await rowsOf()).filter((row) => row.subscription_id !== null).length).toBeGreaterThan(0);
    await counted_alarm();
    expect((await rowsOf()).filter((row) => row.subscription_id !== null)).toHaveLength(8);
  });

  it("批量改分类：已经收的信跟着走；分类不存在回 404、不认识的号跳过", async () => {
    const ids = await subscribedAccounts(3);
    const custom = await admin.send("POST", "/categories", { name: "批量" });
    const categoryId = (await custom.json<{ category: { id: number } }>()).category.id;
    expect(await (await batch({ action: "move", ids: [...ids, 9999], categoryId })).json()).toEqual({ done: 3 });
    expect((await accountsOf(admin)).map((row) => row.categoryId)).toEqual([categoryId, categoryId, categoryId]);
    expect((await batch({ action: "move", ids, categoryId: 9999 })).status).toBe(404);
  });

  it("批量删除：号和信这一刻就删了（回收站里的也算）、不碰微软；订阅用删之前记下的令牌在后台一轮几个删", async () => {
    const ids = await subscribedAccounts(11);
    ms.onDelta = (url) =>
      url.includes("/junkemail/")
        ? deltaResponse([], deltaLink("junkemail", 5))
        : deltaResponse([deltaItem(`bm-${url.length}`, new Date(Date.now() + 1000))], deltaLink("inbox", 5));
    ms.onRaw = (id) => new Response(rawMail({ subject: id, text: "验证码 135790", from: "S <no@site.test>" }));
    await service.runDue(Date.now() + 86_400_000);
    await service.runDue(Date.now() + 86_400_000);
    const mails = (await env.DB.prepare("SELECT count(*) AS n FROM messages").first<{ n: number }>())?.n ?? 0;
    expect(mails).toBeGreaterThan(0);
    await env.DB.prepare("UPDATE messages SET deleted_at = ? WHERE id = (SELECT min(id) FROM messages)")
      .bind(Date.now())
      .run();
    expect(await (await admin.send("POST", "/external/stats", { ids })).json()).toEqual({ messages: mails });
    const subs = (await rowsOf()).map((row) => row.subscription_id);

    const spy = spyDb();
    const counted = new ExternalService(store, envWith({ DB: spy.DB }), async () => {});
    const outbound = ms.total;
    spy.calls.length = 0;
    expect(await counted.removeMany(ids)).toEqual({ accounts: 11, deleted: mails });
    expect(ms.total).toBe(outbound);
    expect(spy.calls.length).toBeLessThanOrEqual(12);
    const count = async (table: string) =>
      (await env.DB.prepare(`SELECT count(*) AS n FROM ${table}`).first<{ n: number }>())?.n;
    expect(await count("external_accounts")).toBe(0);
    expect(await count("messages")).toBe(0);
    expect(await count("addresses WHERE kind = 'external'")).toBe(0);
    expect(await count("used_addresses")).toBe(0);
    expect(await accountsOf(admin)).toHaveLength(0);
    expect(await releaseKeys()).toHaveLength(subs.filter(Boolean).length);

    let rounds = 0;
    while ((await releaseKeys()).length > 0 && rounds < 10) {
      const before = { ms: ms.total, d1: spy.calls.length };
      await counted.alarm();
      rounds += 1;
      expect(ms.total - before.ms).toBeLessThanOrEqual(10);
      expect(spy.calls.length - before.d1).toBeLessThanOrEqual(45);
    }
    expect(rounds).toBe(3);
    const deleted = ms.subCalls.filter((call) => call.method === "DELETE");
    expect(deleted.map((call) => call.path.split("/").at(-1)).sort()).toEqual(subs.filter(Boolean).sort());
    // 用的是删之前记下的访问令牌（还没过期，不用再换）
    expect(deleted.every((call) => call.auth === "Bearer at-1")).toBe(true);
    // 删完还能把这些号重新接上
    expect((await connect(admin, { email: "b1@outlook.com", oid: "oid-b1" })).polled).toMatchObject({
      reauthorized: false,
    });
  });

  it("一次调用里有几十个号也不超额：批量调用本身 D1 只查几次，后台每轮只做 5 个号", async () => {
    const ids = await subscribedAccounts(30);
    const spy = spyDb();
    const counted = new ExternalService(store, envWith({ DB: spy.DB }), async () => {});
    spy.calls.length = 0;
    const outbound = ms.total;
    await counted.pauseMany(ids);
    const pauseQueries = spy.calls.length;
    expect(ms.total).toBe(outbound);
    await counted.resumeMany(ids);
    await counted.pauseMany(ids);
    // 号数翻了几倍，D1 次数不变
    expect(pauseQueries).toBeLessThanOrEqual(12);
    expect(spy.calls.length).toBeLessThanOrEqual(pauseQueries * 3 + 3);
    let rounds = 0;
    while ((await releaseKeys()).length > 0 && rounds < 20) {
      const before = { ms: ms.total, d1: spy.calls.length };
      await counted.alarm();
      rounds += 1;
      expect(ms.total - before.ms).toBeLessThanOrEqual(45);
      expect(spy.calls.length - before.d1).toBeLessThanOrEqual(45);
    }
    expect(rounds).toBe(6);
  });

  it("导入、批量操作、批量统计按实际读到的字节数限请求体：分块传输（没有 content-length）的超大请求回 413，正常的照收", async () => {
    const streamOf = (bytes: number) => {
      let sent = 0;
      const chunk = new Uint8Array(4 * 1024).fill(32);
      return new ReadableStream<Uint8Array>({
        pull(controller) {
          if (sent >= bytes) controller.close();
          else {
            controller.enqueue(chunk);
            sent += chunk.length;
          }
        },
      });
    };
    const post = (path: string, body: ReadableStream<Uint8Array>) =>
      admin.call(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        duplex: "half",
      } as RequestInit);
    for (const path of ["/external/import", "/external/batch", "/external/stats"]) {
      const res = await post(path, streamOf(256 * 1024));
      expect(res.status).toBe(413);
      expect(await res.json()).toEqual({ error: "too_large" });
    }
    // 不超限的（缺字段）走到校验那一步：回 400，不是 413
    const small = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"address":"a@outlook.com"}'));
        controller.close();
      },
    });
    expect((await post("/external/import", small)).status).toBe(400);
    // 带着最长的令牌也在限额里
    expect((await importLine({ token: "x".repeat(8192) })).status).toBe(200);
  });

  it("接口校验：空的、太多的、不认识的动作回 400；重复的号只算一次；没登录回 401", async () => {
    const ids = await subscribedAccounts(2);
    expect((await batch({ action: "pause", ids: [] })).status).toBe(400);
    expect((await batch({ action: "pause", ids: Array.from({ length: 201 }, (_, i) => i + 1) })).status).toBe(400);
    expect((await batch({ action: "explode", ids })).status).toBe(400);
    expect((await batch({ action: "move", ids })).status).toBe(400);
    expect((await admin.send("POST", "/external/stats", { ids: [] })).status).toBe(400);
    expect(await (await batch({ action: "pause", ids: [ids[0], ids[0]] })).json()).toEqual({ done: 1 });
    expect((await microsoft().send("POST", "/external/batch", { action: "pause", ids })).status).toBe(401);
    expect((await microsoft().send("POST", "/external/stats", { ids })).status).toBe(401);
  });

  /** 让后台善后的闹钟跑到没活为止（恢复那个测试用） */
  async function counted_alarm() {
    for (let i = 0; i < 5; i++) await service.alarm();
  }
});

describe("补收最多往前 24 小时", () => {
  const filterOf = (url: string) => Date.parse(decodeURIComponent(url).match(/receivedDateTime ge (\S+)/)?.[1] ?? "");
  const DAY = 86_400_000;

  /** 接上一个号、查一遍存下增量位置，再把接入时间和上次同步时间改到过去 */
  async function stale(createdAgo: number, syncedAgo: number) {
    await connect(admin);
    const account = await listRow();
    ms.onDelta = emptyDeltaAt(1);
    await checkRoute(account.id);
    await env.DB.prepare("UPDATE external_accounts SET created_at = ?, synced_at = ?")
      .bind(Date.now() - createdAgo, Date.now() - syncedAgo)
      .run();
    return account;
  }

  it("增量位置失效（410）：隔了三天就只补最近 24 小时；隔了一小时就是上次同步往前 5 分钟", async () => {
    const account = await stale(5 * DAY, 3 * DAY);
    const urls: string[] = [];
    ms.onDelta = (url) => {
      urls.push(url);
      return url === deltaLink("inbox", 1) ? { status: 410, body: {} } : emptyDeltaAt(2)(url);
    };
    await checkRoute(account.id);
    const reset = urls.filter((url) => url.includes("$filter="));
    expect(reset).toHaveLength(1);
    expect(Math.abs(filterOf(reset[0] as string) - (Date.now() - DAY))).toBeLessThan(15_000);

    // 上次同步在一小时前：比 24 小时前更晚，就用它往前 5 分钟
    await env.DB.prepare("UPDATE external_accounts SET inbox_delta = ?, synced_at = ?")
      .bind(deltaLink("inbox", 1), Date.now() - 3_600_000)
      .run();
    urls.length = 0;
    await checkRoute(account.id);
    const again = urls.filter((url) => url.includes("$filter="));
    expect(Math.abs(filterOf(again[0] as string) - (Date.now() - 3_600_000 - 5 * 60_000))).toBeLessThan(15_000);
  });

  /** 收件箱每次给这几封（id 是名字），垃圾箱什么都没有 */
  const inboxHas = (items: [string, number][]) => (url: string) =>
    url.includes("/junkemail/")
      ? deltaResponse([], deltaLink("junkemail", 2))
      : deltaResponse(
          items.map(([id, ago]) => deltaItem(id, new Date(Date.now() - ago))),
          deltaLink("inbox", 2),
        );
  const mailBody = () => new Response(rawMail({ subject: "补信", text: "验证码 246810", from: "Site <no@site.test>" }));

  it("增量位置还有效、隔了几天才重新授权：断开期间收到的信一封不漏（不受 24 小时限制），接入之前的旧信不收", async () => {
    const account = await stale(5 * DAY, 3 * DAY);
    revoke();
    await checkRoute(account.id);
    expect((await listRow()).status).toBe("reauth");
    ms.onRefresh = null;
    await connect(admin);

    ms.onDelta = inboxHas([
      ["before-connect", 6 * DAY],
      ["two-days", 2 * DAY],
      ["thirty-hours", 30 * 3_600_000],
      ["twenty-hours", 20 * 3_600_000],
      ["fresh", 60_000],
    ]);
    ms.onRaw = mailBody;
    expect((await service.runDue()).added).toBe(4);
    expect([...ms.rawCalls].sort()).toEqual(["fresh", "thirty-hours", "twenty-hours", "two-days"]);
  });

  it("普通检查：增量位置有效、断开了 30 小时（比如间隔设成一天又失败了一次），30 小时前的信照收", async () => {
    const account = await stale(5 * DAY, 30 * 3_600_000);
    ms.onDelta = inboxHas([
      ["thirty-hours", 30 * 3_600_000],
      ["ten-hours", 10 * 3_600_000],
    ]);
    ms.onRaw = mailBody;
    expect(await (await checkRoute(account.id)).json()).toMatchObject({ status: "ok", added: 2 });
    expect([...ms.rawCalls].sort()).toEqual(["ten-hours", "thirty-hours"]);
    // 位置照常往前走：下一次接着这一页之后查
    expect((await accountRow())?.inbox_delta).toBe(deltaLink("inbox", 2));
  });

  it("彻底删掉的信，之后在 Outlook 里被改动又出现在增量里，不会被收回来；上次同步之后的新信照收", async () => {
    await connect(admin);
    const account = await listRow();
    await env.DB.prepare("UPDATE external_accounts SET created_at = ?")
      .bind(Date.now() - 5 * DAY)
      .run();
    ms.onRaw = mailBody;
    ms.onDelta = inboxHas([["gone", 3 * 3_600_000]]);
    expect(await (await checkRoute(account.id)).json()).toMatchObject({ status: "ok", added: 1 });
    // 在 SenvirMail 里彻底删掉（清空回收站、保留天数清掉都是这样）：去重查不到它了
    await env.DB.prepare("DELETE FROM messages WHERE external_id = 'gone'").run();
    ms.rawCalls.length = 0;

    // 它在 Outlook 里被标了已读，连同上次同步之后的新信一起出现在增量里；半小时前的信在余量以内，照收
    ms.onDelta = inboxHas([
      ["gone", 3 * 3_600_000],
      ["recent", 30 * 60_000],
      ["fresh", 60_000],
    ]);
    expect(await (await checkRoute(account.id)).json()).toMatchObject({ status: "ok", added: 2 });
    expect([...ms.rawCalls].sort()).toEqual(["fresh", "recent"]);
    expect(
      (await env.DB.prepare("SELECT count(*) AS n FROM messages WHERE external_id = 'gone'").first<{ n: number }>())?.n,
    ).toBe(0);
  });

  it("断开了 40 小时、增量位置有效：期间的新信一封不漏，更早的旧信被改动不收", async () => {
    const account = await stale(5 * DAY, 40 * 3_600_000);
    ms.onDelta = inboxHas([
      ["old-change", 60 * 3_600_000],
      ["thirty-eight-hours", 38 * 3_600_000],
      ["ten-hours", 10 * 3_600_000],
    ]);
    ms.onRaw = mailBody;
    expect(await (await checkRoute(account.id)).json()).toMatchObject({ status: "ok", added: 2 });
    expect([...ms.rawCalls].sort()).toEqual(["ten-hours", "thirty-eight-hours"]);
  });

  it("还没有增量位置的第一次查：接入是几天前的事也只从现在往前 24 小时查起", async () => {
    await connect(admin);
    const account = await listRow();
    await env.DB.prepare("UPDATE external_accounts SET created_at = ?")
      .bind(Date.now() - 5 * DAY)
      .run();
    const urls: string[] = [];
    ms.onDelta = (url) => {
      urls.push(url);
      return emptyDeltaAt(1)(url);
    };
    await checkRoute(account.id);
    const first = urls.filter((url) => url.includes("$filter="));
    expect(first).toHaveLength(2);
    for (const url of first) expect(Math.abs(filterOf(url) - (Date.now() - DAY))).toBeLessThan(15_000);
  });
});

describe("ExternalHub 外壳：批量暂停、恢复、删除", () => {
  it("新增的批量方法在真正的 Durable Object 里也通，返回值能跨过去（没有订阅，不碰网络）", async () => {
    const ids: number[] = [];
    for (const name of ["batch1", "batch2", "batch3"]) {
      const saved = await saveExternalAccount(getDb(env), {
        address: `${name}@outlook.com`,
        accountId: null,
        clientId: "client",
        tokenCipher: "not-a-cipher",
        categoryId: INBOX_CATEGORY_ID,
      });
      if ("error" in saved) throw new Error(saved.error);
      ids.push(saved.accountId);
    }
    const stub = env.EXTERNAL.get(env.EXTERNAL.idFromName("hub"));
    const statuses = async () =>
      (await env.DB.prepare("SELECT status FROM external_accounts ORDER BY id").all<{ status: string }>()).results.map(
        (row) => row.status,
      );

    expect(await stub.pauseMany(ids)).toBe(3);
    expect(await statuses()).toEqual(["paused", "paused", "paused"]);
    expect(await stub.pauseMany(ids)).toBe(0);
    expect(await stub.resumeMany([...ids, 999_999])).toBe(3);
    expect(await statuses()).toEqual(["ok", "ok", "ok"]);
    expect(await stub.removeMany([ids[0] as number, ids[1] as number, 999_999])).toEqual({ accounts: 2, deleted: 0 });
    expect(await statuses()).toEqual(["ok"]);
  });
});

describe("评审后的修改", () => {
  const backoffs = async () =>
    (
      await env.DB.prepare("SELECT backoff_until AS b FROM external_accounts ORDER BY id").all<{ b: number | null }>()
    ).results.map((row) => row.b);
  const setBackoff = () =>
    env.DB.prepare("UPDATE external_accounts SET backoff_until = ?")
      .bind(Date.now() + 3_600_000)
      .run();
  const pendingKeys = async () => [...(await store.list({ prefix: "external.pending." })).keys()];

  it("重新授权、恢复收信（单个和批量）都会清掉旧的限流退避，不用再等它过期", async () => {
    await connect(admin);
    const [id] = await accountIds();

    await setBackoff();
    await connect(admin);
    expect(await backoffs()).toEqual([null]);

    await admin.send("POST", `/external/${id}/pause`);
    await setBackoff();
    expect((await admin.send("POST", `/external/${id}/resume`)).status).toBe(200);
    expect(await backoffs()).toEqual([null]);

    await admin.send("POST", "/external/batch", { action: "pause", ids: [id] });
    await setBackoff();
    expect(await (await admin.send("POST", "/external/batch", { action: "resume", ids: [id] })).json()).toEqual({
      done: 1,
    });
    expect(await backoffs()).toEqual([null]);
  });

  it("额度用完后大量没取的信：待重试一封一个键，写入量跟信数成正比，每个值都远小于 128 KiB，下一轮按顺序接着取", async () => {
    await connect(admin);
    const [id] = await accountIds();
    await env.DB.prepare("UPDATE external_accounts SET created_at = ?")
      .bind(Date.now() - 60_000)
      .run();
    const total = 600;
    const at = Date.now() + 1000;
    // 微软真实的信编号有一百多个字符
    const mailId = (i: number) => `AAMkA-${String(i).padStart(4, "0")}-${"x".repeat(150)}=`;
    ms.onDelta = (url) =>
      url.includes("/junkemail")
        ? emptyDelta(url)
        : deltaResponse(
            Array.from({ length: total }, (_, i) => deltaItem(mailId(i), new Date(at + i))),
            "https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=many",
          );
    ms.onRaw = (mail) =>
      new Response(rawMail({ from: "Site <no-reply@site.test>", subject: mail.slice(0, 12), text: "hi" }));

    const first = await checkAccount(store, env, id as number, { budget: new RequestBudget(45) });
    expect(first.more).toBe(true);
    expect(first.failed).toBe(0);
    const keys = await pendingKeys();
    expect(keys).toHaveLength(total - first.added);
    expect(keys.length).toBeGreaterThan(500);
    // 键都挂在这个号的前缀下，一封一个；总写入量大约就是这些信的大小之和，不是每封都把整份重写一遍
    for (const key of keys) expect(key.startsWith(`external.pending.${id}.`)).toBe(true);
    const onePending = JSON.stringify(await store.get(keys[0] as string)).length;
    expect(store.bytes).toBeLessThan(keys.length * onePending * 2 + 100_000);
    expect(store.puts.filter((key) => key.startsWith("external.pending.")).length).toBe(keys.length);

    // 下一轮：先按收信时间顺序取待重试的信，取到的才从存储里拿掉，没取的原样留着、不重写
    const putsBefore = store.puts.length;
    ms.rawCalls.length = 0;
    ms.onDelta = (url) => emptyDelta(url);
    const second = await checkAccount(store, env, id as number, { budget: new RequestBudget(45) });
    expect(second.added).toBeGreaterThan(0);
    const fetched = [...ms.rawCalls];
    expect(fetched).toEqual(keys.slice(0, fetched.length).map((key) => key.slice(`external.pending.${id}.`.length)));
    expect(await pendingKeys()).toEqual(keys.slice(fetched.length));
    expect(store.puts.length).toBe(putsBefore);

    // 删号时待重试的信一起清掉（键比一次能删的 128 个多，要分批）
    expect((await admin.send("DELETE", `/external/${id}`)).status).toBe(200);
    expect(await pendingKeys()).toEqual([]);
  });

  it("批量删号也清掉待重试的信", async () => {
    await connect(admin);
    const [id] = await accountIds();
    await store.put(`external.pending.${id}.some-mail`, {
      id: "some-mail",
      receivedAt: 1,
      from: "a@b.c",
      junk: false,
      failures: 1,
    });
    await store.put(`external.pending.${(id as number) + 1}.other`, { id: "other" });
    await admin.send("POST", "/external/batch", { action: "remove", ids: [id] });
    // 别的号的（这里编号随便写的）不动
    expect(await pendingKeys()).toEqual([`external.pending.${(id as number) + 1}.other`]);
  });

  describe("微软说要重新授权订阅", () => {
    const reauthCalls = () => ms.subCalls.filter((call) => call.path.endsWith("/reauthorize"));

    it("授权真的办成了才删标记；对方暂时出错时留着，下一轮再办", async () => {
      await connectSubscribed();
      const id = (await accountRow())?.id as number;
      const key = `external.reauth.${id}`;
      await service.notify([{ accountId: id, kind: "reauthorizationRequired" }]);
      expect(await store.get(key)).toBe(true);

      let failing = true;
      ms.onSubscription = (call) =>
        call.path.endsWith("/reauthorize") ? { status: failing ? 503 : 200, body: {} } : { status: 204 };
      ms.onDelta = (url) => emptyDelta(url);

      await service.runDue(Date.now() + 1000);
      expect(reauthCalls()).toHaveLength(1);
      expect(await store.get(key)).toBe(true);

      failing = false;
      await service.runDue(Date.now() + 86_400_000);
      expect(reauthCalls()).toHaveLength(2);
      expect(await store.get(key)).toBeUndefined();

      // 办成之后不再重复
      await service.runDue(Date.now() + 2 * 86_400_000);
      expect(reauthCalls()).toHaveLength(2);
    });

    it("这一轮额度已经用完、没轮到重新授权时：不报办成；额度够了才报", async () => {
      await connectSubscribed();
      const id = (await accountRow())?.id as number;
      ms.onDelta = (url) => emptyDelta(url);
      let done = 0;
      const onReauthorized = async () => {
        done += 1;
      };

      // 换令牌 1 个、收件箱和垃圾箱 2 个，3 个请求就把额度用完了
      await checkAccount(store, env, id, { budget: new RequestBudget(3), reauthorize: true, onReauthorized });
      expect(done).toBe(0);
      expect(reauthCalls()).toHaveLength(0);

      await checkAccount(store, env, id, { budget: new RequestBudget(4), reauthorize: true, onReauthorized });
      expect(done).toBe(1);
      expect(reauthCalls()).toHaveLength(1);
    });

    it("办成之后删标记失败：这次检查仍算成功，标记留着，下一轮再补删", async () => {
      await connectSubscribed();
      const id = (await accountRow())?.id as number;
      const key = `external.reauth.${id}`;
      await service.notify([{ accountId: id, kind: "reauthorizationRequired" }]);
      ms.onDelta = (url) => emptyDelta(url);
      const onReauthorized = async () => {
        throw new Error("storage down");
      };

      const result = await checkAccount(store, env, id, {
        budget: new RequestBudget(4),
        reauthorize: true,
        onReauthorized,
      });
      expect(result.status).toBe("ok");
      expect(reauthCalls()).toHaveLength(1);
      expect(await store.get(key)).toBe(true);

      // 下一轮存储恢复了：再办一次授权，标记这回删掉
      await service.runDue(Date.now() + 86_400_000);
      expect(await store.get(key)).toBeUndefined();
    });

    it("微软检查整个失败（这里是网络不通）时标记也留着", async () => {
      await connectSubscribed();
      const id = (await accountRow())?.id as number;
      const key = `external.reauth.${id}`;
      await service.notify([{ accountId: id, kind: "reauthorizationRequired" }]);
      ms.onRefresh = () => {
        throw new TypeError("fetch failed");
      };
      await service.runDue(Date.now() + 1000);
      expect(await store.get(key)).toBe(true);
    });
  });

  describe("批量暂停", () => {
    it("等的时候在途的检查把号改回正常、被第二次压下去的也算：个数和广播按两次合起来去重", async () => {
      await connectSubscribed();
      const [id] = await accountIds();
      // 这个号已经是暂停的，所以第一次暂停不返回它
      await env.DB.prepare("UPDATE external_accounts SET status = 'paused', next_check_at = NULL").run();
      let announced = 0;
      const fakeRealtime = {
        idFromName: () => "hub",
        get: () => ({
          announceExternal: () => {
            announced += 1;
          },
        }),
      } as unknown as DurableObjectNamespace;
      const counted = new ExternalService(
        store,
        envWith({ REALTIME: fakeRealtime as Env["REALTIME"] }),
        async () => {},
      );
      // 等在途的检查做完时，它把号写回了正常
      vi.spyOn(counted as unknown as { settle(ids: readonly number[]): Promise<unknown> }, "settle").mockImplementation(
        async () => {
          await env.DB.prepare("UPDATE external_accounts SET status = 'ok'").run();
        },
      );

      expect(await counted.pauseMany([id as number])).toBe(1);
      expect(announced).toBe(1);
      expect((await env.DB.prepare("SELECT status FROM external_accounts").first<{ status: string }>())?.status).toBe(
        "paused",
      );
      // 它有订阅，善后的活也记上了
      expect([...(await store.list({ prefix: "external.release." })).keys()]).toHaveLength(1);
    });
  });

  describe("微软的通知", () => {
    it("一次通知条数再多也不截断：排在 500 条之后的重新授权通知照样处理，按订阅查账号只有一条语句", async () => {
      const { clientState } = await connectSubscribed();
      const account = await accountRow();
      const watch = watchNotify();
      const spy = spyDb();
      const hooks = client("198.51.100.7", {}, envWith({ EXTERNAL: hubEnv.EXTERNAL, DB: spy.DB }));
      const noise = Array.from({ length: 1200 }, (_, i) => ({
        subscriptionId: `sub-noise-${i}`,
        clientState: "x",
        changeType: "created",
      }));
      const res = await hooks.call(
        "/open/hooks/outlook",
        hookBody([
          ...noise,
          { subscriptionId: account?.subscription_id, clientState, lifecycleEvent: "reauthorizationRequired" },
        ]),
      );
      expect(res.status).toBe(202);
      await Promise.all(watch.spy.mock.results.map((result) => result.value));
      expect(watch.spy.mock.calls[0]?.[0]).toEqual([{ accountId: account?.id, kind: "reauthorizationRequired" }]);
      const lookups = spy.calls.filter((call) => /from "external_accounts"/i.test(call.sql));
      expect(lookups).toHaveLength(1);
      expect(lookups[0]?.params).toHaveLength(1);
    });
  });
});
