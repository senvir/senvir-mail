import { createExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { LOGIN_WINDOW_MS, MAX_LOGIN_FAILS, takeLoginAttempt } from "./auth";
import { getDb } from "./db";
import { handleEmail } from "./email";
import {
  adminClient,
  adminOn,
  clearData,
  client,
  envWith,
  errorOf,
  fakeEmail,
  PASSWORD,
  rawMail,
  seedMailbox,
} from "./test/helpers";

interface ListItem {
  id: number;
  subject: string;
  toAddr: string;
  isRead: boolean;
  isStarred: boolean;
  inTrash: boolean;
  archived: boolean;
  receivedAt: number;
  snoozedUntil: number | null;
  originalReceivedAt: number | null;
  code: string | null;
}
interface ListBody {
  items: ListItem[];
  nextBefore: string | null;
}

const deliver = async (to: string, raw: string) => {
  const mail = fakeEmail(to, raw);
  await handleEmail(mail.message, env, createExecutionContext());
  if (mail.rejectedWith()) throw new Error(`rejected: ${mail.rejectedWith()}`);
};

/** 记下请求发给数据库的每条 SQL 和参数；查询本身照常交给真的数据库 */
const spyDb = () => {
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

beforeEach(clearData);

describe("GET /api/health", () => {
  it("returns ok and the applied migrations", async () => {
    const res = await exports.default.fetch("http://localhost/api/health");
    expect(res.status).toBe(200);
    const body = await res.json<{ ok: boolean; migrations: string[] }>();
    expect(body.ok).toBe(true);
    expect(body.migrations.length).toBeGreaterThan(0);
  });
});

describe("跨站提交", () => {
  it("表单式提交没带来源时返回 403，不当成服务器出错", async () => {
    const res = await exports.default.fetch("http://localhost/api/auth/setup", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "a=1",
    });
    expect(res.status).toBe(403);
  });
});

describe("登录", () => {
  it("第一次设置密码后直接登录；之后不能再设", async () => {
    const c = client();
    expect(await (await c.get("/auth/state")).json()).toMatchObject({ hasPassword: false, authed: false });
    expect((await c.send("POST", "/auth/setup", { password: "short" })).status).toBe(400);

    const res = await c.send("POST", "/auth/setup", { password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toMatch(/sm_session=.+HttpOnly.*Secure.*SameSite=Lax/i);
    expect(await (await c.get("/auth/state")).json()).toMatchObject({ hasPassword: true, authed: true });

    expect((await client().send("POST", "/auth/setup", { password: "another password" })).status).toBe(409);
  });

  it("没登录时后台接口一律 401", async () => {
    await adminClient();
    const guest = client();
    for (const path of ["/domains", "/mailboxes", "/messages", "/messages/1", "/settings"]) {
      expect((await guest.get(path)).status, path).toBe(401);
    }
    expect((await guest.send("POST", "/messages/empty-trash")).status).toBe(401);
  });

  it("密码不对会提示还能试几次，连续输错后暂时不让登录", async () => {
    await adminClient();
    const c = client("198.51.100.7");

    for (let i = 1; i < MAX_LOGIN_FAILS; i++) {
      const res = await c.send("POST", "/auth/login", { password: "wrong password" });
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "wrong_password", remaining: MAX_LOGIN_FAILS - i });
    }
    const last = await c.send("POST", "/auth/login", { password: "wrong password" });
    expect(last.status).toBe(429);
    expect(await last.json()).toMatchObject({ error: "locked" });

    // 被限制期间，密码对了也不行
    const blocked = await c.send("POST", "/auth/login", { password: PASSWORD });
    expect(blocked.status).toBe(429);

    // 限制是按来源算的，别处照常能登录
    const other = client("198.51.100.8");
    expect((await other.send("POST", "/auth/login", { password: PASSWORD })).status).toBe(200);
  });

  it("限制到期后重新给满次数；隔了一轮的错误不累计", async () => {
    const db = getDb(env);
    const start = Date.UTC(2026, 0, 1);
    const at = (ms: number) => new Date(start + ms);
    const fresh = { allowed: true, remaining: MAX_LOGIN_FAILS - 1 };

    for (let i = 1; i <= MAX_LOGIN_FAILS; i++) {
      expect(await takeLoginAttempt(db, "a", at(i))).toEqual({ allowed: true, remaining: MAX_LOGIN_FAILS - i });
    }
    // 第 5 次起算的 15 分钟内都不放行，到点后重新从头数
    expect(await takeLoginAttempt(db, "a", at(MAX_LOGIN_FAILS + 1))).toMatchObject({ allowed: false });
    expect(await takeLoginAttempt(db, "a", at(MAX_LOGIN_FAILS + LOGIN_WINDOW_MS - 1000))).toEqual({
      allowed: false,
      retryAfter: 1,
    });
    expect(await takeLoginAttempt(db, "a", at(MAX_LOGIN_FAILS + LOGIN_WINDOW_MS + 1))).toEqual(fresh);

    await takeLoginAttempt(db, "b", at(0));
    await takeLoginAttempt(db, "b", at(1));
    expect(await takeLoginAttempt(db, "b", at(LOGIN_WINDOW_MS + 1))).toEqual(fresh);
  });

  it("输对密码会清掉之前的错误次数；退出后要重新登录", async () => {
    await adminClient();
    const c = client("198.51.100.9");
    await c.send("POST", "/auth/login", { password: "wrong password" });
    expect((await c.send("POST", "/auth/login", { password: PASSWORD })).status).toBe(200);
    expect((await c.get("/domains")).status).toBe(200);

    await c.send("POST", "/auth/logout");
    expect((await c.get("/domains")).status).toBe(401);
    const again = await c.send("POST", "/auth/login", { password: "wrong password" });
    expect(await again.json()).toEqual({ error: "wrong_password", remaining: MAX_LOGIN_FAILS - 1 });
  });
});

describe("域名和长期邮箱", () => {
  it("添加域名、改没建过的地址怎么处理；有邮箱时不能移除", async () => {
    const c = await adminClient();
    expect((await c.send("POST", "/domains", { name: "not a domain" })).status).toBe(400);

    const { domainId, mailboxId } = await seedMailbox(c, "hello", "Example.COM");
    expect((await c.send("POST", "/domains", { name: "example.com" })).status).toBe(409);

    expect((await c.send("PATCH", `/domains/${domainId}`, { unknownPolicy: "unclaimed" })).status).toBe(200);
    expect(await (await c.get("/domains")).json()).toEqual({
      domains: [{ id: domainId, name: "example.com", unknownPolicy: "unclaimed" }],
    });
    expect((await c.send("PATCH", `/domains/${domainId}`, {})).status).toBe(400);

    const blocked = await c.send("DELETE", `/domains/${domainId}`);
    expect(blocked.status).toBe(409);
    expect(await blocked.json()).toEqual({ error: "domain_in_use", addresses: 1 });

    await c.send("DELETE", `/mailboxes/${mailboxId}`);
    expect((await c.send("DELETE", `/domains/${domainId}`)).status).toBe(200);
  });

  it("建邮箱：地址要合规、不能重复，任何域名都能建", async () => {
    const c = await adminClient();
    const { domainId } = await seedMailbox(c);

    for (const localPart of ["", ".dot", "dot.", "a..b", "has space", "中文"]) {
      const res = await c.send("POST", "/mailboxes", { localPart, domainId });
      expect(res.status, localPart).toBe(400);
    }
    expect((await c.send("POST", "/mailboxes", { localPart: "HELLO", domainId })).status).toBe(409);

    const anon = await c.send("POST", "/domains", { name: "tmp.example" });
    const { domain } = await anon.json<{ domain: { id: number } }>();
    expect((await c.send("POST", "/mailboxes", { localPart: "x", domainId: domain.id })).status).toBe(201);
  });

  it("列表带未读数；删除邮箱时邮件一起删掉", async () => {
    const c = await adminClient();
    const { mailboxId, domainId } = await seedMailbox(c);
    await c.send("POST", "/mailboxes", { localPart: "news", domainId, memo: "订阅" });

    await deliver("hello@example.com", rawMail({ subject: "one", text: "1" }));
    await deliver("hello@example.com", rawMail({ subject: "two", text: "2" }));

    const { mailboxes } = await (await c.get("/mailboxes")).json<{ mailboxes: object[] }>();
    const noForward = { forwardTargetId: null, forwardKeep: true };
    expect(mailboxes).toEqual([
      { id: mailboxId, address: "hello@example.com", categoryId: 1, memo: "", paused: false, unread: 2, ...noForward },
      {
        id: expect.any(Number),
        address: "news@example.com",
        categoryId: 1,
        memo: "订阅",
        paused: false,
        unread: 0,
        ...noForward,
      },
    ]);
    expect(await (await c.get("/mailboxes/totals")).json()).toEqual({
      totals: expect.arrayContaining([
        { id: mailboxId, messages: 2 },
        { id: expect.any(Number), messages: 0 },
      ]),
    });

    expect(await (await c.get(`/mailboxes/${mailboxId}/stats`)).json()).toEqual({ messages: 2 });
    expect((await c.send("DELETE", `/mailboxes/${mailboxId}`)).status).toBe(200);
    const left = await env.DB.prepare("SELECT count(*) AS n FROM messages").first<{ n: number }>();
    expect(left?.n).toBe(0);
  });

  it("批量：暂停恢复、统一转发、删除，只动正式邮箱", async () => {
    const c = await adminClient();
    const { mailboxId: a, domainId } = await seedMailbox(c, "a");
    const b = (
      await (await c.send("POST", "/mailboxes", { localPart: "b", domainId })).json<{ mailbox: { id: number } }>()
    ).mailbox.id;
    const keep = (
      await (await c.send("POST", "/mailboxes", { localPart: "keep", domainId })).json<{ mailbox: { id: number } }>()
    ).mailbox.id;
    await deliver("a@example.com", rawMail({ subject: "one", text: "1" }));
    const list = async () =>
      (await (await c.get("/mailboxes")).json<{ mailboxes: { id: number; paused: boolean }[] }>()).mailboxes;

    // 邮件数把回收站里的也算上，和删除时一起删掉的数目一致
    const [mail] = (await (await c.get(`/messages?scope=${a}`)).json<ListBody>()).items;
    await c.send("POST", "/messages/batch", { ids: [mail?.id], action: "trash" });
    const { totals } = await (await c.get("/mailboxes/totals")).json<{ totals: { id: number; messages: number }[] }>();
    expect(totals.find((m) => m.id === a)?.messages).toBe(1);

    expect(await (await c.send("POST", "/mailboxes/batch", { ids: [a, b, 999_999], paused: true })).json()).toEqual({
      updated: 2,
    });
    expect((await list()).map((m) => [m.id, m.paused])).toEqual([
      [a, true],
      [b, true],
      [keep, false],
    ]);
    expect((await c.send("POST", "/mailboxes/batch", { ids: [a] })).status).toBe(400);
    expect((await c.send("POST", "/mailboxes/batch", { ids: [], paused: false })).status).toBe(400);

    // 转发目标要先通过验证
    const target = await env.DB.prepare(
      "INSERT INTO forward_targets (email, verified_at, created_at) VALUES ('me@other.test', NULL, 0) RETURNING id",
    ).first<{ id: number }>();
    const fwd = { ids: [a, b], forwardTargetId: target?.id, forwardKeep: false };
    expect(await errorOf(await c.send("POST", "/mailboxes/batch", fwd))).toBe("target_not_verified");
    await env.DB.prepare("UPDATE forward_targets SET verified_at = 1").run();
    expect((await c.send("POST", "/mailboxes/batch", fwd)).status).toBe(200);
    const forwarded = await env.DB.prepare(
      "SELECT count(*) AS n FROM addresses WHERE forward_target_id IS NOT NULL AND forward_keep = 0",
    ).first<{ n: number }>();
    expect(forwarded?.n).toBe(2);

    // 删除：邮件一起删，地址记进用过的名单；混进来的别的 id 不受影响
    expect(await (await c.send("POST", "/mailboxes/delete", { ids: [a, b, 999_999] })).json()).toEqual({ deleted: 2 });
    expect((await list()).map((m) => m.id)).toEqual([keep]);
    const left = await env.DB.prepare("SELECT count(*) AS n FROM messages").first<{ n: number }>();
    expect(left?.n).toBe(0);
    const used = await env.DB.prepare("SELECT count(*) AS n FROM used_addresses").first<{ n: number }>();
    expect(used?.n).toBe(2);
  });

  it("批量：一次超过 100 个也行；中途出错整批不生效", async () => {
    const c = await adminClient();
    const { domainId } = await seedMailbox(c, "a");
    const { results } = await env.DB.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 150)
       INSERT INTO addresses (address, domain_id, kind, category_id, created_at) SELECT 'bulk' || i || '@example.com', ?, 'mailbox', 1, 0 FROM n
       RETURNING id`,
    )
      .bind(domainId)
      .all<{ id: number }>();
    const ids = results.map((r) => r.id);
    const last = ids.at(-1);
    const n = async (sql: string) => (await env.DB.prepare(sql).first<{ n: number }>())?.n;

    // 让最后一个地址改不了、删不掉：前面的也都不能生效
    await env.DB.prepare(
      `CREATE TRIGGER no_update BEFORE UPDATE ON addresses WHEN OLD.id = ${last} BEGIN SELECT RAISE(ABORT, 'boom'); END`,
    ).run();
    await env.DB.prepare(
      `CREATE TRIGGER no_delete BEFORE DELETE ON addresses WHEN OLD.id = ${last} BEGIN SELECT RAISE(ABORT, 'boom'); END`,
    ).run();
    expect((await c.send("POST", "/mailboxes/batch", { ids, paused: true })).status).toBe(500);
    expect(await n("SELECT count(*) AS n FROM addresses WHERE paused = 1")).toBe(0);
    expect((await c.send("POST", "/mailboxes/delete", { ids })).status).toBe(500);
    expect(await n("SELECT count(*) AS n FROM addresses WHERE address LIKE 'bulk%'")).toBe(150);
    expect(await n("SELECT count(*) AS n FROM used_addresses")).toBe(0);

    await env.DB.prepare("DROP TRIGGER no_update").run();
    await env.DB.prepare("DROP TRIGGER no_delete").run();
    expect(await (await c.send("POST", "/mailboxes/batch", { ids, paused: true })).json()).toEqual({ updated: 150 });
    expect(await (await c.send("POST", "/mailboxes/delete", { ids })).json()).toEqual({ deleted: 150 });
    expect(await n("SELECT count(*) AS n FROM used_addresses")).toBe(150);
  });
});

describe("邮件", () => {
  it("列表、阅读、已读未读、星标、回收站", async () => {
    const c = await adminClient();
    const { mailboxId } = await seedMailbox(c);
    await deliver("hello@example.com", rawMail({ subject: "first", text: "验证码 123456" }));
    await deliver("hello@example.com", rawMail({ subject: "second", html: "<p>hello <b>world</b></p>" }));

    const list = await (await c.get("/messages")).json<ListBody>();
    expect(list.items.map((m) => m.subject)).toEqual(["second", "first"]);
    expect(list.nextBefore).toBeNull();
    const [second, first] = list.items as [ListItem, ListItem];
    expect(first).toMatchObject({ code: "123456", isRead: false, isStarred: false, inTrash: false });

    // 打开邮件只是读，不会自己变成已读
    const detail = await (await c.get(`/messages/${second.id}`)).json<{ message: Record<string, unknown> }>();
    expect(detail.message).toMatchObject({ htmlBody: "<p>hello <b>world</b></p>", textBody: "hello world" });
    expect(detail.message.isRead).toBe(false);

    const act = (action: string, ids: number[]) => c.send("POST", "/messages/batch", { ids, action });
    await act("read", [first.id, second.id]);
    await act("star", [first.id]);
    await act("unread", [second.id]);
    const byScope = async (query: string) => (await (await c.get(`/messages?${query}`)).json<ListBody>()).items;
    expect((await byScope("filter=unread")).map((m) => m.subject)).toEqual(["second"]);
    expect((await byScope("filter=starred")).map((m) => m.subject)).toEqual(["first"]);
    expect((await byScope("scope=starred")).map((m) => m.subject)).toEqual(["first"]);
    expect((await byScope(`scope=${mailboxId}`)).length).toBe(2);

    // 没进回收站的邮件不能直接彻底删除
    await act("delete", [first.id]);
    expect((await byScope("scope=category:1")).length).toBe(2);

    await act("trash", [first.id]);
    expect((await byScope("scope=category:1")).map((m) => m.subject)).toEqual(["second"]);
    expect((await byScope("scope=trash")).map((m) => m.subject)).toEqual(["first"]);

    await act("restore", [first.id]);
    expect((await byScope("scope=trash")).length).toBe(0);

    await act("trash", [first.id, second.id]);
    await act("delete", [first.id]);
    expect((await byScope("scope=trash")).map((m) => m.subject)).toEqual(["second"]);
    await c.send("POST", "/messages/empty-trash");
    expect((await byScope("scope=trash")).length).toBe(0);
  });

  it("星标页强制走星标索引：带上未读、搜索、翻页都查得出来；归档的、提醒中的照样在，回收站里的不在", async () => {
    const c = await adminClient();
    await seedMailbox(c);
    for (const subject of ["first", "second", "third", "fourth"]) {
      await deliver("hello@example.com", rawMail({ subject }));
    }
    const { items } = await (await c.get("/messages")).json<ListBody>();
    const [fourth, third, second, first] = items as [ListItem, ListItem, ListItem, ListItem];
    const act = (action: string, ids: number[], snoozedUntil?: number) =>
      c.send("POST", "/messages/batch", { ids, action, snoozedUntil });
    await act("star", [first.id, second.id, third.id, fourth.id]);
    await act("read", [second.id]);
    await act("archive", [first.id]);
    await act("snooze", [third.id], Date.now() + 3_600_000);
    await act("trash", [fourth.id]);

    const cases: [string, string[]][] = [
      ["scope=starred", ["third", "second", "first"]],
      ["scope=starred&filter=unread", ["third", "first"]],
      ["scope=starred&q=second", ["second"]],
      ["scope=starred&filter=unread&q=fir", ["first"]],
      ["scope=starred&q=nothing", []],
      [`scope=starred&before=${second.receivedAt}_${second.id}`, ["first"]],
    ];
    // 请求发给数据库的、读邮件的每条查询，查询计划里都得是星标索引，不能退回按时间的总索引（那样星标少时会扫全表）
    const spy = spyDb();
    const s = await adminOn(envWith({ DB: spy.DB }));
    for (const [query, expected] of cases) {
      spy.calls.length = 0;
      const body = await (await s.get(`/messages?${query}`)).json<ListBody>();
      expect(
        body.items.map((m) => m.subject),
        query,
      ).toEqual(expected);
      const reads = spy.calls.filter(({ sql }) => sql.startsWith("select") && sql.includes('from "messages"'));
      expect(reads.length, query).toBeGreaterThan(0);
      for (const { sql, params } of reads) {
        const { results } = await env.DB.prepare(`EXPLAIN QUERY PLAN ${sql}`)
          .bind(...params)
          .all<{ detail: string }>();
        const plan = results.map((row) => row.detail).join("\n");
        expect(plan, query).toContain("messages_starred_idx");
        expect(plan, query).not.toContain("messages_time_idx");
      }
    }

    // 归档的、提醒中的带着标记
    const starred = (await (await s.get("/messages?scope=starred")).json<ListBody>()).items;
    expect(starred.map((m) => [m.subject, m.archived, m.snoozedUntil !== null])).toEqual([
      ["third", false, true],
      ["second", false, false],
      ["first", true, false],
    ]);
  });

  it("归档：离开分类和邮箱的列表、不算未读，只在已归档页和星标页出现；取消归档回原处；未认领的不能归档", async () => {
    const c = await adminClient();
    const { domainId, mailboxId } = await seedMailbox(c);
    await deliver("hello@example.com", rawMail({ subject: "first" }));
    await deliver("hello@example.com", rawMail({ subject: "second" }));
    const subjects = async (query: string) =>
      (await (await c.get(`/messages?${query}`)).json<ListBody>()).items.map((m) => m.subject);
    const unread = async () =>
      (await (await c.get("/mailboxes")).json<{ mailboxes: { unread: number }[] }>()).mailboxes[0]?.unread;
    const act = (action: string, ids: number[]) => c.send("POST", "/messages/batch", { ids, action });
    const idOf = async (subject: string) =>
      (await env.DB.prepare("SELECT id FROM messages WHERE subject = ?").bind(subject).first<{ id: number }>())?.id ??
      0;
    const first = await idOf("first");

    await act("archive", [first]);
    expect(await subjects("scope=category:1")).toEqual(["second"]);
    expect(await subjects(`scope=${mailboxId}`)).toEqual(["second"]);
    expect(await subjects("scope=archived")).toEqual(["first"]);
    expect(await subjects(`scope=archived:${mailboxId}`)).toEqual(["first"]);
    expect(await subjects(`scope=archived:${mailboxId + 1}`)).toEqual([]);
    // 已归档列表强制走归档索引：带上未读、搜索、翻页条件也要照样查得出来
    expect(await subjects("scope=archived&filter=unread&q=fir")).toEqual(["first"]);
    expect(await subjects("scope=archived&q=nothing")).toEqual([]);
    expect(await subjects("scope=archived&before=1_1")).toEqual([]);
    expect(await unread()).toBe(1);

    // 星标页里照样有，带着归档标记
    await act("star", [first]);
    const starred = (await (await c.get("/messages?scope=starred")).json<ListBody>()).items;
    expect(starred.map((m) => [m.subject, m.archived])).toEqual([["first", true]]);

    // 进回收站再恢复，还回到已归档
    await act("trash", [first]);
    expect(await subjects("scope=archived")).toEqual([]);
    await act("restore", [first]);
    expect(await subjects("scope=archived")).toEqual(["first"]);

    await act("unarchive", [first]);
    expect(await subjects("scope=category:1")).toEqual(["second", "first"]);
    expect(await subjects("scope=archived")).toEqual([]);
    expect(await unread()).toBe(2);

    // 未认领的邮件不能归档
    await c.send("PATCH", `/domains/${domainId}`, { unknownPolicy: "unclaimed" });
    await deliver("stranger@example.com", rawMail({ subject: "stray" }));
    await act("archive", [await idOf("stray")]);
    const row = await env.DB.prepare("SELECT archived_at FROM messages WHERE subject = 'stray'").first();
    expect(row).toEqual({ archived_at: null });
  });

  it("稍后提醒：到点前不在分类和邮箱列表里、不算未读，只在稍后提醒页（先到点的在前）和星标页出现；取消回原处；删除会清掉；未认领的不能设", async () => {
    const c = await adminClient();
    const { domainId, mailboxId } = await seedMailbox(c);
    for (const subject of ["first", "second", "third"]) await deliver("hello@example.com", rawMail({ subject }));
    const subjects = async (query: string) =>
      (await (await c.get(`/messages?${query}`)).json<ListBody>()).items.map((m) => m.subject);
    const unread = async () =>
      (await (await c.get("/mailboxes")).json<{ mailboxes: { unread: number }[] }>()).mailboxes[0]?.unread;
    const act = (action: string, ids: number[], snoozedUntil?: number) =>
      c.send("POST", "/messages/batch", { ids, action, snoozedUntil });
    const idOf = async (subject: string) =>
      (await env.DB.prepare("SELECT id FROM messages WHERE subject = ?").bind(subject).first<{ id: number }>())?.id ??
      0;
    const [first, second] = [await idOf("first"), await idOf("second")];
    const soon = Date.now() + 3_600_000;

    expect((await act("snooze", [first])).status).toBe(400);
    expect((await act("snooze", [first], Date.now() - 1000)).status).toBe(400);
    await act("snooze", [first], soon + 1000);
    await act("snooze", [second], soon);
    expect(await subjects("scope=category:1")).toEqual(["third"]);
    expect(await subjects(`scope=${mailboxId}`)).toEqual(["third"]);
    expect(await subjects("scope=archived")).toEqual([]);
    expect(await unread()).toBe(1);

    // 稍后提醒页：先到点的在前；能按邮箱、搜索缩小，也能接着上一封翻页
    expect(await subjects("scope=snoozed")).toEqual(["second", "first"]);
    expect(await subjects(`scope=snoozed:${mailboxId}`)).toEqual(["second", "first"]);
    expect(await subjects(`scope=snoozed:${mailboxId + 1}`)).toEqual([]);
    expect(await subjects("scope=snoozed&filter=unread&q=fir")).toEqual(["first"]);
    expect(await subjects(`scope=snoozed&before=${soon}_${second}`)).toEqual(["first"]);

    // 星标页里照样有，带着提醒时间
    await act("star", [first]);
    const starred = (await (await c.get("/messages?scope=starred")).json<ListBody>()).items;
    expect(starred.map((m) => [m.subject, m.snoozedUntil])).toEqual([["first", soon + 1000]]);

    // 取消提醒回到原处；进回收站会清掉提醒，恢复后也不再提醒
    await act("unsnooze", [first]);
    expect(await subjects("scope=category:1")).toEqual(["third", "first"]);
    await act("trash", [second]);
    expect(await subjects("scope=snoozed")).toEqual([]);
    await act("restore", [second]);
    expect(await subjects("scope=category:1")).toEqual(["third", "second", "first"]);
    expect(await unread()).toBe(3);

    // 未认领的邮件不能设提醒
    await c.send("PATCH", `/domains/${domainId}`, { unknownPolicy: "unclaimed" });
    await deliver("stranger@example.com", rawMail({ subject: "stray" }));
    await act("snooze", [await idOf("stray")], soon);
    const row = await env.DB.prepare("SELECT snoozed_until FROM messages WHERE subject = 'stray'").first();
    expect(row).toEqual({ snoozed_until: null });
  });

  it("提醒到点：回到分类最上面、变成未读，收信时间换成到点的时间；归档的也放回分类；再次提醒保留最早的收信时间", async () => {
    const c = await adminClient();
    await seedMailbox(c);
    await deliver("hello@example.com", rawMail({ subject: "first" }));
    await deliver("hello@example.com", rawMail({ subject: "second" }));
    // 都当成一小时前收到、看过的，免得和下面"刚到点"的时间挤在同一毫秒
    await env.DB.prepare("UPDATE messages SET received_at = received_at - 3600000, is_read = 1").run();
    const row = (subject: string) =>
      env.DB.prepare(
        "SELECT received_at, original_received_at, snoozed_until, archived_at, is_read FROM messages WHERE subject = ?",
      )
        .bind(subject)
        .first<{ received_at: number; original_received_at: number | null; archived_at: number | null }>();
    const first = (await env.DB.prepare("SELECT id FROM messages WHERE subject = 'first'").first<{ id: number }>())?.id;
    const received = (await row("first"))?.received_at;
    // 接口只收将来的提醒时间：先照常设一个，再把到点时间直接改成已经过去的，下一次取列表（它一收到请求就会把到点的放回去）就是"到点之后"
    const snooze = async (at: number) => {
      await c.send("POST", "/messages/batch", { ids: [first], action: "snooze", snoozedUntil: Date.now() + 3_600_000 });
      await env.DB.prepare("UPDATE messages SET snoozed_until = ? WHERE id = ?").bind(at, first).run();
    };
    const list = async () => (await (await c.get("/messages?scope=category:1")).json<ListBody>()).items;

    await c.send("POST", "/messages/batch", { ids: [first], action: "archive" });
    const due = Date.now() - 1000;
    await snooze(due);
    expect(await row("first")).toMatchObject({ snoozed_until: due, archived_at: expect.any(Number) });

    const [top, next] = await list();
    expect([top?.subject, next?.subject]).toEqual(["first", "second"]);
    expect(top).toMatchObject({ isRead: false, archived: false, snoozedUntil: null, receivedAt: due });
    expect(top?.originalReceivedAt).toBe(received);
    expect(await row("first")).toMatchObject({ snoozed_until: null, archived_at: null, is_read: 0 });

    // 再提醒一次：留的还是最早那次的收信时间
    await snooze(due + 500);
    expect((await list())[0]).toMatchObject({ subject: "first", receivedAt: due + 500, originalReceivedAt: received });
  });

  it("稍后提醒页一页 50 封，按到点时间翻页", async () => {
    const c = await adminClient();
    const { mailboxId } = await seedMailbox(c);
    const insert = env.DB.prepare(
      "INSERT INTO messages (address_id, to_addr, from_addr, subject, raw_size, received_at, snoozed_until) VALUES (?, ?, ?, ?, ?, ?, ?)",
    );
    // 好几封到点时间一样，翻页不能漏也不能重
    const base = Date.now() + 3_600_000;
    await env.DB.batch(
      Array.from({ length: 60 }, (_, i) =>
        insert.bind(
          mailboxId,
          "hello@example.com",
          "a@remote.test",
          `mail ${i}`,
          100,
          1_800_000_000_000,
          base + (i >> 2),
        ),
      ),
    );

    const seen: string[] = [];
    let before: string | null = null;
    do {
      const page: ListBody = await (await c.get(`/messages?scope=snoozed${before ? `&before=${before}` : ""}`)).json();
      seen.push(...page.items.map((m) => m.subject));
      before = page.nextBefore;
    } while (before);
    expect(seen).toEqual(Array.from({ length: 60 }, (_, i) => `mail ${i}`));
  });

  it("搜索：主题、发件人、正文都能搜，中文两个字也行", async () => {
    const c = await adminClient();
    await seedMailbox(c);
    await deliver(
      "hello@example.com",
      rawMail({ subject: "11 月电子发票", text: "请查收附件。", from: "Billing <billing@shop.test>" }),
    );
    await deliver("hello@example.com", rawMail({ subject: "Weekly digest", text: "本周精选：把旧手机改造成服务器" }));

    const search = async (q: string) =>
      (await (await c.get(`/messages?q=${encodeURIComponent(q)}`)).json<ListBody>()).items.map((m) => m.subject);
    expect(await search("发票")).toEqual(["11 月电子发票"]);
    expect(await search("手机")).toEqual(["Weekly digest"]);
    expect(await search("BILLING")).toEqual(["11 月电子发票"]);
    expect(await search("digest")).toEqual(["Weekly digest"]);
    expect(await search("把旧手机改造成服务器，这句话比五十个字节长")).toEqual([]);
    expect(await search("%")).toEqual([]);
  });

  it("一页 50 封，用上一页最后一封接着翻", async () => {
    const c = await adminClient();
    const { mailboxId } = await seedMailbox(c);
    const insert = env.DB.prepare(
      "INSERT INTO messages (address_id, to_addr, from_addr, subject, raw_size, received_at) VALUES (?, ?, ?, ?, ?, ?)",
    );
    // 故意让好几封的时间一样，翻页不能漏也不能重
    await env.DB.batch(
      Array.from({ length: 120 }, (_, i) =>
        insert.bind(mailboxId, "hello@example.com", "a@remote.test", `mail ${i}`, 100, 1_800_000_000_000 + (i >> 2)),
      ),
    );

    const seen: string[] = [];
    let before: string | null = null;
    do {
      const page: ListBody = await (await c.get(`/messages${before ? `?before=${before}` : ""}`)).json();
      seen.push(...page.items.map((m) => m.subject));
      before = page.nextBefore;
    } while (before);
    expect(seen).toHaveLength(120);
    expect(new Set(seen).size).toBe(120);
    expect(seen[0]).toBe("mail 119");
    expect(seen.at(-1)).toBe("mail 0");
  });

  it("阅读设置：默认屏蔽远程图片，可以关掉", async () => {
    const c = await adminClient();
    expect(await (await c.get("/settings")).json()).toMatchObject({ blockRemoteImages: true });
    await c.send("PATCH", "/settings", { blockRemoteImages: false });
    expect(await (await c.get("/settings")).json()).toMatchObject({ blockRemoteImages: false });
  });

  it("稍后提醒的两个常用时间：默认早上 8:00、晚些时候 18:00，可以只改一个，超出一天的不收", async () => {
    const c = await adminClient();
    expect(await (await c.get("/settings")).json()).toMatchObject({ snooze: { morning: 480, evening: 1080 } });
    const saved = await c.send("PATCH", "/settings", { snooze: { morning: 540 } });
    expect(await saved.json()).toMatchObject({ snooze: { morning: 540, evening: 1080 } });
    for (const bad of [-1, 1440, 8.5]) {
      expect((await c.send("PATCH", "/settings", { snooze: { evening: bad } })).status, String(bad)).toBe(400);
    }
  });
});
