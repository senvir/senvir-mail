import { describe, expect, it } from "vitest";

import {
  conditionsOf,
  dayKey,
  parseDay,
  quickSince,
  searchApiQuery,
  searchKey,
  termsFromSearch,
  toBytes,
  toField,
  withoutCondition,
} from "./search-terms";

// 日期按本地时间算，期望值也用本地时间造，在哪个时区跑结果都一样
const midnight = (year: number, month: number, day: number) => String(new Date(year, month - 1, day).getTime());

describe("termsFromSearch", () => {
  it("文字去掉首尾空格、最多 100 个字；网址里读成数字的也当文字", () => {
    expect(termsFromSearch({ q: "  hi  ", from: 123, subject: "x".repeat(150) })).toEqual({
      q: "hi",
      from: "123",
      subject: "x".repeat(100),
    });
    expect(termsFromSearch({ q: "   ", to: "" })).toEqual({});
  });

  it("不是真有的日子、格式不对的值、不认识的地方都当没写", () => {
    expect(
      termsFromSearch({
        since: "2026-02-30",
        until: "2026-1-5",
        larger: -1,
        smaller: 1.5,
        place: "inbox",
        unread: "yes",
      }),
    ).toEqual({});
  });

  it("日期只认 1971 到 9998 年：手写网址里更早的、更晚的当没写", () => {
    expect(termsFromSearch({ since: "1960-01-01", until: "9999-12-31" })).toEqual({});
    expect(termsFromSearch({ since: "1970-12-31", until: "10000-01-01" })).toEqual({});
    expect(termsFromSearch({ since: "1971-01-01", until: "9998-12-31" })).toEqual({
      since: "1971-01-01",
      until: "9998-12-31",
    });
  });

  it("大小最大到 8.64e15（和接口一致），再大的当没写", () => {
    expect(termsFromSearch({ larger: 8.64e15, smaller: 8.64e15 + 2 })).toEqual({ larger: 8.64e15 });
  });

  it("标准写法照认", () => {
    expect(
      termsFromSearch({
        since: "2026-12-01",
        until: "2026-12-31",
        larger: 1024,
        smaller: 0,
        attachment: true,
        unread: 1,
        starred: true,
        place: "category:3",
      }),
    ).toEqual({
      since: "2026-12-01",
      until: "2026-12-31",
      larger: 1024,
      smaller: 0,
      attachment: true,
      unread: true,
      starred: true,
      place: "category:3",
    });
  });
});

describe("searchApiQuery", () => {
  it("起始日取当天零点，截止日取第二天零点（接口的截止时间不含）", () => {
    expect(searchApiQuery({ since: "2026-12-17", until: "2026-12-31" })).toEqual({
      since: midnight(2026, 12, 17),
      until: midnight(2027, 1, 1),
    });
  });

  it("没填的不发，大小和开关换成接口的写法", () => {
    expect(
      searchApiQuery({
        q: "发票",
        larger: 5,
        smaller: 2048,
        attachment: true,
        unread: true,
        starred: true,
        place: "archived",
      }),
    ).toEqual({
      q: "发票",
      largerThan: "5",
      smallerThan: "2048",
      attachment: "1",
      unread: "1",
      starred: "1",
      place: "archived",
    });
    expect(searchApiQuery({})).toEqual({});
  });

  it("同一组条件的缓存键一样，和填写的先后无关", () => {
    expect(searchKey({ unread: true, q: "a" })).toBe(searchKey({ q: "a", unread: true }));
    expect(searchKey({ q: "a" })).not.toBe(searchKey({ q: "b" }));
  });
});

describe("条件标签", () => {
  it("包含的字词不算条件，日期的起止合算一个", () => {
    expect(conditionsOf({ q: "a", since: "2026-01-01", until: "2026-02-01", unread: true })).toEqual([
      "date",
      "unread",
    ]);
  });

  it("去掉一个条件，别的原样保留", () => {
    expect(withoutCondition({ q: "a", from: "x", since: "2026-01-01", until: "2026-02-01" }, "date")).toEqual({
      q: "a",
      from: "x",
    });
  });
});

describe("日期换算", () => {
  const now = new Date(2026, 11, 18, 15, 30);

  it("最近 7 天、30 天都含今天，一年内是去年的今天", () => {
    expect(quickSince("week", now)).toBe("2026-12-12");
    expect(quickSince("month", now)).toBe("2026-11-19");
    expect(quickSince("year", now)).toBe("2025-12-18");
  });

  it("跨年也对", () => {
    expect(quickSince("week", new Date(2026, 0, 3))).toBe("2025-12-28");
  });

  it("天和字符串互相换算，没有的日子不认", () => {
    const date = parseDay("2026-03-09");
    expect(date && dayKey(date)).toBe("2026-03-09");
    expect(parseDay("2026-02-29")).toBeNull();
    expect(parseDay("2024-02-29")).not.toBeNull();
    expect(parseDay("1970-12-31")).toBeNull();
    expect(parseDay("1971-01-01")).not.toBeNull();
    expect(parseDay("9998-12-31")).not.toBeNull();
    expect(parseDay("9999-01-01")).toBeNull();
  });
});

describe("大小输入框", () => {
  it("字节数填进输入框再点应用，条件不会悄悄变（小到不足 0.1 KB 的、不是一位小数的也一样）", () => {
    for (const bytes of [1, 10, 1000, 1024, 1280, 1536, 52429, 1048576, 1572864, 5 * 1048576, 1234567]) {
      expect(toBytes(toField(bytes))).toBe(bytes);
    }
  });

  it("整数个 MB 写成 MB，其余写成 KB，能一位小数写准的就写一位", () => {
    expect(toField(5 * 1048576)).toEqual({ value: "5", unit: "MB" });
    expect(toField(1536)).toEqual({ value: "1.5", unit: "KB" });
    expect(toField(undefined)).toEqual({ value: "", unit: "MB" });
  });

  it("逗号当小数点；空的、负的、不是数的当没填", () => {
    expect(toBytes({ value: "1,5", unit: "KB" })).toBe(1536);
    expect(toBytes({ value: "", unit: "MB" })).toBeUndefined();
    expect(toBytes({ value: "-3", unit: "MB" })).toBeUndefined();
    expect(toBytes({ value: "abc", unit: "KB" })).toBeUndefined();
  });
});
