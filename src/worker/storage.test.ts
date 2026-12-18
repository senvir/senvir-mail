import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CLEANUP_DEFAULTS, RAW_VIEW_BYTES } from "../shared/rules";
import { runCleanup } from "./cleanup";
import { getDb } from "./db";
import { handleEmail, REJECT_FULL } from "./email";
import { BODY_LIMITS } from "./mail/parse";
import { wakeDue } from "./mail/snooze";
import { handleScheduled } from "./scheduled";
import { levelOf, sweepRawOrphans } from "./storage";
import {
  adminClient,
  adminOn,
  type Client,
  clearData,
  client,
  envWith,
  fakeEmail,
  rawMail,
  seedMailbox,
} from "./test/helpers";

const DAY = 86_400_000;

/** 一张 1×1 的 PNG */
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const bytesOf = (base64: string) => Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0));
/** 把下载到的内容当文字读出来（这些响应的类型不是文字，直接 .text() 运行时会唠叨） */
const textOf = async (res: Response) => new TextDecoder().decode(await res.arrayBuffer());

/** 一封带三样东西的邮件：正文里嵌的一张图、一个 HTML 附件、一个中文名字的文本附件 */
function mailWithFiles(subject = "files", to = "hello@example.com"): string {
  return [
    "From: Example Sender <sender@remote.test>",
    `To: ${to}`,
    `Subject: ${subject}`,
    "Message-ID: <files@remote.test>",
    "MIME-Version: 1.0",
    'Content-Type: multipart/mixed; boundary="mix"',
    "",
    "--mix",
    'Content-Type: multipart/related; boundary="rel"',
    "",
    "--rel",
    "Content-Type: text/html; charset=utf-8",
    "",
    '<p>logo <img src="cid:logo@remote.test"></p>',
    "--rel",
    "Content-Type: image/png",
    "Content-Transfer-Encoding: base64",
    "Content-ID: <logo@remote.test>",
    'Content-Disposition: inline; filename="logo.png"',
    "",
    PNG,
    "--rel--",
    "--mix",
    'Content-Type: text/html; name="report.html"',
    'Content-Disposition: attachment; filename="report.html"',
    "",
    "<script>alert(1)</script>",
    "--mix",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Disposition: attachment; filename*=UTF-8''%E5%90%88%E5%90%8C.txt",
    "Content-Transfer-Encoding: base64",
    "",
    btoa("hello attachment"),
    "--mix--",
    "",
  ].join("\r\n");
}

interface Stored {
  id: number;
  subject: string;
  r2_key: string | null;
  truncated: number;
  raw_size: number;
}

const stored = async () =>
  (await env.DB.prepare("SELECT id, subject, r2_key, truncated, raw_size FROM messages ORDER BY id").all<Stored>())
    .results;
const subjects = async () => (await stored()).map((row) => row.subject).sort();
const orphans = async () =>
  (await env.DB.prepare("SELECT key FROM raw_orphans").all<{ key: string }>()).results.map((row) => row.key);
/** 附件存储里现在有哪些文件 */
const filesInBucket = async () => (await env.MAIL_BUCKET?.list())?.objects.map((object) => object.key).sort() ?? [];

async function deliver(to: string, raw: string, on: Env = env, opts: { forwardFails?: boolean } = {}) {
  const mail = fakeEmail(to, raw, undefined, opts);
  await handleEmail(mail.message, on, createExecutionContext());
  return mail;
}

/** 收一封信，返回它在库里的样子 */
async function receive(to: string, raw: string, on: Env = env): Promise<Stored> {
  expect((await deliver(to, raw, on)).rejectedWith()).toBeNull();
  const row = (await stored()).at(-1);
  if (!row) throw new Error("the message was not stored");
  return row;
}

interface Detail {
  id: number;
  hasRaw: boolean;
  truncated: boolean;
  htmlBody: string | null;
  attachments: { filename: string; mimeType: string; inline: boolean; cid?: string }[];
}
const detailOf = async (c: Client, path: string) => (await (await c.get(path)).json<{ message: Detail }>()).message;

/** 没接附件存储的环境 */
const noBucket = () => envWith({ MAIL_BUCKET: undefined });

let admin: Client;

beforeEach(async () => {
  await clearData();
  const bucket = env.MAIL_BUCKET;
  if (bucket) {
    const { objects } = await bucket.list();
    if (objects.length > 0) await bucket.delete(objects.map((object) => object.key));
  }
  admin = await adminClient();
});

describe("附件存储：原文、附件", () => {
  it("接着附件存储时原文存一份，能下载 .eml、看原文、下载每个附件", async () => {
    await seedMailbox(admin);
    const raw = mailWithFiles();
    const row = await receive("hello@example.com", raw);
    expect(row.r2_key).toMatch(/^raw\/.+/);
    expect(await filesInBucket()).toEqual([row.r2_key]);

    const detail = await detailOf(admin, `/messages/${row.id}`);
    expect(detail.hasRaw).toBe(true);
    expect(detail.attachments).toMatchObject([
      { filename: "logo.png", mimeType: "image/png", inline: true, cid: "logo@remote.test" },
      { filename: "report.html", mimeType: "text/html", inline: false },
      { filename: "合同.txt", mimeType: "text/plain", inline: false },
    ]);

    const eml = await admin.get(`/messages/${row.id}/raw`);
    expect(eml.status).toBe(200);
    expect(eml.headers.get("content-type")).toBe("message/rfc822");
    expect(eml.headers.get("content-disposition")).toContain('attachment; filename="files.eml"');
    expect(await textOf(eml)).toBe(raw);

    const view = await admin.get(`/messages/${row.id}/raw?view=1`);
    expect(view.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(await view.text()).toBe(raw);

    const image = await admin.get(`/messages/${row.id}/attachments/0`);
    expect(image.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(bytesOf(PNG));

    // 别人发来的网页附件不能在本站的网址下被浏览器当网页打开
    const page = await admin.get(`/messages/${row.id}/attachments/1`);
    expect(page.headers.get("content-type")).toBe("application/octet-stream");
    expect(page.headers.get("x-content-type-options")).toBe("nosniff");
    expect(page.headers.get("content-security-policy")).toContain("sandbox");
    expect(page.headers.get("content-disposition")).toContain('attachment; filename="report.html"');
    expect(await textOf(page)).toBe("<script>alert(1)</script>");

    const text = await admin.get(`/messages/${row.id}/attachments/2`);
    expect(text.headers.get("content-disposition")).toContain("filename*=UTF-8''%E5%90%88%E5%90%8C.txt");
    expect(await textOf(text)).toBe("hello attachment");

    expect((await admin.get(`/messages/${row.id}/attachments/3`)).status).toBe(404);
    expect((await admin.get(`/messages/${row.id}/attachments/x`)).status).toBe(404);
    expect((await admin.get("/messages/999999/raw")).status).toBe(404);
    expect((await client("198.51.100.9").get(`/messages/${row.id}/raw`)).status).toBe(401);
  });

  it("原文很长时，查看只给开头一段，下载是完整的", async () => {
    await seedMailbox(admin);
    const raw = rawMail({ subject: "long", text: "0123456789".repeat(60_000) });
    const row = await receive("hello@example.com", raw);

    expect((await (await admin.get(`/messages/${row.id}/raw?view=1`)).arrayBuffer()).byteLength).toBe(RAW_VIEW_BYTES);
    expect((await (await admin.get(`/messages/${row.id}/raw`)).arrayBuffer()).byteLength).toBe(raw.length);
  });

  it("正文超过数据库能存的大小：读信时从原文补全；没有原文的仍然是截断的", async () => {
    await seedMailbox(admin);
    const html = `<p>${"long body ".repeat(BODY_LIMITS.html / 8)}</p><p>the end</p>`;
    const raw = rawMail({ subject: "big", html });

    const kept = await receive("hello@example.com", raw);
    expect(kept.truncated).toBe(1);
    const full = await detailOf(admin, `/messages/${kept.id}`);
    expect(full.truncated).toBe(false);
    expect(full.htmlBody).toBe(html);

    const lost = await receive("hello@example.com", raw, noBucket());
    const cut = await detailOf(admin, `/messages/${lost.id}`);
    expect(cut.truncated).toBe(true);
    expect(cut.htmlBody?.endsWith("the end</p>")).toBe(false);
  });

  it("没接附件存储：照常收信，只是没有原文，附件只有名字", async () => {
    await seedMailbox(admin);
    const row = await receive("hello@example.com", mailWithFiles(), noBucket());
    expect(row.r2_key).toBeNull();
    expect(await filesInBucket()).toEqual([]);

    const detail = await detailOf(admin, `/messages/${row.id}`);
    expect(detail.hasRaw).toBe(false);
    expect(detail.attachments.map((a) => a.filename)).toEqual(["logo.png", "report.html", "合同.txt"]);
    expect((await admin.get(`/messages/${row.id}/raw`)).status).toBe(404);
    expect((await admin.get(`/messages/${row.id}/attachments/0`)).status).toBe(404);
  });

  it("收信时存过原文、后来附件存储没接上：原文取不到，存储页提示它丢了", async () => {
    await seedMailbox(admin);
    const row = await receive("hello@example.com", mailWithFiles());
    const later = await adminOn(noBucket());

    expect((await detailOf(later, `/messages/${row.id}`)).hasRaw).toBe(false);
    expect((await later.get(`/messages/${row.id}/raw`)).status).toBe(404);
    expect((await later.get(`/messages/${row.id}/attachments/0`)).status).toBe(404);
    expect(await (await later.get("/storage")).json()).toMatchObject({
      files: { enabled: false, lost: true, used: row.raw_size },
    });
    expect(await (await admin.get("/storage")).json()).toMatchObject({
      files: { enabled: true, lost: false, used: row.raw_size },
    });
  });

  it("附件存储一时存不进去：信照样收下，只是没有原文", async () => {
    await seedMailbox(admin);
    const bucket = env.MAIL_BUCKET;
    if (!bucket) throw new Error("the test bucket is missing");
    // 存原文是在常驻服务里做的，所以拦的是所有 R2 桶共用的那个 put
    vi.spyOn(Object.getPrototypeOf(bucket), "put").mockRejectedValue(new Error("r2 is down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const row = await receive("hello@example.com", rawMail({ subject: "still here", text: "x" }));
      expect(row.r2_key).toBeNull();
    } finally {
      vi.restoreAllMocks();
    }
    expect(await filesInBucket()).toEqual([]);
    expect((await receive("hello@example.com", rawMail({ subject: "next", text: "x" }))).r2_key).not.toBeNull();
  });

  it("解析不了的邮件：这次投递失败，附件存储里不留文件", async () => {
    await seedMailbox(admin);
    // 头部超过解析器的上限（2 MB）就解析不了。这种信发件方会一遍遍重发，不能每发一次就留下一份没人管的原文
    const raw = [
      "From: Tester <tester@remote.test>",
      "To: hello@example.com",
      "Subject: too big to parse",
      "Message-ID: <unparsable@remote.test>",
      `X-Padding: ${"a".repeat(2.2 * 1024 * 1024)}`,
      "",
      "body",
    ].join("\r\n");
    await expect(deliver("hello@example.com", raw)).rejects.toThrow();
    expect(await filesInBucket()).toEqual([]);
    expect(await stored()).toEqual([]);
  });
});

describe("附件存储：删邮件时连同原文删掉", () => {
  it("彻底删除、清空回收站、删邮箱，原文都跟着删掉", async () => {
    const { mailboxId } = await seedMailbox(admin);
    const one = await receive("hello@example.com", rawMail({ subject: "one", text: "1" }));
    const two = await receive("hello@example.com", rawMail({ subject: "two", text: "2" }));
    const three = await receive("hello@example.com", rawMail({ subject: "three", text: "3" }));
    expect(await filesInBucket()).toHaveLength(3);

    // 只是进回收站：原文还在
    await admin.send("POST", "/messages/batch", { ids: [one.id, two.id], action: "trash" });
    expect(await filesInBucket()).toHaveLength(3);

    await admin.send("POST", "/messages/batch", { ids: [one.id], action: "delete" });
    await vi.waitFor(async () => expect(await filesInBucket()).toEqual([two.r2_key, three.r2_key].sort()));

    await admin.send("POST", "/messages/empty-trash");
    await vi.waitFor(async () => expect(await filesInBucket()).toEqual([three.r2_key]));

    expect((await admin.send("DELETE", `/mailboxes/${mailboxId}`)).status).toBe(200);
    await vi.waitFor(async () => expect(await filesInBucket()).toEqual([]));
    expect(await orphans()).toEqual([]);
  });

  it("邮件不管怎么没的都会记进待删名单；没接附件存储时名单留着，接上后再删", async () => {
    const { mailboxId } = await seedMailbox(admin);
    const row = await receive("hello@example.com", rawMail({ subject: "one", text: "1" }));
    await receive("hello@example.com", rawMail({ subject: "no raw", text: "2" }), noBucket());

    // 直接删地址：邮件是数据库连带删掉的，没有经过任何接口
    await env.DB.prepare("DELETE FROM addresses WHERE id = ?").bind(mailboxId).run();
    expect(await stored()).toEqual([]);
    expect(await orphans()).toEqual([row.r2_key]);

    expect(await sweepRawOrphans(noBucket(), getDb(env))).toBe(0);
    expect(await orphans()).toEqual([row.r2_key]);
    expect(await filesInBucket()).toEqual([row.r2_key]);

    expect(await sweepRawOrphans(env, getDb(env))).toBe(1);
    expect(await orphans()).toEqual([]);
    expect(await filesInBucket()).toEqual([]);
  });
});

describe("新建邮箱：原文和附件", () => {
  it("随机前缀新建的邮箱也能取原文和附件；没登录不行；删掉邮箱后原文也删掉", async () => {
    await admin.send("POST", "/domains", { name: "tmp.example" });
    const created = await admin.send("POST", "/mailboxes", {});
    const { mailbox } = await created.json<{ mailbox: { id: number; address: string } }>();
    expect(mailbox.address).toMatch(/^[a-z2-9]+@tmp\.example$/);

    const raw = mailWithFiles("for alice", mailbox.address);
    const row = await receive(mailbox.address, raw);

    expect((await detailOf(admin, `/messages/${row.id}`)).hasRaw).toBe(true);
    expect(await textOf(await admin.get(`/messages/${row.id}/raw`))).toBe(raw);
    const image = await admin.get(`/messages/${row.id}/attachments/0`);
    expect(image.headers.get("content-type")).toBe("image/png");
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(bytesOf(PNG));

    expect((await client("198.51.100.32").get(`/messages/${row.id}/raw`)).status).toBe(401);

    expect((await admin.send("DELETE", `/mailboxes/${mailbox.id}`)).status).toBe(200);
    await vi.waitFor(async () => expect(await filesInBucket()).toEqual([]));
  });
});

describe("存储用量", () => {
  /** 数据库上限调到 1 KB 左右：怎么都算写满了 */
  const full = () => envWith({ DB_LIMIT_MB: "0.001" });

  it("用到八成开始提醒，快到头算写满", () => {
    expect(levelOf(79, 100)).toBe("ok");
    expect(levelOf(80, 100)).toBe("warn");
    expect(levelOf(97, 100)).toBe("warn");
    expect(levelOf(98, 100)).toBe("full");
  });

  it("数据库写满：新邮件拒收；腾出空间（这里是上限恢复）后照常收", async () => {
    await seedMailbox(admin);
    const mail = await deliver("hello@example.com", rawMail({ subject: "late", text: "x" }), full());
    expect(mail.rejectedWith()).toBe(REJECT_FULL);
    expect(await stored()).toEqual([]);
    expect(await filesInBucket()).toEqual([]);

    // 不认识的地址还是按原来的理由拒收
    const unknown = await deliver("nobody@example.com", rawMail({ subject: "late", text: "x" }), full());
    expect(unknown.rejectedWith()).not.toBe(REJECT_FULL);

    expect(await (await (await adminOn(full())).get("/mailboxes/counts")).json()).toMatchObject({
      storage: { level: "full", percent: 100 },
    });
    expect(await (await admin.get("/mailboxes/counts")).json()).toMatchObject({ storage: { level: "ok" } });

    await receive("hello@example.com", rawMail({ subject: "back", text: "x" }));
    expect(await subjects()).toEqual(["back"]);
  });

  it("数据库写满时，设了转发的邮箱照样转走；转不出去才拒收", async () => {
    const { mailboxId } = await seedMailbox(admin);
    await env.DB.prepare("INSERT INTO forward_targets (id, email, verified_at, created_at) VALUES (1, ?, ?, ?)")
      .bind("me@elsewhere.test", Date.now(), Date.now())
      .run();
    await env.DB.prepare("UPDATE addresses SET forward_target_id = 1, forward_keep = 1 WHERE id = ?")
      .bind(mailboxId)
      .run();

    const mail = await deliver("hello@example.com", rawMail({ subject: "late", text: "x" }), full());
    expect(mail.rejectedWith()).toBeNull();
    expect(mail.forwardedTo()).toEqual(["me@elsewhere.test"]);
    expect(await stored()).toEqual([]);

    vi.spyOn(console, "error").mockImplementation(() => {});
    const failed = await deliver("hello@example.com", rawMail({ subject: "late", text: "x" }), full(), {
      forwardFails: true,
    });
    vi.restoreAllMocks();
    expect(failed.rejectedWith()).toBe(REJECT_FULL);
  });

  it("存储页：数据库和附件存储各用了多少、占用最多的邮箱", async () => {
    const { domainId, mailboxId } = await seedMailbox(admin);
    const created = await admin.send("POST", "/mailboxes", { localPart: "news", domainId });
    const news = (await created.json<{ mailbox: { id: number } }>()).mailbox;
    await admin.send("PATCH", `/domains/${domainId}`, { unknownPolicy: "unclaimed" });

    const small = await receive("hello@example.com", rawMail({ subject: "small", text: "x" }));
    const big = await receive("news@example.com", rawMail({ subject: "big", text: "x".repeat(5000) }));
    const noRaw = await receive("news@example.com", rawMail({ subject: "no raw", text: "y" }), noBucket());
    const guess1 = await receive("sales@example.com", rawMail({ subject: "u1", text: "z" }));
    const guess2 = await receive("jobs@example.com", rawMail({ subject: "u2", text: "z".repeat(9000) }));

    const body = await (await admin.get("/storage")).json<{
      db: { used: number; limit: number; level: string };
      files: { enabled: boolean; lost: boolean; used: number; limit: number };
      top: { kind: string; id: number | null; address: string | null; count: number; bytes: number }[];
      devTools: boolean;
    }>();
    expect(body.db).toMatchObject({ limit: 500 * 1024 * 1024, level: "ok" });
    expect(body.db.used).toBeGreaterThan(0);
    expect(body.files).toEqual({
      enabled: true,
      lost: false,
      used: small.raw_size + big.raw_size + guess1.raw_size + guess2.raw_size,
      limit: 10 * 1024 * 1024 * 1024,
      percent: 0,
    });
    // 正式邮箱一个一行；未认领的地址合成一行
    expect(body.top).toEqual([
      { kind: "unclaimed", id: null, address: null, count: 2, bytes: guess1.raw_size + guess2.raw_size },
      { kind: "mailbox", id: news.id, address: "news@example.com", count: 2, bytes: big.raw_size + noRaw.raw_size },
      { kind: "mailbox", id: mailboxId, address: "hello@example.com", count: 1, bytes: small.raw_size },
    ]);
    expect(body.devTools).toBe(false);
    expect((await client("198.51.100.9").get("/storage")).status).toBe(401);
  });

  it("附件存储的额度可以在设置里改：默认 10 GB，只收 1 到 1000 的整数", async () => {
    await seedMailbox(admin);
    const limitOf = async () => (await (await admin.get("/storage")).json<{ files: { limit: number } }>()).files.limit;
    expect(await (await admin.get("/settings")).json()).toMatchObject({ filesLimitGb: 10 });

    const saved = await admin.send("PATCH", "/settings", { filesLimitGb: 5 });
    expect(await saved.json()).toMatchObject({ filesLimitGb: 5 });
    expect(await limitOf()).toBe(5 * 1024 * 1024 * 1024);

    for (const bad of [0, 1001, 2.5, "5"]) {
      expect((await admin.send("PATCH", "/settings", { filesLimitGb: bad })).status).toBe(400);
    }
    expect(await limitOf()).toBe(5 * 1024 * 1024 * 1024);
  });
});

describe("自动清理", () => {
  /** 把一封邮件改成"多少天前收到的"，顺带改已读、星标、进回收站的时间 */
  async function age(
    id: number,
    days: number,
    more: { read?: boolean; starred?: boolean; trashedDays?: number } = {},
  ): Promise<void> {
    const now = Date.now();
    await env.DB.prepare(
      "UPDATE messages SET received_at = ?, is_read = ?, is_starred = ?, deleted_at = ? WHERE id = ?",
    )
      .bind(
        now - days * DAY,
        more.read ? 1 : 0,
        more.starred ? 1 : 0,
        more.trashedDays === undefined ? null : now - more.trashedDays * DAY,
        id,
      )
      .run();
  }

  /** 一个收件箱邮箱、一个保留 30 天的分类里的邮箱、一个未认领地址，各放几封不同年纪的邮件 */
  async function seedAll() {
    const { domainId } = await seedMailbox(admin);
    await admin.send("PATCH", `/domains/${domainId}`, { unknownPolicy: "unclaimed" });
    await admin.send("POST", "/domains", { name: "tmp.example" });
    const category = (
      await (
        await admin.send("POST", "/categories", { name: "临时", retentionDays: 30 })
      ).json<{
        category: { id: number };
      }>()
    ).category;
    const created = await admin.send("POST", "/mailboxes", { categoryId: category.id });
    const temp = (await created.json<{ mailbox: { address: string } }>()).mailbox.address;

    const put = async (to: string, subject: string, days: number, more?: Parameters<typeof age>[2]) => {
      const row = await receive(to, rawMail({ subject, text: "x" }));
      await age(row.id, days, more);
      return row;
    };
    const long = "hello@example.com";
    await put(long, "long read old", 181, { read: true });
    await put(long, "long unread old", 400);
    await put(long, "long starred old", 400, { read: true, starred: true });
    await put(long, "long read recent", 179, { read: true });
    await put(long, "trash old", 40, { trashedDays: 31, starred: true });
    await put(long, "trash recent", 400, { read: true, trashedDays: 29 });
    await put(temp, "temp old", 31);
    await put(temp, "temp starred old", 31, { starred: true });
    await put(temp, "temp recent", 29);
    await put("sales@example.com", "unclaimed old", 31);
    await put("jobs@example.com", "unclaimed recent", 29);
    // 未认领的地址是收信时建的，都改成"两天前建的"，这样清空了的那个会被一起拿掉
    await env.DB.prepare("UPDATE addresses SET created_at = ? WHERE kind = 'unclaimed'")
      .bind(Date.now() - 2 * DAY)
      .run();
  }

  const unclaimedAddresses = async () =>
    (
      await env.DB.prepare("SELECT address FROM addresses WHERE kind = 'unclaimed' ORDER BY address").all<{
        address: string;
      }>()
    ).results.map((row) => row.address);

  it("默认：回收站 30 天、未认领 30 天、保留 30 天的分类到期删；星标的都不删，原文一起删掉", async () => {
    await seedAll();
    expect(await filesInBucket()).toHaveLength(11);

    expect(await runCleanup(env)).toEqual({ trash: 1, unclaimed: 1, retention: 1 });
    expect(await subjects()).toEqual(
      [
        "long read old",
        "long unread old",
        "long starred old",
        "long read recent",
        "trash recent",
        "temp starred old",
        "temp recent",
        "unclaimed recent",
      ].sort(),
    );
    expect(await filesInBucket()).toHaveLength(8);
    expect(await orphans()).toEqual([]);
    // 邮件删光了的未认领地址也拿掉
    expect(await unclaimedAddresses()).toEqual(["jobs@example.com"]);

    // 再跑一轮没有东西可删
    expect(await runCleanup(env)).toEqual({ trash: 0, unclaimed: 0, retention: 0 });
  });

  it("收件箱设了保留 180 天：超过的读没读都删，星标和没收到的日期不删", async () => {
    await seedAll();
    expect((await admin.send("PATCH", "/categories/1", { retentionDays: 180 })).status).toBe(200);
    expect(await (await admin.get("/settings")).json()).toMatchObject({ cleanup: CLEANUP_DEFAULTS });

    expect(await runCleanup(env)).toEqual({ trash: 1, unclaimed: 1, retention: 3 });
    expect(await subjects()).toEqual(expect.arrayContaining(["long starred old", "long read recent"]));
    expect(await subjects()).not.toContain("long read old");
    expect(await subjects()).not.toContain("long unread old");
  });

  it("回收站放几天后清空可以改：调短了多删，调长了不删", async () => {
    await seedAll();
    expect(await (await admin.get("/settings")).json()).toMatchObject({ trashDays: 30 });
    for (const bad of [0, 366, 7.5]) {
      expect((await admin.send("PATCH", "/settings", { trashDays: bad })).status).toBe(400);
    }

    // 调到 60 天：进回收站 31 天的那封还不到期
    expect(await (await admin.send("PATCH", "/settings", { trashDays: 60 })).json()).toMatchObject({ trashDays: 60 });
    expect(await runCleanup(env)).toMatchObject({ trash: 0, unclaimed: 1, retention: 1 });
    expect(await subjects()).toEqual(expect.arrayContaining(["trash old", "trash recent"]));

    // 调到 7 天：31 天和 29 天的两封都到期了；别的规则不受影响
    await admin.send("PATCH", "/settings", { trashDays: 7 });
    expect(await runCleanup(env)).toEqual({ trash: 2, unclaimed: 0, retention: 0 });
    expect(await subjects()).toEqual(expect.arrayContaining(["temp recent", "unclaimed recent", "long read old"]));
  });

  it("设置页的两个开关关掉：回收站和未认领不删，分类的保留天数照常", async () => {
    await seedAll();
    expect(await (await admin.get("/settings")).json()).toMatchObject({ cleanup: CLEANUP_DEFAULTS });
    await admin.send("PATCH", "/settings", { cleanup: { trash: false, unclaimed: false } });

    expect(await runCleanup(env)).toEqual({ trash: 0, unclaimed: 0, retention: 1 });
    expect(await stored()).toHaveLength(10);
    expect(await unclaimedAddresses()).toEqual(["jobs@example.com", "sales@example.com"]);
  });

  it("稍后提醒中的邮件不自动删；到点放回来后，保留天数从到点的时间重新算", async () => {
    await seedAll();
    const snoozeTemp = (at: number) =>
      env.DB.prepare("UPDATE messages SET snoozed_until = ? WHERE subject = 'temp old'").bind(at).run();

    await snoozeTemp(Date.now() + DAY);
    expect(await runCleanup(env)).toEqual({ trash: 1, unclaimed: 1, retention: 0 });
    expect(await subjects()).toContain("temp old");

    // 到点放回来：收信时间成了现在，不再是 31 天前
    await snoozeTemp(Date.now() - 1000);
    await wakeDue(getDb(env));
    expect(await runCleanup(env)).toEqual({ trash: 0, unclaimed: 0, retention: 0 });
    expect(await subjects()).toContain("temp old");
  });

  it("定时任务跑的就是这一轮清理", async () => {
    await seedAll();
    vi.spyOn(console, "log").mockImplementation(() => {});
    // 定时任务顺带会问一次新版本：这里断网，免得测试真去连 GitHub
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("offline"));
    const ctx = createExecutionContext();
    await handleScheduled({} as ScheduledController, env, ctx);
    await waitOnExecutionContext(ctx);
    vi.restoreAllMocks();
    expect(await stored()).toHaveLength(8);
  });

  it("“立即清理一次”只有开了开发开关才有", async () => {
    await seedAll();
    expect((await admin.send("POST", "/storage/cleanup")).status).toBe(404);
    expect(await stored()).toHaveLength(11);

    const dev = await adminOn(envWith({ DEV_TOOLS: "1" }));
    expect(await (await dev.get("/storage")).json()).toMatchObject({ devTools: true });
    const res = await dev.send("POST", "/storage/cleanup");
    expect(await res.json()).toEqual({ removed: { trash: 1, unclaimed: 1, retention: 1 } });
  });
});
