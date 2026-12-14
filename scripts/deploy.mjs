// 部署：`pnpm run deploy`（Cloudflare 的自动部署跑的也是它）。比直接 `wrangler deploy` 多做三件事：
//
// 1. 附件存储（R2）是可选的。这里先问一下这个账号有没有开通 R2：
//    开通了，就找到（没有就新建）放邮件原文的桶，并在这次部署里接上；没开通就不接，其他功能照常。
//    所以 wrangler.jsonc 里故意没有写 R2——写了的话，没开通 R2 的账号根本部署不上去。
// 2. 部署前把数据库结构更新到最新。
// 3. 站内一键更新：管理后台点了"更新"之后，这里改去构建新版本的代码（见下面的 upgradeIfRequested）。
//
// 多给的参数会原样交给 `wrangler deploy`，比如 `pnpm run deploy --var DEV_TOOLS:1`。
// 想明确不用附件存储：`MAIL_BUCKET_NAME=off pnpm run deploy`。

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { unstable_readConfig } from "wrangler";
import { isNewer, parseJsonc, upstreamOf, VERSION, writeMerged } from "./upgrade-lib.mjs";

const bin = (path) => fileURLToPath(new URL(`../node_modules/${path}`, import.meta.url));
const WRANGLER = bin("wrangler/bin/wrangler.js");
const VITE = bin("vite/bin/vite.js");

/** R2 的回答里用来分辨情况的错误码 */
const NO_SUCH_BUCKET = /\b10006\b/;
const R2_NOT_ENABLED = /\b10042\b/;
/** 密钥没有 R2 的权限（自动部署用的密钥通常有；自己建的密钥可能没勾） */
const NO_PERMISSION = /\b10000\b|Authentication error/i;

const say = (zh, en) => console.log(`\n▸ ${zh}\n  ${en}`);

function run(file, args, { quiet = false, env = process.env } = {}) {
  const result = spawnSync(process.execPath, [file, ...args], {
    env,
    encoding: "utf8",
    stdio: quiet ? ["ignore", "pipe", "pipe"] : "inherit",
  });
  return {
    ok: result.status === 0,
    stdout: result.stdout ?? "",
    output: `${result.stdout ?? ""}${result.stderr ?? ""}`,
  };
}

function must(step, result) {
  if (result.ok) return;
  console.error(`\n✗ ${step}`);
  process.exit(1);
}

/** 桶的名字：跟着 Worker 的名字走，一个账号里部署两套也不会撞。只能有小写字母、数字和短横线，最长 63 个字符 */
function bucketNameFor(workerName) {
  const base = workerName
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${base.slice(0, 57)}-files`;
}

/**
 * 看这个账号能不能用附件存储。返回：
 * - "ready"：桶在（或者刚建好），这次部署接上；
 * - "none"：账号没开通 R2，或者密钥没有 R2 的权限，这次不接（后一种还要看线上是不是正用着，见 liveHasStorage）；
 * - "unknown"：问了几次都没问出来（多半是网络或 Cloudflare 一时出错）。
 */
function findBucket(bucket) {
  let last = "";
  for (let attempt = 1; attempt <= 3; attempt++) {
    const info = run(WRANGLER, ["r2", "bucket", "info", bucket, "--json"], { quiet: true });
    if (info.ok) return { state: "ready" };
    let answer = info.output;
    if (NO_SUCH_BUCKET.test(answer)) {
      const created = run(WRANGLER, ["r2", "bucket", "create", bucket], { quiet: true });
      if (created.ok) return { state: "ready", created: true };
      answer = created.output;
    }
    if (R2_NOT_ENABLED.test(answer)) return { state: "none", why: "not-enabled" };
    if (NO_PERMISSION.test(answer)) return { state: "none", why: "no-permission" };
    last = answer;
  }
  return { state: "unknown", output: last };
}

/**
 * 线上正在跑的版本接没接着附件存储。还没部署过、或者没查出来，都算没接（返回 false）。
 * 只在"密钥没有 R2 权限"时才用得上：这时不带附件存储去部署，会把线上已经接着的那个摘掉。
 */
function liveHasStorage() {
  try {
    const status = run(WRANGLER, ["deployments", "status", "--json"], { quiet: true });
    if (!status.ok) return false;
    for (const { version_id: id } of JSON.parse(status.stdout).versions ?? []) {
      const view = run(WRANGLER, ["versions", "view", id, "--json"], { quiet: true });
      if (!view.ok) continue;
      const bindings = JSON.parse(view.stdout).resources?.bindings ?? [];
      if (bindings.some((binding) => binding.name === "MAIL_BUCKET")) return true;
    }
  } catch {
    // 回答读不懂就当没查出来
  }
  return false;
}

/** 读不出 update.target 时，回答里说"没有这张表"，意思是数据库还是空的（第一次部署，表还没建），没有要升的版本 */
const NO_TABLE = /no such table/i;

/** 读数据库里"要升到哪个版本"（update.target）。没有就返回 "" */
function readTarget() {
  const sql = "SELECT value FROM settings WHERE key = 'update.target'";
  let last = "";
  for (let attempt = 1; attempt <= 3; attempt++) {
    const answer = run(WRANGLER, ["d1", "execute", "DB", "--remote", "--json", "--command", sql], { quiet: true });
    if (answer.ok) {
      try {
        const row = JSON.parse(answer.stdout.slice(answer.stdout.indexOf("[")))[0]?.results?.[0];
        const target = row ? JSON.parse(row.value) : "";
        return VERSION.test(target) ? target : "";
      } catch {
        // 回答读不懂，当作没问出来，重试
      }
    } else if (NO_TABLE.test(answer.output)) {
      return "";
    }
    last = answer.output;
  }
  // 问不出来就停下，不硬着头皮部署：站点可能已经升到了比仓库更新的版本，用仓库里的旧代码部署会把它退回去
  console.error(last.trim());
  console.error(
    "\n✗ 没能读到数据库里的升级设置，这次部署中止了，线上还是原来的版本。稍后再试一次。\n" +
      "  Could not read the upgrade setting from the database, so nothing was deployed. Try again later.",
  );
  process.exit(1);
}

function sh(command, args, cwd, env = process.env) {
  const result = spawnSync(command, args, { cwd, env, stdio: "inherit", shell: process.platform === "win32" });
  return result.status ?? 1;
}

/**
 * 站内一键更新。管理后台点"更新"时，站点先把"要升到哪个版本"（update.target）记进数据库，再触发一次构建。
 * 构建跑到这里时，仓库里的代码可能比 update.target 旧：这时不构建它，改成拉 update.target 那个版本的代码，在临时目录里构建、部署，
 * 部署完这次就结束。用户的仓库不会被改动。
 * update.target 升级成功后也不清掉：之后的每次构建（比如用户往仓库里推了别的东西）读到的还是这一版，不会把站点退回旧版本。
 *
 * 这一段会留在每个用户的仓库里，以后每次升级跑的都是他们手里的这一份，所以它和外界的约定不能改（要改，只能让用户手动升级一次）：
 * - 数据库的绑定名是 DB，settings 表里 key 为 update.target 的那一行，value 是 JSON 字符串（如 "0.4.1"）；
 * - 新版本的代码在上游仓库的 v<版本号> 标签里，部署用 `pnpm run deploy`，多给的参数原样传过去；
 * - 环境变量 SENVIR_UPGRADE_FROM 带着用户仓库的目录，新版本的脚本据此把用户的 Worker 名字、数据库等配置合并过来（见下面）。
 */
function upgradeIfRequested() {
  const target = readTarget();
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  if (!target || !isNewer(target, pkg.version)) return;

  const upstream = upstreamOf(pkg);
  say(
    `站内更新：这次改为构建 ${target} 版本的代码（仓库里的是 ${pkg.version}）。`,
    `In-site update: building version ${target} instead of ${pkg.version} from this repository.`,
  );
  const dir = mkdtempSync(join(tmpdir(), "senvir-upgrade-"));
  const source = join(dir, "app");
  const upgradeEnv = { ...process.env, SENVIR_UPGRADE_FROM: process.cwd() };
  let code = sh(
    "git",
    ["clone", "--depth", "1", "--branch", `v${target}`, `https://github.com/${upstream}.git`, source],
    dir,
  );
  if (code === 0) code = sh("pnpm", ["install", "--frozen-lockfile"], source);
  if (code === 0) code = sh("pnpm", ["run", "deploy", ...process.argv.slice(2)], source, upgradeEnv);
  rmSync(dir, { recursive: true, force: true });
  if (code !== 0) {
    console.error(
      `\n✗ 升级到 ${target} 没成功，线上还是原来的版本。可以回到管理后台的"设置 → 通用"重试，或取消这次更新。\n` +
        `  Upgrading to ${target} failed and the live version is unchanged. Retry or cancel the update in Settings → General.`,
    );
  }
  process.exit(code);
}

const upgradeFrom = process.env.SENVIR_UPGRADE_FROM;
if (upgradeFrom) {
  // 新版本这一侧：这份代码是被老版本拉来构建的，先把用户仓库配置里属于他自己账号的几项（Worker 名字、数据库等）合并进来。
  // 以后新版本要是加了"每个账号各有一份"的资源（比如新的存储），建它或接它的办法也加在这里和 scripts/upgrade-lib.mjs 里。
  writeMerged("wrangler.jsonc", parseJsonc(readFileSync(join(upgradeFrom, "wrangler.jsonc"), "utf8")));
} else {
  upgradeIfRequested();
}

const workerName = unstable_readConfig({ config: "./wrangler.jsonc" }).name;
if (!workerName) {
  console.error("wrangler.jsonc 里没有 name / wrangler.jsonc has no name");
  process.exit(1);
}

let bucket = "";
if (process.env.MAIL_BUCKET_NAME === "off") {
  say("附件存储：按你的设置不接。", "Attachment storage: turned off by MAIL_BUCKET_NAME=off.");
} else {
  const name = process.env.MAIL_BUCKET_NAME || bucketNameFor(workerName);
  const found = findBucket(name);
  if (found.state === "ready") {
    bucket = name;
    say(
      `附件存储：${found.created ? "已新建" : "已找到"} R2 桶 ${name}，这次部署会接上。`,
      `Attachment storage: ${found.created ? "created" : "found"} R2 bucket ${name}, binding it in this deploy.`,
    );
  } else if (found.state === "none" && found.why === "no-permission" && liveHasStorage()) {
    // 线上正用着附件存储，这把密钥却碰不了 R2：照这样部署会把它摘掉（老邮件的附件打不开，新邮件不再存原文），所以停下
    console.error(
      "\n✗ 这次用的密钥没有 R2 的权限，而线上正在用附件存储。照这样部署会把它摘掉，所以这次部署中止了，线上还是原来的版本。给密钥加上 R2 的编辑权限后再部署；确定不再用附件存储的话，用 MAIL_BUCKET_NAME=off 再部署。\n" +
        "  This API token cannot use R2, but the live deployment has attachment storage bound. Deploying would remove it, so nothing was deployed. Add R2 edit permission to the token and deploy again, or deploy with MAIL_BUCKET_NAME=off to go without attachment storage.",
    );
    process.exit(1);
  } else if (found.state === "none") {
    say(
      found.why === "not-enabled"
        ? "附件存储：这个账号还没开通 R2，这次不接（收信等其他功能照常）。开通后重新部署一次就会自动接上。"
        : "附件存储：这次用的密钥没有 R2 的权限，这次不接（收信等其他功能照常）。给密钥加上 R2 的编辑权限后重新部署一次就会接上。",
      found.why === "not-enabled"
        ? "Attachment storage: R2 is not enabled on this account, deploying without it. Enable R2 and deploy again to turn it on."
        : "Attachment storage: this API token cannot use R2, deploying without it. Add R2 edit permission and deploy again to turn it on.",
    );
  } else {
    // 问不出来就停下，不硬着头皮部署：万一这个账号本来在用附件存储，这次不带上它，新来的邮件就存不下原文了
    console.error(found.output.trim());
    console.error(
      "\n✗ 没能确认这个账号有没有开通 R2，这次部署中止了，线上还是原来的版本。稍后再试一次；确定不用附件存储的话，用 MAIL_BUCKET_NAME=off 再部署。\n" +
        "  Could not find out whether R2 is available, so nothing was deployed. Try again later, or deploy with MAIL_BUCKET_NAME=off to go without attachment storage.",
    );
    process.exit(1);
  }
}

// vite.config.ts 看这个变量决定构建出来的配置里带不带附件存储
const env = { ...process.env, MAIL_BUCKET_NAME: bucket || "off" };
must("构建失败 / build failed", run(VITE, ["build"], { env }));
must(
  "数据库结构没更新成功 / database migration failed",
  run(WRANGLER, ["d1", "migrations", "apply", "DB", "--remote"], { env }),
);
must("部署失败 / deploy failed", run(WRANGLER, ["deploy", ...process.argv.slice(2)], { env }));
say(
  bucket ? `部署完成，附件存储已接上（${bucket}）。` : "部署完成，没接附件存储。",
  bucket ? `Deployed with attachment storage (${bucket}).` : "Deployed without attachment storage.",
);
