/**
 * 随机串（网址里能直接用的字符：字母、数字、短横线、下划线），默认 32 字节。
 * 后端拿它做登录令牌和签名密钥，页面拿它做匿名页的设备钥匙，所以放在两边共用的地方。
 */
export function randomToken(bytes = 32): string {
  const data = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...data))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

/** 随机前缀用的字符：小写字母和数字，去掉了容易看混的 0、1、i、l、o */
export const PREFIX_CHARS = "abcdefghjkmnpqrstuvwxyz23456789";
/** 只收小于这个数的随机字节，每个字符出现的机会才一样 */
const PREFIX_BYTE_LIMIT = Math.floor(256 / PREFIX_CHARS.length) * PREFIX_CHARS.length;

/** 从 0 到 max-1 里随机取一个整数，每个数机会一样（落在凑不满一轮的那一段里就重抽） */
export function randomInt(max: number): number {
  const limit = Math.floor(2 ** 32 / max) * max;
  for (;;) {
    const [value = 0] = crypto.getRandomValues(new Uint32Array(1));
    if (value < limit) return value % max;
  }
}

/** 随机的邮箱前缀：匿名页生成地址、后台新建邮箱时点"随机"都用它 */
export function randomLocalPart(length: number): string {
  let out = "";
  while (out.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length * 2))) {
      if (byte < PREFIX_BYTE_LIMIT && out.length < length) out += PREFIX_CHARS[byte % PREFIX_CHARS.length];
    }
  }
  return out;
}
