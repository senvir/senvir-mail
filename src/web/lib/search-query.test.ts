import { describe, expect, it } from "vitest";

import { SEARCH_WORDS_MAX } from "../../shared/rules";
import { splitSearchWords } from "../../shared/search-words";
import { type PlaceCategory, parseSearchInput, termsToText } from "./search-query";
import { searchApiQuery } from "./search-terms";

const CATEGORIES: PlaceCategory[] = [
  { id: 1, name: "", inbox: true },
  { id: 7, name: "工作 邮件", inbox: false },
];
const parse = (input: string) => parseSearchInput(input, CATEGORIES, "收件箱");
const midnight = (year: number, month: number, day: number) => String(new Date(year, month - 1, day).getTime());

describe("拆词", () => {
  const values = (input: string) => splitSearchWords(input).map((word) => word.value);

  it("空白（含全角空格）隔开，引号里的不拆，中文引号也算", () => {
    expect(values("  github　发票 \t x ")).toEqual(["github", "发票", "x"]);
    expect(values('"github 发票" x')).toEqual(["github 发票", "x"]);
    expect(values("“月度 账单” x")).toEqual(["月度 账单", "x"]);
  });

  it("引号可以出现在词中间；没写结束引号的，到末尾都算引号里；空引号丢掉", () => {
    expect(values('subject:"月度 账单" a')).toEqual(["subject:月度 账单", "a"]);
    expect(values('a "b c')).toEqual(["a", "b c"]);
    expect(values('a "" b')).toEqual(["a", "b"]);
    expect(values("")).toEqual([]);
  });

  it("raw 保留原样写法，能原样再拆出同一个词；整个词加了引号的标出来", () => {
    const [word] = splitSearchWords("“月度 账单”");
    expect(word).toEqual({ raw: "“月度 账单”", value: "月度 账单", quoted: true });
    expect(splitSearchWords(word?.raw ?? "")).toEqual([word]);
    expect(splitSearchWords('from:"a b"')[0]?.quoted).toBe(false);
  });
});

describe("认写法", () => {
  it("每种现有条件都有写法", () => {
    const { terms, issues } = parse(
      "from:github to:work@ subject:invoice after:2026-12-01 before:2026-12-24 larger:5M smaller:500K has:attachment is:unread is:starred in:archived",
    );
    expect(issues).toEqual([]);
    expect(terms).toEqual({
      from: "github",
      to: "work@",
      subject: "invoice",
      since: "2026-12-01",
      // before 不含当天，条件里的截止日含当天
      until: "2026-12-23",
      larger: 5 * 1024 * 1024,
      smaller: 500 * 1024,
      attachment: true,
      unread: true,
      starred: true,
      place: "archived",
    });
  });

  it("前缀不分大小写；全角冒号和中文引号也认，结果和英文符号一样", () => {
    expect(parse("FROM:github")).toEqual(parse("from:github"));
    expect(parse("from：github")).toEqual(parse("from:github"));
    expect(parse("subject:“月度 账单”")).toEqual(parse('subject:"月度 账单"'));
    expect(parse('subject:"月度 账单"').terms).toEqual({ subject: "月度 账单" });
  });

  it("普通字词原样放进 q（引号保留），写法和字词可以混着写", () => {
    expect(parse('github "发票 号码" is:unread').terms).toEqual({ q: 'github "发票 号码"', unread: true });
    expect(parse("github 发票").terms).toEqual({ q: "github 发票" });
  });

  it("不认识的前缀、整个词加了引号的写法都当普通字词；没写完的写法不算", () => {
    expect(parse("form:github")).toEqual({ terms: { q: "form:github" }, issues: [] });
    expect(parse('"from:github"').terms).toEqual({ q: '"from:github"' });
    expect(parse("发票：123").terms).toEqual({ q: "发票：123" });
    expect(parse("from: is:").terms).toEqual({});
  });

  it("日期：after 含当天，before 不含当天；也认斜杠和一位的月日", () => {
    expect(parse("after:2026/12/01 before:2026-1-5").terms).toEqual({ since: "2026-12-01", until: "2026-01-04" });
    // 月初往前推一天跨月、跨年也对
    expect(parse("before:2026-03-01").terms.until).toBe("2026-02-28");
    expect(parse("before:2026-01-01").terms.until).toBe("2025-12-31");
  });

  it("日期边界：after:12-01 before:12-03 换成接口参数，12-01、12-02 在内，12-03 不在", () => {
    expect(searchApiQuery(parse("after:2026-12-01 before:2026-12-03").terms)).toEqual({
      since: midnight(2026, 12, 1),
      until: midnight(2026, 12, 3),
    });
  });

  it("大小：K、M 不分大小写，按 1024 算，不写单位按字节", () => {
    expect(parse("larger:5m smaller:2KB").terms).toEqual({ larger: 5 * 1048576, smaller: 2048 });
    expect(parse("larger:1.5K").terms.larger).toBe(1536);
    expect(parse("larger:100").terms.larger).toBe(100);
  });

  it("in: 认 archived、snoozed、unclaimed、inbox、分类名（含界面上的收件箱、带空格要加引号）", () => {
    expect(parse("in:snoozed").terms.place).toBe("snoozed");
    expect(parse("in:UNCLAIMED").terms.place).toBe("unclaimed");
    expect(parse("in:inbox").terms.place).toBe("category:1");
    expect(parse("in:收件箱 is:unread").terms).toEqual({ place: "category:1", unread: true });
    expect(parse('in:"工作 邮件"').terms.place).toBe("category:7");
    expect(parse("in:archived").terms.place).toBe("archived");
  });
});

describe("提示", () => {
  it("值写错的条件不生效，其余照常，提示是哪一条", () => {
    const { terms, issues } = parse("after:2026-13-45 larger:abc in:不存在 has:video from:github");
    expect(terms).toEqual({ from: "github" });
    expect(issues).toEqual([
      { kind: "date", token: "after:2026-13-45" },
      { kind: "size", token: "larger:abc" },
      { kind: "place", token: "in:不存在" },
      { kind: "flag", token: "has:video" },
    ]);
  });

  it("不是真有的日子：2 月 30 日不认", () => {
    expect(parse("before:2026-02-30")).toEqual({ terms: {}, issues: [{ kind: "date", token: "before:2026-02-30" }] });
  });

  it("同一个条件写了两次，后写的算，提示一句；写成一样的不提示", () => {
    expect(parse("from:github from:gitlab")).toEqual({
      terms: { from: "gitlab" },
      issues: [{ kind: "repeat", prefix: "from" }],
    });
    expect(parse("is:unread is:unread is:starred").issues).toEqual([]);
    expect(parse("in:archived in:snoozed").terms.place).toBe("snoozed");
  });

  it("字词最多认 8 个：多出的不算，提示一句；十几个词不报错", () => {
    const words = Array.from({ length: 14 }, (_, i) => `w${i}`);
    const { terms, issues } = parse(words.join(" "));
    expect(terms.q).toBe(words.slice(0, SEARCH_WORDS_MAX).join(" "));
    expect(issues).toEqual([{ kind: "tooMany" }]);
    expect(parse(words.slice(0, SEARCH_WORDS_MAX).join(" ")).issues).toEqual([]);
  });

  it("写法不占字词的名额", () => {
    const input = `${Array.from({ length: SEARCH_WORDS_MAX }, (_, i) => `w${i}`).join(" ")} from:a is:unread`;
    expect(parse(input).issues).toEqual([]);
  });
});

describe("条件写回写法", () => {
  const text = (terms: Parameters<typeof termsToText>[0]) => termsToText(terms, CATEGORIES, "收件箱");

  it("字词在前，条件按固定顺序；值里有空格加引号", () => {
    expect(text({ q: "发票", unread: true, from: "git hub", attachment: true })).toBe(
      '发票 from:"git hub" has:attachment is:unread',
    );
  });

  it("截止日含当天，写成 before 时往后推一天", () => {
    expect(text({ since: "2026-12-01", until: "2026-12-02" })).toBe("after:2026-12-01 before:2026-12-03");
    expect(text({ until: "2026-12-31" })).toBe("before:2027-01-01");
  });

  it("分类写名字；分类已删除或没加载出来，写成 category:编号", () => {
    expect(text({ place: "category:1" })).toBe("in:收件箱");
    expect(text({ place: "category:7" })).toBe('in:"工作 邮件"');
    expect(text({ place: "category:99" })).toBe("in:category:99");
    expect(text({ place: "unclaimed" })).toBe("in:unclaimed");
  });

  it("值里的引号去掉，免得把后面的字都圈进去；没有任何条件是空串", () => {
    expect(text({ from: 'a"b' })).toBe("from:ab");
    expect(text({})).toBe("");
  });

  it("写出来再认回来，条件不变", () => {
    const terms = {
      q: 'github "发票 号码"',
      from: "git hub",
      to: "work@",
      subject: "月度 账单",
      since: "2026-12-01",
      until: "2026-12-31",
      larger: 5 * 1048576,
      smaller: 1536,
      attachment: true as const,
      unread: true as const,
      starred: true as const,
      place: "category:7",
    };
    expect(parse(text(terms))).toEqual({ terms, issues: [] });
    for (const place of ["archived", "snoozed", "unclaimed", "category:1", "category:99"]) {
      expect(parse(text({ place })).terms).toEqual({ place });
    }
    // 大小：整数个 MB、整数个 K、其余按字节，都能原样回来
    for (const larger of [0, 1, 1023, 1024, 1500, 1048576, 3 * 1048576 + 1024]) {
      expect(parse(text({ larger })).terms.larger).toBe(larger);
    }
  });
});
