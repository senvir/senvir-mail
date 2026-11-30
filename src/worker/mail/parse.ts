import PostalMime from "postal-mime";

import type { AttachmentMeta } from "../db/schema";
import { extractCode } from "./code";
import { htmlToText, makePreview, truncateUtf8 } from "./text";

/**
 * 正文能存多大（字节）。D1 单行上限是 2 MB，这里两项加起来 1.6 MB，给其他列留足余量。
 * 超过的部分丢掉，邮件标成"已截断"。
 */
export const BODY_LIMITS = { html: 1_200_000, text: 400_000 } as const;

/** 邮件只有 HTML 时，从 HTML 的前这么多字符里取文字（够搜索和提取验证码用） */
const HTML_TEXT_SOURCE = 300_000;

export interface ParsedMail {
  fromAddr: string;
  fromName: string;
  subject: string;
  preview: string;
  code: string | null;
  textBody: string;
  htmlBody: string | null;
  attachments: AttachmentMeta[];
  truncated: boolean;
}

export type RawMail = ReadableStream<Uint8Array> | ArrayBuffer | Uint8Array | string;

/**
 * 解析一封原始邮件，整理成要入库的样子。
 * 跑在 Durable Object 里：免费套餐的收信入口只有 10 ms CPU，解析大邮件会超（见 docs/pm/mvp/poc-report.md）。
 */
export async function parseMail(raw: RawMail, envelopeFrom: string): Promise<ParsedMail> {
  const email = await PostalMime.parse(raw);

  const subject = (email.subject ?? "").trim().slice(0, 500);
  const html = email.html?.trim() ? email.html.trimEnd() : null;
  const plain = email.text?.trim() ? email.text.trimEnd() : null;
  const fromHtml = html ? htmlToText(html.slice(0, HTML_TEXT_SOURCE)) : "";

  // 不少邮件的纯文本部分只是一句"请用支持 HTML 的客户端查看"，所以纯文本里找不到验证码时再看 HTML
  const code = extractCode(subject, plain ?? fromHtml) ?? (plain && fromHtml ? extractCode(subject, fromHtml) : null);

  const text = truncateUtf8(plain ?? fromHtml, BODY_LIMITS.text);
  const htmlCut = html ? truncateUtf8(html, BODY_LIMITS.html) : null;

  const attachments: AttachmentMeta[] = email.attachments.map((a) => ({
    filename: (a.filename ?? "").slice(0, 255),
    mimeType: a.mimeType || "application/octet-stream",
    size: typeof a.content === "string" ? a.content.length : a.content.byteLength,
    inline: a.disposition === "inline" || (a.related === true && Boolean(a.contentId)),
  }));

  return {
    fromAddr: (email.from?.address || envelopeFrom).trim().toLowerCase().slice(0, 320),
    fromName: (email.from?.name ?? "").trim().slice(0, 200),
    subject,
    preview: makePreview(text.value),
    code,
    textBody: text.value,
    htmlBody: htmlCut?.value ?? null,
    attachments,
    truncated: text.truncated || (htmlCut?.truncated ?? false),
  };
}
