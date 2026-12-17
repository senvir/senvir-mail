import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { SEARCH_SEGMENT } from "../shared/rules";
import { getDb } from "./db";
import { edgeQuery, searchMessages, segmentQuery } from "./routes/search";
import { adminClient, type Client, clearData, client, errorOf, seedMailbox } from "./test/helpers";

const BASE = 1_800_000_000_000;
/** 没改设置时一次往前查多少封 */
const SEGMENT = SEARCH_SEGMENT.fallback;

interface Seed {
  subject: string;
  /** 收信时间是 BASE + at，数字越大收得越晚 */
  at: number;
  text?: string;
  fromName?: string;
  to?: string;
  trash?: boolean;
  attachments?: string;
  addressId?: number;
}

let admin: Client;
let domainId: number;
let mailboxId: number;

/** 直接往数据库里塞邮件（不走收信流程），收信时间自己定 */
const seed = (rows: Seed[]) => {
  const insert = env.DB.prepare(
    "INSERT INTO messages (address_id, to_addr, from_addr, from_name, subject, text_body, attachments, raw_size, received_at, deleted_at) VALUES (?, ?, 'a@remote.test', ?, ?, ?, ?, 100, ?, ?)",
  );
  return env.DB.batch(
    rows.map((row) =>
      insert.bind(
        row.addressId ?? mailboxId,
        row.to ?? "hello@example.com",
        row.fromName ?? "",
        row.subject,
        row.text ?? "",
        row.attachments ?? "[]",
        BASE + row.at,
        row.trash ? BASE + row.at : null,
      ),
    ),
  );
};

const search = (
  q: string,
  { before, limit = 50, segment }: { before?: string | null; limit?: number; segment: number },
) => searchMessages(getDb(env), { q, before: before ?? undefined, limit }, segment);

const subjects = (page: { items: { subject: string }[] }) => page.items.map((item) => item.subject);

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

describe("全局搜索接口", () => {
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

    // 一共 2500 封，搜不到的词也只读最近 2000 封
    const none = await rowsRead(segmentQuery(db, "no-such-word", undefined, 51, SEGMENT));
    expect(none).toBeGreaterThanOrEqual(SEGMENT);
    expect(none).toBeLessThan(SEGMENT + 50);

    // 接着往前搜（带翻页位置）也一样，只读后面剩下的 500 封
    const before = `${BASE + 500}_999999`;
    const rest = await rowsRead(segmentQuery(db, "no-such-word", before, 51, SEGMENT));
    expect(rest).toBeGreaterThanOrEqual(500);
    expect(rest).toBeLessThan(550);

    // 每封都对得上：凑够一页（51 封）就停，不用把一段读完
    expect(await rowsRead(segmentQuery(db, "mail", undefined, 51, SEGMENT))).toBeLessThan(300);

    // 数这一段后面还有没有：只读到这一段的最后一封和它后面一封
    expect(await rowsRead(edgeQuery(db, undefined, SEGMENT))).toBeLessThanOrEqual(SEGMENT + 2);
  });
});

describe("一次往前查多少封：设置里可调", () => {
  const setSegment = (searchSegment: number) => admin.send("PATCH", "/settings", { searchSegment });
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
