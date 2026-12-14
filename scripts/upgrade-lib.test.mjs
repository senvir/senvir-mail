// 升级小函数的测试：`node --test scripts/upgrade-lib.test.mjs`（pnpm test 里会跑）。纯 Node，不走 vitest（它跑在 Workers 运行时里）。

import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { isNewer, mergeConfig, parseJsonc, replaceTree, upstreamOf, versionFromRedirect } from "./upgrade-lib.mjs";

test("isNewer 按三段数字逐段比", () => {
  assert.equal(isNewer("0.10.0", "0.9.9"), true);
  assert.equal(isNewer("1.0.0", "0.99.99"), true);
  assert.equal(isNewer("0.3.0", "0.3.0"), false);
  assert.equal(isNewer("0.3.1", "0.4.0"), false);
});

test("versionFromRedirect 只认跳到 /releases/tag/vX.Y.Z 的地址", () => {
  const tag = (version) => `https://github.com/senvir/senvir-mail/releases/tag/v${version}`;
  assert.equal(versionFromRedirect(tag("0.4.1")), "0.4.1");
  assert.equal(versionFromRedirect(tag("0.4")), null);
  assert.equal(versionFromRedirect(tag("0.4.1-beta")), null);
  assert.equal(versionFromRedirect("https://github.com/senvir/senvir-mail/releases"), null);
  assert.equal(versionFromRedirect(null), null);
});

test("upstreamOf 读 package.json，环境变量能改，写法不对就报错", () => {
  const pkg = { repository: "github:senvir/senvir-mail" };
  assert.equal(upstreamOf(pkg, {}), "senvir/senvir-mail");
  assert.equal(upstreamOf(pkg, { SENVIR_UPSTREAM_REPO: "me/test" }), "me/test");
  assert.equal(upstreamOf(pkg, { SENVIR_UPSTREAM_REPO: "" }), "senvir/senvir-mail");
  assert.throws(() => upstreamOf(pkg, { SENVIR_UPSTREAM_REPO: "not a repo" }));
});

test("parseJsonc 认注释和末尾多出来的逗号，引号里的不动", () => {
  const text = `{
    // 注释里有个 " 引号
    "url": "https://example.com/a,b", /* 块注释 */
    "list": ["x", "y",],
    "text": "带 \\" 转义的, ]",
  }`;
  assert.deepEqual(parseJsonc(text), { url: "https://example.com/a,b", list: ["x", "y"], text: '带 " 转义的, ]' });
});

test("parseJsonc 读得了仓库里真正的 wrangler.jsonc", () => {
  const config = parseJsonc(readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
  assert.equal(typeof config.name, "string");
  assert.equal(config.d1_databases[0].binding, "DB");
});

const upstream = {
  name: "senvir-mail",
  compatibility_date: "2030-01-01",
  d1_databases: [{ binding: "DB", database_name: "senvir-mail", database_id: "up-id", migrations_dir: "drizzle" }],
};

test("mergeConfig 保留用户的名字和数据库，其余用新版本的", () => {
  const mine = {
    name: "my-mail",
    compatibility_date: "2020-01-01",
    workers_dev: false,
    routes: [{ pattern: "mail.example.com", custom_domain: true }],
    d1_databases: [{ binding: "DB", database_name: "my-db", database_id: "my-id", migrations_dir: "old" }],
  };
  assert.deepEqual(mergeConfig(mine, upstream), {
    name: "my-mail",
    compatibility_date: "2030-01-01",
    workers_dev: false,
    routes: [{ pattern: "mail.example.com", custom_domain: true }],
    d1_databases: [{ binding: "DB", database_name: "my-db", database_id: "my-id", migrations_dir: "drizzle" }],
  });
});

test("mergeConfig 不凭空多出东西", () => {
  const merged = mergeConfig({ name: "my-mail" }, { name: "senvir-mail" });
  assert.deepEqual(merged, { name: "my-mail" });
  // 用户那边没有的绑定，保持新版本的写法；输入不被改动
  const other = { ...upstream, d1_databases: [{ binding: "OTHER", database_id: "x" }] };
  assert.deepEqual(mergeConfig({ d1_databases: [{ binding: "DB", database_id: "my-id" }] }, other).d1_databases, [
    { binding: "OTHER", database_id: "x" },
  ]);
  assert.equal(upstream.d1_databases[0].database_id, "up-id");
});

test("replaceTree 换掉文件，留下 .git 和 .github，配置里用户的几项保留", () => {
  const dir = mkdtempSync(join(tmpdir(), "senvir-test-"));
  try {
    const root = join(dir, "mine");
    const source = join(dir, "release");
    for (const path of [".git", ".github/workflows", "src"]) mkdirSync(join(root, path), { recursive: true });
    for (const path of [".github/workflows", "src"]) mkdirSync(join(source, path), { recursive: true });
    writeFileSync(join(root, ".git/HEAD"), "keep");
    writeFileSync(join(root, ".github/workflows/upgrade.yml"), "mine");
    writeFileSync(join(root, "old.txt"), "old");
    writeFileSync(join(root, "src/a.ts"), "old");
    writeFileSync(join(root, "wrangler.jsonc"), '{ "name": "my-mail", /* 用户的 */ }');
    writeFileSync(join(source, ".github/workflows/upgrade.yml"), "upstream");
    writeFileSync(join(source, "new.txt"), "new");
    writeFileSync(join(source, "src/a.ts"), "new");
    writeFileSync(join(source, "wrangler.jsonc"), '{ "name": "senvir-mail", "main": "./src/index.ts" }');

    replaceTree(root, source);

    assert.equal(readFileSync(join(root, ".git/HEAD"), "utf8"), "keep");
    assert.equal(readFileSync(join(root, ".github/workflows/upgrade.yml"), "utf8"), "mine");
    assert.equal(existsSync(join(root, "old.txt")), false);
    assert.equal(readFileSync(join(root, "new.txt"), "utf8"), "new");
    assert.equal(readFileSync(join(root, "src/a.ts"), "utf8"), "new");
    assert.deepEqual(parseJsonc(readFileSync(join(root, "wrangler.jsonc"), "utf8")), {
      name: "my-mail",
      main: "./src/index.ts",
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
