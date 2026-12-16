import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

const deliver = (to: string, raw = rawMail({ subject: "hi", text: "hello" })) => {
  const mail = fakeEmail(to, raw);
  return handleEmail(mail.message, env, createExecutionContext()).then(() => mail.rejectedWith());
};

interface AnonAddress {
  id: number;
  address: string;
  unread: number;
}

/** 把一个域名勾进临时邮箱可用列表，返回它的 id */
async function enableDomain(name: string) {
  const id = await addDomain(admin, name);
  const { anon } = await (await admin.get("/settings")).json<{ anon: { domainIds: number[] } }>();
  const res = await admin.send("PATCH", "/settings", { anon: { domainIds: [...anon.domainIds, id] } });
  if (res.status !== 200) throw new Error(`enable domain failed: ${res.status}`);
  return id;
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

describe("临时邮箱要登录", () => {
  it("没登录时接口一律 401；登录后能看到勾选的域名", async () => {
    const guest = client("198.51.100.20");
    expect((await guest.get("/anon/state")).status).toBe(401);
    expect((await guest.get("/anon/addresses")).status).toBe(401);
    expect((await guest.send("POST", "/anon/addresses", {})).status).toBe(401);

    const domainId = await enableDomain("tmp.example");
    await addDomain(admin, "other.example");
    expect(await (await admin.get("/anon/state")).json()).toEqual({
      domains: [{ id: domainId, name: "tmp.example" }],
      defaultDomainId: domainId,
    });
  });

  it("没勾选的域名不能建临时地址；删掉的域名编号留在设置里也当没有", async () => {
    const kept = await enableDomain("kept.example");
    const gone = await addDomain(admin, "gone.example");
    await admin.send("PATCH", "/settings", { anon: { domainIds: [kept, gone, 999999] } });
    expect((await admin.send("DELETE", `/domains/${gone}`)).status).toBe(200);

    const state = await (await admin.get("/anon/state")).json<{ domains: { id: number }[] }>();
    expect(state.domains.map((domain) => domain.id)).toEqual([kept]);
    expect(await errorOf(await admin.send("POST", "/anon/addresses", { domainId: gone }))).toBe("domain_not_found");
    expect(await errorOf(await admin.send("POST", "/anon/addresses", { domainId: 999999 }))).toBe("domain_not_found");
  });

  it("默认域名已经不在勾选里时，改别的设置仍能保存，并把它清掉", async () => {
    const kept = await enableDomain("kept.example");
    expect((await admin.send("PATCH", "/settings", { anon: { defaultDomainId: kept } })).status).toBe(200);
    expect((await admin.send("DELETE", `/domains/${kept}`)).status).toBe(200);

    const saved = await admin.send("PATCH", "/settings", { anon: { prefixLength: 10 } });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ anon: { defaultDomainId: null, prefixLength: 10 } });

    const other = await addDomain(admin, "other.example");
    expect(await errorOf(await admin.send("PATCH", "/settings", { anon: { defaultDomainId: other } }))).toBe(
      "invalid_input",
    );
    const switched = await admin.send("PATCH", "/settings", { anon: { domainIds: [other] } });
    expect(switched.status).toBe(200);
    expect(await switched.json()).toMatchObject({ anon: { domainIds: [other], defaultDomainId: null } });
  });
});

describe("生成匿名地址", () => {
  let domainId: number;

  beforeEach(async () => {
    domainId = await enableDomain("example.com");
  });

  it("随机生成；自己填前缀时，被占用、用过、留给域名管理者的都不行", async () => {
    const v = admin;

    const random = await generate(v);
    expect(random.address).toMatch(/^[a-hj-km-np-z2-9]{8}@example\.com$/);
    expect(random).toMatchObject({ unread: 0 });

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

    // 没勾选的域名不能生成临时地址
    const longOnly = await addDomain(admin, "corp.example");
    expect(await errorOf(await v.send("POST", "/anon/addresses", { domainId: longOnly }))).toBe("domain_not_found");
  });

  it("易记单词样式：按设置的格式生成；格式不对存不进去；手动填前缀和切回随机都照旧", async () => {
    const v = admin;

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
    const v = admin;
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

  it("删掉的长期邮箱不能再被领走；管理员自己可以原样再建", async () => {
    const created = await admin.send("POST", "/mailboxes", { localPart: "orders", domainId });
    const { mailbox } = await created.json<{ mailbox: { id: number } }>();
    expect((await admin.send("DELETE", `/mailboxes/${mailbox.id}`)).status).toBe(200);

    const v = admin;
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
});

describe("匿名收件箱", () => {
  beforeEach(async () => {
    await enableDomain("example.com");
  });

  it("登录后看得到所有临时地址和邮件；打开就算读过；没登录看不见", async () => {
    const a1 = await generate(admin, { localPart: "alice1" });
    await generate(admin, { localPart: "bob1" });
    await deliver("alice1@example.com", rawMail({ subject: "你的验证码", text: "验证码 246810" }));

    expect(await myAddresses(admin)).toEqual([
      expect.objectContaining({ address: "bob1@example.com" }),
      { ...a1, unread: 1 },
    ]);

    const inbox = await (await admin.get(`/anon/addresses/${a1.id}/messages`)).json<{
      items: { id: number; subject: string; code: string | null }[];
    }>();
    expect(inbox.items).toMatchObject([{ subject: "你的验证码", code: "246810" }]);
    const mailId = inbox.items[0]?.id ?? 0;

    const detail = await (await admin.get(`/anon/messages/${mailId}`)).json<{ message: Record<string, unknown> }>();
    expect(detail.message).toMatchObject({ textBody: "验证码 246810", code: "246810", isRead: true });

    const laptop = client("198.51.100.44");
    await laptop.send("POST", "/auth/login", { password: PASSWORD });
    expect((await myAddresses(laptop)).map((item) => item.address).sort()).toEqual([
      "alice1@example.com",
      "bob1@example.com",
    ]);
    expect((await client("198.51.100.43").get("/anon/addresses")).status).toBe(401);
  });
});

describe("后台：匿名池", () => {
  interface PoolItem {
    id: number;
    address: string;
    memo: string;
    messages: number;
    lastMailAt: number | null;
  }
  const pool = async (query = "") =>
    (await admin.get(`/pool${query}`)).json<{ items: PoolItem[]; total: number; nextBefore: number | null }>();

  beforeEach(async () => {
    await enableDomain("example.com");
  });

  it("列出所有临时地址；能搜地址和备注、改备注", async () => {
    const guest = await generate(admin, { localPart: "guest-box" });
    const own = await generate(admin, { localPart: "my-box" });
    await deliver("guest-box@example.com");

    const all = await pool();
    expect(all.total).toBe(2);
    expect(all.items).toMatchObject([
      { id: own.id, address: "my-box@example.com", messages: 0, unread: 0, lastMailAt: null },
      { id: guest.id, address: "guest-box@example.com", messages: 1, unread: 1 },
    ]);
    expect(all.items[1]?.lastMailAt).toBeGreaterThan(0);

    expect((await admin.send("PATCH", `/pool/${guest.id}`, { memo: "给朋友注册用" })).status).toBe(200);
    expect((await pool("?q=GUEST")).items.map((item) => item.id)).toEqual([guest.id]);
    expect((await pool(`?q=${encodeURIComponent("朋友")}`)).items.map((item) => item.id)).toEqual([guest.id]);
    expect((await pool("?q=nothing")).total).toBe(0);
    expect(await (await admin.get(`/pool/${guest.id}`)).json()).toMatchObject({
      address: { memo: "给朋友注册用" },
    });

    expect(await (await admin.get("/mailboxes/counts")).json()).toMatchObject({ pool: 2, anonUnread: 1, unclaimed: 0 });
    expect((await client("198.51.100.51").get("/pool")).status).toBe(401);
  });

  it("所有匿名信：只列匿名地址的信，长期邮箱的信不混进来", async () => {
    await generate(admin, { localPart: "anon-a" });
    await generate(admin, { localPart: "anon-b" });
    const longDomain = await addDomain(admin, "long.test");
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
    const v = admin;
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
    const v = admin;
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
    domainId = await addDomain(admin, "example.com");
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

  it("域名改回拒收后，未认领里的地址也不再收；改回收进未认领后又收", async () => {
    await admin.send("PATCH", `/domains/${domainId}`, { unknownPolicy: "unclaimed" });
    expect(await deliver("sales@example.com")).toBeNull();
    await admin.send("PATCH", `/domains/${domainId}`, { unknownPolicy: "reject" });
    expect(await deliver("sales@example.com")).toBe(REJECT_UNKNOWN);
    expect((await unclaimed()).total).toEqual({ addresses: 1, messages: 1 });

    await admin.send("PATCH", `/domains/${domainId}`, { unknownPolicy: "unclaimed" });
    expect(await deliver("other@example.com")).toBeNull();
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
    await enableDomain("example.com");
  });

  it("登录后听得到新邮件；心跳有回应", async () => {
    const a1 = await generate(admin, { localPart: "alice1" });
    const socket = await connect(admin, ["sm.v1"]);
    expect(socket.res.status).toBe(101);
    expect(socket.res.headers.get("sec-websocket-protocol")).toBe("sm.v1");

    try {
      expect(await deliver("alice1@example.com")).toBeNull();
      expect(JSON.parse((await socket.next()) ?? "null")).toEqual({
        type: "mail",
        addressId: a1.id,
        id: expect.any(Number),
      });
      socket.ws?.send("ping");
      expect(await socket.next()).toBe("pong");
    } finally {
      socket.close();
    }
  });

  it("没登录的、别的网站发起的、没带协议的，都连不上", async () => {
    expect((await connect(client("198.51.100.62"), ["sm.v1"])).res.status).toBe(401);
    expect((await connect(admin, ["sm.v1"], "https://evil.example")).res.status).toBe(403);
    expect((await connect(admin, [])).res.status).toBe(400);
    expect((await admin.get("/realtime")).status).toBe(426);
  });

  it("同一个频道最多 50 条连接", async () => {
    const open: { close: () => void }[] = [];
    try {
      for (let i = 0; i < 50; i++) {
        const socket = await connect(admin, ["sm.v1"]);
        expect(socket.res.status).toBe(101);
        open.push(socket);
      }
      expect((await connect(admin, ["sm.v1"])).res.status).toBe(429);
    } finally {
      for (const socket of open) socket.close();
    }
  });
});
