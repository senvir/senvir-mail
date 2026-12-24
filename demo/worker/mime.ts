import { toBase64 } from "../../src/shared/base64";

const encoder = new TextEncoder();
const CRLF = "\r\n";

const base64 = (text: string) => toBase64(encoder.encode(text));

/** 每个编码词最多放这么多个字符：一个字符最多 4 个字节，编完 72 个字符，不超过 RFC 2047 规定的 75 */
const WORD_CHARS = 11;

/** 邮件头里的非 ASCII 文字要按 RFC 2047 编码；长的按字符切成几个编码词，换行续写 */
const word = (text: string) => {
  if (/^[\x20-\x7e]*$/.test(text)) return text;
  const chars = Array.from(text);
  const words: string[] = [];
  for (let i = 0; i < chars.length; i += WORD_CHARS) {
    words.push(`=?UTF-8?B?${base64(chars.slice(i, i + WORD_CHARS).join(""))}?=`);
  }
  return words.join(`${CRLF} `);
};

const textPart = (type: "text/plain" | "text/html", body: string) =>
  `Content-Type: ${type}; charset=utf-8${CRLF}Content-Transfer-Encoding: 8bit${CRLF}${CRLF}${body.replace(/\r?\n/g, CRLF)}`;

export interface MimeInput {
  /** 发件人的显示名和地址 */
  from: readonly [name: string, address: string];
  to: string;
  subject: string;
  date: Date;
  /** 纯文本和 HTML 至少给一个；两个都给就是"二选一"的写法 */
  text?: string;
  html?: string;
  /** 附件内容用文字；shortcut: 文件名只能是 ASCII，要中文文件名时再按 RFC 2231 编码 */
  attachments?: readonly { filename: string; type: string; content: string }[];
}

/** 拼一封原始邮件（.eml），交给后台的收信入口 */
export function buildMime({ from, to, subject, date, text, html, attachments = [] }: MimeInput): Uint8Array {
  const alternative =
    text !== undefined && html !== undefined
      ? `Content-Type: multipart/alternative; boundary="alt"${CRLF}${CRLF}--alt${CRLF}${textPart("text/plain", text)}${CRLF}--alt${CRLF}${textPart("text/html", html)}${CRLF}--alt--`
      : html !== undefined
        ? textPart("text/html", html)
        : textPart("text/plain", text ?? "");
  const files = attachments.map(
    ({ filename, type, content }) =>
      `--mixed${CRLF}Content-Type: ${type}; name="${filename}"${CRLF}Content-Disposition: attachment; filename="${filename}"${CRLF}Content-Transfer-Encoding: base64${CRLF}${CRLF}${(base64(content).match(/.{1,76}/g) ?? []).join(CRLF)}${CRLF}`,
  );
  const body = files.length
    ? `Content-Type: multipart/mixed; boundary="mixed"${CRLF}${CRLF}--mixed${CRLF}${alternative}${CRLF}${files.join("")}--mixed--`
    : alternative;
  return encoder.encode(
    [
      `From: ${word(from[0])} <${from[1]}>`,
      `To: ${to}`,
      `Subject: ${word(subject)}`,
      `Date: ${date.toUTCString()}`,
      `Message-ID: <${crypto.randomUUID()}@sample.example>`,
      "MIME-Version: 1.0",
      body,
    ].join(CRLF),
  );
}
