import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { handleEmail } from "./email";
import {
  addDomain,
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

/** 脚本发的 POST：默认照 curl -d 的样子带表单类型、不带 Origin；contentType 给 null 就什么类型都不带 */
const scriptPost = (key: string, body: BodyInit, contentType: string | null = "application/x-www-form-urlencoded") =>
  client("198.51.100.7").call("/open/addresses", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, ...(contentType ? { "content-type": contentType } : {}) },
    body,
  });

/** 用脚本新建一个地址，返回完整地址 */
const newAddress = async (key: string, body: Record<string, unknown> = {}) => {
  const res = await scriptPost(key, JSON.stringify(body));
  expect(res.status).toBe(201);
  return (await res.json<{ address: string }>()).address;
};

const messageIdOf = async (subject: string) =>
  (await env.DB.prepare("SELECT id FROM messages WHERE subject = ?").bind(subject).first<{ id: number }>())?.id ?? 0;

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

  it("挑选地址：正式邮箱和未认领都搜得到，最多 20 条", async () => {
    const admin = await adminClient();
    const { domainId } = await seedMailbox(admin, "shop");
    const insert = env.DB.prepare(
      "INSERT INTO addresses (address, domain_id, kind, category_id, memo, created_at) VALUES (?, ?, ?, 1, ?, ?)",
    );
    await env.DB.batch([
      insert.bind("quiet-otter@example.com", domainId, "mailbox", "注册 Shop 用", Date.now()),
      insert.bind("sales@example.com", domainId, "unclaimed", "", Date.now()),
      ...Array.from({ length: 25 }, (_, i) => insert.bind(`bulk${i}@example.com`, domainId, "mailbox", "", Date.now())),
    ]);
    type Options = { items: { address: string; kind: string }[] };
    const search = async (q: string) =>
      (await (await admin.get(`/api-keys/address-options?q=${encodeURIComponent(q)}`)).json<Options>()).items;

    expect((await search("SHOP")).map((o) => o.address).sort()).toEqual([
      "quiet-otter@example.com",
      "shop@example.com",
    ]);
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

  it("提醒到点放回来的邮件：给出真正的收信时间，找最新验证码也按这个时间算", async () => {
    const admin = await adminClient();
    await seedMailbox(admin);
    const { key } = await createKey(admin);
    await deliver("hello@example.com", rawMail({ subject: "Your code", text: "验证码 123456" }));
    // 十分钟前收到，刚被提醒放回来：收信时间已经成了现在，真正的时间留在 original_received_at
    const original = Date.now() - 10 * 60_000;
    await env.DB.prepare("UPDATE messages SET original_received_at = ?").bind(original).run();

    const found = await (await latest(key, "hello@example.com", "&minutes=20")).json();
    expect(found).toMatchObject({ found: true, code: "123456", receivedAt: new Date(original).toISOString() });
    expect(await (await latest(key, "hello@example.com", "&minutes=5")).json()).toEqual({ found: false });
    const id = await messageIdOf("Your code");
    expect(await (await script(`/messages/${id}`, key)).json()).toMatchObject({
      receivedAt: new Date(original).toISOString(),
    });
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

describe("读邮件", () => {
  type Page = { items: { id: number; subject: string; code: string | null; receivedAt: string }[]; nextBefore: null };

  it("列邮件新的在前；读单封给纯文本正文；回收站里的列不出、读不到", async () => {
    const admin = await adminClient();
    await seedMailbox(admin);
    const { key } = await createKey(admin);
    await deliver("hello@example.com", rawMail({ subject: "first", text: "验证码 111222" }));
    await deliver("hello@example.com", rawMail({ subject: "second", text: "plain body" }));

    const list = async () => (await script("/messages?address=Hello@example.com", key)).json<Page>();
    const page = await list();
    expect(page.items.map((m) => m.subject)).toEqual(["second", "first"]);
    expect(page.items[1]).toMatchObject({ code: "111222", receivedAt: expect.stringMatching(/Z$/) });
    expect(page.nextBefore).toBeNull();

    const id = await messageIdOf("second");
    expect(await (await script(`/messages/${id}`, key)).json()).toMatchObject({
      id,
      to: "hello@example.com",
      from: "sender@remote.test",
      subject: "second",
      text: expect.stringContaining("plain body"),
      truncated: false,
      attachments: [],
    });

    await env.DB.prepare("UPDATE messages SET deleted_at = ? WHERE id = ?").bind(Date.now(), id).run();
    expect((await script(`/messages/${id}`, key)).status).toBe(404);
    expect((await list()).items.map((m) => m.subject)).toEqual(["first"]);
    expect((await script("/messages/abc", key)).status).toBe(404);
    // 全部地址的密钥查还不存在的地址：空列表，不报错
    expect(await (await script("/messages?address=nobody@example.com", key)).json()).toEqual({
      items: [],
      nextBefore: null,
    });
  });

  it("只限选定地址的密钥：凭编号读不到范围外的邮件，和编号不存在时一样", async () => {
    const admin = await adminClient();
    const a = await seedMailbox(admin, "a");
    await admin.send("POST", "/mailboxes", { localPart: "b", domainId: a.domainId });
    const { key } = await createKey(admin, { scope: "selected", addressIds: [a.mailboxId] });
    await deliver("a@example.com", rawMail({ subject: "for a" }));
    await deliver("b@example.com", rawMail({ subject: "for b" }));

    expect((await script(`/messages/${await messageIdOf("for a")}`, key)).status).toBe(200);
    const outside = await script(`/messages/${await messageIdOf("for b")}`, key);
    const missing = await script("/messages/999999", key);
    expect(outside.status).toBe(404);
    expect(await outside.text()).toBe(await missing.text());
    expect((await script("/messages?address=b@example.com", key)).status).toBe(404);
  });
});

describe("脚本新建地址", () => {
  it("只读密钥不能建；curl -d 不带 JSON 类型时前缀和备注照样生效；新地址默认放收件箱，备注能搜到", async () => {
    const admin = await adminClient();
    await addDomain(admin, "anon.test");
    const { key: readKey } = await createKey(admin);
    const denied = await scriptPost(readKey, "{}");
    expect(denied.status).toBe(403);
    expect(await errorOf(denied)).toBe("read_only_key");

    const { key } = await createKey(admin, { permission: "write", scope: "own" });
    const made = await scriptPost(key, JSON.stringify({ prefix: " Signup-1 ", memo: "注册测试" }));
    expect(made.status).toBe(201);
    expect(await made.json()).toMatchObject({
      address: "signup-1@anon.test",
      memo: "注册测试",
      createdAt: expect.stringMatching(/Z$/),
    });
    // 什么类型都不带、也没有请求体：按设置的地址样式随机生成
    expect((await scriptPost(key, new Uint8Array(), null)).status).toBe(201);

    expect(await errorOf(await scriptPost(key, "prefix=abc"))).toBe("invalid_input");
    expect(await errorOf(await scriptPost(key, JSON.stringify({ prefix: "admin" })))).toBe("prefix_reserved");
    expect(await errorOf(await scriptPost(key, JSON.stringify({ prefix: "signup-1" })))).toBe("address_taken");
    expect(await errorOf(await scriptPost(key, JSON.stringify({ domain: "other.test" })))).toBe("domain_not_found");
    expect(await errorOf(await scriptPost(key, JSON.stringify({ domain: "not a domain" })))).toBe("invalid_input");

    type Mailboxes = { mailboxes: { address: string; categoryId: number | null; memo: string }[] };
    const boxes = (await (await admin.get("/mailboxes")).json<Mailboxes>()).mailboxes;
    expect(boxes).toContainEqual(
      expect.objectContaining({ address: "signup-1@anon.test", categoryId: 1, memo: "注册测试" }),
    );

    // 开放接口不经过跨站保护，后台接口照样拒绝跨站提交的表单
    const crossSite = await admin.call("/mailboxes", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: "https://evil.example" },
      body: "localPart=x",
    });
    expect(crossSite.status).toBe(403);
  });

  it("可以指定分类（名字或编号）；分类不存在时回 category_not_found", async () => {
    const admin = await adminClient();
    await addDomain(admin, "anon.test");
    const created = await admin.send("POST", "/categories", { name: "注册" });
    const { category } = await created.json<{ category: { id: number } }>();
    const { key } = await createKey(admin, { permission: "write", scope: "own" });

    const byName = await newAddress(key, { prefix: "by-name", category: "注册" });
    const byId = await newAddress(key, { prefix: "by-id", category: category.id });
    type Mailboxes = { mailboxes: { address: string; categoryId: number | null }[] };
    const boxes = (await (await admin.get("/mailboxes")).json<Mailboxes>()).mailboxes;
    expect(boxes).toContainEqual(expect.objectContaining({ address: byName, categoryId: category.id }));
    expect(boxes).toContainEqual(expect.objectContaining({ address: byId, categoryId: category.id }));
    expect(await errorOf(await scriptPost(key, JSON.stringify({ category: "没有这个分类" })))).toBe(
      "category_not_found",
    );
    expect((await scriptPost(key, JSON.stringify({ category: 999999 }))).status).toBe(404);
  });

  it("只限它自己新建的：能读自己建的地址，别的地址读不到；删掉密钥后地址还在", async () => {
    const admin = await adminClient();
    await addDomain(admin, "anon.test");
    const { mailboxId } = await seedMailbox(admin);
    const { key, item } = await createKey(admin, { permission: "write", scope: "own" });
    const mine = await newAddress(key, { prefix: "mine" });
    await deliver(mine, rawMail({ subject: "mine", text: "验证码 654321" }));
    await deliver("hello@example.com", rawMail({ subject: "other" }));

    expect(await (await latest(key, mine)).json()).toMatchObject({ code: "654321" });
    expect((await script(`/messages/${await messageIdOf("mine")}`, key)).status).toBe(200);
    expect((await latest(key, "hello@example.com")).status).toBe(404);
    expect((await script(`/messages/${await messageIdOf("other")}`, key)).status).toBe(404);

    // "只限选定地址"的密钥，自己建的地址也能读
    const { key: picked } = await createKey(admin, {
      permission: "write",
      scope: "selected",
      addressIds: [mailboxId],
    });
    expect((await latest(picked, await newAddress(picked))).status).toBe(200);

    expect((await admin.send("DELETE", `/api-keys/${item.id}`)).status).toBe(200);
    const row = await env.DB.prepare("SELECT created_by_key FROM addresses WHERE address = ?").bind(mine).first();
    expect(row).toEqual({ created_by_key: null });
  });

  it("每小时新建数超过上限回 429，只算这把密钥自己建的", async () => {
    const admin = await adminClient();
    await addDomain(admin, "anon.test");
    expect((await admin.send("PATCH", "/settings", { api: { newAddressesPerHour: 0 } })).status).toBe(400);
    expect((await admin.send("PATCH", "/settings", { api: { newAddressesPerHour: 2 } })).status).toBe(200);
    expect(await (await admin.get("/settings")).json()).toMatchObject({ api: { newAddressesPerHour: 2 } });
    const { key } = await createKey(admin, { permission: "write", scope: "own" });

    await newAddress(key);
    await newAddress(key);
    const limited = await scriptPost(key, "{}");
    expect(limited.status).toBe(429);
    expect(await errorOf(limited)).toBe("new_address_limit");
    expect(Number(limited.headers.get("retry-after"))).toBeGreaterThan(3000);

    const { key: another } = await createKey(admin, { permission: "write", scope: "own" });
    await newAddress(another);
  });
});
