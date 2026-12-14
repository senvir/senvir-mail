/**
 * 版本号：只认 X.Y.Z 三段数字（发版标签去掉开头的 v 就是它）。
 * scripts/ 里的升级脚本是不带构建的纯 JS，另存了一份同样的比较（scripts/upgrade-lib.mjs），改这里时一起改。
 */
export const VERSION = /^\d+\.\d+\.\d+$/;

/** a 比 b 新吗：三段数字逐段比 */
export function isNewer(a: string, b: string): boolean {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff > 0;
  }
  return false;
}
