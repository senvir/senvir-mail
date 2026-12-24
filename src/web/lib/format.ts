import type { Language } from "@/i18n";

const locale = (language: string) => (language.startsWith("zh") ? "zh-CN" : "en-US");

const formatters = new Map<string, Intl.DateTimeFormat>();

/** 同一种语言、同一套写法的格式化器只建一次：列表每一行、每次渲染都要格式化，现建很慢 */
function formatter(language: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale(language)} ${JSON.stringify(options)}`;
  let cached = formatters.get(key);
  if (!cached) {
    cached = new Intl.DateTimeFormat(locale(language), options);
    formatters.set(key, cached);
  }
  return cached;
}

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

const CLOCK: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit", hour12: false };

/**
 * 列表里的短时间：今天只显示几点几分，昨天显示"昨天"，今年显示月日，更早显示年月日。
 * yesterday 是"昨天"这个词（由调用方按当前语言给）。
 */
export function formatListTime(ms: number, language: Language | string, yesterday: string, now = new Date()): string {
  const date = new Date(ms);
  if (sameDay(date, now)) return formatter(language, CLOCK).format(date);
  const dayBefore = new Date(now);
  dayBefore.setDate(now.getDate() - 1);
  if (sameDay(date, dayBefore)) return yesterday;
  if (date.getFullYear() === now.getFullYear()) {
    return formatter(language, { month: "short", day: "numeric" }).format(date);
  }
  return formatter(language, { year: "numeric", month: "numeric", day: "numeric" }).format(date);
}

/** 提醒时间：今天只显示几点几分，其他日子带上日期和星期（不是今年再带年份） */
export function formatSnoozeTime(ms: number, language: Language | string, now = new Date()): string {
  const date = new Date(ms);
  const time = formatter(language, CLOCK).format(date);
  if (sameDay(date, now)) return time;
  const day = formatter(language, {
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
    month: "short",
    day: "numeric",
    weekday: "short",
  }).format(date);
  return `${day} ${time}`;
}

/** 只到"哪一天"的日期：今年的显示月日，更早的带上年份 */
export function formatDay(ms: number, language: Language | string, now = new Date()): string {
  const date = new Date(ms);
  return formatter(
    language,
    date.getFullYear() === now.getFullYear()
      ? { month: "long", day: "numeric" }
      : { year: "numeric", month: "long", day: "numeric" },
  ).format(date);
}

/** 读信时的完整时间：年月日加时分 */
export function formatFullTime(ms: number, language: Language | string): string {
  return formatter(language, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(ms));
}

/** 把邮箱地址拆成 @ 前后两段（后一段带着 @）：页面上前一段深、后一段浅 */
export function splitAddress(address: string): [local: string, domain: string] {
  const at = address.lastIndexOf("@");
  return [address.slice(0, at), address.slice(at)];
}

/** 地址或备注里含有搜索词；词是空的就都算。词要调用方先转成小写（地址本来就是小写） */
export function matchesAddress(item: { address: string; memo: string }, needle: string): boolean {
  return !needle || item.address.includes(needle) || item.memo.toLowerCase().includes(needle);
}

/** 邮箱列表的排序：有未读的在前，再按地址 */
export function unreadFirst(a: { unread: number; address: string }, b: { unread: number; address: string }): number {
  return Number(b.unread > 0) - Number(a.unread > 0) || a.address.localeCompare(b.address);
}

/** 文件大小：B / KB / MB / GB，最多一位小数（整数就不带小数：500 MB、10 GB） */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / 1024 / 1024;
  const [value, unit] = mb < 1024 ? [mb, "MB"] : [mb / 1024, "GB"];
  return `${Number(value.toFixed(1))} ${unit}`;
}
