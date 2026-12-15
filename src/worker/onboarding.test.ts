import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { Secret, TOTP } from "otpauth";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { handleEmail } from "./email";
import { REJECT_UNKNOWN } from "./mail/recipient";
import {
  adminClient,
  CF_TOKEN_OK,
  CF_ZONE,
  type Client,
  clearData,
  client,
  errorOf,
  type FakeCloudflare,
  fakeCloudflare,
  fakeEmail,
  PASSWORD,
  rawMail,
  seedMailbox,
} from "./test/helpers";

const stateOf = async (c: Client) => (await c.get("/auth/state")).json();
const settingRows = () => env.DB.prepare("SELECT key, value FROM settings").all<{ key: string; value: string }>();
const messageCount = async () =>
  (await env.DB.prepare("SELECT count(*) AS n FROM messages").first<{ n: number }>())?.n ?? 0;

const deliver = async (to: string, opts: { forwardFails?: boolean } = {}) => {
  const mail = fakeEmail(to, rawMail({ subject: "hi", text: "hello" }), "sender@remote.test", opts);
  await handleEmail(mail.message, env, createExecutionContext());
  return mail;
};

/** 走完引导的管理员（平时的状态） */
async function settledAdmin(): Promise<Client> {
  const c = await adminClient();
  expect((await c.send("POST", "/setup/finish")).status).toBe(200);
  return c;
}

/** 当前这 30 秒的验证码；ahead 往后推几个 30 秒 */
const codeFor = (secret: string, ahead = 0) =>
  TOTP.generate({ secret: Secret.fromBase32(secret), timestamp: Date.now() + ahead * 30_000 });

let cf: FakeCloudflare;

beforeEach(async () => {
  await clearData();
  cf = fakeCloudflare();
  vi.spyOn(globalThis, "fetch").mockImplementation(cf.handle);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("引导进度", () => {
  it("全新部署从第 1 步开始，设完密码到第 2 步；进度记在服务端，走完后不再出现", async () => {
    const c = client();
    const anonFresh = async () => (await (await c.get("/anon/state")).json<{ fresh: boolean }>()).fresh;
    expect(await stateOf(c)).toEqual({ hasPassword: false, authed: false, totp: false, onboarding: 1, reset: false });
    // 首页（匿名页）靠这个知道"还没人设过密码"，直接带去引导页
    expect(await anonFresh()).toBe(true);
    // 引导第 1 步要在设密码之前就显示两步验证的二维码，所以这一个接口不用登录
    expect((await c.send("POST", "/auth/totp/start")).status).toBe(200);
    expect((await c.send("POST", "/auth/setup", { password: PASSWORD })).status).toBe(200);
    expect(await stateOf(c)).toEqual({ hasPassword: true, authed: true, totp: false, onboarding: 2, reset: false });
    expect(await anonFresh()).toBe(false);

    expect((await c.send("PATCH", "/setup", { step: 1 })).status).toBe(400);
    expect((await c.send("PATCH", "/setup", { step: 9 })).status).toBe(400);
    expect((await c.send("PATCH", "/setup", { step: 4 })).status).toBe(200);
    expect(await stateOf(c)).toMatchObject({ onboarding: 4 });
    // 没登录的人只知道"要登录"，看不到引导走到哪了
    expect(await stateOf(client("203.0.113.9"))).toMatchObject({ hasPassword: true, authed: false, onboarding: null });
    expect((await client("203.0.113.9").get("/setup")).status).toBe(401);

    expect((await c.send("POST", "/setup/finish")).status).toBe(200);
    expect(await stateOf(c)).toMatchObject({ onboarding: null });
    expect(await errorOf(await c.send("PATCH", "/setup", { step: 3 }))).toBe("setup_done");
  });

  it("引导功能上线前就在用的站点（有密码、没有进度记录）不会被拉去走引导", async () => {
    const c = await adminClient();
    await env.DB.prepare("DELETE FROM settings WHERE key = 'setup'").run();
    expect(await stateOf(c)).toMatchObject({ hasPassword: true, authed: true, onboarding: null });
    expect(await (await c.get("/setup")).json()).toMatchObject({ done: true });
  });

  it("测试邮件：引导期间发到 setup-check@域名 的信只记一笔、不入库；引导走完后和别的陌生地址一样拒收", async () => {
    const c = await adminClient();
    await c.send("POST", "/domains", { name: "example.com", purpose: "long" });
    expect(await (await c.get("/setup")).json()).toMatchObject({ step: 2, done: false, testMail: null });

    // 没添加的域名不算
    expect((await deliver("setup-check@other.test")).rejectedWith()).toBe(REJECT_UNKNOWN);
    const mail = await deliver("Setup-Check@Example.com");
    expect(mail.rejectedWith()).toBeNull();
    expect(await messageCount()).toBe(0);
    const { testMail } = await (await c.get("/setup")).json<{ testMail: { from: string; at: number } }>();
    expect(testMail.from).toBe("sender@remote.test");
    expect(testMail.at).toBeGreaterThan(Date.now() - 60_000);

    await c.send("POST", "/setup/finish");
    expect(await (await c.get("/setup")).json()).toMatchObject({ done: true, testMail: null });
    expect((await deliver("setup-check@example.com")).rejectedWith()).toBe(REJECT_UNKNOWN);
  });
});

describe("两步验证", () => {
  it("开启要密码和验证器里的验证码；开启后登录要验证码，同一个验证码不能用两次；用密码能关掉", async () => {
    const c = await settledAdmin();
    const { secret, uri } = await (await c.send("POST", "/auth/totp/start")).json<{ secret: string; uri: string }>();
    expect(uri).toMatch(/^otpauth:\/\/totp\/.+secret=/);
    expect(await stateOf(c)).toMatchObject({ totp: false });

    const enable = (body: object) => c.send("POST", "/auth/totp/enable", { secret, code: codeFor(secret), ...body });
    expect(await errorOf(await enable({ password: "definitely-wrong" }))).toBe("wrong_password");
    expect(await errorOf(await enable({ password: PASSWORD, code: "000000" }))).toBe("wrong_code");
    const used = codeFor(secret);
    expect((await enable({ password: PASSWORD, code: used })).status).toBe(200);
    expect(await stateOf(c)).toMatchObject({ totp: true });
    expect(await errorOf(await enable({ password: PASSWORD }))).toBe("totp_already_on");

    const guest = client("203.0.113.20");
    const noCode = await guest.send("POST", "/auth/login", { password: PASSWORD });
    expect(noCode.status).toBe(401);
    expect(await noCode.json()).toMatchObject({ error: "wrong_code" });
    // 开启时用过的那个验证码不能再拿来登录
    expect(await errorOf(await guest.send("POST", "/auth/login", { password: PASSWORD, code: used }))).toBe(
      "wrong_code",
    );
    expect(await errorOf(await guest.send("POST", "/auth/login", { password: "definitely-wrong", code: used }))).toBe(
      "wrong_password",
    );
    expect((await guest.send("POST", "/auth/login", { password: PASSWORD, code: codeFor(secret, 1) })).status).toBe(
      200,
    );
    expect(await stateOf(guest)).toMatchObject({ authed: true });

    expect(await errorOf(await c.send("POST", "/auth/totp/disable", { password: "definitely-wrong" }))).toBe(
      "wrong_password",
    );
    expect((await c.send("POST", "/auth/totp/disable", { password: PASSWORD })).status).toBe(200);
    expect((await client("203.0.113.21").send("POST", "/auth/login", { password: PASSWORD })).status).toBe(200);
  });

  it("验证码一直猜错也会被锁，和猜密码一样", async () => {
    const c = await settledAdmin();
    const { secret } = await (await c.send("POST", "/auth/totp/start")).json<{ secret: string }>();
    await c.send("POST", "/auth/totp/enable", { password: PASSWORD, secret, code: codeFor(secret) });

    const guest = client("203.0.113.22");
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      statuses.push((await guest.send("POST", "/auth/login", { password: PASSWORD, code: "000000" })).status);
    }
    expect(statuses).toEqual([401, 401, 401, 401, 429, 429]);
    // 锁着的时候验证码对了也不行
    expect((await guest.send("POST", "/auth/login", { password: PASSWORD, code: codeFor(secret, 1) })).status).toBe(
      429,
    );
  });
});

describe("重置管理员（忘记密码 / 丢了两步验证）", () => {
  const RESET = "tide-lamp-4821";
  const NEW_PASSWORD = "a brand new password";

  /** 相当于在 Cloudflare 后台设上（或删掉）RESET_ADMIN 这个机密 */
  const setResetSecret = (value: string | undefined) => {
    const bindings = env as unknown as Record<string, unknown>;
    if (value === undefined) delete bindings.RESET_ADMIN;
    else bindings.RESET_ADMIN = value;
  };
  const resetWith = (c: Client, code: string, password = NEW_PASSWORD) =>
    c.send("POST", "/auth/reset", { code, password });

  afterEach(() => setResetSecret(undefined));

  it("没设机密、值太短都不算有重置在等着", async () => {
    const c = await settledAdmin();
    const guest = client("203.0.113.30");
    expect(await stateOf(guest)).toMatchObject({ reset: false });
    expect(await errorOf(await resetWith(guest, RESET))).toBe("no_reset");

    setResetSecret("short");
    expect(await stateOf(guest)).toMatchObject({ reset: false });
    expect(await errorOf(await resetWith(guest, "short"))).toBe("no_reset");
    // 什么都没动：原来的登录还在
    expect((await c.get("/mailboxes")).status).toBe(200);
  });

  it("设了机密只是等着，谁打开网站都不会动密码；填对那串字才换成新密码，别的数据不动；同一个值只生效一次", async () => {
    const c = await settledAdmin();
    const { mailboxId } = await seedMailbox(c);
    const { secret } = await (await c.send("POST", "/auth/totp/start")).json<{ secret: string }>();
    await c.send("POST", "/auth/totp/enable", { password: PASSWORD, secret, code: codeFor(secret) });
    await c.send("POST", "/cloudflare/key", { token: CF_TOKEN_OK, remember: true, password: PASSWORD });
    await c.send("PATCH", "/settings", { blockRemoteImages: false });
    const apiKey = await c.send("POST", "/api-keys", {
      name: "脚本",
      permission: "read",
      scope: "all",
      password: PASSWORD,
    });
    const { key } = await apiKey.json<{ key: string }>();
    const script = () =>
      client("198.51.100.7").call("/open/latest?address=a%40example.com", {
        headers: { authorization: `Bearer ${key}` },
      });
    expect((await script()).status).toBe(200);

    setResetSecret(RESET);
    const guest = client("203.0.113.30");
    expect(await stateOf(guest)).toEqual({
      hasPassword: true,
      authed: false,
      totp: true,
      onboarding: null,
      reset: true,
    });
    // 有人来看过登录页，不等于重置：密码、两步验证、原来的登录都还在
    expect((await c.get("/mailboxes")).status).toBe(200);
    expect(await stateOf(c)).toMatchObject({ hasPassword: true, authed: true, totp: true });

    // 说不出那串字的人换不了密码
    const wrong = await resetWith(guest, "not-the-value");
    expect(wrong.status).toBe(401);
    expect(await wrong.json()).toEqual({ error: "wrong_reset_code", remaining: 4 });
    expect((await resetWith(guest, RESET, "short")).status).toBe(400);
    expect((await c.get("/mailboxes")).status).toBe(200);

    // 填对了（前后多打的空格不算）：换成新密码，直接算登录
    expect((await resetWith(guest, `  ${RESET} `)).status).toBe(200);
    expect(await stateOf(guest)).toEqual({
      hasPassword: true,
      authed: true,
      totp: false,
      onboarding: null,
      reset: false,
    });
    expect((await c.get("/mailboxes")).status).toBe(401);
    const keys = (await settingRows()).results.map((row) => row.key);
    expect(keys).not.toContain("admin.totp");
    expect(keys).not.toContain("cf.key");
    expect(keys).not.toContain("cf.sealKey");
    expect(await (await guest.get("/cloudflare/key")).json()).toEqual({ saved: null, unlocked: false });
    // 开放 API 密钥全部删掉，原来那把立刻不能用
    expect(await (await guest.get("/api-keys")).json()).toEqual({ items: [] });
    expect((await script()).status).toBe(401);
    const boxes = await (await guest.get("/mailboxes")).json<{ mailboxes: { id: number }[] }>();
    expect(boxes.mailboxes.map((box) => box.id)).toEqual([mailboxId]);
    expect(await (await guest.get("/settings")).json()).toMatchObject({ blockRemoteImages: false });

    // 旧密码作废，新密码能登录，而且不再要验证码
    const later = client("203.0.113.31");
    expect(await errorOf(await later.send("POST", "/auth/login", { password: PASSWORD }))).toBe("wrong_password");
    expect((await later.send("POST", "/auth/login", { password: NEW_PASSWORD })).status).toBe(200);

    // 那个机密留着不删，也没法拿来再重置一次；换一个值才又算
    expect(await stateOf(later)).toMatchObject({ reset: false });
    expect(await errorOf(await resetWith(later, RESET, "yet another password"))).toBe("no_reset");
    expect((await guest.get("/mailboxes")).status).toBe(200);
    setResetSecret("tide-lamp-4822");
    expect(await stateOf(client("203.0.113.32"))).toMatchObject({ reset: true });
  });

  it("猜那串字和猜密码共用次数限制：连着猜错会被锁，锁着时填对了也不行", async () => {
    await settledAdmin();
    setResetSecret(RESET);
    const guest = client("203.0.113.30");
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await resetWith(guest, `guess-number-${i}`)).status);
    expect(statuses).toEqual([401, 401, 401, 401, 429, 429]);
    expect((await resetWith(guest, RESET)).status).toBe(429);
    // 密码没被换掉
    expect((await client("203.0.113.31").send("POST", "/auth/login", { password: PASSWORD })).status).toBe(200);
  });
});

describe("Cloudflare 密钥", () => {
  it("粘贴的密钥先去 Cloudflare 试一下，不能用的不收", async () => {
    const c = await settledAdmin();
    expect((await c.send("POST", "/cloudflare/key", { token: "bad token", remember: false })).status).toBe(400);
    const res = await c.send("POST", "/cloudflare/key", { token: "x".repeat(40), remember: false });
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toBe("bad_token");
    expect(await (await c.get("/cloudflare/key")).json()).toEqual({ saved: null, unlocked: false });
    expect((await client("203.0.113.40").get("/cloudflare/key")).status).toBe(401);
  });

  it("记住：要管理员密码；库里只有密文，接口不给原文；换一次登录要输密码才能再用", async () => {
    const c = await settledAdmin();
    const save = (body: object) => c.send("POST", "/cloudflare/key", { token: CF_TOKEN_OK, remember: true, ...body });
    expect(await errorOf(await save({}))).toBe("password_required");
    expect(await errorOf(await save({ password: "definitely-wrong" }))).toBe("wrong_password");
    const saved = await save({ password: PASSWORD });
    expect(saved.status).toBe(200);
    expect(saved.headers.get("set-cookie")).toMatch(/sm_cf=.+HttpOnly.*Secure.*SameSite=Lax/i);
    expect(saved.headers.get("set-cookie")).not.toContain(CF_TOKEN_OK);
    expect(await saved.text()).not.toContain(CF_TOKEN_OK);

    const status = await (await c.get("/cloudflare/key")).json<{ saved: { last4: string; savedAt: number } }>();
    expect(status).toMatchObject({ saved: { last4: CF_TOKEN_OK.slice(-4), invalid: false }, unlocked: true });
    expect(JSON.stringify(status)).not.toContain(CF_TOKEN_OK);
    expect(JSON.stringify((await settingRows()).results)).not.toContain(CF_TOKEN_OK);
    expect((await c.get("/cloudflare/zones")).status).toBe(200);

    // 另一次登录：密钥是锁着的
    const other = client("203.0.113.41");
    await other.send("POST", "/auth/login", { password: PASSWORD });
    expect(await (await other.get("/cloudflare/key")).json()).toMatchObject({ unlocked: false });
    expect(await errorOf(await other.get("/cloudflare/zones"))).toBe("key_required");
    expect(await errorOf(await other.send("POST", "/cloudflare/key/unlock", { password: "definitely-wrong" }))).toBe(
      "wrong_password",
    );
    expect((await other.send("POST", "/cloudflare/key/unlock", { password: PASSWORD })).status).toBe(200);
    const zones = await (await other.get("/cloudflare/zones")).json<{ zones: object[] }>();
    expect(zones.zones).toEqual([{ id: CF_ZONE, name: "example.com", active: true, added: false }]);

    // 退出登录后，解开的密钥跟着作废
    await other.send("POST", "/auth/logout");
    await other.send("POST", "/auth/login", { password: PASSWORD });
    expect(await errorOf(await other.get("/cloudflare/zones"))).toBe("key_required");

    expect((await c.send("DELETE", "/cloudflare/key")).status).toBe(200);
    expect(await (await c.get("/cloudflare/key")).json()).toEqual({ saved: null, unlocked: false });
    expect(await errorOf(await other.send("POST", "/cloudflare/key/unlock", { password: PASSWORD }))).toBe(
      "no_saved_key",
    );
  });

  it("不记住：哪儿也不存，引导一结束就没了", async () => {
    const c = await adminClient();
    expect((await c.send("POST", "/cloudflare/key", { token: CF_TOKEN_OK, remember: false })).status).toBe(200);
    expect(await (await c.get("/cloudflare/key")).json()).toEqual({ saved: null, unlocked: true });
    expect(JSON.stringify((await settingRows()).results)).not.toContain(CF_TOKEN_OK);
    expect((await c.get("/cloudflare/zones")).status).toBe(200);

    await c.send("POST", "/setup/finish");
    expect(await (await c.get("/cloudflare/key")).json()).toEqual({ saved: null, unlocked: false });
    expect(await errorOf(await c.get("/cloudflare/zones"))).toBe("key_required");
  });

  it("密钥在 Cloudflare 那边被撤销后：保存的那把标成失效，提示换一把", async () => {
    const c = await settledAdmin();
    await c.send("POST", "/cloudflare/key", { token: CF_TOKEN_OK, remember: true, password: PASSWORD });
    cf.token = "revoked-and-replaced-by-another-one";
    expect(await errorOf(await c.get("/cloudflare/zones"))).toBe("bad_token");
    expect(await (await c.get("/cloudflare/key")).json()).toMatchObject({ saved: { invalid: true }, unlocked: false });
    expect(await errorOf(await c.send("POST", "/cloudflare/key/unlock", { password: PASSWORD }))).toBe("bad_token");
  });
});

describe("自动配置收信", () => {
  const configure = (c: Client, body: object = { purpose: "both" }) =>
    c.send("POST", `/cloudflare/zones/${CF_ZONE}/configure`, body);
  const domainNames = async (c: Client) =>
    (await (await c.get("/domains")).json<{ domains: { name: string }[] }>()).domains.map((domain) => domain.name);

  let c: Client;
  beforeEach(async () => {
    c = await adminClient();
    await c.send("POST", "/cloudflare/key", { token: CF_TOKEN_OK, remember: false });
    cf.calls.length = 0;
  });

  it("开通邮件路由、把任意前缀都收指到本程序、登记域名；已经配好的不重复做", async () => {
    const res = await configure(c);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ domain: { name: "example.com", purpose: "both" } });
    expect(cf.routing[CF_ZONE]).toEqual({ enabled: true, status: "ready" });
    expect(cf.catchAll[CF_ZONE]).toMatchObject({
      enabled: true,
      matchers: [{ type: "all" }],
      actions: [{ type: "worker", value: ["test-worker"] }],
    });
    expect(await domainNames(c)).toEqual(["example.com"]);
    const zones = await (await c.get("/cloudflare/zones")).json<{ zones: { added: boolean }[] }>();
    expect(zones.zones[0]?.added).toBe(true);

    cf.calls.length = 0;
    expect((await configure(c, { purpose: "long" })).status).toBe(200);
    expect(cf.calls.filter((call) => !call.startsWith("GET "))).toEqual([]);
    const { domains } = await (await c.get("/domains")).json<{ domains: { purpose: string }[] }>();
    expect(domains).toMatchObject([{ purpose: "long" }]);
  });

  it("域名原来的任意前缀都收指着别处：先不动，确认后才改", async () => {
    cf.routing[CF_ZONE] = { enabled: true, status: "ready" };
    cf.catchAll[CF_ZONE] = { enabled: true, actions: [{ type: "forward", value: ["me@elsewhere.test"] }] };
    const res = await configure(c);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: "catch_all_in_use",
      current: { type: "forward", value: "me@elsewhere.test" },
    });
    expect(cf.catchAll[CF_ZONE]?.actions[0]?.type).toBe("forward");
    expect(await domainNames(c)).toEqual([]);

    expect((await configure(c, { purpose: "both", overwrite: true })).status).toBe(200);
    expect(cf.catchAll[CF_ZONE]?.actions[0]).toEqual({ type: "worker", value: ["test-worker"] });
  });

  it("原来的规则读不出来就停下，不当成没有规则去盖掉它；Cloudflare 明说没有这条规则才接着配", async () => {
    cf.routing[CF_ZONE] = { enabled: true, status: "ready" };
    cf.catchAll[CF_ZONE] = { enabled: true, actions: [{ type: "forward", value: ["me@elsewhere.test"] }] };
    cf.errors["GET /email/routing/rules/catch_all"] = [500, 0, "Internal error"];
    const res = await configure(c);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: "config_failed", stage: "catch_all" });
    expect(cf.calls.filter((call) => call.startsWith("PUT "))).toEqual([]);
    expect(cf.catchAll[CF_ZONE]?.actions[0]).toEqual({ type: "forward", value: ["me@elsewhere.test"] });
    expect(await domainNames(c)).toEqual([]);

    delete cf.catchAll[CF_ZONE];
    cf.errors["GET /email/routing/rules/catch_all"] = [404, 2019, "Rule not found"];
    expect((await configure(c)).status).toBe(200);
    expect(cf.catchAll[CF_ZONE]?.actions[0]).toEqual({ type: "worker", value: ["test-worker"] });
    expect(await domainNames(c)).toEqual(["example.com"]);
  });

  it("密钥权限不够：说清卡在哪一步，域名不登记", async () => {
    cf.errors["PUT /email/routing/rules/catch_all"] = [403, 10000, "Authentication error"];
    const res = await configure(c);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: "config_failed",
      stage: "catch_all",
      reason: "forbidden",
      detail: "Authentication error",
    });
    expect(await domainNames(c)).toEqual([]);
    // 密钥本身是好的，不该被当成失效
    expect(await (await c.get("/cloudflare/key")).json()).toMatchObject({ unlocked: true });
  });

  it("域名上有别家邮箱的收信记录：报 mx_conflict", async () => {
    cf.errors["POST /email/routing/dns"] = [400, 2008, "Non-Cloudflare MX records exist"];
    expect(await (await configure(c)).json()).toMatchObject({ stage: "routing", reason: "mx_conflict" });
  });

  it("Cloudflare 不让建规则、账号里又没有验证过的邮箱：按要先验证邮箱来引导", async () => {
    cf.errors["PUT /email/routing/rules/catch_all"] = [400, 2020, "Destination address required"];
    expect(await (await configure(c)).json()).toMatchObject({ stage: "catch_all", reason: "needs_address" });
    cf.addresses.push({ id: "a1", email: "me@elsewhere.test", verified: "2026-12-01T00:00:00Z" });
    expect(await (await configure(c)).json()).toMatchObject({ stage: "catch_all", reason: "other" });
  });

  it("没有解开着的密钥、域名编号不对、域名还没生效，都配不了", async () => {
    expect((await c.send("POST", "/cloudflare/zones/nope/configure", { purpose: "both" })).status).toBe(404);
    const zone = cf.zones[0];
    if (zone) zone.status = "pending";
    expect(await (await configure(c)).json()).toMatchObject({ stage: "zone", reason: "zone_inactive" });
    await c.send("POST", "/setup/finish");
    expect(await errorOf(await configure(c))).toBe("key_required");
  });
});

describe("转发", () => {
  const TARGET = "me@elsewhere.test";
  let c: Client;
  let mailboxId: number;

  beforeEach(async () => {
    c = await settledAdmin();
    ({ mailboxId } = await seedMailbox(c));
  });

  const unlock = () => c.send("POST", "/cloudflare/key", { token: CF_TOKEN_OK, remember: false });
  const addTarget = (email = TARGET) => c.send("POST", "/forward-targets", { email });
  const targets = async () => (await (await c.get("/forward-targets")).json<{ targets: object[] }>()).targets;

  it("加转发目标要用密钥；Cloudflare 发验证邮件，验证过才能选", async () => {
    expect(await errorOf(await addTarget())).toBe("key_required");
    await unlock();
    expect(await errorOf(await addTarget("someone@example.com"))).toBe("own_domain");
    expect(await errorOf(await addTarget("not-an-email"))).toBe("invalid_input");

    const added = await addTarget("Me@Elsewhere.test");
    expect(added.status).toBe(201);
    const { target } = await added.json<{ target: { id: number } }>();
    expect(cf.addresses).toMatchObject([{ email: TARGET, verified: null }]);
    expect(await targets()).toEqual([{ id: target.id, email: TARGET, verified: false, mailboxes: 0 }]);
    expect(await errorOf(await addTarget())).toBe("target_exists");

    const pick = () => c.send("PATCH", `/mailboxes/${mailboxId}`, { forwardTargetId: target.id });
    expect(await errorOf(await pick())).toBe("target_not_verified");
    expect(await (await c.send("POST", `/forward-targets/${target.id}/check`)).json()).toEqual({ verified: false });

    // 用户点了验证邮件里的链接
    const address = cf.addresses[0];
    if (address) address.verified = "2026-12-01T08:00:00Z";
    expect(await (await c.send("POST", `/forward-targets/${target.id}/check`)).json()).toEqual({ verified: true });
    // 没有重复登记
    expect(cf.calls.filter((call) => call.startsWith("POST /accounts/"))).toHaveLength(1);
    expect((await pick()).status).toBe(200);
    expect(await targets()).toEqual([{ id: target.id, email: TARGET, verified: true, mailboxes: 1 }]);
    const boxes = await (await c.get("/mailboxes")).json<{ mailboxes: object[] }>();
    expect(boxes.mailboxes).toMatchObject([{ id: mailboxId, forwardTargetId: target.id, forwardKeep: true }]);
  });

  it("Cloudflare 那边已经验证过的邮箱，加进来直接可用，不重复登记", async () => {
    cf.addresses.push({ id: "a1", email: TARGET, verified: "2026-11-01T00:00:00Z" });
    await unlock();
    expect(await (await addTarget()).json()).toMatchObject({ target: { email: TARGET, verified: true } });
    expect(cf.calls.filter((call) => call.startsWith("POST /accounts/"))).toEqual([]);
  });

  describe("来信", () => {
    let targetId: number;
    beforeEach(async () => {
      cf.addresses.push({ id: "a1", email: TARGET, verified: "2026-11-01T00:00:00Z" });
      await unlock();
      targetId = (await (await addTarget()).json<{ target: { id: number } }>()).target.id;
      await c.send("PATCH", `/mailboxes/${mailboxId}`, { forwardTargetId: targetId });
    });

    it("站内保留：入库，同时转发", async () => {
      const mail = await deliver("hello@example.com");
      expect(mail.forwardedTo()).toEqual([TARGET]);
      expect(await messageCount()).toBe(1);
    });

    it("站内保留时转发失败：信还在站内，不算投递失败", async () => {
      const mail = await deliver("hello@example.com", { forwardFails: true });
      expect(mail.rejectedWith()).toBeNull();
      expect(await messageCount()).toBe(1);
    });

    it("不保留：只转发、不入库；转发失败时改为入库，信不会丢", async () => {
      await c.send("PATCH", `/mailboxes/${mailboxId}`, { forwardKeep: false });
      const mail = await deliver("hello@example.com");
      expect(mail.forwardedTo()).toEqual([TARGET]);
      expect(await messageCount()).toBe(0);

      await deliver("hello@example.com", { forwardFails: true });
      expect(await messageCount()).toBe(1);
    });

    it("改回不转发、或者移除了转发目标：照常只入库", async () => {
      await c.send("PATCH", `/mailboxes/${mailboxId}`, { forwardKeep: false, forwardTargetId: null });
      expect((await deliver("hello@example.com")).forwardedTo()).toEqual([]);
      expect(await messageCount()).toBe(1);

      await c.send("PATCH", `/mailboxes/${mailboxId}`, { forwardTargetId: targetId });
      expect((await c.send("DELETE", `/forward-targets/${targetId}`)).status).toBe(200);
      const boxes = await (await c.get("/mailboxes")).json<{ mailboxes: object[] }>();
      expect(boxes.mailboxes).toMatchObject([{ forwardTargetId: null }]);
      expect((await deliver("hello@example.com")).forwardedTo()).toEqual([]);
      expect(await messageCount()).toBe(2);
      expect((await c.send("DELETE", `/forward-targets/${targetId}`)).status).toBe(404);
    });
  });
});
