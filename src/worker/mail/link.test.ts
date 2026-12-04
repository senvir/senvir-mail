import { describe, expect, it } from "vitest";

import { extractVerifyLink } from "./link";

const footer = `
  <p><a href="https://example.com/">Example</a> ·
  <a href="https://example.com/legal/terms">Terms</a> ·
  <a href="https://example.com/legal/privacy">Privacy</a> ·
  <a href="https://example.com/email/unsubscribe?token=abc123">Unsubscribe</a></p>`;

describe("extractVerifyLink", () => {
  it.each([
    [
      "GitHub 式：按钮文字和地址都在说验证",
      "[GitHub] Please verify your email address.",
      null,
      `<p>Almost done, @octocat! To complete your sign up, we just need to verify your email address.</p>
       <a href="https://github.com/users/octocat/emails/123/confirm_verification/9f8e7d?via_launch_code_email=true">Verify email address</a>
       ${footer}`,
      "https://github.com/users/octocat/emails/123/confirm_verification/9f8e7d?via_launch_code_email=true",
    ],
    [
      "套了一层点击统计的链接，靠按钮文字认",
      "Verify Email Address for Discord",
      null,
      `<a href="https://discord.com/"><img src="https://cdn.example.com/logo.png" alt="Discord"></a>
       <p>Thanks for registering! Before we get started, we just need to confirm that this is you. Click below to verify your email address:</p>
       <a href="https://click.discord.com/ls/click?upn=u001.AbCdEf">Verify Email</a>
       <p>Need help? <a href="https://support.discord.com/hc">Contact our support team</a></p>`,
      "https://click.discord.com/ls/click?upn=u001.AbCdEf",
    ],
    [
      "图片做的按钮，看 alt",
      "Confirm your account",
      null,
      `<p>Please confirm your account to get started.</p>
       <a href="https://app.example.io/r/Qw3rTy"><img src="https://cdn.example.io/btn.png" alt="Confirm my account"></a>`,
      "https://app.example.io/r/Qw3rTy",
    ],
    [
      "纯文本中文：链接本身看不出什么，认紧跟在那句话后面的",
      "激活你的账号",
      "你好！\n\n请点击下面的链接激活账号：\nhttps://example.cn/a/X8f2k9\n\n链接 24 小时内有效。",
      null,
      "https://example.cn/a/X8f2k9",
    ],
    [
      "HTML 里“点击这里”包在那句话中间",
      "欢迎注册",
      null,
      `<p>欢迎！请点击<a href="https://forum.example.cn/u/k2J9">这里</a>验证你的邮箱。</p>${footer}`,
      "https://forum.example.cn/u/k2J9",
    ],
    [
      "登录链接：地址里带着凭证",
      "Sign in to Medium",
      null,
      `<p>Click the button below to sign in to Medium. This link will expire in 15 minutes.</p>
       <a href="https://medium.com/m/callback/email?token=demo&amp;operation=login">Sign in to Medium</a>`,
      "https://medium.com/m/callback/email?token=demo&operation=login",
    ],
    [
      "订阅确认（双重确认）",
      "Please confirm your subscription",
      null,
      `<p>Please confirm your subscription to the Example newsletter.</p>
       <a href="https://example.us1.list-manage.com/subscribe/confirm?u=1&amp;id=2&amp;e=3">Yes, subscribe me to this list</a>`,
      "https://example.us1.list-manage.com/subscribe/confirm?u=1&id=2&e=3",
    ],
    [
      "前一个链接没写结尾，不把后一个按钮的字算到它头上",
      "Verify your email",
      null,
      `<p>Please verify your email address.</p>
       <a href="https://shop.example.com/sale">Shop the sale <a href="https://app.example.com/v/Zk81">Verify email</a>`,
      "https://app.example.com/v/Zk81",
    ],
  ])("%s", (_name, subject, plain, html, expected) => {
    expect(extractVerifyLink(subject, plain, html)).toBe(expected);
  });

  it.each([
    [
      "营销邮件",
      "Our biggest sale of the year",
      null,
      `<a href="https://shop.example.com/view-in-browser?id=9">View in browser</a>
       <h1>Up to 50% off</h1>
       <a href="https://click.example.com/ls/click?upn=xyz">Shop now</a>
       <a href="https://shop.example.com/new?utm_source=newsletter&amp;utm_campaign=sale">New arrivals</a>
       ${footer}`,
    ],
    [
      "带退订链接的通知",
      "New reply to your topic",
      "Alex replied to your topic.\n\nView it: https://forum.example.com/t/123?u=me\n\nTo unsubscribe from these emails, visit https://forum.example.com/email/unsubscribe/abcdef?token=xyz",
      null,
    ],
    [
      "订单确认不是验证",
      "Your order is confirmed",
      "Thanks for your order!\n\nView your order: https://shop.example.com/orders/123?ref=confirmation",
      null,
    ],
    [
      "营销里的“点这里登录”",
      "Your reward is waiting",
      null,
      `<p>Click here to log in and claim your reward before Friday.</p>
       <a href="https://shop.example.com/login?utm_campaign=reward">Log in</a>`,
    ],
    [
      "只有验证码的邮件",
      "Your verification code",
      "Use this code to verify your email: 482913\n\nDidn't request this? Visit https://example.com/account/security",
      null,
    ],
    [
      "重置密码不算验证链接",
      "Reset your password",
      "Click the link below to reset your password:\nhttps://example.com/reset?token=abc",
      null,
    ],
    [
      "不认 http(s) 以外的链接",
      "Verify your email",
      null,
      `<p>Please verify your email.</p><a href="javascript:alert(1)">Verify</a>`,
    ],
  ])("%s", (_name, subject, plain, html) => {
    expect(extractVerifyLink(subject, plain, html)).toBeNull();
  });
});
