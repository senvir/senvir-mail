// version.mjs 的类型。它是不带构建的纯 JS（升级脚本要直接用），类型单独写在这里。
export const VERSION: RegExp;
export function isNewer(a: string, b: string): boolean;
export function versionFromRedirect(location: string | null): string | null;
