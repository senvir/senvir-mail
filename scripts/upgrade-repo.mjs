// 升级仓库里的代码：GitHub 上的"升级 SenvirMail"工作流（.github/workflows/upgrade.yml）跑的就是它。
//
// 找到上游最新发布的版本，把这个仓库里的文件换成那个版本的（保留 .git、.github，以及 wrangler.jsonc 里属于你自己账号的几项），
// 提交并推送。Cloudflare 看到推送，会像平时一样自动构建、部署，数据库也在这一步一起迁移。
// 你自己改过的代码也会被换掉，但提交历史里还留着，可以找回。
//
// 这份脚本留在你的仓库里，下次升级跑的还是这一份（升级时不会换它，要等下一次）。所以它依赖的约定不能改：
// 发版标签是 v<版本号>、仓库里有 package.json 和 wrangler.jsonc、上游的 /releases/latest 会跳转到最新发布。

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isNewer, replaceTree, upstreamOf, VERSION } from "./upgrade-lib.mjs";

const git = (args, cwd) => execFileSync("git", args, { cwd, stdio: "inherit" });

const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const upstream = upstreamOf(pkg);

// 问上游最新发布的是哪一版：和站点自己查新版本是同一个办法（读 /releases/latest 的跳转；api.github.com 对匿名请求限流很紧）
const res = await fetch(`https://github.com/${upstream}/releases/latest`, { redirect: "manual" });
const latest = /\/releases\/tag\/v([^/?#]+)$/.exec(res.headers.get("location") ?? "")?.[1];
if (!latest || !VERSION.test(latest)) {
  console.error(`✗ 没查到 ${upstream} 的最新发布版 / No release found for ${upstream}`);
  process.exit(1);
}
if (!isNewer(latest, pkg.version)) {
  console.log(`已经是最新版本 ${pkg.version}，不用升级。 / Already on the latest version, ${pkg.version}.`);
  process.exit(0);
}

console.log(`升级 ${pkg.version} → ${latest} / Upgrading ${pkg.version} to ${latest}`);
const tmp = mkdtempSync(join(tmpdir(), "senvir-"));
try {
  const release = join(tmp, "release");
  git(["clone", "--depth", "1", "--branch", `v${latest}`, `https://github.com/${upstream}.git`, release]);
  replaceTree(process.cwd(), release);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}

git(["add", "-A"]);
git([
  "-c",
  "user.name=github-actions[bot]",
  "-c",
  "user.email=41898282+github-actions[bot]@users.noreply.github.com",
  "commit",
  "-m",
  `chore: upgrade SenvirMail to v${latest}`,
]);
git(["push"]);
console.log(
  `已推送。Cloudflare 会自动部署 ${latest}，一至两分钟后生效。 / Pushed. Cloudflare will deploy ${latest} automatically in a minute or two.`,
);
