import { env } from "cloudflare:workers";
import { and, gte, isNull, lt } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { INBOX_CATEGORY_ID, SEARCH_SEGMENT } from "../shared/rules";
import { getDb } from "./db";
import { messages } from "./db/schema";
import {
  beforeCursor,
  edgeQuery,
  PROBE_ROWS,
  SMALL_SCOPE_MAX,
  segmentQuery,
  textMatch,
  textMatchAll,
} from "./routes/messages";
import { type SearchParams, searchMessages } from "./routes/search";
import {
  adminClient,
  type Client,
  clearData,
  client,
  envWith,
  errorOf,
  readPlans,
  seedMailbox,
  spyDb,
} from "./test/helpers";

const BASE = 1_800_000_000_000;
/** 没改设置时一次往前查多少封 */
const SEGMENT = SEARCH_SEGMENT.fallback;

interface Seed {
  subject: string;
  /** 收信时间是 BASE + at，数字越大收得越晚 */
  at: number;
  text?: string;
  fromName?: string;
  from?: string;
  to?: string;
  trash?: boolean;
  attachments?: string;
  addressId?: number;
  size?: number;
  read?: boolean;
  star?: boolean;
  /** 已归档（归档时间和收信时间一样） */
  archived?: boolean;
  /** 稍后提醒到点的时间（毫秒时间戳） */
  snoozeUntil?: number;
}

let admin: Client;
let domainId: number;
let mailboxId: number;

/** 直接往数据库里塞邮件（不走收信流程），收信时间自己定 */
const seed = (rows: Seed[]) => {
  const insert = env.DB.prepare(
    "INSERT INTO messages (address_id, to_addr, from_addr, from_name, subject, text_body, attachments, raw_size, received_at, deleted_at, is_read, is_starred, archived_at, snoozed_until) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
  );
  return env.DB.batch(
    rows.map((row) =>
      insert.bind(
        row.addressId ?? mailboxId,
        row.to ?? "hello@example.com",
        row.from ?? "a@remote.test",
        row.fromName ?? "",
        row.subject,
        row.text ?? "",
        row.attachments ?? "[]",
        row.size ?? 100,
        BASE + row.at,
        row.trash ? BASE + row.at : null,
        row.read ? 1 : 0,
        row.star ? 1 : 0,
        row.archived ? BASE + row.at : null,
        row.snoozeUntil ?? null,
      ),
    ),
  );
};

const search = (
  q: string,
  { before, limit = 50, segment }: { before?: string | null; limit?: number; segment: number },
) => searchMessages(getDb(env), { q, before: before ?? undefined, limit }, segment);

/** 按条件搜（不一定带搜索词） */
const find = (params: Partial<SearchParams>, segment = 10) =>
  searchMessages(getDb(env), { limit: 50, ...params }, segment);

const subjects = (page: { items: { subject: string }[] }) => page.items.map((item) => item.subject);

const setSegment = (searchSegment: number) => admin.send("PATCH", "/settings", { searchSegment });

beforeEach(async () => {
  await clearData();
  admin = await adminClient();
  ({ domainId, mailboxId } = await seedMailbox(admin));
});

describe("全局搜索：一次只查一段", () => {
  it("这一段里没凑够一页，就从这一段的最后一封之后接着搜，直到查完", async () => {
    await seed(
      Array.from({ length: 12 }, (_, i) => ({
        at: i + 1,
        subject: i + 1 === 3 || i + 1 === 11 ? `needle ${i + 1}` : `mail ${i + 1}`,
      })),
    );
    // 每段查 5 封：最近 5 封里只有 11 号对得上，但后面还有 7 封没查，所以不能说"没了"
    const first = await search("needle", { segment: 5 });
    expect(subjects(first)).toEqual(["needle 11"]);
    expect(first.nextBefore).not.toBeNull();

    const second = await search("needle", { before: first.nextBefore, segment: 5 });
    expect(subjects(second)).toEqual(["needle 3"]);
    expect(second.nextBefore).not.toBeNull();

    // 最后只剩 2 封，没有对得上的，也没有更早的了
    const third = await search("needle", { before: second.nextBefore, segment: 5 });
    expect(third).toEqual({ items: [], nextBefore: null });
  });

  it("恰好查完时不会多出一次空查", async () => {
    await seed(Array.from({ length: 10 }, (_, i) => ({ at: i + 1, subject: `mail ${i + 1}` })));
    const first = await search("needle", { segment: 5 });
    expect(first).toEqual({ items: [], nextBefore: expect.any(String) });
    expect(await search("needle", { before: first.nextBefore, segment: 5 })).toEqual({ items: [], nextBefore: null });
  });

  it("凑够一页就停，下一页从这一页的最后一封之后接着", async () => {
    await seed(Array.from({ length: 8 }, (_, i) => ({ at: i + 1, subject: `needle ${i + 1}` })));
    const first = await search("needle", { limit: 3, segment: 5 });
    expect(subjects(first)).toEqual(["needle 8", "needle 7", "needle 6"]);
    const second = await search("needle", { limit: 3, before: first.nextBefore, segment: 5 });
    expect(subjects(second)).toEqual(["needle 5", "needle 4", "needle 3"]);
    const third = await search("needle", { limit: 3, before: second.nextBefore, segment: 5 });
    expect(subjects(third)).toEqual(["needle 2", "needle 1"]);
    expect(third.nextBefore).toBeNull();
  });

  it("回收站里的信不搜，也不占这一段的名额", async () => {
    await seed([
      { at: 1, subject: "needle 1" },
      { at: 2, subject: "mail 2" },
      { at: 3, subject: "mail 3" },
      { at: 4, subject: "needle 4", trash: true },
      { at: 5, subject: "needle 5", trash: true },
    ]);
    // 回收站的 2 封不算：这一段查的是 3、2、1 三封，一次就查完了
    const page = await search("needle", { segment: 3 });
    expect(page).toMatchObject({ nextBefore: null });
    expect(subjects(page)).toEqual(["needle 1"]);
  });
});

describe("全局搜索：搜什么、回什么", () => {
  it("不分邮箱、分类，已认领的、未认领的都搜", async () => {
    const category = (
      await (await admin.send("POST", "/categories", { name: "工作" })).json<{ category: { id: number } }>()
    ).category;
    const work = await admin.send("POST", "/mailboxes", { localPart: "work", domainId, categoryId: category.id });
    const workId = (await work.json<{ mailbox: { id: number } }>()).mailbox.id;
    const unclaimed = await env.DB.prepare(
      "INSERT INTO addresses (address, domain_id, kind, memo, created_at) VALUES ('sales@example.com', ?, 'unclaimed', '', ?) RETURNING id",
    )
      .bind(domainId, Date.now())
      .first<{ id: number }>();
    await seed([
      { at: 1, subject: "needle inbox" },
      { at: 2, subject: "needle work", addressId: workId },
      { at: 3, subject: "needle sales", addressId: unclaimed?.id ?? 0 },
    ]);
    const page = await search("needle", { segment: 10 });
    expect(page.items.map((item) => [item.subject, item.addressKind])).toEqual([
      ["needle sales", "unclaimed"],
      ["needle work", "mailbox"],
      ["needle inbox", "mailbox"],
    ]);
  });

  it("主题、发件人、收件地址、正文开头里有搜索词都算，不分英文大小写；正文太靠后的不算", async () => {
    await seed([
      { at: 1, subject: "Hello NEEDLE" },
      { at: 2, subject: "b", fromName: "Needle Team" },
      { at: 3, subject: "c", to: "needle@example.com" },
      { at: 4, subject: "d", text: "see the needle here" },
      { at: 5, subject: "e", text: `${"x".repeat(20_000)}needle` },
      { at: 6, subject: "f" },
    ]);
    const page = await search("NeEdLe", { segment: 10 });
    expect(subjects(page)).toEqual(["d", "c", "b", "Hello NEEDLE"]);
  });

  it("列表里该有的都在：时间是毫秒数，附件、未读也对", async () => {
    await seed([
      {
        at: 7,
        subject: "needle",
        attachments: '[{"filename":"a.pdf","mimeType":"application/pdf","size":10,"inline":false}]',
      },
    ]);
    const [item] = (await search("needle", { segment: 10 })).items;
    expect(item).toMatchObject({
      subject: "needle",
      receivedAt: BASE + 7,
      isRead: false,
      isStarred: false,
      attachment: "a.pdf",
      attachmentCount: 1,
      inTrash: false,
    });
  });
});

describe("全局搜索：几个词分开找", () => {
  it("几个词都要有（在不同的地方也行，不用挨着、不分先后），少一个就不算", async () => {
    await seed([
      { at: 1, subject: "GitHub 通知", text: "您的发票已开具" },
      { at: 2, subject: "github only", text: "没有别的" },
      { at: 3, subject: "发票", from: "billing@github.test" },
      { at: 4, subject: "x", text: "发票在前 ... github 在后" },
    ]);
    expect(subjects(await search("github 发票", { segment: 10 }))).toEqual(["x", "发票", "GitHub 通知"]);
    expect(subjects(await search("发票 GITHUB", { segment: 10 }))).toEqual(["x", "发票", "GitHub 通知"]);
    // 空白不止一个，全角空格也算
    expect(subjects(await search("  github　　发票 ", { segment: 10 }))).toHaveLength(3);
  });

  it("中文引号要配对：“ 只被 ” 关，引号里的另一种引号是普通字符", async () => {
    await seed([
      { at: 1, subject: 'say "hi" now' },
      { at: 2, subject: "say hi now" },
    ]);
    expect(subjects(await search('“say "hi" now”', { segment: 10 }))).toEqual(['say "hi" now']);
    expect(subjects(await search('"say “hi” now"', { segment: 10 }))).toEqual([]);
  });

  it("加引号按整句找，中文引号也算；引号和别的词可以一起用", async () => {
    await seed([
      { at: 1, subject: "monthly bill" },
      { at: 2, subject: "bill for monthly" },
      { at: 3, subject: "monthly bill", from: "x@pay.test" },
    ]);
    expect(subjects(await search("monthly bill", { segment: 10 }))).toHaveLength(3);
    expect(subjects(await search('"monthly bill"', { segment: 10 }))).toEqual(["monthly bill", "monthly bill"]);
    expect(subjects(await search("“monthly bill” pay.test", { segment: 10 }))).toEqual(["monthly bill"]);
    // 没写结束引号：到末尾都算一句
    expect(subjects(await search('"monthly bill', { segment: 10 }))).toHaveLength(2);
  });

  it("最多认 8 个词：多出的不算（前 8 个都要有）；带上其余条件、翻页也不超参数上限", async () => {
    const words = Array.from({ length: 12 }, (_, i) => `w${i}`);
    const file = '[{"filename":"a.pdf","mimeType":"application/pdf","size":10,"inline":false}]';
    await seed([
      { at: 1, subject: words.slice(0, 8).join(" "), attachments: file, star: true },
      { at: 2, subject: words.slice(0, 7).join(" "), attachments: file, star: true },
    ]);
    expect(subjects(await search(words.join(" "), { segment: 10 }))).toEqual([words.slice(0, 8).join(" ")]);
    // 一百个字最多拆出五十个词，也不能让语句超出 D1 一条 100 个参数的限制
    const many = Array.from({ length: 50 }, (_, i) => `w${i % 10}`)
      .join(" ")
      .slice(0, 100);
    expect(subjects(await search(many, { segment: 10 }))).toEqual([words.slice(0, 8).join(" ")]);
    // 所有条件都带上、又在分类里搜（最费参数的写法），照样能查
    const page = await find({
      q: words.slice(0, 8).join(" "),
      from: "a@",
      to: "hello@",
      subject: "w0",
      since: BASE,
      until: BASE + 100,
      largerThan: 1,
      smallerThan: 1000,
      attachment: "1",
      unread: "1",
      starred: "1",
      place: `category:${INBOX_CATEGORY_ID}`,
      before: `${BASE + 100}_9999`,
    });
    expect(subjects(page)).toEqual([words.slice(0, 8).join(" ")]);
  });

  it("直接数参数：喂 50 个词，字词条件最多 48 个参数（8 个词，每个词 6 个）", () => {
    // 本地模拟的 D1 不一定拦得住 100 个参数的上限，所以直接数生成的语句
    const params = (q: string) => getDb(env).select().from(messages).where(textMatchAll(q)).toSQL().params.length;
    expect(params(Array.from({ length: 50 }, (_, i) => `w${i}`).join(" "))).toBe(8 * 6);
    expect(params("a b c")).toBe(3 * 6);
    expect(params('""')).toBe(0);
  });

  it("只有引号、没有词：不加字词条件", async () => {
    await seed([{ at: 1, subject: "a" }]);
    expect(subjects(await search('""', { segment: 10 }))).toEqual(["a"]);
  });

  it("接口：多个词用网址参数传进来", async () => {
    await seed([
      { at: 1, subject: "alpha beta" },
      { at: 2, subject: "alpha" },
    ]);
    const res = await admin.get(`/search?q=${encodeURIComponent("beta alpha")}`);
    expect(subjects(await res.json())).toEqual(["alpha beta"]);
  });
});

describe("全局搜索：按条件找", () => {
  it("发件人、收件地址、主题各查各的，条件之间是「并且」；不带搜索词也行", async () => {
    await seed([
      { at: 1, subject: "invoice march", from: "billing@shop.test", fromName: "Shop", to: "hello@example.com" },
      { at: 2, subject: "invoice april", from: "billing@shop.test", fromName: "Shop", to: "work@example.com" },
      { at: 3, subject: "hello", from: "bob@friend.test", fromName: "Bob", to: "hello@example.com" },
    ]);
    expect(subjects(await find({ from: "SHOP" }))).toEqual(["invoice april", "invoice march"]);
    expect(subjects(await find({ from: "friend.test" }))).toEqual(["hello"]);
    expect(subjects(await find({ to: "work@" }))).toEqual(["invoice april"]);
    expect(subjects(await find({ subject: "Invoice" }))).toEqual(["invoice april", "invoice march"]);
    expect(subjects(await find({ subject: "invoice", to: "hello@" }))).toEqual(["invoice march"]);
    expect(subjects(await find({ q: "bob", subject: "invoice" }))).toEqual([]);
    // 一个条件都没给，就是所有没进回收站的邮件
    expect(subjects(await find({}))).toHaveLength(3);
  });

  it("日期：开始的时刻算在内，结束的时刻不算；只给一头也行", async () => {
    await seed(["a", "b", "c", "d"].map((subject, i) => ({ at: i + 1, subject })));
    expect(subjects(await find({ since: BASE + 2, until: BASE + 4 }))).toEqual(["c", "b"]);
    expect(subjects(await find({ since: BASE + 3 }))).toEqual(["d", "c"]);
    expect(subjects(await find({ until: BASE + 2 }))).toEqual(["a"]);
  });

  it("大小：大于、小于都不含刚好相等的", async () => {
    await seed([
      { at: 1, subject: "small", size: 10 },
      { at: 2, subject: "mid", size: 1000 },
      { at: 3, subject: "big", size: 5000 },
    ]);
    expect(subjects(await find({ largerThan: 1000 }))).toEqual(["big"]);
    expect(subjects(await find({ smallerThan: 1000 }))).toEqual(["small"]);
    expect(subjects(await find({ largerThan: 10, smallerThan: 5000 }))).toEqual(["mid"]);
  });

  it("有附件：只算真附件，正文里内嵌的图片不算", async () => {
    const file = '{"filename":"a.pdf","mimeType":"application/pdf","size":10,"inline":false}';
    const image = '{"filename":"logo.png","mimeType":"image/png","size":10,"inline":true}';
    await seed([
      { at: 1, subject: "none" },
      { at: 2, subject: "file", attachments: `[${file}]` },
      { at: 3, subject: "image only", attachments: `[${image}]` },
      { at: 4, subject: "both", attachments: `[${image},${file}]` },
    ]);
    expect(subjects(await find({ attachment: "1" }))).toEqual(["both", "file"]);
  });

  it("只看未读、只看星标", async () => {
    await seed([
      { at: 1, subject: "read", read: true },
      { at: 2, subject: "unread" },
      { at: 3, subject: "starred", read: true, star: true },
    ]);
    expect(subjects(await find({ unread: "1" }))).toEqual(["unread"]);
    expect(subjects(await find({ starred: "1" }))).toEqual(["starred"]);
    expect(subjects(await find({ unread: "1", starred: "1" }))).toEqual([]);
  });
});

describe("全局搜索：在哪", () => {
  let workCategory = 0;

  beforeEach(async () => {
    workCategory = (
      await (await admin.send("POST", "/categories", { name: "工作" })).json<{ category: { id: number } }>()
    ).category.id;
    const work = await admin.send("POST", "/mailboxes", { localPart: "work", domainId, categoryId: workCategory });
    const workId = (await work.json<{ mailbox: { id: number } }>()).mailbox.id;
    const stray = await env.DB.prepare(
      "INSERT INTO addresses (address, domain_id, kind, memo, created_at) VALUES ('sales@example.com', ?, 'unclaimed', '', ?) RETURNING id",
    )
      .bind(domainId, Date.now())
      .first<{ id: number }>();
    const later = Date.now() + 3_600_000;
    await seed([
      { at: 1, subject: "inbox" },
      { at: 2, subject: "inbox archived", archived: true },
      { at: 3, subject: "inbox snoozed", snoozeUntil: later },
      { at: 4, subject: "inbox archived snoozed", archived: true, snoozeUntil: later },
      { at: 5, subject: "work", addressId: workId },
      { at: 6, subject: "work archived", addressId: workId, archived: true },
      { at: 7, subject: "stray", addressId: stray?.id ?? 0 },
      { at: 8, subject: "trashed", trash: true },
    ]);
  });

  /** 往 mailboxId 这个邮箱里一次塞 count 封比别的邮件都新的邮件，正文是 SQL 表达式 body（i 是第几封） */
  const seedFillers = (count: number, body: string) =>
    env.DB.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?2)
       INSERT INTO messages (address_id, to_addr, from_addr, subject, text_body, raw_size, received_at)
       SELECT ?1, 'hello@example.com', 'a@remote.test', 'filler ' || i, ${body}, 100, ?3 + i FROM n`,
    )
      .bind(mailboxId, count, BASE + 100)
      .run();

  it("不选就都搜：已归档的、提醒中的、未认领的都在，只有回收站里的不搜", async () => {
    expect(subjects(await find({}))).toEqual([
      "stray",
      "work archived",
      "work",
      "inbox archived snoozed",
      "inbox snoozed",
      "inbox archived",
      "inbox",
    ]);
  });

  it("已归档不含提醒中的；提醒中的包括还没到点的；未认领单独一类", async () => {
    expect(subjects(await find({ place: "archived" }))).toEqual(["work archived", "inbox archived"]);
    expect(subjects(await find({ place: "snoozed" }))).toEqual(["inbox archived snoozed", "inbox snoozed"]);
    expect(subjects(await find({ place: "unclaimed" }))).toEqual(["stray"]);
  });

  it("某个分类：和列表一样，不含归档的和提醒中的", async () => {
    expect(subjects(await find({ place: `category:${workCategory}` }))).toEqual(["work"]);
    expect(subjects(await find({ place: `category:${INBOX_CATEGORY_ID}` }))).toEqual(["inbox"]);
  });

  it("「在哪」能和别的条件一起用，分段时只数这个位置里的邮件", async () => {
    await seed(
      Array.from({ length: 6 }, (_, i) => ({
        at: 20 + i,
        subject: i === 0 ? "old needle" : `filler ${i}`,
        archived: true,
      })),
    );
    // 已归档一共 8 封，一段查 5 封：最近 5 封里没有，但后面还有，所以不能说"没有"
    const first = await find({ place: "archived", q: "needle" }, 5);
    expect(first.items).toEqual([]);
    expect(first.nextBefore).not.toBeNull();
    const second = await find({ place: "archived", q: "needle", before: first.nextBefore ?? undefined }, 5);
    expect(subjects(second)).toEqual(["old needle"]);
    expect(second.nextBefore).toBeNull();
  });

  it("分类、未认领里的邮件少、别处的邮件多：不读整张邮件表，搜到的和以前一样", async () => {
    // 比"在哪"里的邮件都新的一大批收件箱邮件：先试的那一小段里一封都没有，也比"小范围"的上限多
    await seedFillers(PROBE_ROWS + SMALL_SCOPE_MAX, "'body ' || i");
    const spy = spyDb();
    const db = getDb(envWith({ DB: spy.DB }));
    const cases: [Partial<SearchParams>, string[]][] = [
      [{ place: `category:${workCategory}` }, ["work"]],
      [{ place: `category:${workCategory}`, q: "work" }, ["work"]],
      [{ place: "unclaimed" }, ["stray"]],
      [{ place: "unclaimed", q: "nothing" }, []],
    ];
    for (const segment of [10, SEGMENT]) {
      for (const [params, expected] of cases) {
        const label = `${segment} ${JSON.stringify(params)}`;
        spy.calls.length = 0;
        const page = await searchMessages(db, { limit: 50, ...params }, segment);
        expect(subjects(page), label).toEqual(expected);
        expect(page.nextBefore, label).toBeNull();
        // 先试一小段、查这个位置里有哪些邮件（只读这个位置里的），再按编号取
        const plans = await readPlans(spy.calls);
        expect(plans[1], label).toContain("messages_address_idx");
        for (const plan of plans.slice(1)) expect(plan, label).not.toContain("messages_time_idx");
        for (const plan of plans.slice(2)) expect(plan, label).toContain("INTEGER PRIMARY KEY");
      }
    }
  });

  it("这个位置里的邮件其实不少：先试的、数的都不够，回到原来的查法，搜到的照旧", async () => {
    // 收件箱里有比"小范围"的上限还多的邮件，只有最老的三封里有搜索词
    await seedFillers(SMALL_SCOPE_MAX + 100, "CASE WHEN i <= 3 THEN 'needle' ELSE '' END");
    const spy = spyDb();
    const db = getDb(envWith({ DB: spy.DB }));
    const page = await searchMessages(db, { limit: 50, place: `category:${INBOX_CATEGORY_ID}`, q: "needle" }, SEGMENT);
    expect(subjects(page)).toEqual(["filler 3", "filler 2", "filler 1"]);
    expect(page.nextBefore).toBeNull();
    // 先试一小段、数这个位置里有多少封（多了），然后照原来的查法：查一段，再看后面还有没有
    expect(await readPlans(spy.calls)).toHaveLength(4);
  });

  it("搜之前先把到点的提醒放回去：不再算提醒中，回到原来的分类，变成未读", async () => {
    await seed([{ at: 30, subject: "due", archived: true, read: true, snoozeUntil: Date.now() - 1000 }]);
    type Body = { items: { subject: string; archived: boolean; snoozedUntil: number | null; isRead: boolean }[] };
    const get = async (query: string) => (await admin.get(`/search?${query}`)).json<Body>();
    expect((await get("place=snoozed")).items.map((item) => item.subject)).toEqual([
      "inbox archived snoozed",
      "inbox snoozed",
    ]);
    const [due] = (await get("q=due")).items;
    expect(due).toMatchObject({ subject: "due", archived: false, snoozedUntil: null, isRead: false });
  });
});

describe("全局搜索接口", () => {
  it("条件不合规一律 400；只带条件、不带搜索词也行", async () => {
    const bad = [
      "place=nowhere",
      "place=category:0",
      "since=abc",
      "since=-1",
      "since=8640000000000001",
      "largerThan=8640000000000001",
      "largerThan=1.5",
      "unread=0",
      "attachment=true",
      "from=%20",
      `subject=${"a".repeat(101)}`,
    ];
    for (const query of bad) expect((await admin.get(`/search?${query}`)).status, query).toBe(400);
    expect((await admin.get("/search?unread=1&from=a")).status).toBe(200);
    expect((await admin.get("/search")).status).toBe(200);
    // 上限本身可以
    expect((await admin.get("/search?largerThan=8640000000000000&until=8640000000000000")).status).toBe(200);
  });

  it("条件通过网址参数传进来", async () => {
    await seed([
      { at: 1, subject: "small", size: 10 },
      { at: 2, subject: "big", size: 5000, star: true },
    ]);
    const get = async (query: string) => subjects(await (await admin.get(`/search?${query}`)).json());
    expect(await get("largerThan=1000&starred=1")).toEqual(["big"]);
    expect(await get(`since=${BASE + 2}`)).toEqual(["big"]);
    expect(await get(`until=${BASE + 2}&smallerThan=100`)).toEqual(["small"]);
  });

  it("要登录；搜索词不能为空，翻页位置和条数要合规", async () => {
    expect((await client().get("/search?q=needle")).status).toBe(401);
    expect((await admin.get("/search?q=")).status).toBe(400);
    expect((await admin.get("/search?q=%20%20")).status).toBe(400);
    expect((await admin.get(`/search?q=${"a".repeat(101)}`)).status).toBe(400);
    expect((await admin.get("/search?q=a&before=oops")).status).toBe(400);
    expect((await admin.get("/search?q=a&limit=0")).status).toBe(400);
    expect((await admin.get("/search?q=a&limit=51")).status).toBe(400);
    expect(await errorOf(await admin.get("/search?q="))).toBe("invalid_input");
  });

  it("搜到的按时间从新到旧回，limit 限制条数", async () => {
    await seed(Array.from({ length: 4 }, (_, i) => ({ at: i + 1, subject: `needle ${i + 1}` })));
    const res = await admin.get("/search?q=NEEDLE&limit=2");
    expect(res.status).toBe(200);
    const page = await res.json<{ items: { subject: string }[]; nextBefore: string | null }>();
    expect(subjects(page)).toEqual(["needle 4", "needle 3"]);
    const next = await admin.get(`/search?q=needle&limit=2&before=${page.nextBefore}`);
    expect(subjects(await next.json())).toEqual(["needle 2", "needle 1"]);
  });
});

describe("全局搜索读多少行", () => {
  // 免费版数据库一天只能读 500 万行，读多少行是按"扫了几封邮件"算的：邮件再多，一次搜索也只能读一段
  it("没搜到也只读一段；凑够一页就提前停；数后面还有没有只读到这一段的下一封", async () => {
    await env.DB.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?2)
       INSERT INTO messages (address_id, to_addr, from_addr, subject, text_body, raw_size, received_at)
       SELECT ?1, 'hello@example.com', 'a@remote.test', 'mail ' || i, 'body ' || i, 100, ?3 + i FROM n`,
    )
      .bind(mailboxId, SEGMENT + 500, BASE)
      .run();

    const db = getDb(env);
    const rowsRead = async (query: { toSQL(): { sql: string; params: unknown[] } }) => {
      const { sql, params } = query.toSQL();
      const { meta } = await env.DB.prepare(sql)
        .bind(...params)
        .all();
      return meta.rows_read;
    };

    const live = isNull(messages.deletedAt);

    // 一共 2500 封，搜不到的词也只读最近 2000 封
    const none = await rowsRead(segmentQuery(db, live, textMatch("no-such-word"), 51, SEGMENT));
    expect(none).toBeGreaterThanOrEqual(SEGMENT);
    expect(none).toBeLessThan(SEGMENT + 50);

    // 接着往前搜（带翻页位置）也一样，只读后面剩下的 500 封
    const before = `${BASE + 500}_999999`;
    const rest = await rowsRead(
      segmentQuery(db, and(live, beforeCursor(before)), textMatch("no-such-word"), 51, SEGMENT),
    );
    expect(rest).toBeGreaterThanOrEqual(500);
    expect(rest).toBeLessThan(550);

    // 每封都对得上：凑够一页（51 封）就停，不用把一段读完
    expect(await rowsRead(segmentQuery(db, live, textMatch("mail"), 51, SEGMENT))).toBeLessThan(300);

    // 数这一段后面还有没有：只读到这一段的最后一封和它后面一封
    expect(await rowsRead(edgeQuery(db, live, SEGMENT))).toBeLessThanOrEqual(SEGMENT + 2);

    // 带了日期范围：顺着索引直接跳到那段时间，不从最新的邮件一封封往回翻
    const since = and(live, gte(messages.receivedAt, new Date(BASE + 2400)));
    expect(await rowsRead(segmentQuery(db, since, textMatch("no-such-word"), 51, SEGMENT))).toBeLessThan(200);
    const between = and(since, lt(messages.receivedAt, new Date(BASE + 2450)));
    expect(await rowsRead(segmentQuery(db, between, textMatch("no-such-word"), 51, SEGMENT))).toBeLessThan(100);
  });
});

describe("一次往前查多少封：设置里可调", () => {
  const readSegment = async () =>
    (await (await admin.get("/settings")).json<{ searchSegment: number }>()).searchSegment;

  it("没改过是默认值，能改；超出范围、不是整数的不收", async () => {
    expect(await readSegment()).toBe(SEGMENT);
    expect((await setSegment(300)).status).toBe(200);
    expect(await readSegment()).toBe(300);
    for (const bad of [SEARCH_SEGMENT.min - 1, SEARCH_SEGMENT.max + 1, 150.5]) {
      expect(await errorOf(await setSegment(bad))).toBe("invalid_input");
    }
    expect(await readSegment()).toBe(300);
  });

  it("搜索按设置的数往前查：改小了够不着最老的那封，改大了就够着了", async () => {
    // 150 封，只有最老的一封对得上
    await seed(Array.from({ length: 150 }, (_, i) => ({ at: i + 1, subject: i === 0 ? "needle" : `mail ${i}` })));
    const run = async () =>
      (await admin.get("/search?q=needle")).json<{ items: { subject: string }[]; nextBefore: string | null }>();

    expect(await run()).toMatchObject({ items: [{ subject: "needle" }], nextBefore: null });

    await setSegment(SEARCH_SEGMENT.min); // 只查最近 100 封：最老的那封在外面，后面还有，所以不能说"没有"
    const short = await run();
    expect(short.items).toEqual([]);
    expect(short.nextBefore).not.toBeNull();

    await setSegment(200);
    expect(await run()).toMatchObject({ items: [{ subject: "needle" }], nextBefore: null });
  });
});

describe("列表头的搜索也是几个词分开找", () => {
  const list = async (query: string) =>
    subjects(await (await admin.get(`/messages?scope=category:${INBOX_CATEGORY_ID}&${query}`)).json());

  it("分类列表、已归档页、稍后提醒页：几个词都要有，加引号按整句", async () => {
    const later = Date.now() + 3_600_000;
    await seed([
      { at: 1, subject: "github 发票" },
      { at: 2, subject: "发票 only" },
      { at: 3, subject: "x", text: "github ... 发票" },
      { at: 4, subject: "github 发票 archived", archived: true },
      { at: 5, subject: "发票 snoozed github", snoozeUntil: later },
    ]);
    const q = encodeURIComponent("github 发票");
    expect(await list(`q=${q}`)).toEqual(["x", "github 发票"]);
    expect(await list(`q=${encodeURIComponent('"github 发票"')}`)).toEqual(["github 发票"]);
    expect(subjects(await (await admin.get(`/messages?scope=archived&q=${q}`)).json())).toEqual([
      "github 发票 archived",
    ]);
    expect(subjects(await (await admin.get(`/messages?scope=snoozed&q=${q}`)).json())).toEqual(["发票 snoozed github"]);
  });
});

describe("列表头的搜索也一段一段查", () => {
  type Page = { items: { subject: string }[]; nextBefore: string | null };
  const list = async (query: string) => (await admin.get(`/messages?${query}`)).json<Page>();
  /** 150 封，只有最老的一封对得上；一段只查最近 100 封，所以第一次搜不到 */
  const seedOldNeedle = (extra: Partial<Seed> | ((i: number) => Partial<Seed>) = {}) =>
    seed(
      Array.from({ length: 150 }, (_, i) => ({
        at: i + 1,
        subject: i === 0 ? "needle" : `mail ${i}`,
        ...(typeof extra === "function" ? extra(i) : extra),
      })),
    );

  it("分类列表：这一段里没有就回空页和继续往前搜的位置，接着搜才找到更早的", async () => {
    await seedOldNeedle();
    await setSegment(SEARCH_SEGMENT.min);
    const first = await list(`scope=category:${INBOX_CATEGORY_ID}&q=needle`);
    expect(first.items).toEqual([]);
    expect(first.nextBefore).not.toBeNull();
    const second = await list(`scope=category:${INBOX_CATEGORY_ID}&q=needle&before=${first.nextBefore}`);
    expect(second).toMatchObject({ items: [{ subject: "needle" }], nextBefore: null });
  });

  it("已归档页一样分段", async () => {
    await seedOldNeedle({ archived: true });
    await setSegment(SEARCH_SEGMENT.min);
    const first = await list("scope=archived&q=needle");
    expect(first.items).toEqual([]);
    expect(first.nextBefore).not.toBeNull();
    expect(subjects(await list(`scope=archived&q=needle&before=${first.nextBefore}`))).toEqual(["needle"]);
  });

  it("星标页一样分段：强制走星标索引后，一段的边界照样算得对", async () => {
    await seedOldNeedle({ star: true });
    await setSegment(SEARCH_SEGMENT.min);
    const first = await list("scope=starred&q=needle");
    expect(first.items).toEqual([]);
    expect(first.nextBefore).not.toBeNull();
    expect(subjects(await list(`scope=starred&q=needle&before=${first.nextBefore}`))).toEqual(["needle"]);
  });

  it("稍后提醒页不分段，一次搜全", async () => {
    const later = Date.now() + 3_600_000;
    await seedOldNeedle((i) => ({ snoozeUntil: later + i }));
    await setSegment(SEARCH_SEGMENT.min);
    expect(await list("scope=snoozed&q=needle")).toMatchObject({ items: [{ subject: "needle" }], nextBefore: null });
  });
});
