import { describe, expect, it } from "vitest";

import { SAVED_SEARCH_NAME_MAX } from "../../shared/rules";
import { defaultSavedName, sameSavedSearch, validateSaved } from "./saved-searches";

const categories = [
  { id: 1, name: "收件箱", inbox: true },
  { id: 2, name: "工作", inbox: false },
];

describe("validateSaved", () => {
  it("只认正整数，别的当没写", () => {
    expect(validateSaved({ saved: 3 })).toEqual({ saved: 3 });
    expect(validateSaved({ saved: "3" })).toEqual({ saved: 3 });
    for (const saved of [0, -1, 1.5, "abc", undefined, null]) expect(validateSaved({ saved })).toEqual({});
  });
});

describe("sameSavedSearch", () => {
  const list = [
    { id: 1, terms: { unread: true as const } },
    { id: 2, terms: { from: "a" } },
    { id: 3, terms: { from: "a" } },
  ];

  it("条件完全一样才算，和写的顺序、没填的项无关", () => {
    expect(sameSavedSearch(list, { unread: true, q: undefined })?.id).toBe(1);
    expect(sameSavedSearch(list, { from: "b" })).toBeUndefined();
    expect(sameSavedSearch(list, { from: "a", unread: true })).toBeUndefined();
  });

  it("有几个一样的，先给网址里 saved 指的那个", () => {
    expect(sameSavedSearch(list, { from: "a" })?.id).toBe(2);
    expect(sameSavedSearch(list, { from: "a" }, 3)?.id).toBe(3);
    expect(sameSavedSearch(list, { from: "a" }, 1)?.id).toBe(2);
  });
});

describe("defaultSavedName", () => {
  it("用条件拼出来的写法当名字", () => {
    expect(defaultSavedName({ unread: true, place: "category:1" }, categories, "收件箱")).toBe("is:unread in:收件箱");
    expect(defaultSavedName({ q: "发票", place: "category:2" }, categories, "收件箱")).toBe("发票 in:工作");
  });

  it("太长就截到名字的上限，末尾不留空格", () => {
    const name = defaultSavedName({ from: "x".repeat(60) }, categories, "收件箱");
    expect(name.length).toBeLessThanOrEqual(SAVED_SEARCH_NAME_MAX);
    expect(name).toBe(`from:${"x".repeat(SAVED_SEARCH_NAME_MAX - 5)}`);
    expect(defaultSavedName({ q: `${"a".repeat(SAVED_SEARCH_NAME_MAX - 1)} b` }, categories, "收件箱")).toBe(
      "a".repeat(SAVED_SEARCH_NAME_MAX - 1),
    );
  });
});
