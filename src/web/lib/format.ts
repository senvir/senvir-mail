import type { Language } from "@/i18n";

const locale = (language: string) => (language.startsWith("zh") ? "zh-CN" : "en-US");

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/**
 * 列表里的短时间：今天只显示几点几分，昨天显示"昨天"，今年显示月日，更早显示年月日。
 * yesterday 是"昨天"这个词（由调用方按当前语言给）。
 */
export function formatListTime(ms: number, language: Language | string, yesterday: string, now = new Date()): string {
  const date = new Date(ms);
  if (sameDay(date, now)) {
    return date.toLocaleTimeString(locale(language), { hour: "2-digit", minute: "2-digit", hour12: false });
  }
  const dayBefore = new Date(now);
  dayBefore.setDate(now.getDate() - 1);
  if (sameDay(date, dayBefore)) return yesterday;
  if (date.getFullYear() === now.getFullYear()) {
    return date.toLocaleDateString(locale(language), { month: "short", day: "numeric" });
  }
  return date.toLocaleDateString(locale(language), { year: "numeric", month: "numeric", day: "numeric" });
}

/** 提醒时间：今天只显示几点几分，其他日子带上日期和星期（不是今年再带年份） */
export function formatSnoozeTime(ms: number, language: Language | string, now = new Date()): string {
  const date = new Date(ms);
  const time = date.toLocaleTimeString(locale(language), { hour: "2-digit", minute: "2-digit", hour12: false });
  if (sameDay(date, now)) return time;
  const day = date.toLocaleDateString(locale(language), {
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
    month: "short",
    day: "numeric",
    weekday: "short",
  });
  return `${day} ${time}`;
}

/** 只到"哪一天"的日期：今年的显示月日，更早的带上年份 */
export function formatDay(ms: number, language: Language | string, now = new Date()): string {
  const date = new Date(ms);
  return date.toLocaleDateString(
    locale(language),
    date.getFullYear() === now.getFullYear()
      ? { month: "long", day: "numeric" }
      : { year: "numeric", month: "long", day: "numeric" },
  );
}

/** 读信时的完整时间：年月日加时分 */
export function formatFullTime(ms: number, language: Language | string): string {
  return new Date(ms).toLocaleString(locale(language), {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/** 把邮箱地址拆成 @ 前后两段（后一段带着 @）：页面上前一段深、后一段浅 */
export function splitAddress(address: string): [local: string, domain: string] {
  const at = address.lastIndexOf("@");
  return [address.slice(0, at), address.slice(at)];
}

/** 文件大小：B / KB / MB / GB，最多一位小数（整数就不带小数：500 MB、10 GB） */
export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / 1024 / 1024;
  const [value, unit] = mb < 1024 ? [mb, "MB"] : [mb / 1024, "GB"];
  return `${Number(value.toFixed(1))} ${unit}`;
}
