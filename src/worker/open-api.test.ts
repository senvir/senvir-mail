import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { handleEmail } from "./email";
import {
  adminClient,
  type Client,
  clearData,
  client,
  errorOf,
  fakeEmail,
  PASSWORD,
  rawMail,
  seedMailbox,
} from "./test/helpers";

interface KeyItem {
  id: number;
  name: string;
  prefix: string;
  permission: string;
  scope: string;
  addressCount: number;
  lastUsedAt: number | null;
}

const deliver = async (to: string, raw: string) => {
  const mail = fakeEmail(to, raw);
  await handleEmail(mail.message, env, createExecutionContext());
  if (mail.rejectedWith()) throw new Error(`rejected: ${mail.rejectedWith()}`);
};

/** 建一把密钥，返回完整密钥和列表里的那一项 */
async function createKey(admin: Client, body: Record<string, unknown> = {}) {
  const res = await admin.send("POST", "/api-keys", {
    name: "脚本",
    permission: "read",
    scope: "all",
    password: PASSWORD,
    ...body,
  });
  expect(res.status).toBe(200);
  return res.json<{ key: string; item: KeyItem }>();
}

/** 脚本带着密钥发的请求：不带 cookie */
const script = (path: string, key?: string) =>
  client("198.51.100.7").call(`/open${path}`, key ? { headers: { authorization: `Bearer ${key}` } } : {});

const latest = (key: string, address: string, extra = "") =>
  script(`/latest?address=${encodeURIComponent(address)}${extra}`, key);

beforeEach(clearData);

describe("开放 API 密钥", () => {
  it("创建要管理员密码；库里只存哈希；列表只露开头几位", async () => {
    const admin = await adminClient();
    const wrong = await admin.send("POST", "/api-keys", {
      name: "x",
      permission: "read",
      scope: "all",
      password: "not the password",
    });
    expect(wrong.status).toBe(401);
    expect(await errorOf(wrong)).toBe("wrong_password");

    const { key, item } = await createKey(admin);
    expect(key).toMatch(/^smk_[A-Za-z0-9_-]{43}$/);
    expect(item).toMatchObject({ name: "脚本", prefix: key.slice(0, 8), permission: "read", scope: "all" });

    const rows = await env.DB.prepare("SELECT * FROM api_keys").all();
    expect(JSON.stringify(rows.results)).not.toContain(key.slice(8));
    const list = await (await admin.get("/api-keys")).json<{ items: KeyItem[] }>();
    expect(JSON.stringify(list)).not.toContain(key.slice(8));
    expect(list.items).toHaveLength(1);
  });

  it("权限和范围的搭配不对、地址不存在时拒绝", async () => {
    const admin = await adminClient();
    const { mailboxId } = await seedMailbox(admin);
    const bad = async (body: Record<string, unknown>) =>
      (await admin.send("POST", "/api-keys", { name: "x", permission: "read", password: PASSWORD, ...body })).status;
    expect(await bad({ scope: "own" })).toBe(400);
    expect(await bad({ scope: "selected" })).toBe(400);
    expect(await bad({ scope: "all", addressIds: [mailboxId] })).toBe(400);
    expect(await bad({ scope: "selected", addressIds: [mailboxId, 999999] })).toBe(400);
    expect(await bad({ scope: "all", name: "  " })).toBe(400);
    expect((await (await admin.get("/api-keys")).json<{ items: unknown[] }>()).items).toHaveLength(0);

    const { item } = await createKey(admin, { permission: "write", scope: "own" });
    expect(item.scope).toBe("own");
  });

  it("挑选地址：长期、匿名、未认领都搜得到，最多 20 条", async () => {
    const admin = await adminClient();
    const { domainId } = await seedMailbox(admin, "shop");
    const insert = env.DB.prepare(
      "INSERT INTO addresses (address, domain_id, kind, memo, created_at) VALUES (?, ?, ?, ?, ?)",
    );
    await env.DB.batch([
      insert.bind("quiet-otter@example.com", domainId, "anon", "注册 Shop 用", Date.now()),
      insert.bind("sales@example.com", domainId, "unclaimed", "", Date.now()),
      ...Array.from({ length: 25 }, (_, i) => insert.bind(`bulk${i}@example.com`, domainId, "anon", "", Date.now())),
    ]);
    type Options = { items: { address: string; kind: string }[] };
    const search = async (q: string) =>
      (await (await admin.get(`/api-keys/address-options?q=${encodeURIComponent(q)}`)).json<Options>()).items;

    expect((await search("SHOP")).map((o) => o.kind).sort()).toEqual(["anon", "long"]);
    expect((await search("sales")).map((o) => o.kind)).toEqual(["unclaimed"]);
    expect(await search("")).toHaveLength(20);
    expect((await client().get("/api-keys/address-options")).status).toBe(401);
  });
});

describe("取最新验证码", () => {
  it("返回最近几分钟里最新的验证码；太旧的、没有的都回 found: false", async () => {
    const admin = await adminClient();
    await seedMailbox(admin);
    const { key } = await createKey(admin);

    expect(await (await latest(key, "hello@example.com")).json()).toEqual({ found: false });

    await deliver("hello@example.com", rawMail({ subject: "Your code", text: "验证码 123456" }));
    await deliver("hello@example.com", rawMail({ subject: "no code", text: "hello" }));
    const res = await latest(key, "  Hello@Example.com ");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      found: true,
      code: "123456",
      link: null,
      from: "sender@remote.test",
      subject: "Your code",
      receivedAt: expect.stringMatching(/Z$/),
    });

    await env.DB.prepare("UPDATE messages SET received_at = ?")
      .bind(Date.now() - 15 * 60_000)
      .run();
    expect(await (await latest(key, "hello@example.com", "&minutes=1")).json()).toEqual({ found: false });
    expect(await (await latest(key, "hello@example.com", "&minutes=20")).json()).toMatchObject({ code: "123456" });
    expect((await latest(key, "hello@example.com", "&minutes=0")).status).toBe(400);

    // 范围是全部地址时，还不存在的地址也是"没有"（未认领的地址要等邮件到了才建）
    expect(await (await latest(key, "nobody@example.com")).json()).toEqual({ found: false });
  });

  it("没带密钥、密钥不对、只带后台登录都是 401", async () => {
    const admin = await adminClient();
    await seedMailbox(admin);
    const { key } = await createKey(admin);
    const path = "/latest?address=hello@example.com";

    expect((await script(path)).status).toBe(401);
    expect((await script(path, `${key.slice(0, -1)}x`)).status).toBe(401);
    expect((await script(path, "not-a-key")).status).toBe(401);
    const withCookie = await admin.get(`/open${path}`);
    expect(withCookie.status).toBe(401);
    expect(await errorOf(withCookie)).toBe("invalid_key");
  });

  it("只限选定地址的密钥：范围外和不存在的地址回一样的 404", async () => {
    const admin = await adminClient();
    const a = await seedMailbox(admin, "a");
    await admin.send("POST", "/mailboxes", { localPart: "b", domainId: a.domainId });
    const { key, item } = await createKey(admin, { scope: "selected", addressIds: [a.mailboxId] });
    expect(item.addressCount).toBe(1);

    expect(await (await latest(key, "a@example.com")).json()).toEqual({ found: false });
    const outside = await latest(key, "b@example.com");
    const missing = await latest(key, "nobody@example.com");
    expect(outside.status).toBe(404);
    expect(missing.status).toBe(404);
    expect(await outside.text()).toBe(await missing.text());
  });

  it("超过每分钟上限回 429，并说要等几秒", async () => {
    const admin = await adminClient();
    await seedMailbox(admin);
    expect((await admin.send("PATCH", "/settings", { api: { perMinute: 3 } })).status).toBe(200);
    expect(await (await admin.get("/settings")).json()).toMatchObject({ api: { perMinute: 3 } });
    expect((await admin.send("PATCH", "/settings", { api: { perMinute: 0 } })).status).toBe(400);
    const { key } = await createKey(admin);

    for (let i = 0; i < 3; i++) expect((await latest(key, "hello@example.com")).status).toBe(200);
    const limited = await latest(key, "hello@example.com");
    expect(limited.status).toBe(429);
    expect(await errorOf(limited)).toBe("rate_limited");
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(0);
  });

  it("重新生成后旧密钥立刻失效、新的能用；删除后也失效", async () => {
    const admin = await adminClient();
    await seedMailbox(admin);
    const { key: oldKey, item } = await createKey(admin);
    expect((await latest(oldKey, "hello@example.com")).status).toBe(200);

    expect((await admin.send("POST", `/api-keys/${item.id}/regenerate`, { password: "wrong" })).status).toBe(401);
    const res = await admin.send("POST", `/api-keys/${item.id}/regenerate`, { password: PASSWORD });
    const { key: newKey, item: renewed } = await res.json<{ key: string; item: KeyItem }>();
    expect(renewed).toMatchObject({ id: item.id, name: item.name, lastUsedAt: null });
    expect(newKey).not.toBe(oldKey);
    expect((await latest(oldKey, "hello@example.com")).status).toBe(401);
    expect((await latest(newKey, "hello@example.com")).status).toBe(200);

    expect((await admin.send("DELETE", `/api-keys/${item.id}`)).status).toBe(200);
    expect((await latest(newKey, "hello@example.com")).status).toBe(401);
    expect((await admin.send("DELETE", `/api-keys/${item.id}`)).status).toBe(404);
  });
});
