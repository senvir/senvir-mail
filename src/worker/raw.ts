import { INLINE_IMAGE_TYPES, RAW_VIEW_BYTES } from "../shared/rules";
import type { messages } from "./db/schema";
import { rawReader } from "./realtime";
import { bucketOf } from "./storage";

/**
 * 从附件存储里的原文往外拿东西：整封原文（查看 / 下载 .eml）、某一个附件、被截断邮件的完整正文。
 * 后台和匿名页的接口共用；"这个人能不能看这封信"由各自的接口先查好，这里不管。
 */

type MessageRow = typeof messages.$inferSelect;

/** 这封信的原文现在取不取得到：收信时存过，而且附件存储现在还接着 */
export const rawAvailable = (env: Env, row: Pick<MessageRow, "r2Key">) => row.r2Key !== null && bucketOf(env) !== null;

/**
 * 这些内容是别人发来的，不能让浏览器把它们当成本站的网页来运行：
 * 一律不许猜类型、不许执行任何东西，直接打开网址时也只会下载。
 */
const UNTRUSTED = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; sandbox",
  "Cache-Control": "private, max-age=3600",
} as const;

/** 下载时的文件名。老式写法只能放 ASCII，所以再给一份带编码的完整名字 */
function disposition(filename: string): string {
  const safe = filename.replace(/[\r\n"\\/]/g, "_").slice(0, 200) || "download";
  const ascii = safe.replace(/[^\x20-\x7e]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(safe)}`;
}

/**
 * 整封原文。view：给"查看原始邮件"用，当文字看，只给开头一段（再长的请下载）；否则是完整的 .eml。
 * 原文取不到（没存过、附件存储没接、文件不见了）时返回 null。
 */
export async function rawResponse(
  env: Env,
  row: Pick<MessageRow, "r2Key" | "subject">,
  view: boolean,
): Promise<Response | null> {
  const bucket = bucketOf(env);
  if (!bucket || !row.r2Key) return null;
  const object = await bucket.get(row.r2Key, view ? { range: { offset: 0, length: RAW_VIEW_BYTES } } : undefined);
  if (!object) return null;
  return new Response(object.body, {
    headers: {
      ...UNTRUSTED,
      "Content-Type": view ? "text/plain; charset=utf-8" : "message/rfc822",
      "Content-Disposition": disposition(`${row.subject.trim() || "message"}.eml`),
    },
  });
}

/**
 * 第 index 个附件的内容。类型只有"能在正文里直接显示的图片"才照实说，别的一律当普通文件，免得被浏览器当网页打开。
 * 附件取不到时返回 null。
 */
export async function attachmentResponse(
  env: Env,
  row: Pick<MessageRow, "r2Key" | "attachments">,
  index: number,
): Promise<Response | null> {
  const meta = row.attachments[index];
  if (!meta || !row.r2Key || !bucketOf(env)) return null;
  const content = await rawReader(env).rawAttachment(row.r2Key, index);
  if (!content) return null;
  const type = meta.mimeType.toLowerCase();
  return new Response(content, {
    headers: {
      ...UNTRUSTED,
      "Content-Type": INLINE_IMAGE_TYPES.has(type) ? type : "application/octet-stream",
      "Content-Disposition": disposition(meta.filename || "attachment"),
    },
  });
}

/**
 * 正文太大、数据库里只存了前一部分的邮件：原文还在的话，返回"换上了完整正文"的读信结果（整份 JSON，直接发给页面）。
 * detail 是读信接口本来要返回的那份数据。不用换（没截断过）或者换不了（没有原文、附件存储一时出错、正文大得离谱）时返回 null，
 * 接口照旧返回 detail，页面提示"正文已截断"。
 */
export async function fullDetailResponse(
  env: Env,
  row: Pick<MessageRow, "r2Key" | "truncated">,
  detail: Record<string, unknown>,
): Promise<Response | null> {
  if (!row.truncated || !row.r2Key || !bucketOf(env)) return null;
  try {
    // 正文不用带过去：那边会换成完整的
    const full = await rawReader(env).rawDetail(row.r2Key, { ...detail, textBody: "", htmlBody: null });
    return full ? new Response(full, { headers: { "Content-Type": "application/json" } }) : null;
  } catch (cause) {
    console.error("could not read the full body from the raw message", cause);
    return null;
  }
}
