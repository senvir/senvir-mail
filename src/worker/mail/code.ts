/**
 * 从主题和正文里找验证码。
 * 做法：先找"验证码 / code / OTP"这类关键词，再在它附近找 4–8 位的数字（或字母加数字：全大写或全小写）。
 * 没有关键词就不提取：宁可漏掉，也不要把订单号、金额、年份当成验证码显示出来。
 */

/** 明确在说验证码的词：后面可以跟数字，也可以跟字母数字混合的码 */
const STRONG =
  /验证码|校验码|动态码|动态密码|确认码|激活码|安全码|授权码|登录码|驗證碼|認證碼|確認碼|校驗碼|認証コード|確認コード|인증번호|인증 ?코드|verification|verify|one[- ]time|\b(?:passcode|otp|2fa)\b/gi;
/** 含糊一点的词（促销码、邮编也叫 code）：只认后面跟着的纯数字 */
const WEAK = /\b(?:code|pin)\b/gi;

const DIGITS = /(?<![A-Za-z0-9])\d{4,8}(?![A-Za-z0-9])/g;
/** 分成两段写的：123 456、123-456 */
const SPLIT_DIGITS = /(?<![A-Za-z0-9])(\d{3,4})[ -](\d{3,4})(?![A-Za-z0-9])/g;
/** 字母和数字混合：全大写（X7K9Q2）或全小写（a7k2xq） */
const ALNUM = /(?<![A-Za-z0-9])(?=[A-Za-z0-9]*\d)(?=[A-Za-z0-9]*[A-Za-z])[A-Za-z0-9]{4,8}(?![A-Za-z0-9])/g;
/** 字母和数字没交错开的小写串：单词加数字（john99、h264）、数字加单位（10min），多半不是验证码 */
const WORD_NUMBER = /^(?:[a-z]+\d+|\d+[a-z]+)$/;
/** 后面紧跟 .io 这种：是域名的一截 */
const DOMAIN_AFTER = /^\.[a-z]/i;

// 邮箱只从一串字的开头试（前面那个 (?<!…)）：一长串字母后面没有 @ 时只扫一遍，找到的和不加时一样
const LINKS = /https?:\/\/[^\s<>"')]+|(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const MONEY_BEFORE = /[$¥€£#＃＄￥]$/;
const PART_OF_NUMBER_BEFORE = /\d[-/.:,]$/;
const PART_OF_NUMBER_AFTER = /^[-/.:,]\d/;
const UNIT_AFTER = /^ ?(?:元|块|圆|円|%|％|年|月|日|号|天|小时|分钟|秒|次|px\b|[kmgt]b\b|ms\b)/i;
const COPYRIGHT_BEFORE = /(?:©|\(c\)|copyright)[^A-Za-z0-9]{0,4}$/i;

/** 关键词在前、验证码在后时，两者最多隔多远（字符数） */
const MAX_AFTER = 60;
const MAX_AFTER_ALNUM = 24;
/** 验证码在前、关键词在后（"123456 is your code"）时，离得更近才算 */
const MAX_BEFORE = 24;
const BEFORE_PENALTY = 40;

interface Candidate {
  start: number;
  end: number;
  value: string;
  alnum: boolean;
}

interface Keyword {
  start: number;
  end: number;
  strong: boolean;
}

function collect(hay: string): Candidate[] {
  const links = [...hay.matchAll(LINKS)].map((m) => [m.index, m.index + m[0].length] as const);
  const inLink = (start: number, end: number) => links.some(([s, e]) => start < e && end > s);
  const noisy = (start: number, end: number) => {
    const before = hay.slice(Math.max(0, start - 14), start);
    const after = hay.slice(end, end + 6);
    return (
      MONEY_BEFORE.test(before) ||
      PART_OF_NUMBER_BEFORE.test(before) ||
      PART_OF_NUMBER_AFTER.test(after) ||
      UNIT_AFTER.test(after) ||
      COPYRIGHT_BEFORE.test(before) ||
      inLink(start, end)
    );
  };

  const out: Candidate[] = [];
  for (const m of hay.matchAll(SPLIT_DIGITS)) {
    const [whole, a = "", b = ""] = m;
    // 两段要一样长（123 456、1234 5678），不然多半是别的数字
    if (a.length !== b.length || noisy(m.index, m.index + whole.length)) continue;
    out.push({ start: m.index, end: m.index + whole.length, value: a + b, alnum: false });
  }
  for (const m of hay.matchAll(DIGITS)) {
    const start = m.index;
    const end = start + m[0].length;
    if (noisy(start, end) || out.some((c) => start < c.end && end > c.start)) continue;
    out.push({ start, end, value: m[0], alnum: false });
  }
  for (const m of hay.matchAll(ALNUM)) {
    const value = m[0];
    const start = m.index;
    const end = start + value.length;
    const lower = value === value.toLowerCase();
    // 大小写混着的不算
    if (!lower && value !== value.toUpperCase()) continue;
    // 小写的串在普通文字里常见得多，比大写的多过两道关
    if (lower && (WORD_NUMBER.test(value) || DOMAIN_AFTER.test(hay.slice(end, end + 2)))) continue;
    if (noisy(start, end)) continue;
    out.push({ start, end, value, alnum: true });
  }
  return out;
}

export function extractCode(subject: string, text: string): string | null {
  // 只看主题和正文开头：验证码不会藏在几千字之后
  const hay = `${subject}\n${text.slice(0, 6000)}`.replace(/\s+/g, " ");

  const keywords: Keyword[] = [
    ...[...hay.matchAll(STRONG)].map((m) => ({ start: m.index, end: m.index + m[0].length, strong: true })),
    ...[...hay.matchAll(WEAK)].map((m) => ({ start: m.index, end: m.index + m[0].length, strong: false })),
  ];
  if (keywords.length === 0) return null;

  let best: { score: number; start: number; value: string } | null = null;
  for (const c of collect(hay)) {
    for (const k of keywords) {
      let score: number;
      if (c.start >= k.end) {
        const gap = c.start - k.end;
        if (gap > (c.alnum ? MAX_AFTER_ALNUM : MAX_AFTER)) continue;
        score = gap;
      } else if (c.end <= k.start && !c.alnum) {
        const gap = k.start - c.end;
        if (gap > MAX_BEFORE) continue;
        score = gap + BEFORE_PENALTY;
      } else {
        continue;
      }
      // 字母数字混合的码只认明确的关键词，免得把 "code SAVE20" 这种促销码当验证码
      if (c.alnum && !k.strong) continue;
      if (!best || score < best.score || (score === best.score && c.start < best.start)) {
        best = { score, start: c.start, value: c.value };
      }
    }
  }
  return best?.value ?? null;
}
