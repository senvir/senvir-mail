import { describe, expect, it } from "vitest";

import { formatCombinations, formatProblem, generateFromFormat } from "../shared/address-format";
import { randomInt } from "../shared/random";
import { LOCAL_PART, RESERVED_LOCAL_PARTS, WORD_FORMATS } from "../shared/rules";
import { WORDS } from "../shared/words";

describe("单词表", () => {
  it("都是 4 到 7 个小写字母，没有重复，也没有留给域名管理者的地址", () => {
    expect(WORDS.length).toBeGreaterThanOrEqual(1000);
    expect(WORDS.filter((word) => !/^[a-z]{4,7}$/.test(word))).toEqual([]);
    expect(new Set(WORDS).size).toBe(WORDS.length);
    expect(WORDS.filter((word) => RESERVED_LOCAL_PARTS.has(word))).toEqual([]);
  });
});

describe("地址格式", () => {
  it("内置格式和自己拼的合规格式都能用，拼出来的地址都合规", () => {
    // constructor 这类字照抄，不能被当成占位符
    for (const format of [...WORD_FORMATS, "tmp-{word}-{num}{num}", "{rand}{rand}{rand}", "constructor_{word}.x"]) {
      expect(formatProblem(format)).toBeNull();
      for (let i = 0; i < 200; i++) expect(generateFromFormat(format)).toMatch(LOCAL_PART);
    }
  });

  it("说得出哪里不对", () => {
    expect(formatProblem("")).toBe("empty");
    expect(formatProblem("abc")).toBe("noPlaceholder");
    expect(formatProblem("{foo}-{word}")).toBe("badBrace");
    expect(formatProblem("{word")).toBe("badBrace");
    expect(formatProblem("a b{word}")).toBe("badChar");
    expect(formatProblem("{word}+{num}")).toBe("badChar");
    expect(formatProblem("-{word}")).toBe("badEdge");
    expect(formatProblem("{word}.")).toBe("badEdge");
    expect(formatProblem("{word}..{num}")).toBe("doubleDot");
    // 最长的词有 7 个字母，10 个词连起来最长 70 位，超过地址允许的 64 位
    expect(formatProblem("{word}".repeat(10))).toBe("tooLong");
    expect(formatProblem(`{num}${"x".repeat(100)}`)).toBe("tooLong");
  });

  it("组合数是各占位符能取的个数相乘", () => {
    expect(formatCombinations("{word}.{word}")).toBe(WORDS.length ** 2);
    expect(formatCombinations("{word}-{num}{num}{num}{num}")).toBe(WORDS.length * 10_000);
    expect(formatCombinations("x{rand}")).toBe(31);
  });

  it("随机整数不出范围", () => {
    const seen = new Set(Array.from({ length: 500 }, () => randomInt(7)));
    expect([...seen].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });
});
