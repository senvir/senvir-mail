import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { INBOX_CATEGORY_ID } from "../shared/rules";
import { PROBE_ROWS, SMALL_SCOPE_MAX } from "./routes/messages";
import { adminClient, adminOn, type Client, clearData, envWith, readPlans, seedMailbox, spyDb } from "./test/helpers";

// 免费版数据库一天只能读 500 万行，读多少行是按"扫了几封邮件"算的。
// 分类页、邮箱页的列表：范围里的邮件少、别处的邮件多时，不能为了凑够一页把整张邮件表读一遍。
// 这里用查询计划证明各条查询走的索引，用结果证明和老办法的一样。

const BASE = 1_800_000_000_000;
/** hello 的邮件从第几秒起：比 work 的都新 */
const HELLO_FROM = 1000;
/** hello 比"小范围"的上限还多 */
const HELLO_COUNT = SMALL_SCOPE_MAX + 100;

/**
 * 往一个邮箱里塞 count 封邮件：收信时间一秒一封，从第 from + 1 秒起，越往后越新；
 * 最老的 unread 封没读，其余读过。主题是"名字 序号"，序号就是第几秒。
 */
const fill = (addressId: number, name: string, count: number, from: number, unread = 0) =>
  env.DB.prepare(
    `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?3)
     INSERT INTO messages (address_id, to_addr, from_addr, subject, text_body, raw_size, received_at, is_read)
     SELECT ?1, ?2 || '@example.com', 'a@remote.test', ?2 || ' ' || CAST(?4 + i AS INTEGER), '', 100, ?5 + ?4 + i, i > ?6 FROM n`,
  )
    .bind(addressId, name, count, from, BASE, unread)
    .run();

/** 从新到旧：主题"名字 序号"，序号从 from 数到 to */
const down = (name: string, from: number, to: number) =>
  Array.from({ length: from - to + 1 }, (_, i) => `${name} ${from - i}`);

/** 翻页位置：接着这封往前翻 */
const cursorAt = async (subject: string) => {
  const row = await env.DB.prepare("SELECT id, received_at FROM messages WHERE subject = ?")
    .bind(subject)
    .first<{ id: number; received_at: number }>();
  return `${row?.received_at}_${row?.id}`;
};

interface Page {
  items: { subject: string }[];
  nextBefore: string | null;
}

let helloId = 0;
let workId = 0;
let workCategory = 0;
let spy: ReturnType<typeof spyDb>;
let session: Client;

/** 请求一次列表：回页面的内容，和这次请求读邮件的每条查询的查询计划 */
const list = async (query: string) => {
  spy.calls.length = 0;
  const page = await (await session.get(`/messages?${query}`)).json<Page>();
  return { page, subjects: page.items.map((item) => item.subject), plans: await readPlans(spy.calls) };
};

beforeEach(async () => {
  await clearData();
  const admin = await adminClient();
  const { domainId, mailboxId } = await seedMailbox(admin);
  helloId = mailboxId;
  workCategory = (
    await (await admin.send("POST", "/categories", { name: "工作" })).json<{ category: { id: number } }>()
  ).category.id;
  const work = await admin.send("POST", "/mailboxes", { localPart: "work", domainId, categoryId: workCategory });
  workId = (await work.json<{ mailbox: { id: number } }>()).mailbox.id;
  // "工作"只有最老的 30 封（3 封没读）；收件箱的 hello 有一大批比它们都新的（最老的 3 封没读）
  await fill(workId, "work", 30, 0, 3);
  await fill(helloId, "hello", HELLO_COUNT, HELLO_FROM, 3);
  spy = spyDb();
  session = await adminOn(envWith({ DB: spy.DB }));
});

describe("分类页、邮箱页：星标筛选", () => {
  it("走星标索引：带不带搜索词、翻页位置都一样；归档的、回收站里的不出现", async () => {
    await env.DB.batch([
      env.DB.prepare(
        "UPDATE messages SET is_starred = 1 WHERE subject IN ('work 5', 'work 10', 'work 20', 'work 21', 'hello 1005', 'hello 1250')",
      ),
      env.DB.prepare("UPDATE messages SET archived_at = received_at WHERE subject = 'work 20'"),
      env.DB.prepare("UPDATE messages SET deleted_at = received_at WHERE subject = 'work 21'"),
    ]);
    const cases: [string, string[]][] = [
      [`scope=category:${workCategory}&filter=starred`, ["work 10", "work 5"]],
      [`scope=${workId}&filter=starred`, ["work 10", "work 5"]],
      [`scope=category:${workCategory}&filter=starred&q=work`, ["work 10", "work 5"]],
      [`scope=category:${workCategory}&filter=starred&q=nothing`, []],
      [`scope=category:${workCategory}&filter=starred&before=${await cursorAt("work 10")}`, ["work 5"]],
      [`scope=category:${INBOX_CATEGORY_ID}&filter=starred`, ["hello 1250", "hello 1005"]],
      [`scope=${helloId}&filter=starred&q=hello`, ["hello 1250", "hello 1005"]],
    ];
    for (const [query, expected] of cases) {
      const { subjects, plans } = await list(query);
      expect(subjects, query).toEqual(expected);
      expect(plans.length, query).toBeGreaterThan(0);
      for (const plan of plans) {
        expect(plan, query).toContain("messages_starred_idx");
        expect(plan, query).not.toContain("messages_time_idx");
      }
    }
  });
});

describe("分类页、邮箱页：范围里的邮件少，别处的邮件多", () => {
  it("先小范围试一下；试不出来就查范围里有哪些邮件，再按编号取，不读整张邮件表", async () => {
    const cases: [string, string[], string][] = [
      [`scope=category:${workCategory}`, down("work", 30, 1), "messages_address_idx"],
      [`scope=category:${workCategory}&filter=unread`, down("work", 3, 1), "messages_unread_active_idx"],
      [`scope=${helloId}&filter=unread`, down("hello", HELLO_FROM + 3, HELLO_FROM + 1), "messages_unread_active_idx"],
      [
        `scope=category:${workCategory}&before=${await cursorAt("work 15")}`,
        down("work", 14, 1),
        "messages_address_idx",
      ],
      [`scope=category:${workCategory}&q=work`, down("work", 30, 1), "messages_address_idx"],
    ];
    for (const [query, expected, index] of cases) {
      const { page, subjects, plans } = await list(query);
      expect(subjects, query).toEqual(expected);
      expect(page.nextBefore, query).toBeNull();
      // 试一小段、查范围里有哪些邮件，然后按编号取（带搜索词的，最后还多一条"数后面还有没有"）
      expect(plans.length, query).toBe(query.includes("q=") ? 4 : 3);
      expect(plans[1], query).toContain(index);
      for (const plan of plans.slice(1)) expect(plan, query).not.toContain("messages_time_idx");
      for (const plan of plans.slice(2)) {
        expect(plan, query).toContain("INTEGER PRIMARY KEY");
        expect(plan, query).not.toContain("SCAN messages");
      }
    }
  });

  it("范围里的也多：试的那一下就是答案，不再多查；翻到后面少了照样接得上", async () => {
    await fill(helloId, "fresh", 60, 2000, 60);
    const fresh = down("fresh", 2060, 2011);
    for (const query of [
      `scope=category:${INBOX_CATEGORY_ID}`,
      `scope=category:${INBOX_CATEGORY_ID}&filter=unread`,
      `scope=${helloId}&filter=unread`,
    ]) {
      const { page, subjects, plans } = await list(query);
      expect(subjects, query).toEqual(fresh);
      expect(page.nextBefore, query).toBe(await cursorAt("fresh 2011"));
      expect(plans.length, query).toBe(1);
    }

    // 往后翻：没读的只剩 10 封新的和 3 封老的，不够一页了，结果和老办法的一样
    const next = await list(`scope=${helloId}&filter=unread&before=${await cursorAt("fresh 2011")}`);
    expect(next.subjects).toEqual([...down("fresh", 2010, 2001), ...down("hello", HELLO_FROM + 3, HELLO_FROM + 1)]);
    expect(next.page.nextBefore).toBeNull();
  });

  it("范围其实不小：试一下、数一下都不够，就回到老办法，结果照旧", async () => {
    expect(HELLO_COUNT).toBeGreaterThan(SMALL_SCOPE_MAX);
    // 比 hello 都新的 work 邮件占满"先试"的那一段，收件箱在这一段里一封都没有
    await fill(workId, "fresh", PROBE_ROWS, 2000);
    const { page, subjects, plans } = await list(`scope=category:${INBOX_CATEGORY_ID}`);
    expect(subjects).toEqual(down("hello", HELLO_FROM + HELLO_COUNT, HELLO_FROM + HELLO_COUNT - 49));
    expect(page.nextBefore).toBe(await cursorAt(`hello ${HELLO_FROM + HELLO_COUNT - 49}`));
    expect(plans.length).toBe(3);
  });
});
