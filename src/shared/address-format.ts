import { PREFIX_CHARS, randomInt, randomLocalPart } from "./random";
import { LOCAL_PART, WORD_FORMAT_MAX } from "./rules";
import { WORDS } from "./words";

const LONGEST_WORD = WORDS.reduce((longest, word) => (word.length > longest.length ? word : longest), "");

/**
 * 地址格式里认得的占位符。size 是它能取几种值（算"一共能拼出多少种地址"用），pick 随机取一个，
 * longest 是它最长会变成什么（保存前按最坏情况量一量地址会不会超长）。
 * 用 Map 而不是普通对象，免得 constructor 这类字被当成占位符。
 */
const PLACEHOLDERS = new Map([
  ["{word}", { size: WORDS.length, pick: () => WORDS[randomInt(WORDS.length)] ?? "", longest: LONGEST_WORD }],
  ["{num}", { size: 10, pick: () => String(randomInt(10)), longest: "9" }],
  ["{rand}", { size: PREFIX_CHARS.length, pick: () => randomLocalPart(1), longest: "x" }],
]);

/** 把格式拆成一块块：每个占位符（如 {word}）单独一块，占位符之间照抄的文字各算一块 */
const pieces = (format: string) => format.split(/(\{[^{}]*\})/).filter((piece) => piece !== "");

/**
 * 格式写得不对的几种情况，设置页按它显示提示（文字在页面的语言包里）：
 * empty 没写；noPlaceholder 一个占位符都没有（每个地址都一样）；badBrace 大括号没配对或占位符不认识；
 * badChar 出现了小写字母、数字和 . - _ 以外的字符；tooLong 字数超限，或最坏情况下拼出的地址超过 64 个字符；
 * badEdge 以 . - _ 开头或结尾；doubleDot 出现连续的两个点。
 */
export type FormatProblem = "empty" | "noPlaceholder" | "badBrace" | "badChar" | "tooLong" | "badEdge" | "doubleDot";

/** 管理员填的格式先去掉首尾空格、转成小写；查、存、拼地址用的都是这样处理过的值 */
export const normalizeFormat = (format: string) => format.trim().toLowerCase();

/** 查一个格式能不能用：没问题返回 null。传进来的要先过一遍 normalizeFormat */
export function formatProblem(format: string): FormatProblem | null {
  if (format === "") return "empty";
  if (format.length > WORD_FORMAT_MAX) return "tooLong";
  const parts = pieces(format);
  let placeholders = 0;
  for (const part of parts) {
    if (PLACEHOLDERS.has(part)) placeholders++;
    else if (/[{}]/.test(part)) return "badBrace";
    else if (!/^[a-z0-9._-]+$/.test(part)) return "badChar";
  }
  if (placeholders === 0) return "noPlaceholder";
  // 每个占位符都按最长的取值拼一遍，量最坏情况；字符前面查过了，到最后 LOCAL_PART 只会因为超过 64 个字符才不通过
  const worst = parts.map((part) => PLACEHOLDERS.get(part)?.longest ?? part).join("");
  if (/^[._-]|[._-]$/.test(worst)) return "badEdge";
  if (worst.includes("..")) return "doubleDot";
  return LOCAL_PART.test(worst) ? null : "tooLong";
}

/** 按格式拼出一个地址前缀。格式要先用 formatProblem 查过 */
export function generateFromFormat(format: string): string {
  return pieces(format)
    .map((part) => PLACEHOLDERS.get(part)?.pick() ?? part)
    .join("");
}

/** 这个格式一共能拼出多少种不同的前缀（各占位符的取值数相乘），设置页拿它提醒"容易重名" */
export function formatCombinations(format: string): number {
  return pieces(format).reduce((total, part) => total * (PLACEHOLDERS.get(part)?.size ?? 1), 1);
}
