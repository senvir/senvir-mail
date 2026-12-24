// 不要在这里引别的模块：主题和语言在启动时就加载，这个文件会跟着进首屏包

/** 读浏览器本地存的值；没存过或者读不了（被禁用、隐私模式）都是 null */
export function readLocal(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** 存进浏览器本地 */
export function writeLocal(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // 存不进就只在这次生效，不影响使用
  }
}
