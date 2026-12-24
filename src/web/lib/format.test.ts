import { describe, expect, it } from "vitest";

import { formatDay, formatFullTime, formatListTime, formatSnoozeTime } from "./format";

const now = new Date(2026, 11, 23, 15, 30);
const at = (...args: [number, number, number, number?, number?]) => new Date(...args).getTime();

describe("时间格式化和直接用 toLocale*String 的结果一样（缓存格式化器不改输出）", () => {
  for (const [language, locale] of [
    ["zh-CN", "zh-CN"],
    ["en", "en-US"],
  ] as const) {
    it(language, () => {
      const clock = { hour: "2-digit", minute: "2-digit", hour12: false } as const;
      const today = at(2026, 11, 23, 9, 5);
      const lastYear = at(2025, 2, 4, 21, 45);
      const thisYear = at(2026, 4, 6, 8, 0);

      expect(formatListTime(today, language, "昨天", now)).toBe(new Date(today).toLocaleTimeString(locale, clock));
      expect(formatListTime(thisYear, language, "昨天", now)).toBe(
        new Date(thisYear).toLocaleDateString(locale, { month: "short", day: "numeric" }),
      );
      expect(formatListTime(lastYear, language, "昨天", now)).toBe(
        new Date(lastYear).toLocaleDateString(locale, { year: "numeric", month: "numeric", day: "numeric" }),
      );
      expect(formatListTime(at(2026, 11, 22, 10, 0), language, "昨天", now)).toBe("昨天");

      expect(formatSnoozeTime(today, language, now)).toBe(new Date(today).toLocaleTimeString(locale, clock));
      expect(formatSnoozeTime(lastYear, language, now)).toBe(
        `${new Date(lastYear).toLocaleDateString(locale, { year: "numeric", month: "short", day: "numeric", weekday: "short" })} ${new Date(lastYear).toLocaleTimeString(locale, clock)}`,
      );

      expect(formatDay(thisYear, language, now)).toBe(
        new Date(thisYear).toLocaleDateString(locale, { month: "long", day: "numeric" }),
      );
      expect(formatDay(lastYear, language, now)).toBe(
        new Date(lastYear).toLocaleDateString(locale, { year: "numeric", month: "long", day: "numeric" }),
      );

      expect(formatFullTime(lastYear, language)).toBe(
        new Date(lastYear).toLocaleString(locale, {
          year: "numeric",
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        }),
      );
    });
  }
});
