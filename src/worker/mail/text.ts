/** 正文相关的小工具：HTML 转文字、列表摘要、按字节截断。 */

const ENTITIES: Record<string, string> = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  zwnj: "",
  zwj: "",
  shy: "",
  ensp: " ",
  emsp: " ",
  thinsp: " ",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  middot: "·",
  bull: "•",
  copy: "©",
  reg: "®",
  trade: "™",
  laquo: "«",
  raquo: "»",
  ldquo: "“",
  rdquo: "”",
  lsquo: "‘",
  rsquo: "’",
};

export function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    if (body[0] === "#") {
      const code = body[1] === "x" || body[1] === "X" ? Number.parseInt(body.slice(2), 16) : Number(body.slice(1));
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    }
    return ENTITIES[body.toLowerCase()] ?? whole;
  });
}

/** 邮件里用来占位、撑开预览的看不见的字符（软连字符、零宽空格、方向标记等） */
const INVISIBLE = /\p{Default_Ignorable_Code_Point}/gu;

/**
 * 把 HTML 正文变成纯文字：用于邮件只有 HTML 时的搜索、摘要和验证码提取。
 * 不追求排版，只要文字顺序对、块之间有换行。
 * 每条规则都不跨过下一个同样的开头（"<!--"、同名的 <style> 这类、"<"）：
 * 故意写坏的 HTML（一大串没有结尾的 "<"）也只扫一遍，不会越扫越慢。
 */
export function htmlToText(html: string): string {
  const stripped = html
    .replace(/<!--(?:(?!<!--)[\s\S])*?-->/g, " ")
    .replace(/<(style|script|head|title|svg|noscript|template)\b(?:(?!<\1\b)[\s\S])*?<\/\1\s*>/gi, " ")
    .replace(
      /<(?:br|hr)\b[^<>]*>|<\/(?:p|div|tr|li|h[1-6]|table|blockquote|section|article|ul|ol|dd|dt|pre)\s*>/gi,
      "\n",
    )
    .replace(/<\/t[dh]\s*>/gi, " ")
    .replace(/<[^<>]*>/g, "");
  return decodeEntities(stripped)
    .replace(INVISIBLE, "")
    .replace(/[ \t\xA0]+/g, " ")
    .replace(/ ?\n\s*/g, "\n")
    .trim();
}

/** 列表里主题后面的那段摘要：压成一行，取开头一段。 */
export function makePreview(text: string, max = 180): string {
  const line = text
    .slice(0, max * 8)
    .replace(INVISIBLE, "")
    .replace(/\s+/g, " ")
    .trim();
  // 按字符（不是 UTF-16 单元）截，避免把一个表情切成两半
  return Array.from(line).slice(0, max).join("");
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** 按 UTF-8 字节数截断，不会切坏最后一个字。 */
export function truncateUtf8(value: string, maxBytes: number): { value: string; truncated: boolean } {
  // 一个 UTF-16 单元最多占 3 个 UTF-8 字节，长度够短就不用真的去编码
  if (value.length * 3 <= maxBytes) return { value, truncated: false };
  const bytes = encoder.encode(value);
  if (bytes.length <= maxBytes) return { value, truncated: false };
  let cut = maxBytes;
  // 退到一个字符的开头（10xxxxxx 是字符中间的字节）
  while (cut > 0 && ((bytes[cut] ?? 0) & 0xc0) === 0x80) cut--;
  return { value: decoder.decode(bytes.subarray(0, cut)), truncated: true };
}
