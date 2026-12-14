import { createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { UPDATE_CHECK_INTERVAL_MS, UPDATE_TIMEOUT_MS } from "../shared/rules";
import { isNewer } from "../shared/version.mjs";
import { getDb, setSetting } from "./db";
import { handleScheduled } from "./scheduled";
import { adminClient, type Client, clearData, client, errorOf } from "./test/helpers";
import { checkForUpdate, checkForUpdateIfDue, type UpdateInfo } from "./update";

// 测试里正在运行的版本是 1.2.3，上游是 upstream-owner/upstream-repo（见 vitest.config.ts）
const LATEST_PAGE = "https://github.com/upstream-owner/upstream-repo/releases/latest";
const HOOK_BASE = "https://api.cloudflare.com/client/v4/workers/builds/deploy_hooks/";
const HOOK = `${HOOK_BASE}0a1b2c3d-4e5f-6789-abcd-ef0123456789`;

/** 数据库里某项设置的原始内容（JSON 文字）；没有就是 null */
const stored = async (key: string) => {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?").bind(key).first<{ value: string }>();
  return row?.value ?? null;
};
const infoOf = (res: Response) => res.json<UpdateInfo>();

/**
 * 假的网络：上游的"最新发布"页和 Cloudflare 的部署钩子。别的地址一律报错，免得测试真去连网。
 * 想让它断网：vi.mocked(fetch).mockRejectedValue(new Error("offline"))
 */
function fakeNetwork() {
  const net = {
    /** 上游最新发布的版本；null = 还没发过版（页面是 404，没有跳转） */
    latest: "1.3.0" as string | null,
    /** 部署钩子回的状态码 */
    hook: 200,
    /** 收到过的请求："方法 网址" */
    calls: [] as string[],
    /** 每次请求钩子的那一刻，数据库里 update.target 的内容 */
    targetAtHook: [] as (string | null)[],
  };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    net.calls.push(`${init?.method ?? "GET"} ${url}`);
    if (url === LATEST_PAGE) {
      if (net.latest === null) return new Response("Not Found", { status: 404 });
      const location = `https://github.com/upstream-owner/upstream-repo/releases/tag/v${net.latest}`;
      return new Response(null, { status: 302, headers: { location } });
    }
    if (url === HOOK) {
      net.targetAtHook.push(await stored("update.target"));
      return Response.json({ result: { build_uuid: "b1", branch: "main", worker: "w" } }, { status: net.hook });
    }
    throw new Error(`unexpected fetch: ${url}`);
  });
  return net;
}

let admin: Client;
let net: ReturnType<typeof fakeNetwork>;

beforeEach(async () => {
  await clearData();
  admin = await adminClient();
  net = fakeNetwork();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

const hookCalls = () => net.calls.filter((call) => call === `POST ${HOOK}`).length;
/** 点"更新"之前的状态：问过上游（最新 1.3.0），也存好了钩子 */
const readyToUpdate = async () => {
  await admin.send("POST", "/update/check");
  await admin.send("PATCH", "/update/hook", { url: HOOK });
};
/** 把"点更新"的时间拨回很久以前，这次更新就被判定为没成功 */
const requestedLongAgo = () => setSetting(getDb(env), "update.requestedAt", Date.now() - UPDATE_TIMEOUT_MS - 1);

describe("版本比较", () => {
  it("一段一段按数字比，不按字符串比", () => {
    expect(isNewer("1.10.0", "1.9.9")).toBe(true);
    expect(isNewer("0.3.1", "0.3.0")).toBe(true);
    expect(isNewer("2.0.0", "1.99.99")).toBe(true);
    expect(isNewer("1.2.3", "1.2.3")).toBe(false);
    expect(isNewer("0.3.0", "0.3.1")).toBe(false);
    expect(isNewer("1.9.9", "1.10.0")).toBe(false);
  });
});

describe("问上游有没有新版本", () => {
  it("读“最新发布”页的跳转，记下版本和时间", async () => {
    await checkForUpdate(getDb(env), 1_000);
    expect(net.calls).toEqual([`GET ${LATEST_PAGE}`]);
    expect(await infoOf(await admin.get("/update"))).toMatchObject({
      current: "1.2.3",
      latest: "1.3.0",
      newer: true,
      checkedAt: 1_000,
    });
  });

  it("设置里的“检查更新”现在就问一次；最新版不比正在运行的新，就不算有新版本", async () => {
    net.latest = "1.2.3";
    const info = await infoOf(await admin.send("POST", "/update/check"));
    expect(info).toMatchObject({ latest: "1.2.3", newer: false });
    expect(info.checkedAt).toBeGreaterThan(Date.now() - 60_000);
  });

  it("问不成功（没发过版、跳转的不是版本号、断网）什么都不记，接口回 502", async () => {
    const check = async () => {
      const res = await admin.send("POST", "/update/check");
      return [res.status, await errorOf(res)];
    };
    net.latest = null;
    expect(await check()).toEqual([502, "check_failed"]);
    net.latest = "1.3";
    expect(await check()).toEqual([502, "check_failed"]);
    vi.mocked(fetch).mockRejectedValue(new Error("offline"));
    expect(await check()).toEqual([502, "check_failed"]);
    expect(await infoOf(await admin.get("/update"))).toMatchObject({ latest: null, checkedAt: null });
  });
});

describe("定时任务", () => {
  it("一天只真问一次；问失败了不记，下一轮接着问", async () => {
    const db = getDb(env);
    const t0 = 1_000_000;
    vi.mocked(fetch).mockRejectedValueOnce(new Error("offline"));
    await expect(checkForUpdateIfDue(db, t0)).rejects.toThrow("offline");
    expect(await stored("update.checkedAt")).toBeNull();

    await checkForUpdateIfDue(db, t0 + 1);
    expect(net.calls).toHaveLength(1); // 断网的那次没走到假网络里
    await checkForUpdateIfDue(db, t0 + UPDATE_CHECK_INTERVAL_MS); // 距上次问成功还不到一天
    expect(net.calls).toHaveLength(1);
    await checkForUpdateIfDue(db, t0 + 1 + UPDATE_CHECK_INTERVAL_MS); // 满一天
    expect(net.calls).toHaveLength(2);
  });

  it("每小时一轮的定时任务顺带检查新版本", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    const ctx = createExecutionContext();
    await handleScheduled({} as ScheduledController, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(await infoOf(await admin.get("/update"))).toMatchObject({ latest: "1.3.0", newer: true });
  });

  it("检查出了问题（连不上上游）不连累清理，定时任务照常跑完", async () => {
    const logs = vi.spyOn(console, "log").mockImplementation(() => {});
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(fetch).mockRejectedValue(new Error("offline"));
    const ctx = createExecutionContext();
    await handleScheduled({} as ScheduledController, env, ctx);
    await waitOnExecutionContext(ctx);
    expect(errors).toHaveBeenCalledWith("update check failed", expect.any(Error));
    expect(logs).toHaveBeenCalledWith("cleanup", expect.any(String));
  });
});

describe("后台接口", () => {
  it("没登录一律 401，也不会去请求外面", async () => {
    const guest = client("198.51.100.20");
    expect((await guest.get("/update")).status).toBe(401);
    expect((await guest.send("POST", "/update/check")).status).toBe(401);
    expect((await guest.send("PATCH", "/update/hook", { url: HOOK })).status).toBe(401);
    expect((await guest.send("DELETE", "/update/hook")).status).toBe(401);
    expect((await guest.send("POST", "/update")).status).toBe(401);
    expect((await guest.send("POST", "/update/cancel")).status).toBe(401);
    expect(net.calls).toEqual([]);
  });

  it("刚部署的站点：还没问过上游，也没存钩子", async () => {
    expect(await infoOf(await admin.get("/update"))).toEqual({
      current: "1.2.3",
      latest: null,
      newer: false,
      checkedAt: null,
      hookTail: null,
      status: "idle",
      target: null,
      requestedAt: null,
      upstream: "upstream-owner/upstream-repo",
      repoUrl: "https://github.com/my-owner/my-mail",
    });
  });
});

describe("部署钩子", () => {
  it("只收 Cloudflare 官方格式的网址", async () => {
    for (const url of [
      "not a url",
      HOOK.replace("https:", "http:"),
      HOOK.replace("api.cloudflare.com", "example.com"),
      HOOK_BASE, // 没有 ID
      `${HOOK_BASE}abc`, // ID 太短
      `${HOOK}/extra`,
      `${HOOK}?x=1`,
    ]) {
      const res = await admin.send("PATCH", "/update/hook", { url });
      expect([url, res.status, await errorOf(res)]).toEqual([url, 400, "invalid_input"]);
    }
    expect(await stored("update.hook")).toBeNull();
  });

  it("存下来的是去掉空白的网址；回给页面的只有最后 6 个字，整个网址不外传", async () => {
    const res = await admin.send("PATCH", "/update/hook", { url: `  ${HOOK}\n` });
    expect(res.status).toBe(200);
    const info = await infoOf(res);
    expect(info.hookTail).toBe("456789");
    expect(JSON.stringify(info)).not.toContain("0a1b2c3d");
    expect(await stored("update.hook")).toBe(JSON.stringify(HOOK));
  });

  it("移除钩子：钩子、目标版本、点更新的时间一起清掉，之后点更新被拒绝", async () => {
    await readyToUpdate();
    await admin.send("POST", "/update");
    expect(await stored("update.target")).not.toBeNull();
    await requestedLongAgo(); // 还在更新时不让移除（见下一个用例）

    const res = await admin.send("DELETE", "/update/hook");
    expect(await infoOf(res)).toMatchObject({
      hookTail: null,
      status: "idle",
      target: null,
      requestedAt: null,
      latest: "1.3.0",
    });
    for (const key of ["update.hook", "update.target", "update.requestedAt"]) {
      expect(await stored(key), key).toBeNull();
    }
    expect(await errorOf(await admin.send("POST", "/update"))).toBe("no_hook");
  });

  it("正在更新时不让移除（等于偷偷取消）；没成功之后可以", async () => {
    await readyToUpdate();
    await admin.send("POST", "/update");
    const refused = await admin.send("DELETE", "/update/hook");
    expect([refused.status, await errorOf(refused)]).toEqual([409, "in_progress"]);
    expect(await stored("update.hook")).not.toBeNull();
    expect(await stored("update.target")).toBe('"1.3.0"');

    await requestedLongAgo();
    expect((await admin.send("DELETE", "/update/hook")).status).toBe(200);
    expect(await stored("update.hook")).toBeNull();
    expect(await stored("update.target")).toBeNull();
  });
});

describe("点“更新”", () => {
  it("先把目标版本写进数据库，再请求钩子；成功后是“更新中”，不能重复点", async () => {
    await readyToUpdate();
    const res = await admin.send("POST", "/update");
    expect(res.status).toBe(200);
    const info = await infoOf(res);
    expect(info).toMatchObject({ status: "updating", target: "1.3.0", newer: true });
    expect(info.requestedAt).toBeGreaterThan(Date.now() - 60_000);
    expect(hookCalls()).toBe(1);
    // 构建一开始就会来读这个值，所以钩子被请求时它必须已经在了。内容是 JSON 字符串，scripts/deploy.mjs 就按这个读
    expect(net.targetAtHook).toEqual(['"1.3.0"']);

    const again = await admin.send("POST", "/update");
    expect([again.status, await errorOf(again)]).toEqual([409, "in_progress"]);
    expect(hookCalls()).toBe(1);
  });

  it("没存钩子、还没问过上游、已经是最新：都被拒绝，也不会去请求钩子", async () => {
    const refusal = async () => {
      const res = await admin.send("POST", "/update");
      return [res.status, await errorOf(res)];
    };
    expect(await refusal()).toEqual([409, "no_hook"]);
    await admin.send("PATCH", "/update/hook", { url: HOOK });
    expect(await refusal()).toEqual([409, "no_update"]);
    net.latest = "1.2.3";
    await admin.send("POST", "/update/check");
    expect(await refusal()).toEqual([409, "no_update"]);
    expect(hookCalls()).toBe(0);
  });

  it("钩子叫不成（Cloudflare 报错、连不上）：回 502，状态恢复成点之前的样子", async () => {
    await readyToUpdate();
    net.hook = 500;
    const failed = await admin.send("POST", "/update");
    expect([failed.status, await errorOf(failed)]).toEqual([502, "hook_failed"]);
    expect(await infoOf(await admin.get("/update"))).toMatchObject({ status: "idle", target: null, requestedAt: null });
    expect(await stored("update.target")).toBeNull();
    expect(await stored("update.requestedAt")).toBeNull();

    vi.mocked(fetch).mockRejectedValue(new Error("offline"));
    expect((await admin.send("POST", "/update")).status).toBe(502);
    expect(await stored("update.target")).toBeNull();
  });

  it("钩子请求出错时，日志里留错误信息，但不出现钩子网址（它等于一把钥匙）", async () => {
    await readyToUpdate();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(fetch).mockRejectedValue(new Error(`connect failed: ${HOOK}`));
    expect((await admin.send("POST", "/update")).status).toBe(502);
    const logged = JSON.stringify(errors.mock.calls);
    expect(logged).toContain("connect failed");
    expect(logged).not.toContain(HOOK);
  });

  it("上一次升级成功留下的目标版本，再点又失败也不能丢：丢了，之后的构建会把站点退回仓库里的旧版本", async () => {
    await readyToUpdate();
    net.hook = 500;
    // 站点已经在运行目标版本（上一次更新上线了），页面上看是"没在更新"，库里的记录却还在
    await setSetting(getDb(env), "update.target", "1.2.3");
    await setSetting(getDb(env), "update.requestedAt", 5_000);
    expect((await admin.send("POST", "/update")).status).toBe(502);
    expect(await stored("update.target")).toBe('"1.2.3"');
    expect(await stored("update.requestedAt")).toBe("5000");

    // 取消过一次的样子：只有目标版本，没有点更新的时间
    await env.DB.prepare("DELETE FROM settings WHERE key = 'update.requestedAt'").run();
    expect((await admin.send("POST", "/update")).status).toBe(502);
    expect(await stored("update.target")).toBe('"1.2.3"');
    expect(await stored("update.requestedAt")).toBeNull();
  });

  it("上一次没成功时再点又失败：还是“没成功”，不丢掉上一次的记录", async () => {
    await readyToUpdate();
    await setSetting(getDb(env), "update.target", "1.2.9");
    const earlier = Date.now() - UPDATE_TIMEOUT_MS - 1;
    await setSetting(getDb(env), "update.requestedAt", earlier);

    net.hook = 500;
    expect((await admin.send("POST", "/update")).status).toBe(502);
    expect(await infoOf(await admin.get("/update"))).toMatchObject({
      status: "stalled",
      target: "1.2.9",
      requestedAt: earlier,
    });
  });

  it("运行的版本追上目标（更新上线了）就不再是“更新中”，目标留着", async () => {
    await setSetting(getDb(env), "update.target", "1.2.3");
    await setSetting(getDb(env), "update.requestedAt", Date.now());
    expect(await infoOf(await admin.get("/update"))).toMatchObject({ status: "idle", target: null, requestedAt: null });
    // 留着，之后任何一次构建都不会把站点退回旧版本
    expect(await stored("update.target")).toBe('"1.2.3"');
  });
});

describe("更新没成功", () => {
  it("等满 30 分钟还没升上去算“没成功”，可以再点一次", async () => {
    await readyToUpdate();
    await admin.send("POST", "/update");
    await requestedLongAgo();
    expect(await infoOf(await admin.get("/update"))).toMatchObject({ status: "stalled", target: "1.3.0" });

    const retry = await admin.send("POST", "/update");
    expect(retry.status).toBe(200);
    expect(await infoOf(retry)).toMatchObject({ status: "updating", target: "1.3.0" });
    expect(hookCalls()).toBe(2);
  });

  it("取消：还在等的时候不让（构建可能马上上线），没成功之后才行", async () => {
    const cancel = async () => {
      const res = await admin.send("POST", "/update/cancel");
      return [res.status, await errorOf(res)];
    };
    expect(await cancel()).toEqual([409, "nothing"]);
    await readyToUpdate();
    await admin.send("POST", "/update");
    expect(await cancel()).toEqual([409, "too_early"]);
    await requestedLongAgo();
    const res = await admin.send("POST", "/update/cancel");
    expect(res.status).toBe(200);
    expect(await infoOf(res)).toMatchObject({ status: "idle", target: null, requestedAt: null, newer: true });
  });

  it("取消之后目标版本是正在运行的这一版，之后的构建不会再去追没升上的版本；还能再点更新", async () => {
    await readyToUpdate();
    await admin.send("POST", "/update");
    await requestedLongAgo();
    await admin.send("POST", "/update/cancel");
    expect(await stored("update.target")).toBe('"1.2.3"');
    expect(await stored("update.requestedAt")).toBeNull();

    expect((await admin.send("POST", "/update")).status).toBe(200);
    expect(await stored("update.target")).toBe('"1.3.0"');
  });
});
