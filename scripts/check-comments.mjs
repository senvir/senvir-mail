// 检查注释里没有写内部开发计划的步骤。计划只放在不进 git 的本地计划目录里，而注释会随仓库公开；
// 要写就直说这段代码做什么、为什么。只看注释，字符串和界面文案里的"第几步"不管。
// pnpm lint 里跑（CI 也跑 lint）。

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const SOURCE = /\.(m?[jt]sx?|css|html|ya?ml)$/;
const LEAKS = [
  /docs\/pm|按计划/,
  /\bstep\s*\d/i,
  /步骤\s*\d/,
  /第\s*[0-9一二三四五六七八九十]+\s*(轮|阶段)/,
  // shortcut: 第一步、第二步不查（输码登录这类两段式流程本来就这么写），计划里的头两步漏得掉；误伤太多时再按文件收紧
  /第\s*[三四五六七八九十]+\s*步/,
];
// 首次引导的步骤号（第 1 步到第 7 步）是产品里真有的步骤：引导相关的文件，和同一段注释里写了"引导"的可以用
const WIZARD_STEP = /第\s*\d+\s*步/;
const WIZARD_FILE = /onboarding|setup/;

/** 按连续的注释行分成一段一段 */
function commentsOf(file, text) {
  const start = /\.ya?ml$/.test(file) ? /(?:^|\s)#/ : /(?:^|\s)(?:\/\/|\/\*|<!--)/;
  let closer = null; // 在块注释里时，等着的结束符
  const blocks = [];
  text.split("\n").forEach((line, index) => {
    let comment = "";
    if (closer) {
      comment = line;
      if (line.includes(closer)) closer = null;
    } else {
      const hit = start.exec(line);
      if (!hit) return;
      comment = line.slice(hit.index);
      const open = hit[0].trim();
      const end = open === "/*" ? "*/" : open === "<!--" ? "-->" : null;
      if (end && !comment.includes(end, open.length)) closer = end;
    }
    const entry = { line: index + 1, comment: comment.trim() };
    const last = blocks.at(-1);
    if (last?.at(-1).line === index) last.push(entry);
    else blocks.push([entry]);
  });
  return blocks;
}

const files = execFileSync(
  "git",
  ["ls-files", "--cached", "--others", "--exclude-standard", "src", "demo", "scripts", ".github"],
  {
    encoding: "utf8",
  },
)
  .split("\n")
  .filter((file) => SOURCE.test(file));

let bad = 0;
for (const file of files) {
  for (const block of commentsOf(file, readFileSync(file, "utf8"))) {
    const wizard = WIZARD_FILE.test(file) || block.some(({ comment }) => comment.includes("引导"));
    for (const { line, comment } of block) {
      if (LEAKS.some((leak) => leak.test(comment)) || (WIZARD_STEP.test(comment) && !wizard)) {
        console.error(`${file}:${line}  ${comment}`);
        bad++;
      }
    }
  }
}
if (bad) {
  console.error(`\n${bad} 处注释写了内部计划的步骤。计划不进公开仓库，请改成直接说这段代码做什么、为什么。`);
  process.exit(1);
}
