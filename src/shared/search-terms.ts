import { SEARCH_NUMBER_MAX, SEARCH_PLACE, SEARCH_TEXT_MAX } from "./rules";

/**
 * 搜索结果页的条件。网址里存的就是这些（可以收藏、分享），常用搜索存在服务器上的也是这些，
 * 发给搜索接口的参数从它们换算出来（前端的 search-terms.ts）。
 * 日期按本地时间的"天"存（YYYY-MM-DD，起止都含当天），大小按字节。
 * 这个文件前后端共用：读网址和校验常用搜索都走 termsFromSearch，规则只有这一份。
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

/** 什么都没填：搜不了 */
export const isEmptyTerms = (terms: SearchTerms) => Object.values(terms).every((value) => value === undefined);

const text = (value: unknown) => {
  // 网址里 ?q=123 会被读成数字
  const s =
    typeof value === "string" || typeof value === "number" ? String(value).trim().slice(0, SEARCH_TEXT_MAX) : "";
  return s || undefined;
};

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** "YYYY-MM-DD" → 那天本地零点；不是真有的日子返回 null，不管年份 */
export function calendarDay(value: string) {
  const match = DAY.exec(value);
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])];
  const date = new Date(year, month, day);
  return date.getFullYear() === year && date.getMonth() === month && date.getDate() === day ? date : null;
}

/**
 * 条件里能认的年份范围。早的一头：1970 年的日期在东半球换成毫秒数是负的，搜索接口不收；
 * 晚的一头：9999-12-31 作截止日，回显成 before: 要往后推一天，成了 5 位数的年份，认不回来
 */
export const DAY_YEARS = { min: 1971, max: 9998 };

/** 条件里的日期："YYYY-MM-DD" → 那天本地零点；不是真有的日子、年份不在 DAY_YEARS 里返回 null */
export function parseDay(value: string) {
  const date = calendarDay(value);
  return date && date.getFullYear() >= DAY_YEARS.min && date.getFullYear() <= DAY_YEARS.max ? date : null;
}

const day = (value: unknown) => (typeof value === "string" && parseDay(value) ? value : undefined);
// 0 也认，和接口一致（大于 0 基本等于不过滤，小于 0 什么都查不到）；条件面板里 0 当没填，所以只有手写网址会带 0
const bytes = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= SEARCH_NUMBER_MAX
    ? value
    : undefined;
// 网址里 ?unread=true 或 ?unread=1 都认
const flag = (value: unknown) => (value === true || value === 1 ? true : undefined);
const place = (value: unknown) => (typeof value === "string" && SEARCH_PLACE.test(value) ? value : undefined);

/** 从网址参数（或存下来的条件）里读出条件：不认识的、格式不对的当没写 */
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
