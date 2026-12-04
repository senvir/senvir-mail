import { describe, expect, it } from "vitest";

import { htmlToText, makePreview, truncateUtf8 } from "./text";

describe("htmlToText", () => {
  it("keeps the visible text and drops styles, scripts and tags", () => {
    const html = `<html><head><title>t</title><style>p{color:red}</style></head>
      <body><!-- hidden --><h1>你好</h1><p>验证码是&nbsp;<b>123456</b></p><script>alert(1)</script>
      <table><tr><td>A</td><td>B &amp; C</td></tr></table></body></html>`;
    expect(htmlToText(html)).toBe("你好\n验证码是 123456\nA B & C");
  });

  it("removes invisible padding characters", () => {
    expect(htmlToText("<p>Hi&zwnj;&#847;&shy;&#8203;&#xFEFF; there</p>")).toBe("Hi there");
  });

  it("stays fast on deliberately broken HTML", () => {
    // 原来的写法遇到这几种（每种 5 万字、都没有结尾）要好几秒，越长越慢；现在每种不到 1 毫秒
    const start = performance.now();
    for (const piece of ["<", "<!--", "<style", "<br"]) htmlToText(piece.padEnd(50_000, piece));
    expect(performance.now() - start).toBeLessThan(500);
  });
});

describe("makePreview", () => {
  it("collapses whitespace and cuts by character", () => {
    expect(makePreview("  第一行\n\n第二行   结束  ")).toBe("第一行 第二行 结束");
    expect(makePreview("😀".repeat(10), 3)).toBe("😀😀😀");
  });
});

describe("truncateUtf8", () => {
  it("leaves short text alone", () => {
    expect(truncateUtf8("发票", 100)).toEqual({ value: "发票", truncated: false });
  });

  it("cuts on a character boundary", () => {
    // "发" 占 3 个字节：给 7 个字节只能放下两个字
    expect(truncateUtf8("发票发票", 7)).toEqual({ value: "发票", truncated: true });
  });
});
