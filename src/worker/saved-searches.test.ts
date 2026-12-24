import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { SAVED_SEARCH_NAME_MAX } from "../shared/rules";
import { adminClient, type Client, clearData, client, errorOf } from "./test/helpers";

interface Saved {
  id: number;
  name: string;
  terms: Record<string, unknown>;
}

const listed = async (c: Client) =>
  (await (await c.get("/saved-searches")).json<{ savedSearches: Saved[] }>()).savedSearches;
const names = async (c: Client) => (await listed(c)).map((item) => item.name);
const create = async (c: Client, name: string, terms: Record<string, unknown> = { unread: true }) =>
  (await (await c.send("POST", "/saved-searches", { name, terms })).json<{ savedSearch: Saved }>()).savedSearch;

let admin: Client;

beforeEach(async () => {
  await clearData();
  admin = await adminClient();
});

describe("常用搜索", () => {
  it("要先登录", async () => {
    const anon = client("203.0.113.9");
    expect((await anon.get("/saved-searches")).status).toBe(401);
    expect((await anon.send("POST", "/saved-searches", { name: "x", terms: { unread: true } })).status).toBe(401);
    expect((await anon.send("PATCH", "/saved-searches/1", { name: "x" })).status).toBe(401);
    expect((await anon.send("DELETE", "/saved-searches/1")).status).toBe(401);
    expect((await anon.send("POST", "/saved-searches/1/move", { direction: "up" })).status).toBe(401);
  });

  it("新建：名字去掉首尾空格，排在最后；同名可以存；条件原样读回来", async () => {
    expect(await listed(admin)).toEqual([]);
    const terms = {
      q: "invoice",
      from: "github",
      since: "2026-12-01",
      larger: 1024,
      attachment: true,
      place: "category:1",
    };
    const res = await admin.send("POST", "/saved-searches", { name: "  账单  ", terms });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ savedSearch: { name: "账单", terms } });
    await create(admin, "账单");
    await create(admin, "第三个");
    expect(await names(admin)).toEqual(["账单", "账单", "第三个"]);
  });

  it("名字不能空、不能超长；条件一个都没有（或全是写错的）不能存", async () => {
    const post = (body: unknown) => admin.send("POST", "/saved-searches", body);
    expect((await post({ name: "   ", terms: { unread: true } })).status).toBe(400);
    expect((await post({ name: "x".repeat(SAVED_SEARCH_NAME_MAX + 1), terms: { unread: true } })).status).toBe(400);
    expect((await post({ name: "x".repeat(SAVED_SEARCH_NAME_MAX), terms: { unread: true } })).status).toBe(201);
    expect((await post({ name: "空", terms: {} })).status).toBe(400);
    expect((await post({ name: "写错", terms: { since: "2026-02-30", place: "inbox", unread: "yes" } })).status).toBe(
      400,
    );
    expect((await post({ name: "没条件" })).status).toBe(400);
    expect(await names(admin)).toEqual(["x".repeat(SAVED_SEARCH_NAME_MAX)]);
  });

  it("只留认识的条件：不认识的项、写错的项都丢掉", async () => {
    const saved = await create(admin, "混合", {
      from: "a",
      mail: 5,
      saved: 2,
      since: "nope",
      unread: true,
      extra: "x",
    });
    expect(saved.terms).toEqual({ from: "a", unread: true });
    expect((await listed(admin))[0]?.terms).toEqual({ from: "a", unread: true });
  });

  it("改名、更新条件、两样一起改；至少要改一样", async () => {
    const saved = await create(admin, "旧名", { from: "a" });
    const patch = (body: unknown) => admin.send("PATCH", `/saved-searches/${saved.id}`, body);
    expect(await (await patch({ name: " 新名 " })).json()).toMatchObject({
      savedSearch: { name: "新名", terms: { from: "a" } },
    });
    expect(await (await patch({ terms: { subject: "b" } })).json()).toMatchObject({
      savedSearch: { name: "新名", terms: { subject: "b" } },
    });
    expect(await (await patch({ name: "三", terms: { to: "c" } })).json()).toMatchObject({
      savedSearch: { name: "三", terms: { to: "c" } },
    });
    expect((await patch({})).status).toBe(400);
    expect((await patch({ name: "" })).status).toBe(400);
    expect((await patch({ terms: {} })).status).toBe(400);
    expect((await admin.send("PATCH", "/saved-searches/999999", { name: "x" })).status).toBe(404);
    expect((await admin.send("PATCH", "/saved-searches/abc", { name: "x" })).status).toBe(404);
    expect(await listed(admin)).toEqual([{ id: saved.id, name: "三", terms: { to: "c" } }]);
  });

  it("上移、下移：和相邻的一项换；到头了不动；位置撞在一起也换得对", async () => {
    const a = await create(admin, "A");
    const b = await create(admin, "B");
    const c = await create(admin, "C");
    const move = (id: number, direction: "up" | "down") =>
      admin.send("POST", `/saved-searches/${id}/move`, { direction });
    expect((await move(b.id, "up")).status).toBe(200);
    expect(await names(admin)).toEqual(["B", "A", "C"]);
    await move(b.id, "up");
    await move(c.id, "down");
    expect(await names(admin)).toEqual(["B", "A", "C"]);
    await move(a.id, "down");
    expect(await names(admin)).toEqual(["B", "C", "A"]);

    // 位置全是 0（老数据）：按编号排成 A B C，把 C 上移就是 A C B
    await env.DB.prepare("UPDATE saved_searches SET position = 0").run();
    await move(c.id, "up");
    expect(await names(admin)).toEqual(["A", "C", "B"]);
    expect((await move(999999, "up")).status).toBe(404);
    expect((await admin.send("POST", `/saved-searches/${a.id}/move`, { direction: "left" })).status).toBe(400);
  });

  it("删除：只删这一项，再删一次是 404", async () => {
    const a = await create(admin, "A");
    await create(admin, "B");
    expect((await admin.send("DELETE", `/saved-searches/${a.id}`)).status).toBe(200);
    expect(await names(admin)).toEqual(["B"]);
    expect(await errorOf(await admin.send("DELETE", `/saved-searches/${a.id}`))).toBe("not_found");
  });

  it("库里存的条件被改坏了，读出来也不报错", async () => {
    const saved = await create(admin, "坏的");
    await env.DB.prepare("UPDATE saved_searches SET terms = 'not json' WHERE id = ?").bind(saved.id).run();
    expect(await listed(admin)).toEqual([{ id: saved.id, name: "坏的", terms: {} }]);
  });
});
