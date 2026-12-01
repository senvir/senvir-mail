// 部署：`pnpm run deploy`（Cloudflare 的自动部署跑的也是它）。比直接 `wrangler deploy` 多做两件事：
//
// 1. 附件存储（R2）是可选的。这里先问一下这个账号有没有开通 R2：
//    开通了，就找到（没有就新建）放邮件原文的桶，并在这次部署里接上；没开通就不接，其他功能照常。
//    所以 wrangler.jsonc 里故意没有写 R2——写了的话，没开通 R2 的账号根本部署不上去。
// 2. 部署前把数据库结构更新到最新。
//
// 多给的参数会原样交给 `wrangler deploy`，比如 `pnpm run deploy --var DEV_TOOLS:1`。
// 想明确不用附件存储：`MAIL_BUCKET_NAME=off pnpm run deploy`。

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { unstable_readConfig } from "wrangler";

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
