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
