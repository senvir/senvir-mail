import { parseDay, type SearchTerms } from "../../shared/search-terms";

// 条件的读取和校验前后端共用，在 shared 里；这里转出去，前端别处照旧从这里引
export { calendarDay, isEmptyTerms, parseDay, type SearchTerms, termsFromSearch } from "../../shared/search-terms";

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

/** 本地的某一天 → "YYYY-MM-DD"（不能用 toISOString，那是 UTC，东八区早上会差一天） */
export const dayKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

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
