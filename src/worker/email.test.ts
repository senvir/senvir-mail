import { createExecutionContext } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";

import { handleEmail } from "./email";
import { BODY_LIMITS } from "./mail/parse";
import { REJECT_PAUSED, REJECT_UNKNOWN } from "./mail/recipient";
import { adminClient, type Client, clearData, fakeEmail, rawMail, seedMailbox } from "./test/helpers";

interface StoredMessage {
  to_addr: string;
  from_addr: string;
  from_name: string;
  subject: string;
  preview: string;
  code: string | null;
  text_body: string;
  html_body: string | null;
  attachments: string;
  raw_size: number;
  truncated: number;
  is_read: number;
}

const stored = () => env.DB.prepare("SELECT * FROM messages ORDER BY id").all<StoredMessage>();
const deliver = (to: string, raw: string) => {
  const mail = fakeEmail(to, raw);
  return handleEmail(mail.message, env, createExecutionContext()).then(() => mail.rejectedWith());
};

describe("收信", () => {
  let admin: Client;

  beforeEach(async () => {
    await clearData();
    admin = await adminClient();
  });

  it("没建过的地址拒收，什么都不存", async () => {
    await seedMailbox(admin);
    expect(await deliver("nobody@example.com", rawMail({ subject: "hi", text: "hello" }))).toBe(REJECT_UNKNOWN);
    expect(await deliver("hello@other.test", rawMail({ subject: "hi", text: "hello" }))).toBe(REJECT_UNKNOWN);
    expect((await stored()).results).toHaveLength(0);
  });

  it("暂停收信的邮箱拒收，恢复后照常收", async () => {
    const { mailboxId } = await seedMailbox(admin);
    await admin.send("PATCH", `/mailboxes/${mailboxId}`, { paused: true });
    expect(await deliver("hello@example.com", rawMail({ subject: "hi", text: "hello" }))).toBe(REJECT_PAUSED);
    expect((await stored()).results).toHaveLength(0);

    await admin.send("PATCH", `/mailboxes/${mailboxId}`, { paused: false });
    expect(await deliver("hello@example.com", rawMail({ subject: "hi", text: "hello" }))).toBeNull();
    expect((await stored()).results).toHaveLength(1);
  });

  it("收下的邮件解析入库，提取验证码；收件地址不分大小写", async () => {
    await seedMailbox(admin);
    const raw = rawMail({
      from: "=?UTF-8?B?56S65L6L56uZ?= <no-reply@remote.test>",
      subject: "=?UTF-8?B?55m75b2V6aqM6K+B56CB?=",
      text: "您的验证码是 847291，5 分钟内有效。",
    });
    expect(await deliver("Hello@Example.com", raw)).toBeNull();

    const [row] = (await stored()).results;
    expect(row).toMatchObject({
      to_addr: "hello@example.com",
      from_addr: "no-reply@remote.test",
      from_name: "示例站",
      subject: "登录验证码",
      code: "847291",
      text_body: "您的验证码是 847291，5 分钟内有效。",
      html_body: null,
      truncated: 0,
      is_read: 0,
    });
    expect(row?.preview).toContain("847291");
    expect(row?.raw_size).toBe(new TextEncoder().encode(raw).byteLength);
  });

  it("只有 HTML 的邮件：从 HTML 里取文字，用来搜索和提取验证码", async () => {
    await seedMailbox(admin);
    const html = "<html><body><p>Your verification code is</p><h2>551872</h2></body></html>";
    await deliver("hello@example.com", rawMail({ subject: "Verify", html }));

    const [row] = (await stored()).results;
    expect(row?.code).toBe("551872");
    expect(row?.html_body).toContain("<h2>551872</h2>");
    expect(row?.text_body).toBe("Your verification code is\n551872");
  });

  it("纯文本部分没有验证码时，再看 HTML 部分", async () => {
    await seedMailbox(admin);
    const raw = rawMail({
      subject: "Sign in",
      text: "Please view this email in an HTML capable client.",
      html: "<p>Your one-time passcode: <b>4417</b></p>",
    });
    await deliver("hello@example.com", raw);
    expect((await stored()).results[0]?.code).toBe("4417");
  });

  it("带附件的邮件只记文件名、类型和大小", async () => {
    await seedMailbox(admin);
    const raw = [
      "From: a@remote.test",
      "To: hello@example.com",
      "Subject: invoice",
      'Content-Type: multipart/mixed; boundary="m1"',
      "",
      "--m1",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "see attached",
      "--m1",
      'Content-Type: application/pdf; name="invoice.pdf"',
      'Content-Disposition: attachment; filename="invoice.pdf"',
      "Content-Transfer-Encoding: base64",
      "",
      btoa("%PDF-1.4 fake"),
      "--m1--",
      "",
    ].join("\r\n");
    await deliver("hello@example.com", raw);

    const [row] = (await stored()).results;
    expect(JSON.parse(row?.attachments ?? "[]")).toEqual([
      { filename: "invoice.pdf", mimeType: "application/pdf", size: 13, inline: false },
    ]);
  });

  it("正文太大时只存前一部分，并标成已截断", async () => {
    await seedMailbox(admin);
    const big = "正文很长。".repeat(120_000); // 约 1.8 MB，超过纯文本的上限
    await deliver("hello@example.com", rawMail({ subject: "big", text: big }));

    const [row] = (await stored()).results;
    expect(row?.truncated).toBe(1);
    const bytes = new TextEncoder().encode(row?.text_body ?? "").byteLength;
    expect(bytes).toBeLessThanOrEqual(BODY_LIMITS.text);
    expect(bytes).toBeGreaterThan(BODY_LIMITS.text - 4);
    // 没有把最后一个字切成乱码
    expect(row?.text_body.endsWith("�")).toBe(false);
  });
});
