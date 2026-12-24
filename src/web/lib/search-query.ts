import { INBOX_CATEGORY_ID, SEARCH_PLACE, SEARCH_TEXT_MAX, SEARCH_WORDS_MAX } from "../../shared/rules";
import { splitSearchWords } from "../../shared/search-words";
import { categoryLabel } from "./categories";
import { dayKey, parseDay, type SearchTerms } from "./search-terms";

/** 搜索框里最多能输入多少字：字词加上各种写法，比单个值的上限（SEARCH_TEXT_MAX）长得多 */
export const SEARCH_INPUT_MAX = 500;

/** 要用到的分类信息：编号、名字、是不是收件箱 */
export interface PlaceCategory {
  id: number;
  name: string;
  inbox: boolean;
}

/** 输入里没生效的地方，界面上提示一句 */
export type SearchIssue =
  | { kind: "date" | "size" | "place" | "flag"; token: string }
  | { kind: "repeat"; prefix: string }
  | { kind: "tooMany" };

// 写法的前缀只认英文字母；中文输入法打出来的全角冒号也认
const WRITING = /^([A-Za-z]+)[:：]([\s\S]*)$/;
const PREFIXES = ["from", "to", "subject", "after", "before", "larger", "smaller", "has", "is", "in"];

const addDays = (day: string, delta: number) => {
  const date = parseDay(day);
  return date ? dayKey(new Date(date.getFullYear(), date.getMonth(), date.getDate() + delta)) : undefined;
};

/** 日期：2026-12-01 或 2026/12/01（月、日可以只写一位）。不是真有的日子返回 undefined */
function looseDay(value: string) {
  const match = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(value);
  if (!match) return undefined;
  const day = `${match[1]}-${(match[2] ?? "").padStart(2, "0")}-${(match[3] ?? "").padStart(2, "0")}`;
  return parseDay(day) ? day : undefined;
}

const UNIT = { k: 1024, m: 1024 * 1024 } as const;

/** 大小：5M、500K（不分大小写，也可以写成 5MB），按 1024 算；不写单位按字节 */
function sizeBytes(value: string) {
  const match = /^(\d+(?:[.,]\d+)?)([km]b?)?$/i.exec(value);
  if (!match) return undefined;
  const unit = match[2]?.[0]?.toLowerCase() as keyof typeof UNIT | undefined;
  const bytes = Math.round(Number((match[1] ?? "").replace(",", ".")) * (unit ? UNIT[unit] : 1));
  return Number.isSafeInteger(bytes) ? bytes : undefined;
}

/** 大小写成最短的写法，再解析回来是同一个数 */
function sizeText(bytes: number) {
  if (bytes > 0 && bytes % UNIT.m === 0) return `${bytes / UNIT.m}M`;
  if (bytes > 0 && bytes % UNIT.k === 0) return `${bytes / UNIT.k}K`;
  return String(bytes);
}

/** in: 后面的值 → 搜索接口的"在哪"。写不出来返回 undefined */
function placeOf(value: string, categories: readonly PlaceCategory[], inboxLabel: string) {
  const lower = value.toLowerCase();
  if (lower === "inbox") return `category:${INBOX_CATEGORY_ID}`;
  // archived、snoozed、unclaimed，以及分类已被删除时回显出来的 category:编号
  if (SEARCH_PLACE.test(lower)) return lower;
  const found = categories.find((category) => categoryLabel(category, inboxLabel).toLowerCase() === lower);
  return found ? `category:${found.id}` : undefined;
}

/**
 * 搜索框里的一串字 → 条件和普通字词。能认的写法见 PREFIXES；前缀不分大小写。
 * 不认识的前缀（拼错的 form:）、加了引号的整个词，都当普通字词；没写完的（from:）不算；
 * 值写错的不生效，提示一句。同一个条件写了两次，后写的算，也提示一句。
 * 普通字词原样（带引号）放进 q，一共最多 SEARCH_WORDS_MAX 个，多出的不算，也提示。
 */
export function parseSearchInput(
  input: string,
  categories: readonly PlaceCategory[],
  inboxLabel: string,
): { terms: SearchTerms; issues: SearchIssue[] } {
  const terms: SearchTerms = {};
  const issues: SearchIssue[] = [];
  const plain: string[] = [];
  const set = <K extends keyof SearchTerms>(prefix: string, key: K, value: SearchTerms[K]) => {
    if (terms[key] !== undefined && terms[key] !== value) issues.push({ kind: "repeat", prefix });
    terms[key] = value;
  };

  for (const word of splitSearchWords(input)) {
    const match = word.quoted ? null : WRITING.exec(word.value);
    const prefix = match?.[1]?.toLowerCase() ?? "";
    if (!match || !PREFIXES.includes(prefix)) {
      plain.push(word.raw);
      continue;
    }
    const value = (match[2] ?? "").trim();
    if (!value) continue;
    const bad = (kind: "date" | "size" | "place" | "flag") => issues.push({ kind, token: `${prefix}:${value}` });
    const lower = value.toLowerCase();

    if (prefix === "from" || prefix === "to" || prefix === "subject") {
      set(prefix, prefix, value.slice(0, SEARCH_TEXT_MAX));
    } else if (prefix === "after" || prefix === "before") {
      const day = looseDay(value);
      // before: 不含当天，条件里的截止日含当天，所以往前推一天
      const end = prefix === "before" && day ? addDays(day, -1) : undefined;
      if (!day) bad("date");
      else if (prefix === "after") set(prefix, "since", day);
      else set(prefix, "until", end);
    } else if (prefix === "larger" || prefix === "smaller") {
      const bytes = sizeBytes(value);
      if (bytes === undefined) bad("size");
      else set(prefix, prefix, bytes);
    } else if (prefix === "has") {
      if (lower === "attachment") set(prefix, "attachment", true);
      else bad("flag");
    } else if (prefix === "is") {
      if (lower === "unread" || lower === "starred") set(prefix, lower, true);
      else bad("flag");
    } else {
      const place = placeOf(value, categories, inboxLabel);
      if (place) set(prefix, "place", place);
      else bad("place");
    }
  }

  if (plain.length > SEARCH_WORDS_MAX) issues.push({ kind: "tooMany" });
  const q = plain.slice(0, SEARCH_WORDS_MAX).join(" ").slice(0, SEARCH_TEXT_MAX).trim();
  if (q) terms.q = q;
  return { terms, issues };
}

/** 写法里的值：有空白就加引号。值里的引号去掉（写法里没有转义，留着会把后面的字都圈进去） */
function quoted(value: string) {
  const clean = value.replace(/["“”]/g, "").trim();
  return /\s/.test(clean) ? `"${clean}"` : clean;
}

/**
 * 条件 → 搜索框里的写法（parseSearchInput 的反过来），回到 ⌘K 改搜索时填进输入框。
 * 条件按固定顺序排，字词在最前面。截止日条件含当天，写法里的 before: 不含，所以往后推一天
 */
export function termsToText(terms: SearchTerms, categories: readonly PlaceCategory[], inboxLabel: string) {
  const parts: (string | undefined)[] = [terms.q];
  const add = (prefix: string, value: string | undefined) => {
    const text = value === undefined ? "" : quoted(value);
    if (text) parts.push(`${prefix}:${text}`);
  };
  add("from", terms.from);
  add("to", terms.to);
  add("subject", terms.subject);
  add("after", terms.since);
  add("before", terms.until ? addDays(terms.until, 1) : undefined);
  add("larger", terms.larger === undefined ? undefined : sizeText(terms.larger));
  add("smaller", terms.smaller === undefined ? undefined : sizeText(terms.smaller));
  if (terms.attachment) parts.push("has:attachment");
  if (terms.unread) parts.push("is:unread");
  if (terms.starred) parts.push("is:starred");
  if (terms.place?.startsWith("category:")) {
    const category = categories.find((item) => `category:${item.id}` === terms.place);
    // 分类已删除、或还没加载出来：写成 category:编号，照样能认回来
    add("in", category ? categoryLabel(category, inboxLabel) : terms.place);
  } else {
    add("in", terms.place);
  }
  return parts.filter(Boolean).join(" ");
}
