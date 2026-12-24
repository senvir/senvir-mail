/** 搜索框里的一个词 */
export interface SearchWord {
  /** 原样的写法（带引号），能原样交回 splitSearchWords 得到同一个词 */
  raw: string;
  /** 去掉引号后的内容 */
  value: string;
  /** 是不是以引号开头：加引号的整个词当普通字词，不再认作 from:xxx 这样的写法 */
  quoted: boolean;
}

const QUOTES = new Set(['"', "“", "”"]);

/**
 * 把一串字拆成词：空白（含全角空格）隔开，引号里的空白不拆。英文引号和中文引号“”都算；
 * 引号可以出现在词中间（subject:"月度 账单"）；没写结束引号的，到末尾都算引号里。空的词丢掉。
 * 后端按它拆搜索词，前端按它认写法，两边的引号规则才一致。
 */
export function splitSearchWords(input: string): SearchWord[] {
  const words: SearchWord[] = [];
  let raw = "";
  let value = "";
  let inQuote = false;
  const flush = () => {
    if (value) words.push({ raw, value, quoted: QUOTES.has(raw[0] ?? "") });
    raw = "";
    value = "";
  };
  for (const ch of input) {
    if (QUOTES.has(ch)) {
      inQuote = !inQuote;
      raw += ch;
    } else if (!inQuote && /\s/.test(ch)) {
      flush();
    } else {
      raw += ch;
      value += ch;
    }
  }
  flush();
  return words;
}
