import { SEARCH_PLACE, SEARCH_TEXT_MAX } from "../../shared/rules";

/**
 * 搜索结果页的条件。网址里存的就是这些（可以收藏、分享），发给服务器的参数从它们换算出来。
 * 日期按本地时间的"天"存（YYYY-MM-DD，起止都含当天），大小按字节。
 */
export interface SearchTerms {
  /** 包含的字词：在发件人、收件人、主题、正文里找 */
  q?: string;
  from?: string;
  to?: string;
  subject?: string;
  since?: string;
  until?: string;
  larger?: number;
  smaller?: number;
  attachment?: true;
  unread?: true;
  starred?: true;
  /** archived、snoozed、unclaimed，或 category:分类编号；不写就是除回收站外的所有地方 */
  place?: string;
}

/** 一个"条件"标签对应哪几项：日期占起止两项，其余各占一项 */
const FIELDS = {
  from: ["from"],
  to: ["to"],
  subject: ["subject"],
  date: ["since", "until"],
  larger: ["larger"],
  smaller: ["smaller"],
  attachment: ["attachment"],
  unread: ["unread"],
  starred: ["starred"],
  place: ["place"],
} as const satisfies Record<string, readonly (keyof SearchTerms)[]>;
export type Condition = keyof typeof FIELDS;
const fieldsOf = (condition: Condition): readonly (keyof SearchTerms)[] => FIELDS[condition];

/** 用了哪些条件（包含的字词不算：它单独显示在搜索框里） */
export const conditionsOf = (terms: SearchTerms) =>
  (Object.keys(FIELDS) as Condition[]).filter((condition) =>
    fieldsOf(condition).some((field) => terms[field] !== undefined),
  );

/** 去掉一个条件，别的原样保留 */
export function withoutCondition(terms: SearchTerms, condition: Condition): SearchTerms {
  const next = { ...terms };
  for (const field of fieldsOf(condition)) next[field] = undefined;
  return next;
}

/** 什么都没填：搜不了 */
export const isEmptyTerms = (terms: SearchTerms) => Object.values(terms).every((value) => value === undefined);

const text = (value: unknown) => {
  // 网址里 ?q=123 会被读成数字
  const s =
    typeof value === "string" || typeof value === "number" ? String(value).trim().slice(0, SEARCH_TEXT_MAX) : "";
  return s || undefined;
};

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** "YYYY-MM-DD" → 那天本地零点；不是真有的日子返回 null */
export function parseDay(value: string) {
  const match = DAY.exec(value);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])];
  const date = new Date(year, month, day);
  return date.getFullYear() === year && date.getMonth() === month && date.getDate() === day ? date : null;
}

/** 本地的某一天 → "YYYY-MM-DD"（不能用 toISOString，那是 UTC，东八区早上会差一天） */
export const dayKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

const day = (value: unknown) => (typeof value === "string" && parseDay(value) ? value : undefined);
// 0 也认，和接口一致（大于 0 基本等于不过滤，小于 0 什么都查不到）；条件面板里 0 当没填，所以只有手写网址会带 0
const bytes = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
// 网址里 ?unread=true 或 ?unread=1 都认
const flag = (value: unknown) => (value === true || value === 1 ? true : undefined);
const place = (value: unknown) => (typeof value === "string" && SEARCH_PLACE.test(value) ? value : undefined);

/** 从网址参数里读出条件：不认识的、格式不对的当没写 */
export const termsFromSearch = (search: Record<string, unknown>): SearchTerms => ({
  q: text(search.q),
  from: text(search.from),
  to: text(search.to),
  subject: text(search.subject),
  since: day(search.since),
  until: day(search.until),
  larger: bytes(search.larger),
  smaller: bytes(search.smaller),
  attachment: flag(search.attachment),
  unread: flag(search.unread),
  starred: flag(search.starred),
  place: place(search.place),
});

/** 条件 → 搜索接口的参数（键的顺序固定，searchKey 靠它认"同一组条件"） */
export function searchApiQuery(terms: SearchTerms) {
  const since = terms.since ? parseDay(terms.since) : null;
  const until = terms.until ? parseDay(terms.until) : null;
  const query = {
    q: terms.q,
    from: terms.from,
    to: terms.to,
    subject: terms.subject,
    since: since ? String(since.getTime()) : undefined,
    // 截止日含当天，接口的 until 不含：取第二天零点
    until: until ? String(new Date(until.getFullYear(), until.getMonth(), until.getDate() + 1).getTime()) : undefined,
    largerThan: terms.larger?.toString(),
    smallerThan: terms.smaller?.toString(),
    attachment: terms.attachment && "1",
    unread: terms.unread && "1",
    starred: terms.starred && "1",
    place: terms.place,
  };
  return Object.fromEntries(Object.entries(query).filter(([, value]) => value)) as Record<string, string>;
}

/** 同一组条件得到同一个字符串：放进查询缓存的键里 */
export const searchKey = (terms: SearchTerms) => JSON.stringify(searchApiQuery(terms));

export type QuickRange = "week" | "month" | "year";

/** 最近 7 天、最近 30 天（都含今天）、一年内：从哪一天起 */
export function quickSince(range: QuickRange, now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (range === "week") start.setDate(start.getDate() - 6);
  else if (range === "month") start.setDate(start.getDate() - 29);
  else start.setFullYear(start.getFullYear() - 1);
  return dayKey(start);
}

const UNIT_BYTES = { KB: 1024, MB: 1024 * 1024 } as const;

/** 大小输入框里填的内容：数字照打的存着，单位另选 */
export interface SizeField {
  value: string;
  unit: keyof typeof UNIT_BYTES;
}

/** 字节数 → 输入框里的数和单位：正好是整数个 MB 就用 MB，否则用 KB。一位小数写不准的就多写几位，免得再点"应用"时条件悄悄变了 */
export function toField(bytes: number | undefined): SizeField {
  if (bytes === undefined) return { value: "", unit: "MB" };
  if (bytes >= UNIT_BYTES.MB && bytes % UNIT_BYTES.MB === 0) {
    return { value: String(bytes / UNIT_BYTES.MB), unit: "MB" };
  }
  const kb = bytes / UNIT_BYTES.KB;
  const short = Number(kb.toFixed(1));
  return { value: String(Math.round(short * UNIT_BYTES.KB) === bytes ? short : kb), unit: "KB" };
}

/** 输入框里的数 → 字节；空的、不是正数的当没填 */
export function toBytes({ value, unit }: SizeField) {
  const n = Number(value.replace(",", "."));
  return n > 0 ? Math.round(n * UNIT_BYTES[unit]) : undefined;
}
