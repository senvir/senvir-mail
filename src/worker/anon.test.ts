import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { MAX_LOGIN_FAILS } from "./auth";
import { handleEmail } from "./email";
import { REJECT_UNKNOWN } from "./mail/recipient";
import {
  addDomain,
  adminClient,
  type Client,
  clearData,
  client,
  errorOf,
  fakeEmail,
  ORIGIN,
  PASSWORD,
  rawMail,
  seedMailbox,
} from "./test/helpers";

const PASSPHRASE = "open sesame";

/** 一把格式合规的设备钥匙（至少 22 位） */
const key = (name: string) => name.padEnd(24, "x");

const deliver = (to: string, raw = rawMail({ subject: "hi", text: "hello" })) => {
  const mail = fakeEmail(to, raw);
  return handleEmail(mail.message, env, createExecutionContext()).then(() => mail.rejectedWith());
};

interface AnonAddress {
  id: number;
  address: string;
  scope: "account" | "device";
  unread: number;
}

/** 一个输过口令的访客。keys 是这台设备带的钥匙，第一把是它自己的 */
async function visitor(ip: string, ...keys: string[]): Promise<Client> {
  const c = client(ip, keys.length > 0 ? { authorization: `Keys ${keys.join(".")}` } : {});
  const res = await c.send("POST", "/anon/unlock", { passphrase: PASSPHRASE });
  if (res.status !== 200) throw new Error(`unlock failed: ${res.status}`);
  return c;
}

async function generate(c: Client, body: Record<string, unknown> = {}): Promise<AnonAddress> {
  const res = await c.send("POST", "/anon/addresses", body);
  if (res.status !== 201) throw new Error(`generate failed: ${res.status} ${await res.text()}`);
  return (await res.json<{ address: AnonAddress }>()).address;
}

const myAddresses = async (c: Client) =>
  (await (await c.get("/anon/addresses")).json<{ addresses: AnonAddress[] }>()).addresses;

let admin: Client;

beforeEach(async () => {
  await clearData();
  admin = await adminClient();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("匿名页的口令", () => {
  it("没设口令时不对外开放；管理员登录着可以直接用", async () => {
    const guest = client("198.51.100.20");
    expect(await (await guest.get("/anon/state")).json()).toMatchObject({
      access: "closed",
      domains: [],
      fresh: false,
    });
    expect((await guest.get("/anon/addresses")).status).toBe(403);
    expect(await errorOf(await guest.send("POST", "/anon/unlock", { passphrase: "anything" }))).toBe("anon_closed");

    const domainId = await addDomain(admin, "tmp.example", "anon");
    expect(await (await admin.get("/anon/state")).json()).toEqual({
      access: "admin",
      domains: [{ id: domainId, name: "tmp.example" }],
      defaultDomainId: domainId,
      fresh: false,
      turnstileSiteKey: null,
    });
  });

  it("口令不对有次数限制；输对后 30 天内不用再输；改口令后旧的失效", async () => {
    await admin.send("PATCH", "/settings", { anon: { passphrase: PASSPHRASE } });

    const guest = client("198.51.100.21");
    expect(await (await guest.get("/anon/state")).json()).toMatchObject({ access: "locked" });
    expect(await errorOf(await guest.get("/anon/addresses"))).toBe("passphrase_required");
    for (let i = 1; i < MAX_LOGIN_FAILS; i++) {
      const res = await guest.send("POST", "/anon/unlock", { passphrase: "wrong" });
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "wrong_passphrase", remaining: MAX_LOGIN_FAILS - i });
    }
    expect((await guest.send("POST", "/anon/unlock", { passphrase: "wrong" })).status).toBe(429);
    expect((await guest.send("POST", "/anon/unlock", { passphrase: PASSPHRASE })).status).toBe(429);

    // 输错口令的次数和管理员登录的次数各算各的
    expect((await guest.send("POST", "/auth/login", { password: PASSWORD })).status).toBe(200);

    const other = client("198.51.100.22");
    const ok = await other.send("POST", "/anon/unlock", { passphrase: PASSPHRASE });
    expect(ok.status).toBe(200);
    expect(ok.headers.get("set-cookie")).toMatch(/sm_anon=.+HttpOnly.*Secure.*SameSite=Lax/i);
    expect(await (await other.get("/anon/state")).json()).toMatchObject({ access: "visitor" });

    await admin.send("PATCH", "/settings", { anon: { passphrase: "new words" } });
    expect(await (await other.get("/anon/state")).json()).toMatchObject({ access: "locked" });
  });

  it("同时发来一堆猜测，也只有前几个能真的去比", async () => {
    await admin.send("PATCH", "/settings", { anon: { passphrase: PASSPHRASE } });
    const guest = client("198.51.100.23");
    const results = await Promise.all(
      Array.from({ length: 12 }, () => guest.send("POST", "/anon/unlock", { passphrase: "wrong" })),
    );
    // 一共 5 次机会：前 4 次回"口令不对"，第 5 次和多出来的都回"被限制"
    expect(results.filter((res) => res.status === 401)).toHaveLength(MAX_LOGIN_FAILS - 1);
    expect(results.filter((res) => res.status === 429)).toHaveLength(12 - (MAX_LOGIN_FAILS - 1));
    expect((await guest.send("POST", "/anon/unlock", { passphrase: PASSPHRASE })).status).toBe(429);
  });
});

describe("生成匿名地址", () => {
  let domainId: number;

  beforeEach(async () => {
    domainId = await addDomain(admin, "example.com", "both");
    await admin.send("PATCH", "/settings", { anon: { passphrase: PASSPHRASE } });
  });

  it("随机生成；自己填前缀时，被占用、用过、留给域名管理者的都不行", async () => {
    const v = await visitor("198.51.100.30", key("a"));

    const random = await generate(v);
    expect(random.address).toMatch(/^[a-hj-km-np-z2-9]{8}@example\.com$/);
    expect(random).toMatchObject({ scope: "device", unread: 0 });

    await admin.send("PATCH", "/settings", { anon: { prefixLength: 12 } });
    expect((await generate(v)).address).toMatch(/^[a-z2-9]{12}@example\.com$/);

    const manual = await generate(v, { localPart: "Shop.One" });
    expect(manual.address).toBe("shop.one@example.com");
    expect(await errorOf(await v.send("POST", "/anon/addresses", { localPart: "shop.one" }))).toBe("address_taken");
    expect(await errorOf(await v.send("POST", "/anon/addresses", { localPart: "postmaster" }))).toBe("prefix_reserved");
    expect((await v.send("POST", "/anon/addresses", { localPart: "has space" })).status).toBe(400);

    // 长期邮箱占着的地址也不能拿
    await admin.send("POST", "/mailboxes", { localPart: "hello", domainId });
    expect(await errorOf(await v.send("POST", "/anon/addresses", { localPart: "hello" }))).toBe("address_taken");

    // 只给长期邮箱用的域名不能生成匿名地址
    const longOnly = await addDomain(admin, "corp.example", "long");
    expect(await errorOf(await v.send("POST", "/anon/addresses", { domainId: longOnly }))).toBe("domain_not_found");

    // 没带钥匙的访客没法归属，不给生成
    const keyless = await visitor("198.51.100.31");
    expect((await keyless.send("POST", "/anon/addresses", {})).status).toBe(400);
  });

  it("易记单词样式：按管理员拼的格式生成；格式不对存不进去；手动填前缀和切回随机都照旧", async () => {
    const v = await visitor("198.51.100.37", key("a"));

    const res = await admin.send("PATCH", "/settings", { anon: { style: "words", wordFormat: " {WORD}.{word} " } });
    expect((await res.json<{ anon: unknown }>()).anon).toMatchObject({ style: "words", wordFormat: "{word}.{word}" });
    expect((await generate(v)).address).toMatch(/^[a-z]{4,7}\.[a-z]{4,7}@example\.com$/);
    expect((await generate(v, { localPart: "shop" })).address).toBe("shop@example.com");

    for (const wordFormat of ["abc", "{word}..{num}"]) {
      expect(await errorOf(await admin.send("PATCH", "/settings", { anon: { wordFormat } }))).toBe("invalid_input");
    }
    expect((await (await admin.get("/settings")).json<{ anon: unknown }>()).anon).toMatchObject({
      wordFormat: "{word}.{word}",
    });

    await admin.send("PATCH", "/settings", { anon: { style: "random" } });
    expect((await generate(v)).address).toMatch(/^[a-hj-km-np-z2-9]{8}@example\.com$/);
  });

  it("删除后地址永不再用：来信退回，谁也不能再生成它", async () => {
    const v = await visitor("198.51.100.32", key("a"));
    const mine = await generate(v, { localPart: "once" });
    expect(await deliver("once@example.com")).toBeNull();

    expect((await v.send("DELETE", `/anon/addresses/${mine.id}`)).status).toBe(200);
    expect(await myAddresses(v)).toEqual([]);
    expect(await deliver("once@example.com")).toBe(REJECT_UNKNOWN);
    expect(await errorOf(await v.send("POST", "/anon/addresses", { localPart: "once" }))).toBe("address_used");
    expect(await errorOf(await admin.send("POST", "/anon/addresses", { localPart: "once" }))).toBe("address_used");
    const left = await env.DB.prepare("SELECT count(*) AS n FROM messages").first<{ n: number }>();
    expect(left?.n).toBe(0);
  });

  it("删掉的长期邮箱也不会被访客领走；管理员自己可以原样再建", async () => {
    const created = await admin.send("POST", "/mailboxes", { localPart: "orders", domainId });
    const { mailbox } = await created.json<{ mailbox: { id: number } }>();
    expect((await admin.send("DELETE", `/mailboxes/${mailbox.id}`)).status).toBe(200);

    const v = await visitor("198.51.100.36", key("a"));
    expect(await errorOf(await v.send("POST", "/anon/addresses", { localPart: "orders" }))).toBe("address_used");
    expect(await deliver("orders@example.com")).toBe(REJECT_UNKNOWN);

    // 匿名地址转成长期邮箱以后再删掉，也一样
    const temp = await generate(v, { localPart: "temp1" });
    expect((await admin.send("POST", `/pool/${temp.id}/promote`)).status).toBe(200);
    expect((await admin.send("DELETE", `/mailboxes/${temp.id}`)).status).toBe(200);
    expect(await errorOf(await v.send("POST", "/anon/addresses", { localPart: "temp1" }))).toBe("address_used");

    expect((await admin.send("POST", "/mailboxes", { localPart: "orders", domainId })).status).toBe(201);
    expect(await deliver("orders@example.com")).toBeNull();
  });

  it("每个 IP 每小时有上限；管理员不受限", async () => {
    await admin.send("PATCH", "/settings", { anon: { hourlyLimit: 3 } });
    const v = await visitor("198.51.100.33", key("a"));
    for (let i = 0; i < 3; i++) await generate(v);
    const fourth = await v.send("POST", "/anon/addresses", {});
    expect(fourth.status).toBe(429);
    const body = await fourth.json<{ error: string; retryAfter: number }>();
    expect(body.error).toBe("rate_limited");
    expect(body.retryAfter).toBeGreaterThan(0);
    expect(body.retryAfter).toBeLessThanOrEqual(3600);

    // 换一把钥匙也没用：上限是按 IP 算的
    const sameIp = await visitor("198.51.100.33", key("b"));
    expect((await sameIp.send("POST", "/anon/addresses", {})).status).toBe(429);
    // 别的 IP 不受影响
    await generate(await visitor("198.51.100.34", key("c")));

    for (let i = 0; i < 5; i++) await generate(admin);
  });

  it("同时来一堆请求也不会超过上限", async () => {
    await admin.send("PATCH", "/settings", { anon: { hourlyLimit: 2 } });
    const v = await visitor("198.51.100.35", key("a"));
    const results = await Promise.all(Array.from({ length: 6 }, () => v.send("POST", "/anon/addresses", {})));
    expect(results.filter((res) => res.status === 201)).toHaveLength(2);
    expect(await myAddresses(v)).toHaveLength(2);
  });

  it("人机验证：开了以后访客要先通过，管理员不用；两个密钥没填全不让开", async () => {
    const enable = await admin.send("PATCH", "/settings", { anon: { turnstileEnabled: true } });
    expect(await errorOf(enable)).toBe("turnstile_keys_required");

    const saved = await admin.send("PATCH", "/settings", {
      anon: { turnstileEnabled: true, turnstileSiteKey: "site-key", turnstileSecret: "secret-key", hourlyLimit: 1 },
    });
    // 私钥不会再发回页面
    expect((await saved.json<{ anon: object }>()).anon).toMatchObject({
      turnstileEnabled: true,
      turnstileSiteKey: "site-key",
      turnstileHasSecret: true,
    });
    expect(JSON.stringify(await (await admin.get("/settings")).json())).not.toContain("secret-key");

    const verify = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      const form = init?.body as FormData;
      expect(form.get("secret")).toBe("secret-key");
      return Response.json({ success: form.get("response") === "good-token" });
    });

    const v = await visitor("198.51.100.36", key("a"));
    expect(await (await v.get("/anon/state")).json()).toMatchObject({ turnstileSiteKey: "site-key" });
    expect(await (await admin.get("/anon/state")).json()).toMatchObject({ turnstileSiteKey: null });

    expect(await errorOf(await v.send("POST", "/anon/addresses", {}))).toBe("turnstile_required");
    expect(await errorOf(await v.send("POST", "/anon/addresses", { turnstileToken: "bad-token" }))).toBe(
      "turnstile_failed",
    );
    // 没通过验证不占名额（上限是 1，这次还能成功）
    await generate(v, { turnstileToken: "good-token" });
    expect(verify).toHaveBeenCalledTimes(2);

    // 名额用完后直接挡回去，不再去问 Cloudflare
    expect((await v.send("POST", "/anon/addresses", { turnstileToken: "good-token" })).status).toBe(429);
    expect(verify).toHaveBeenCalledTimes(2);

    await generate(admin);
    expect(verify).toHaveBeenCalledTimes(2);
  });
});

describe("匿名收件箱", () => {
  beforeEach(async () => {
    await addDomain(admin, "example.com", "both");
    await admin.send("PATCH", "/settings", { anon: { passphrase: PASSPHRASE } });
  });

  it("只看得到自己钥匙名下的地址和邮件；带上别的钥匙（找回链接）才看得到那一把的", async () => {
    const alice = await visitor("198.51.100.40", key("alice"));
    const bob = await visitor("198.51.100.41", key("bob"));
    const a1 = await generate(alice, { localPart: "alice1" });
    const b1 = await generate(bob, { localPart: "bob1" });
    await deliver("alice1@example.com", rawMail({ subject: "你的验证码", text: "验证码 246810" }));

    expect(await myAddresses(alice)).toEqual([{ ...a1, unread: 1 }]);
    expect(await myAddresses(bob)).toEqual([b1]);

    const inbox = await (await alice.get(`/anon/addresses/${a1.id}/messages`)).json<{
      items: { id: number; subject: string; code: string | null }[];
    }>();
    expect(inbox.items).toMatchObject([{ subject: "你的验证码", code: "246810" }]);
    const mailId = inbox.items[0]?.id;

    // 别人的地址、别人的邮件，一律当作不存在
    expect((await bob.get(`/anon/addresses/${a1.id}/messages`)).status).toBe(404);
    expect((await bob.get(`/anon/messages/${mailId}`)).status).toBe(404);
    expect((await bob.send("DELETE", `/anon/addresses/${a1.id}`)).status).toBe(404);
    expect(await myAddresses(alice)).toHaveLength(1);

    // 打开邮件就算读过
    const detail = await (await alice.get(`/anon/messages/${mailId}`)).json<{ message: Record<string, unknown> }>();
    expect(detail.message).toMatchObject({ textBody: "验证码 246810", code: "246810", isRead: true });
    expect(await myAddresses(alice)).toEqual([a1]);

    // 另一台设备打开找回链接：它自己的钥匙在前，Alice 的钥匙跟在后面
    const phone = await visitor("198.51.100.42", key("phone"), key("alice"));
    expect(await myAddresses(phone)).toEqual([a1]);
    const p1 = await generate(phone, { localPart: "phone1" });
    // 手机上新生成的地址记在手机自己的钥匙下，Alice 原来那台看不到
    expect((await myAddresses(phone)).map((a) => a.id)).toEqual([p1.id, a1.id]);
    expect(await myAddresses(alice)).toEqual([a1]);

    // 没输口令的话，有钥匙也没用
    const noPass = client("198.51.100.43", { authorization: `Keys ${key("alice")}` });
    expect((await noPass.get("/anon/addresses")).status).toBe(401);
  });

  it("管理员登录着生成的地址记在账号下，换设备登录也看得到", async () => {
    const mine = await generate(admin, { localPart: "boss" });
    expect(mine.scope).toBe("account");

    const laptop = client("198.51.100.44", { authorization: `Keys ${key("laptop")}` });
    await laptop.send("POST", "/auth/login", { password: PASSWORD });
    expect(await myAddresses(laptop)).toEqual([mine]);

    // 登录前在这台设备上生成的地址也列出来，标成"仅这台设备"
    const guestOnLaptop = await visitor("198.51.100.44", key("laptop"));
    const before = await generate(guestOnLaptop, { localPart: "before-login" });
    expect(await myAddresses(laptop)).toEqual([before, mine]);
    expect(before.scope).toBe("device");

    // 访客看不到管理员账号下的地址
    expect(await myAddresses(guestOnLaptop)).toEqual([before]);
    expect((await guestOnLaptop.get(`/anon/addresses/${mine.id}/messages`)).status).toBe(404);
  });
});

describe("后台：匿名池", () => {
  interface PoolItem {
    id: number;
    address: string;
    memo: string;
    owner: "me" | "visitor";
    messages: number;
    lastMailAt: number | null;
  }
  const pool = async (query = "") =>
    (await admin.get(`/pool${query}`)).json<{ items: PoolItem[]; total: number; nextBefore: number | null }>();

  beforeEach(async () => {
    await addDomain(admin, "example.com", "both");
    await admin.send("PATCH", "/settings", { anon: { passphrase: PASSPHRASE } });
  });

  it("列出所有匿名地址，标明谁生成的；能搜地址和备注、改备注", async () => {
    const v = await visitor("198.51.100.50", key("a"));
    const guest = await generate(v, { localPart: "guest-box" });
    const own = await generate(admin, { localPart: "my-box" });
    await deliver("guest-box@example.com");

    const all = await pool();
    expect(all.total).toBe(2);
    expect(all.items).toMatchObject([
      { id: own.id, address: "my-box@example.com", owner: "me", messages: 0, unread: 0, lastMailAt: null },
      { id: guest.id, address: "guest-box@example.com", owner: "visitor", messages: 1, unread: 1 },
    ]);
    expect(all.items[1]?.lastMailAt).toBeGreaterThan(0);

    expect((await admin.send("PATCH", `/pool/${guest.id}`, { memo: "给朋友注册用" })).status).toBe(200);
    expect((await pool("?q=GUEST")).items.map((item) => item.id)).toEqual([guest.id]);
    expect((await pool(`?q=${encodeURIComponent("朋友")}`)).items.map((item) => item.id)).toEqual([guest.id]);
    expect((await pool("?q=nothing")).total).toBe(0);
    expect(await (await admin.get(`/pool/${guest.id}`)).json()).toMatchObject({
      address: { memo: "给朋友注册用", owner: "visitor" },
    });

    expect(await (await admin.get("/mailboxes/counts")).json()).toMatchObject({ pool: 2, anonUnread: 1, unclaimed: 0 });
    expect((await client("198.51.100.51").get("/pool")).status).toBe(401);
  });

  it("所有匿名信：只列匿名地址的信，长期邮箱的信不混进来", async () => {
    const v = await visitor("198.51.100.54", key("a"));
    await generate(v, { localPart: "anon-a" });
    await generate(admin, { localPart: "anon-b" });
    const longDomain = await addDomain(admin, "long.test", "long");
    await admin.send("POST", "/mailboxes", { localPart: "long", domainId: longDomain });
    await deliver("anon-a@example.com", rawMail({ subject: "a1", text: "x" }));
    await deliver("anon-b@example.com", rawMail({ subject: "b1", text: "x" }));
    await deliver("long@long.test", rawMail({ subject: "l1", text: "x" }));

    const list = async (scope: string) =>
      (await (await admin.get(`/messages?scope=${scope}`)).json<{ items: { subject: string }[] }>()).items
        .map((m) => m.subject)
        .sort();
    expect(await list("anon")).toEqual(["a1", "b1"]);
    expect(await list("all")).toEqual(["l1"]);
  });

  it("转成长期邮箱：邮件留着，出现在长期邮箱里，匿名页上不再有它", async () => {
    const v = await visitor("198.51.100.52", key("a"));
    const box = await generate(v, { localPart: "keep-me" });
    await deliver("keep-me@example.com");

    expect((await admin.send("POST", `/pool/${box.id}/promote`)).status).toBe(200);
    expect((await pool()).total).toBe(0);
    const { mailboxes } = await (await admin.get("/mailboxes")).json<{ mailboxes: object[] }>();
    expect(mailboxes).toMatchObject([{ id: box.id, address: "keep-me@example.com", unread: 1 }]);
    expect(await myAddresses(v)).toEqual([]);
    expect(await deliver("keep-me@example.com")).toBeNull();

    // 长期邮箱不是匿名地址了，匿名池的操作碰不到它
    expect((await admin.send("POST", "/pool/delete", { ids: [box.id] })).status).toBe(200);
    expect((await admin.get("/mailboxes")).status).toBe(200);
    const left = await env.DB.prepare("SELECT count(*) AS n FROM addresses").first<{ n: number }>();
    expect(left?.n).toBe(1);
  });

  it("批量删除：邮件一起删，地址记进用过的名单", async () => {
    const v = await visitor("198.51.100.53", key("a"));
    const one = await generate(v, { localPart: "one" });
    const two = await generate(v, { localPart: "two" });
    const three = await generate(v, { localPart: "three" });
    await deliver("one@example.com");

    const res = await admin.send("POST", "/pool/delete", { ids: [one.id, two.id, 999_999] });
    expect(await res.json()).toEqual({ deleted: 2 });
    expect((await pool()).items.map((item) => item.id)).toEqual([three.id]);
    expect(await deliver("one@example.com")).toBe(REJECT_UNKNOWN);
    expect(await errorOf(await v.send("POST", "/anon/addresses", { localPart: "two" }))).toBe("address_used");
  });
});

describe("后台：未认领", () => {
  interface Group {
    id: number;
    address: string;
    messages: number;
    lastMailAt: number | null;
    latest: { subject: string }[];
  }
  const unclaimed = async (query = "") =>
    (await admin.get(`/unclaimed${query}`)).json<{ groups: Group[]; total: { addresses: number; messages: number } }>();

  let domainId: number;

  beforeEach(async () => {
    domainId = await addDomain(admin, "example.com", "long");
  });

  it("域名设成收进未认领后，没建过的地址来信按地址分组收下", async () => {
    expect(await deliver("sales@example.com")).toBe(REJECT_UNKNOWN);
    expect((await admin.send("PATCH", `/domains/${domainId}`, { unknownPolicy: "unclaimed" })).status).toBe(200);

    for (const subject of ["s1", "s2", "s3", "s4"]) {
      expect(await deliver("Sales@Example.com", rawMail({ subject, text: "x" }))).toBeNull();
    }
    expect(await deliver("jobs@example.com", rawMail({ subject: "j1", text: "x" }))).toBeNull();

    const list = await unclaimed();
    expect(list.total).toEqual({ addresses: 2, messages: 5 });
    // 最近来信的排前面；每个地址只直接露出最近 3 封
    expect(list.groups).toMatchObject([
      { address: "jobs@example.com", messages: 1, latest: [{ subject: "j1" }] },
      { address: "sales@example.com", messages: 4, latest: [{ subject: "s4" }, { subject: "s3" }, { subject: "s2" }] },
    ]);
    expect((await unclaimed("?q=SALE")).groups.map((g) => g.address)).toEqual(["sales@example.com"]);
    // 角标数的是有信的地址个数，不是信的封数
    expect(await (await admin.get("/mailboxes/counts")).json()).toMatchObject({ pool: 0, unclaimed: 2 });

    // 未认领的邮件不混进"全部邮箱"
    expect((await (await admin.get("/messages")).json<{ items: object[] }>()).items).toHaveLength(0);
    const salesId = list.groups[1]?.id;
    expect((await (await admin.get(`/messages?scope=${salesId}`)).json<{ items: object[] }>()).items).toHaveLength(4);
  });

  it("建成正式邮箱：已有邮件跟着过去；全部删除：地址和邮件一起没了", async () => {
    await admin.send("PATCH", `/domains/${domainId}`, { unknownPolicy: "unclaimed" });
    await deliver("sales@example.com");
    await deliver("jobs@example.com");
    const { groups } = await unclaimed();
    const sales = groups.find((g) => g.address === "sales@example.com");
    const jobs = groups.find((g) => g.address === "jobs@example.com");

    expect(await (await admin.get(`/unclaimed/${sales?.id}`)).json()).toEqual({
      address: { id: sales?.id, address: "sales@example.com", messages: 1 },
    });
    expect((await admin.send("POST", `/unclaimed/${sales?.id}/claim`, { memo: "销售" })).status).toBe(200);
    const { mailboxes } = await (await admin.get("/mailboxes")).json<{ mailboxes: object[] }>();
    expect(mailboxes).toMatchObject([
      { id: sales?.id, address: "sales@example.com", memo: "销售", paused: false, unread: 1 },
    ]);
    expect((await admin.send("POST", `/unclaimed/${sales?.id}/claim`, {})).status).toBe(404);

    expect((await admin.send("DELETE", `/unclaimed/${jobs?.id}`)).status).toBe(200);
    expect((await unclaimed()).total).toEqual({ addresses: 0, messages: 0 });
    // 没被谁用过，以后再来信还会重新出现
    expect(await deliver("jobs@example.com")).toBeNull();
    expect((await unclaimed()).total).toEqual({ addresses: 1, messages: 1 });
  });

  it("批量删除未认领：只删未认领的地址，不记进用过的名单", async () => {
    await admin.send("PATCH", `/domains/${domainId}`, { unknownPolicy: "unclaimed" });
    await deliver("a@example.com");
    await deliver("b@example.com");
    await deliver("c@example.com");
    const ids = (await unclaimed()).groups.filter((g) => g.address !== "c@example.com").map((g) => g.id);
    const { mailboxId } = await seedMailbox(admin, "kept", "other.test");

    const res = await admin.send("POST", "/unclaimed/delete", { ids: [...ids, mailboxId] });
    expect(await res.json()).toEqual({ deleted: 2 });
    expect((await unclaimed()).groups.map((g) => g.address)).toEqual(["c@example.com"]);
    expect((await admin.get(`/mailboxes/${mailboxId}/stats`)).status).toBe(200);
    expect(await deliver("a@example.com")).toBeNull();
  });

  it("域名改回拒收后，未认领里的地址也不再收；只用于匿名的域名一律拒收", async () => {
    await admin.send("PATCH", `/domains/${domainId}`, { unknownPolicy: "unclaimed" });
    expect(await deliver("sales@example.com")).toBeNull();
    await admin.send("PATCH", `/domains/${domainId}`, { unknownPolicy: "reject" });
    expect(await deliver("sales@example.com")).toBe(REJECT_UNKNOWN);
    expect((await unclaimed()).total).toEqual({ addresses: 1, messages: 1 });

    await admin.send("PATCH", `/domains/${domainId}`, { unknownPolicy: "unclaimed", purpose: "anon" });
    expect(await deliver("sales@example.com")).toBe(REJECT_UNKNOWN);
    expect(await deliver("other@example.com")).toBe(REJECT_UNKNOWN);
  });
});

describe("实时推送", () => {
  /** 连上实时推送，返回连接和"等下一条消息"的方法 */
  async function connect(c: Client, protocols: string[], origin = ORIGIN) {
    const res = await c.call("/realtime", {
      headers: { upgrade: "websocket", origin, "sec-websocket-protocol": protocols.join(", ") },
    });
    const ws = res.webSocket;
    if (!ws) return { res, ws: null, next: async () => null, close: () => {} };
    const queue: string[] = [];
    const waiting: ((text: string) => void)[] = [];
    ws.addEventListener("message", (event) => {
      const text = String(event.data);
      const resolve = waiting.shift();
      if (resolve) resolve(text);
      else queue.push(text);
    });
    ws.accept();
    return {
      res,
      ws,
      /** 等下一条消息；等不到（300 毫秒）返回 null */
      next: () =>
        new Promise<string | null>((resolve) => {
          const ready = queue.shift();
          if (ready !== undefined) return resolve(ready);
          const timer = setTimeout(() => {
            waiting.splice(waiting.indexOf(done), 1);
            resolve(null);
          }, 300);
          const done = (text: string) => {
            clearTimeout(timer);
            resolve(text);
          };
          waiting.push(done);
        }),
      close: () => ws.close(1000, "done"),
    };
  }

  beforeEach(async () => {
    await addDomain(admin, "example.com", "both");
    await admin.send("PATCH", "/settings", { anon: { passphrase: PASSPHRASE } });
  });

  it("后台听得到所有新邮件；访客只听得到自己地址的", async () => {
    const alice = await visitor("198.51.100.60", key("alice"));
    const bob = await visitor("198.51.100.61", key("bob"));
    const a1 = await generate(alice, { localPart: "alice1" });

    const adminSocket = await connect(admin, ["sm.v1"]);
    const aliceSocket = await connect(alice, ["sm.v1", `k.${key("alice")}`]);
    const bobSocket = await connect(bob, ["sm.v1", `k.${key("bob")}`]);
    expect(adminSocket.res.status).toBe(101);
    expect(adminSocket.res.headers.get("sec-websocket-protocol")).toBe("sm.v1");
    expect(aliceSocket.res.status).toBe(101);
    expect(bobSocket.res.status).toBe(101);

    try {
      expect(await deliver("alice1@example.com")).toBeNull();
      const event = { type: "mail", addressId: a1.id, id: expect.any(Number) };
      expect(JSON.parse((await adminSocket.next()) ?? "null")).toEqual(event);
      expect(JSON.parse((await aliceSocket.next()) ?? "null")).toEqual(event);
      expect(await bobSocket.next()).toBeNull();

      // 心跳：发 ping 回 pong
      aliceSocket.ws?.send("ping");
      expect(await aliceSocket.next()).toBe("pong");
    } finally {
      adminSocket.close();
      aliceSocket.close();
      bobSocket.close();
    }
  });

  it("没登录也没输口令的、别的网站发起的、没带钥匙的访客，都连不上", async () => {
    const guest = client("198.51.100.62");
    expect((await connect(guest, ["sm.v1", `k.${key("alice")}`])).res.status).toBe(401);
    expect((await connect(admin, ["sm.v1"], "https://evil.example")).res.status).toBe(403);
    expect((await connect(admin, [])).res.status).toBe(400);
    expect((await admin.get("/realtime")).status).toBe(426);

    const keyless = await visitor("198.51.100.63");
    expect((await connect(keyless, ["sm.v1"])).res.status).toBe(400);
    expect((await connect(keyless, ["sm.v1", "k.too-short"])).res.status).toBe(400);
  });

  it("换着钥匙不停地连也有上限：每个来源 50 条，所有访客加起来 200 条；后台不受影响", async () => {
    const open: { close: () => void }[] = [];
    const dial = async (c: Client, name: string) => {
      const socket = await connect(c, ["sm.v1", `k.${key(name)}`]);
      if (socket.ws) open.push(socket);
      return socket.res.status;
    };
    try {
      for (let ip = 0; ip < 4; ip++) {
        const v = await visitor(`198.51.100.${70 + ip}`);
        for (let i = 0; i < 50; i++) expect(await dial(v, `v${ip}n${i}`)).toBe(101);
        // 同一个来源的第 51 条
        if (ip === 0) expect(await dial(v, "one-more")).toBe(429);
      }
      // 访客的 200 条满了：新来源也连不上，后台照常
      expect(await dial(await visitor("198.51.100.74"), "late")).toBe(429);
      expect(await dial(admin, "unused")).toBe(101);
    } finally {
      for (const socket of open) socket.close();
    }
  });
});
