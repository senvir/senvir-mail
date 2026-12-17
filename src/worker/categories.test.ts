import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { handleEmail } from "./email";
import {
  addDomain,
  adminClient,
  type Client,
  clearData,
  errorOf,
  fakeEmail,
  rawMail,
  seedMailbox,
} from "./test/helpers";

interface Category {
  id: number;
  name: string;
  retentionDays: number | null;
  position: number;
  inbox: boolean;
  mailboxes: number;
}

const deliver = async (to: string, subject = "hi") => {
  const mail = fakeEmail(to, rawMail({ subject, text: "x" }));
  await handleEmail(mail.message, env, createExecutionContext());
  if (mail.rejectedWith()) throw new Error(`rejected: ${mail.rejectedWith()}`);
};

const categoriesOf = async (c: Client) =>
  (await (await c.get("/categories")).json<{ categories: Category[] }>()).categories;

let admin: Client;

beforeEach(async () => {
  await clearData();
  admin = await adminClient();
});

describe("分类", () => {
  it("自带收件箱：不能改名、不能删、不能挪；可以设保留天数", async () => {
    expect(await categoriesOf(admin)).toEqual([
      { id: 1, name: "收件箱", retentionDays: null, position: 0, inbox: true, mailboxes: 0 },
    ]);
    expect(await errorOf(await admin.send("PATCH", "/categories/1", { name: "别的" }))).toBe("inbox_fixed");
    expect(await errorOf(await admin.send("DELETE", "/categories/1"))).toBe("inbox_fixed");
    expect(await errorOf(await admin.send("POST", "/categories/1/move", { direction: "up" }))).toBe("inbox_fixed");

    const res = await admin.send("PATCH", "/categories/1", { retentionDays: 30 });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ category: { id: 1, retentionDays: 30, inbox: true } });
    expect((await admin.send("PATCH", "/categories/1", { retentionDays: null })).status).toBe(200);
    expect((await admin.send("PATCH", "/categories/1", { retentionDays: 0 })).status).toBe(400);
  });

  it("新建、改名、重名和保留名字；新分类按创建顺序排在收件箱后面", async () => {
    expect((await admin.send("POST", "/categories", { name: "   " })).status).toBe(400);
    expect(await errorOf(await admin.send("POST", "/categories", { name: "收件箱" }))).toBe("name_reserved");
    expect(await errorOf(await admin.send("POST", "/categories", { name: "Inbox" }))).toBe("name_reserved");

    const a = await admin.send("POST", "/categories", { name: "临时", retentionDays: 30 });
    expect(a.status).toBe(201);
    const { category } = await a.json<{ category: Category }>();
    expect(category).toMatchObject({ name: "临时", retentionDays: 30, inbox: false });
    expect(await errorOf(await admin.send("POST", "/categories", { name: "临时" }))).toBe("category_exists");
    expect((await admin.send("POST", "/categories", { name: "工作" })).status).toBe(201);

    const renamed = await admin.send("PATCH", `/categories/${category.id}`, { name: "注册" });
    expect(await renamed.json()).toMatchObject({ category: { name: "注册" } });
    expect(await errorOf(await admin.send("PATCH", `/categories/${category.id}`, { name: "工作" }))).toBe(
      "category_exists",
    );
    expect((await admin.send("PATCH", "/categories/999999", { name: "x" })).status).toBe(404);
    expect(await categoriesOf(admin).then((list) => list.map((item) => item.name))).toEqual(["收件箱", "注册", "工作"]);
  });

  it("上下调顺序：只和相邻的自建分类换，收件箱固定第一", async () => {
    await admin.send("POST", "/categories", { name: "A" });
    await admin.send("POST", "/categories", { name: "B" });
    const order = async () => (await categoriesOf(admin)).map((item) => item.name);
    const byName = Object.fromEntries((await categoriesOf(admin)).map((item) => [item.name, item.id]));

    expect((await admin.send("POST", `/categories/${byName.B}/move`, { direction: "up" })).status).toBe(200);
    expect(await order()).toEqual(["收件箱", "B", "A"]);
    await admin.send("POST", `/categories/${byName.B}/move`, { direction: "up" });
    expect(await order()).toEqual(["收件箱", "B", "A"]);
    await admin.send("POST", `/categories/${byName.A}/move`, { direction: "up" });
    expect(await order()).toEqual(["收件箱", "A", "B"]);
  });

  it("删分类：里面的邮箱退回收件箱，不删信、不删邮箱", async () => {
    const { domainId, mailboxId } = await seedMailbox(admin);
    const { category } = await (await admin.send("POST", "/categories", { name: "临时", retentionDays: 30 })).json<{
      category: Category;
    }>();
    expect((await admin.send("PATCH", `/mailboxes/${mailboxId}`, { categoryId: category.id })).status).toBe(200);
    expect(await categoriesOf(admin)).toMatchObject([
      { id: 1, mailboxes: 0 },
      { id: category.id, mailboxes: 1 },
    ]);

    const res = await admin.send("DELETE", `/categories/${category.id}`);
    expect(await res.json()).toEqual({ ok: true, moved: 1 });
    expect(await categoriesOf(admin)).toEqual([
      { id: 1, name: "收件箱", retentionDays: null, position: 0, inbox: true, mailboxes: 1 },
    ]);
    const boxes = await (await admin.get("/mailboxes")).json<{ mailboxes: { id: number; categoryId: number }[] }>();
    expect(boxes.mailboxes).toEqual([expect.objectContaining({ id: mailboxId, categoryId: 1 })]);
    expect((await admin.send("DELETE", `/categories/${category.id}`)).status).toBe(404);
    expect(domainId).toBeGreaterThan(0);
  });
});

describe("在分类里建邮箱", () => {
  it("不填前缀按地址样式生成；域名全部可选，默认用设的默认域名；不填分类放收件箱", async () => {
    const first = await addDomain(admin, "b.example");
    const second = await addDomain(admin, "a.example");
    // 默认取名字排第一的域名
    let res = await admin.send("POST", "/mailboxes", {});
    expect(res.status).toBe(201);
    expect((await res.json<{ mailbox: { address: string; categoryId: number } }>()).mailbox).toMatchObject({
      address: expect.stringMatching(/@a\.example$/),
      categoryId: 1,
    });

    // 设了默认域名和易记单词样式
    await admin.send("PATCH", "/settings", {
      newMailbox: { defaultDomainId: first, style: "words", wordFormat: "{word}-{word}-{num}{num}" },
    });
    res = await admin.send("POST", "/mailboxes", {});
    const { mailbox } = await res.json<{ mailbox: { address: string; categoryId: number } }>();
    expect(mailbox.address).toMatch(/^[a-z]+-[a-z]+-\d\d@b\.example$/);

    // 指定域名和分类；任何已添加的域名都能用（没有"可用域名"那一项了）
    const { category } = await (await admin.send("POST", "/categories", { name: "注册", retentionDays: 30 })).json<{
      category: Category;
    }>();
    res = await admin.send("POST", "/mailboxes", { localPart: "Signup-1", domainId: second, categoryId: category.id });
    expect(res.status).toBe(201);
    const signup = (await res.json<{ mailbox: { id: number; address: string; categoryId: number } }>()).mailbox;
    expect(signup).toMatchObject({ address: "signup-1@a.example", categoryId: category.id });

    // 保留词、占用过的、用过的都不行；分类不存在、没有域名都有错误码
    expect(await errorOf(await admin.send("POST", "/mailboxes", { localPart: "admin", domainId: second }))).toBe(
      "prefix_reserved",
    );
    expect(await errorOf(await admin.send("POST", "/mailboxes", { localPart: "signup-1", domainId: second }))).toBe(
      "address_taken",
    );
    expect(await errorOf(await admin.send("POST", "/mailboxes", { localPart: "x", categoryId: 999 }))).toBe(
      "category_not_found",
    );
    await admin.send("DELETE", `/mailboxes/${signup.id}`);
    expect(await errorOf(await admin.send("POST", "/mailboxes", { localPart: "signup-1", domainId: second }))).toBe(
      "address_used",
    );
  });

  it("没有域名时不能建；新建邮箱时默认域名指向的域名删了也能正常存别的设置", async () => {
    expect(await errorOf(await admin.send("POST", "/mailboxes", {}))).toBe("domain_not_found");
    const id = await addDomain(admin, "gone.example");
    await admin.send("PATCH", "/settings", { newMailbox: { defaultDomainId: id } });
    expect(await errorOf(await admin.send("PATCH", "/settings", { newMailbox: { defaultDomainId: 999999 } }))).toBe(
      "invalid_input",
    );
    await admin.send("DELETE", `/domains/${id}`);
    const saved = await admin.send("PATCH", "/settings", { newMailbox: { prefixLength: 10 } });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ newMailbox: { defaultDomainId: null, prefixLength: 10 } });
  });

  it("邮箱能单个和批量移到别的分类", async () => {
    const { mailboxId: a, domainId } = await seedMailbox(admin, "a");
    const b = (
      await (await admin.send("POST", "/mailboxes", { localPart: "b", domainId })).json<{ mailbox: { id: number } }>()
    ).mailbox.id;
    const { category } = await (await admin.send("POST", "/categories", { name: "工作" })).json<{
      category: Category;
    }>();

    await admin.send("PATCH", `/mailboxes/${a}`, { categoryId: category.id });
    expect((await admin.send("POST", "/mailboxes/batch", { ids: [b, a], categoryId: 1 })).status).toBe(200);
    const boxes = await (await admin.get("/mailboxes")).json<{ mailboxes: { id: number; categoryId: number }[] }>();
    expect(boxes.mailboxes.map((m) => [m.id, m.categoryId])).toEqual([
      [a, 1],
      [b, 1],
    ]);
    expect(await errorOf(await admin.send("PATCH", `/mailboxes/${a}`, { categoryId: 999 }))).toBe("category_not_found");
    expect(await errorOf(await admin.send("POST", "/mailboxes/batch", { ids: [a], categoryId: 999 }))).toBe(
      "category_not_found",
    );
  });

  it("未认领建成正式邮箱后进收件箱", async () => {
    const { domainId } = await seedMailbox(admin);
    await admin.send("PATCH", `/domains/${domainId}`, { unknownPolicy: "unclaimed" });
    await deliver("sales@example.com");
    const { groups } = await (await admin.get("/unclaimed")).json<{ groups: { id: number }[] }>();
    expect((await admin.send("POST", `/unclaimed/${groups[0]?.id}/claim`, { memo: "客户" })).status).toBe(200);
    const boxes = await (await admin.get("/mailboxes")).json<{
      mailboxes: { address: string; categoryId: number; memo: string }[];
    }>();
    expect(boxes.mailboxes).toContainEqual(
      expect.objectContaining({ address: "sales@example.com", categoryId: 1, memo: "客户" }),
    );
  });
});
