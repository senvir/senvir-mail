import { describe, expect, it } from "vitest";

import { extractCode } from "./code";

describe("extractCode", () => {
  it.each([
    ["【示例】验证码", "您的验证码是 847291，5 分钟内有效，请勿告诉他人。", "847291"],
    ["Your verification code", "Your verification code is 123456. It expires in 10 minutes.", "123456"],
    ["登录提醒", "验证码：\n\n  4821\n\n如非本人操作请忽略。", "4821"],
    ["739204 is your Example code", "", "739204"],
    ["Sign in", "Use this one-time passcode to sign in:\n\n93827164", "93827164"],
    ["GitHub", "Here is your GitHub launch code, @octocat!\n\n 482 913 ", "482913"],
    ["Google", "G-551872 is your Google verification code.", "551872"],
    ["安全验证", "动态码 X7K9Q2 仅用于本次登录。", "X7K9Q2"],
    ["Verify your email", "Enter this OTP: 0042", "0042"],
  ])("finds the code in %j", (subject, text, expected) => {
    expect(extractCode(subject, text)).toBe(expected);
  });

  it.each([
    ["没有关键词时不提取", "您的订单 20261130 已发货", "运单号 73920412，预计明天送达。"],
    ["年份不是验证码", "Verify your email", "Click the button below to verify.\n\n© 2026 Example Inc."],
    ["金额不是验证码", "账单", "验证码登录后可查看：本期应还 ¥2318 元"],
    ["链接里的数字不算", "Reset", "Your code link: https://example.com/verify/884213/go"],
    ["邮箱地址里的数字不算", "验证码", "验证码已发送到 135790@example.com，请查收"],
    ["促销码不算", "Sale", "Use code SAVE20 at checkout for 20% off"],
    ["日期不算", "Code of conduct", "Updated code of conduct effective 2026-11-30"],
    ["离关键词太远不算", "Welcome", `Your code is on the way. ${"blah ".repeat(30)} Order 558821`],
  ])("%s", (_name, subject, text) => {
    expect(extractCode(subject, text)).toBeNull();
  });

  it("prefers the number right after the keyword over one before it", () => {
    expect(extractCode("", "订单 5512 的验证码是 904417，请在 10 分钟内输入")).toBe("904417");
  });
});
