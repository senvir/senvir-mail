import { describe, expect, it } from "vitest";

import { EXTERNAL_TOKEN_MAX } from "../../shared/rules";
import { parseImport } from "./external-import";

const APP = "9e5f94bc-e8a4-4e73-b8be-63364c29d753";
const line = (email = "a@outlook.com", password = "pw", app = APP, token = "M.C5-token") =>
  [email, password, app, token].join("----");

describe("parseImport 预检", () => {
  it("一行一个号：邮箱转小写，应用编号和令牌原样保留，空行不算，行号按粘贴的文字数", () => {
    const result = parseImport(`\n${line("A@Outlook.com")}\r\n\n  ${line("b@outlook.com", "", APP.toUpperCase())}  \n`);
    expect(result.lines).toBe(2);
    expect(result.bad).toEqual([]);
    expect(result.rows).toEqual([
      { line: 2, address: "a@outlook.com", clientId: APP, token: "M.C5-token" },
      { line: 4, address: "b@outlook.com", clientId: APP, token: "M.C5-token" },
    ]);
  });

  it("密码丢掉：解析结果里没有，哪怕密码长得像令牌", () => {
    const result = parseImport(line("a@outlook.com", "super-secret-password"));
    expect(JSON.stringify(result)).not.toContain("super-secret-password");
  });

  it("标出格式不对的行和原因：段数不对、地址、应用编号、令牌、重复", () => {
    const result = parseImport(
      [
        line(), // 1 好的
        "a@outlook.com----pw----only-three", // 2 少一段
        `${line()}----extra`, // 3 多一段
        line("not-an-email"), // 4
        line("c@outlook.com", "pw", "not-a-guid"), // 5
        line("d@outlook.com", "pw", APP, ""), // 6 令牌是空的
        line("e@outlook.com", "pw", APP, "has space"), // 7 令牌中间有空格
        line("f@outlook.com", "pw", APP, "x".repeat(EXTERNAL_TOKEN_MAX + 1)), // 8 太长
        line("A@outlook.com"), // 9 和第 1 行是同一个邮箱
      ].join("\n"),
    );
    expect(result.lines).toBe(9);
    expect(result.rows.map((row) => row.line)).toEqual([1]);
    expect(result.bad).toEqual([
      { line: 2, reason: "fields", detail: 3 },
      { line: 3, reason: "fields", detail: 5 },
      { line: 4, reason: "address", detail: 0 },
      { line: 5, reason: "clientId", detail: 0 },
      { line: 6, reason: "token", detail: 0 },
      { line: 7, reason: "token", detail: 0 },
      { line: 8, reason: "token", detail: 0 },
      { line: 9, reason: "duplicate", detail: 1 },
    ]);
  });

  it("什么都没贴：没有行", () => {
    expect(parseImport("  \n\n")).toEqual({ lines: 0, rows: [], bad: [] });
  });
});
