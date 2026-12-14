// 升级用的几个小函数：纯 JS、不用构建。scripts/deploy.mjs（站内一键更新）和 scripts/upgrade-repo.mjs（GitHub Actions 升级）共用。

import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** 版本号：只认 X.Y.Z 三段数字（发版标签去掉开头的 v 就是它）。和 src/shared/version.ts 是同一套规则，改的时候一起改 */
export const VERSION = /^\d+\.\d+\.\d+$/;

/** a 比 b 新吗：三段数字逐段比 */
export function isNewer(a, b) {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff > 0;
  }
  return false;
}

/**
 * 上游仓库（"owner/repo"）：写在 package.json 的 repository 里。
 * 测试升级流程时，用环境变量 SENVIR_UPSTREAM_REPO 指到别的仓库（vite.config.ts 里是同样的写法）。
 */
export function upstreamOf(pkg, env = process.env) {
  const repo = env.SENVIR_UPSTREAM_REPO || pkg.repository.replace(/^github:/, "");
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(`上游仓库的写法不对：${repo}`);
  return repo;
}

/** 读 wrangler.jsonc：带注释、末尾允许多一个逗号的 JSON */
export function parseJsonc(text) {
  let plain = "";
  for (let i = 0; i < text.length; ) {
    if (text[i] === '"') {
      // 引号里的内容原样收走（里面的 // 不是注释）
      let end = i + 1;
      while (end < text.length && text[end] !== '"') end += text[end] === "\\" ? 2 : 1;
      plain += text.slice(i, end + 1);
      i = end + 1;
    } else if (text.startsWith("//", i)) {
      while (i < text.length && text[i] !== "\n") i++;
    } else if (text.startsWith("/*", i)) {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? text.length : end + 2;
    } else {
      plain += text[i++];
    }
  }
  // 去掉 } 和 ] 前面多出来的逗号；正则先吃掉整段引号内容，所以引号里的逗号不会被动
  return JSON.parse(plain.replace(/"(?:[^"\\]|\\.)*"|,(?=\s*[}\]])/g, (part) => (part === "," ? "" : part)));
}

/**
 * 一键部署时，Cloudflare 把这几项改成了用户自己的（Worker 名字、数据库）。新版本的配置要保留它们：
 * 不保留的话，升级会部署成另一个 Worker、连到另一个数据库。
 * 以后新版本要是加了"每个账号各有一份"的资源（比如新的存储），建它或接它的办法也写在这里。
 */
const MINE = ["name", "account_id", "route", "routes", "workers_dev", "preview_urls"];

export function mergeConfig(mine, upstream) {
  const merged = { ...upstream };
  for (const key of MINE) if (key in mine) merged[key] = mine[key];
  if (upstream.d1_databases) {
    merged.d1_databases = upstream.d1_databases.map((db) => {
      const own = (mine.d1_databases ?? []).find((item) => item.binding === db.binding);
      return own ? { ...db, database_name: own.database_name, database_id: own.database_id } : db;
    });
  }
  return merged;
}

const HEADER =
  "// 升级时由 scripts/upgrade-lib.mjs 生成：Worker 名字、数据库等属于你自己账号的几项保留了原来的，其余来自新版本。\n";

/** `file` 里现在是新版本的 wrangler.jsonc：把 `mine`（用户原来的配置）里属于用户账号的几项换进去，写回去 */
export function writeMerged(file, mine) {
  const merged = mergeConfig(mine, parseJsonc(readFileSync(file, "utf8")));
  writeFileSync(file, `${HEADER}${JSON.stringify(merged, null, 2)}\n`);
}

/** 这两个目录不跟着换：.git 是提交历史；.github 里的工作流，GitHub 不让自带的令牌推送修改 */
const KEEP = new Set([".git", ".github"]);

/** 把 `root` 里的文件换成 `source`（新版本的代码）里的，除了 KEEP，以及 wrangler.jsonc 里属于用户账号的几项 */
export function replaceTree(root, source) {
  const config = join(root, "wrangler.jsonc");
  const mine = existsSync(config) ? parseJsonc(readFileSync(config, "utf8")) : {};
  for (const name of readdirSync(root)) if (!KEEP.has(name)) rmSync(join(root, name), { recursive: true, force: true });
  for (const name of readdirSync(source))
    if (!KEEP.has(name)) cpSync(join(source, name), join(root, name), { recursive: true });
  writeMerged(config, mine);
}
