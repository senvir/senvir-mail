// 版本号的规则。站点（Worker）和升级脚本（scripts/，不带构建的纯 Node）共用这一份，所以写成不用构建的 .mjs，类型写在 version.d.mts 里。

/** 版本号：只认 X.Y.Z 三段数字（发版标签去掉开头的 v 就是它） */
export const VERSION = /^\d+\.\d+\.\d+$/;

/** a 比 b 新吗：三段数字逐段比 */
export function isNewer(a, b) {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff > 0;
  }
  return false;
}

/** 上游"最新发布"页（github.com/<仓库>/releases/latest）会跳转到 .../releases/tag/vX.Y.Z，从跳转地址里取出版本号；不是这个样子就返回 null */
export function versionFromRedirect(location) {
  const tag = /\/releases\/tag\/v([^/?#]+)$/.exec(location ?? "")?.[1];
  return tag && VERSION.test(tag) ? tag : null;
}
