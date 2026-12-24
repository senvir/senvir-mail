/** base64 编解码，后端和 demo 共用。用循环拼，不把大数组展开成参数（太长会超出调用栈） */

export function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export const fromBase64 = (value: string): Uint8Array => Uint8Array.from(atob(value), (ch) => ch.charCodeAt(0));

/** 网址里能直接用的写法：+ 换成 -，/ 换成 _，去掉末尾的 = */
export const toBase64Url = (bytes: Uint8Array): string =>
  toBase64(bytes).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");

/** toBase64Url 的反过来：没有补 = 的也能读 */
export function fromBase64Url(value: string): Uint8Array {
  const base64 = value.replaceAll("-", "+").replaceAll("_", "/");
  return fromBase64(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
}
