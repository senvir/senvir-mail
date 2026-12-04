/**
 * 从邮件里找"点击验证邮箱 / 登录"的链接（功能树 5.3.1）。
 * 认不准就不给：宁可漏掉，也不要把营销邮件里的链接当成验证链接显示出来。
 * 只看链接的路径和参数，不看域名；只认 http / https。
 */

import { decodeEntities, htmlToText } from "./text";

/** 邮件明确在说"请验证邮箱 / 确认账号 / 激活"（主题或正文里） */
const VERIFY_INTENT =
  /\b(?:verify|confirm|activate|validate)\s+(?:your\s+|this\s+|my\s+)?(?:e-?mail|address|account|registration|sign[- ]?up|subscription|identity)\b|\bclick\b[^.\n]{0,60}\b(?:verify|activate)\b|(?:点击|點擊|点按|轻点)[^。\n]{0,30}(?:验证|驗證|激活|啟用)|(?:验证|驗證|确认|確認)(?:你的|您的|一下)?(?:邮箱|郵箱|电子邮件|電子郵件|邮件地址|郵件地址|账号|帳號|帐号|账户|帳戶|帐户|身份)|激活(?:你的|您的)?(?:账号|帳號|帐号|账户|帳戶|帐户)/i;
/** 只说了"点击登录 / 登录链接"：这时只认地址里带着登录凭证的链接，营销邮件里"点这里登录领优惠"的链接不算 */
const LOGIN_INTENT =
  /\bmagic\s+link\b|\b(?:sign|log)[- ]?in\s+link\b|\blogin\s+link\b|\bclick\b[^.\n]{0,60}\b(?:sign|log)\s?in\b|(?:点击|點擊|点按|轻点)[^。\n]{0,30}(?:登录|登入|登錄)|登录链接|登入連結|登錄鏈接/i;
/** "请验证"那句话里提到了链接或按钮：链接本身看不出什么时，才认紧跟在后面的那一个 */
const POINTS_AT_LINK =
  /\b(?:link|url|button|below|here)\b|链接|鏈接|連結|网址|網址|按钮|按鈕|下方|下面|以下|这里|這裡|此处|此處/i;

/** 按钮上的字就是在说验证 */
const VERIFY_LABEL = /verif|confirm|activat|validat|验证|驗證|确认|確認|激活|啟用/i;
/** 链接地址（路径、参数）里的特征 */
const URL_FEATURE = /verif|confirm|activat|validat|magic|(?:^|[/?&#;])[\w.-]*(?:token|code)=/i;
/** 退订、隐私、条款、帮助、"在浏览器里看"：哪封邮件里都有，一律不要 */
const NOT_THIS =
  /unsubscribe|opt[-_ ]?out|preferences|privacy|terms|legal|polic(?:y|ies)|help|support|faq|contact|webversion|view[-_ ]?in[-_ ]?browser|view (?:it |this )?(?:e-?mail )?in (?:your |a )?browser|退订|退訂|取消订阅|隐私|隱私|条款|條款|协议|協議|帮助|幫助|客服|在浏览器|網頁版|网页版/i;

/** 紧跟在"请验证"那句话后面多远以内（字符数） */
const NEAR_INTENT = 300;
/** 太长的链接不要（验证链接加上跳转统计也就几百个字符） */
const MAX_LENGTH = 2048;
/** 只看正文开头：验证链接不会藏在几万字之后 */
const HTML_SOURCE = 100_000;
const TEXT_SOURCE = 20_000;

// 标签内不跨过下一个 "<"、链接里面不跨过下一个 <a>（链接不能套链接）：遇到故意写坏的 HTML 也只扫一遍，不会越扫越慢
const ANCHOR = /<a\b([^<>]{0,4000})>((?:[^<]|<(?!\/?a\b)){0,4000}?)<\/a\s*>/gi;
const HREF = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;
const IMG_ALT = /<img\b[^<>]*\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i;
const TEXT_URL = /https?:\/\/[^\s<>"'()[\]]+/g;
/** HTML 里每个链接的位置，在转成文字时用这个记号占住 */
const mark = (index: number) => `⟦${index}⟧`;

interface Link {
  url: URL;
  /** 链接上的字（按钮文字，或者图片按钮的 alt） */
  label: string;
  /** 在正文文字里的位置 */
  at: number;
}

function toUrl(href: string): URL | null {
  if (href.length > MAX_LENGTH) return null;
  try {
    const url = new URL(href.trim());
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

const firstGroup = (match: RegExpExecArray | null) => match?.slice(1).find((v) => v !== undefined) ?? "";

/** HTML 正文转成文字，同时记下每个链接在文字里的位置 */
function fromHtml(html: string): { text: string; links: Link[] } {
  const found: { href: string; label: string }[] = [];
  const marked = html.slice(0, HTML_SOURCE).replace(ANCHOR, (_whole, attrs: string, inner: string) => {
    const label = htmlToText(inner) || decodeEntities(firstGroup(IMG_ALT.exec(inner)));
    found.push({ href: decodeEntities(firstGroup(HREF.exec(attrs))), label: label.slice(0, 200) });
    return `${inner} ${mark(found.length - 1)} `;
  });
  const text = htmlToText(marked);
  const links = found.flatMap(({ href, label }, index) => {
    const url = toUrl(href);
    const at = text.indexOf(mark(index));
    return url && at >= 0 ? [{ url, label, at }] : [];
  });
  return { text, links };
}

function fromText(text: string): Link[] {
  return [...text.matchAll(TEXT_URL)].flatMap((m) => {
    const url = toUrl(m[0].replace(/[.,;:!?]+$/, ""));
    return url ? [{ url, label: "", at: m.index }] : [];
  });
}

const pathOf = (url: URL) => `${url.pathname}${url.search}${url.hash}`;

export function extractVerifyLink(subject: string, plain: string | null, html: string | null): string | null {
  // HTML 里的链接带着按钮文字，优先用；HTML 里一个链接都没有才看纯文本
  const parsed = html ? fromHtml(html) : null;
  // 文字和链接必须出自同一份：链接的位置是按那份文字算的
  const markup = parsed?.links.length ? parsed : null;
  const body = (markup ? markup.text : (plain ?? parsed?.text ?? "")).slice(0, TEXT_SOURCE);
  const links = (markup ? markup.links : fromText(body)).filter(
    (link) =>
      link.at < body.length &&
      !NOT_THIS.test(link.label) &&
      !NOT_THIS.test(pathOf(link.url)) &&
      // 只指向首页的链接（多半是 logo）
      !(link.url.pathname === "/" && !link.url.search),
  );
  if (links.length === 0) return null;

  const said = VERIFY_INTENT.exec(body);
  const verify = said ?? VERIFY_INTENT.exec(subject);
  const login = verify ? null : LOGIN_INTENT.exec(`${subject}\n${body}`);

  let best: { link: Link; score: number } | null = null;
  for (const link of links) {
    const labeled = VERIFY_LABEL.test(link.label);
    const featured = URL_FEATURE.test(pathOf(link.url));
    // 说了"请验证"：按钮文字、地址特征有一样就行；只说了"登录"：地址里要带凭证；都没说：两样都要有
    const qualifies = verify ? labeled || featured : login ? featured : labeled && featured;
    if (!qualifies) continue;
    const score = (labeled ? 2 : 0) + (featured ? 1 : 0);
    if (!best || score > best.score) best = { link, score };
  }
  if (best) return best.link.url.href;

  // 常见的写法："请点击下面的链接激活账号：https://…"、"请点击<a>这里</a>激活账号"。
  // 链接本身看不出什么时，认在那句话里、或者紧跟在它后面的第一个
  if (!said) return null;
  const end = said.index + said[0].length;
  if (!POINTS_AT_LINK.test(body.slice(Math.max(0, said.index - 40), end + 60))) return null;
  return links.find((link) => link.at >= said.index && link.at - end <= NEAR_INTENT)?.url.href ?? null;
}
