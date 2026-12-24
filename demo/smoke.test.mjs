import { readFileSync } from "node:fs";
import { beforeAll, describe, expect, it, vi } from "vitest";

/**
 * 演示版后台的冒烟测试：用它自己的入口（和浏览器里的 Web Worker 一样，靠 postMessage 收发），
 * 数据库是 SQLite WASM 的内存库，走一遍真正的第一次开机（迁移、设密码、放样例），再读列表，核对样例要守的几条约定。
 * 不进 Workers 运行时（那里装不了 SQLite 的 WASM），所以单独一份配置，在 Node 里跑（见 demo/vitest.config.ts）。
 */

const ORIGIN = "https://demo.example";
/** 样例里出现的地址、网址，只许用保留的示例域名 */
const RESERVED_HOST = /(^|\.)example(\.(com|net|org))?$/;

let next = 0;
const replies = new Map();
const booted = Promise.withResolvers();

globalThis.location = new URL(`${ORIGIN}/`);
globalThis.postMessage = (message) => {
  if (message.kind === "ready") booted.resolve(message);
  else if (message.kind === "fatal") booted.reject(new Error(message.error));
  else if (message.kind === "fetch") replies.get(message.id)?.(message);
};

/** 像页面那样向后台发一个请求，回文字 */
async function get(path) {
  const reply = await new Promise((resolve) => {
    const id = next++;
    replies.set(id, resolve);
    globalThis.onmessage({ data: { kind: "fetch", id, method: "GET", path, headers: [], body: null } });
  });
  expect(reply.status, path).toBe(200);
  return new TextDecoder().decode(reply.body);
}

const getJson = async (path) => JSON.parse(await get(path));

/** 一个列表（可能分好几页）里的全部邮件 */
async function listAll(path) {
  const items = [];
  let before = null;
  do {
    const page = await getJson(before ? `${path}${path.includes("?") ? "&" : "?"}before=${before}` : path);
    items.push(...page.items);
    before = page.nextBefore;
  } while (before);
  return items;
}

const hostOf = (address) => address.slice(address.lastIndexOf("@") + 1);

let mails;

beforeAll(async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  await import("./worker/index.ts");
  const wasm = readFileSync(new URL("../node_modules/@sqlite.org/sqlite-wasm/dist/sqlite3.wasm", import.meta.url));
  globalThis.onmessage({
    data: { kind: "init", wasm: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength) },
  });
  const { storage } = await booted.promise;
  expect(storage).toBe("memory");
  // 除回收站外的所有邮件（归档的、提醒中的、未认领的都在），加上回收站里的
  mails = [...(await listAll("/api/search")), ...(await listAll("/api/messages?scope=trash"))];
});

describe("演示版后台的样例", () => {
  it("收件箱列表能读出来", async () => {
    const { items } = await getJson("/api/messages");
    expect(items.length).toBeGreaterThan(0);
  });

  it("48 封信，10 个验证码，6 个验证链接", () => {
    expect(mails).toHaveLength(48);
    expect(mails.filter((mail) => mail.code)).toHaveLength(10);
    expect(mails.filter((mail) => mail.link)).toHaveLength(6);
  });

  it("带两个常用搜索，条件都搜得出信", async () => {
    const { savedSearches } = await getJson("/api/saved-searches");
    expect(savedSearches.map((item) => item.name)).toEqual(["收件箱未读", "带附件的邮件"]);
    expect(savedSearches[0].terms).toEqual({ unread: true, place: "category:1" });
    expect((await getJson("/api/search?unread=1&place=category:1")).items.length).toBeGreaterThan(0);
    expect((await getJson("/api/search?attachment=1")).items.length).toBeGreaterThan(0);
  });

  it("稍后提醒的时间都在将来", () => {
    const snoozed = mails.filter((mail) => mail.snoozedUntil !== null);
    expect(snoozed).toHaveLength(2);
    for (const mail of snoozed) expect(mail.snoozedUntil).toBeGreaterThan(Date.now());
  });

  it("地址和网址只用保留的示例域名", async () => {
    const hosts = new Set();
    for (const mail of mails) {
      hosts.add(hostOf(mail.toAddr));
      hosts.add(hostOf(mail.fromAddr));
      if (mail.link) hosts.add(new URL(mail.link).hostname);
      // 信的原文：邮件头和正文里的地址、网址
      const raw = await get(`/api/messages/${mail.id}/raw`);
      for (const [, host] of raw.matchAll(/[\w.+-]+@([\w-]+(?:\.[\w-]+)*)/g)) hosts.add(host);
      for (const [, host] of raw.matchAll(/https?:\/\/([\w-]+(?:\.[\w-]+)*)/g)) hosts.add(host);
    }
    expect([...hosts].filter((host) => !RESERVED_HOST.test(host))).toEqual([]);
  });
});
