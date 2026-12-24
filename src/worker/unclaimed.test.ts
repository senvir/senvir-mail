import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { adminClient, adminOn, type Client, clearData, envWith, seedMailbox, spyDb } from "./test/helpers";

// 未认领页开着时每来一封新信都会重拉列表。免费版数据库按读了多少行算，
// 数封数要把一个地址的邮件读一遍，所以列表只给这一页的地址数，不给所有未认领地址都数；
// 头部"一共几封"的合计要把未认领的信全数一遍，单独拉，不放在列表里。

const BASE = 1_800_000_000_000;
/** 老地址：来信都比新地址的早，排不进第一页，但每个都有一大批信 */
const OLD_COUNT = 30;
const OLD_MAILS = 40;
const NEW_COUNT = 60;

/** 改之前的写法：给每个未认领地址都数封数，再排序取前 50 个。现在的结果要和它一模一样 */
const OLD_LIST = `SELECT id, address,
  (SELECT count(*) FROM messages m WHERE m.address_id = addresses.id AND m.deleted_at IS NULL) AS messages,
  (SELECT max(m.received_at) FROM messages m WHERE m.address_id = addresses.id AND m.deleted_at IS NULL) AS lastMailAt
  FROM addresses WHERE kind = 'unclaimed' AND instr(lower(address), ?) > 0
  ORDER BY lastMailAt DESC, id DESC LIMIT 50`;

interface Group {
  id: number;
  address: string;
  messages: number;
  lastMailAt: number | null;
}

let domainId = 0;
let spy: ReturnType<typeof spyDb>;
let session: Client;

/** 建一个未认领地址，塞 count 封信：最新的一封在第 newest 秒，往前一秒一封；最新的 trashed 封在回收站里 */
const unclaimed = async (name: string, count: number, newest: number, trashed = 0) => {
  const address = `${name}@example.com`;
  const row = await env.DB.prepare(
    "INSERT INTO addresses (address, domain_id, kind, created_at) VALUES (?, ?, 'unclaimed', ?) RETURNING id",
  )
    .bind(address, domainId, BASE)
    .first<{ id: number }>();
  await env.DB.prepare(
    `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?2)
     INSERT INTO messages (address_id, to_addr, from_addr, subject, raw_size, received_at, deleted_at)
     SELECT ?1, ?3, 'a@remote.test', 'hi', 100, ?4 + (?5 - i) * 1000, CASE WHEN i <= ?6 THEN ?4 END FROM n`,
  )
    .bind(row?.id, count, address, BASE, newest + 1, trashed)
    .run();
};

/** 接口给的列表（不看每个地址下面露出的那几封） */
const list = async (q: string) => {
  const body = await (await session.get(`/unclaimed${q ? `?q=${q}` : ""}`)).json<{ groups: Group[] }>();
  return body.groups.map(({ id, address, messages, lastMailAt }) => ({ id, address, messages, lastMailAt }));
};

const oldList = (q: string) => env.DB.prepare(OLD_LIST).bind(q).all<Group>();

beforeEach(async () => {
  await clearData();
  const admin = await adminClient();
  ({ domainId } = await seedMailbox(admin));
  for (let i = 1; i <= OLD_COUNT; i++) await unclaimed(`old${i}`, OLD_MAILS, 100 + i);
  // 新地址两两的最近来信时间一样（按编号排）；每 7 个有一个最新的那封在回收站里；最后一个的信全在回收站里
  for (let i = 1; i <= NEW_COUNT; i++) {
    await unclaimed(`new${i}`, 2, 1000 + Math.floor(i / 2) * 10, i === NEW_COUNT ? 2 : i % 7 === 0 ? 1 : 0);
  }
  spy = spyDb();
  session = await adminOn(envWith({ DB: spy.DB }));
});

describe("未认领列表", () => {
  it("内容和顺序跟改之前一样", async () => {
    for (const q of ["", "new", "old", "new1", "nobody"]) {
      expect(await list(q), q).toEqual((await oldList(q)).results);
    }
  });

  it("排不进这一页的老地址，它们的信一封也不读：封数只给这一页的地址数，合计也不在列表里数", async () => {
    spy.calls.length = 0;
    await list("");
    // 这次请求查过的每一条再跑一遍，把读的行数加起来
    let rowsRead = 0;
    for (const { sql, params } of spy.calls.filter(({ sql }) => /^select/i.test(sql))) {
      rowsRead += (
        await env.DB.prepare(sql)
          .bind(...params)
          .all()
      ).meta.rows_read;
    }
    expect(rowsRead).toBeLessThan(OLD_COUNT * OLD_MAILS);
    expect((await oldList("")).meta.rows_read).toBeGreaterThan(OLD_COUNT * OLD_MAILS);
  });

  it("合计：地址数跟着列表回，封数单独拉（回收站里的不算）", async () => {
    const body = await (await session.get("/unclaimed")).json<{ total: unknown }>();
    expect(body.total).toEqual({ addresses: OLD_COUNT + NEW_COUNT });
    const mails = await env.DB.prepare(
      "SELECT count(*) AS n FROM messages m JOIN addresses a ON a.id = m.address_id WHERE a.kind = 'unclaimed' AND m.deleted_at IS NULL",
    ).first<{ n: number }>();
    expect(await (await session.get("/unclaimed/totals")).json()).toEqual({ messages: mails?.n });
  });

  it("全局搜索按地址找：只有编号和地址，就是列表的前 3 个", async () => {
    for (const q of ["", "new", "old3", "nobody"]) {
      const res = await session.get(`/unclaimed/options${q ? `?q=${q}` : ""}`);
      expect(res.status, q).toBe(200);
      const top = (await list(q)).slice(0, 3).map(({ id, address }) => ({ id, address }));
      expect((await res.json<{ items: unknown[] }>()).items, q).toEqual(top);
    }
  });
});
