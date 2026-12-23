import { hub } from "../../src/worker/realtime";

type Call = <T>(method: string, path: string, json?: unknown) => Promise<T>;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

interface TestMail {
  name: string;
  address: string;
  subject: string;
  html?: boolean;
  body: string;
  /** 多久之前收到的（毫秒） */
  ago: number;
}

// 第一步用来试通整条链路的几封临时信，第二步换成正式的样例
const MAILS: TestMail[] = [
  {
    name: "Acme Cloud",
    address: "no-reply@acme-cloud.example",
    subject: "Your Acme verification code",
    body: "Your verification code is 482915.\r\nIt expires in 10 minutes.",
    ago: 3 * MINUTE,
  },
  {
    name: "Notes App",
    address: "hello@notes-app.example",
    subject: "Confirm your email address",
    body: "Welcome! Please confirm your email address:\r\nhttps://notes-app.example/verify?token=3f9a1c\r\n",
    ago: HOUR,
  },
  {
    name: "Shop Demo",
    address: "service@shop.example",
    subject: "欢迎注册示例商城",
    body: "你好，欢迎注册。你的验证码是 735218，10 分钟内有效。",
    ago: 20 * HOUR,
  },
  {
    name: "Weekly Digest",
    address: "news@digest.example",
    subject: "This week in mail",
    html: true,
    body: '<h1>This week in mail</h1><p>Three things worth reading.</p><img src="https://digest.example/banner.png" alt="banner">',
    ago: 72 * HOUR,
  },
];

/** 邮件头里的非 ASCII 文字要按 RFC 2047 编码 */
const word = (text: string) =>
  /^[\x20-\x7e]*$/.test(text) ? text : `=?UTF-8?B?${btoa(String.fromCharCode(...new TextEncoder().encode(text)))}?=`;

/** 建一个域名、一个邮箱，放几封临时信进去。调的都是后台自己的接口和收信入口 */
export async function seed(env: Env, call: Call) {
  const { domain } = await call<{ domain: { id: number } }>("POST", "/api/domains", { name: "example.com" });
  const { mailbox } = await call<{ mailbox: { id: number; address: string } }>("POST", "/api/mailboxes", {
    localPart: "hello",
    domainId: domain.id,
  });
  const now = Date.now();
  for (const mail of MAILS) {
    const raw = new TextEncoder().encode(
      [
        `From: ${word(mail.name)} <${mail.address}>`,
        `To: ${mailbox.address}`,
        `Subject: ${word(mail.subject)}`,
        `Date: ${new Date(now - mail.ago).toUTCString()}`,
        `Message-ID: <${crypto.randomUUID()}@demo.example>`,
        "MIME-Version: 1.0",
        `Content-Type: ${mail.html ? "text/html" : "text/plain"}; charset=utf-8`,
        "Content-Transfer-Encoding: 8bit",
        "",
        mail.body,
      ].join("\r\n"),
    );
    await hub(env).ingest(
      {
        addressId: mailbox.id,
        to: mailbox.address,
        from: mail.address,
        rawSize: raw.byteLength,
        keepRaw: true,
        receivedAt: new Date(now - mail.ago),
      },
      new Blob([raw]).stream(),
    );
  }
}
