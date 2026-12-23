import type { BootFailure, StorageKind } from "./protocol";

/**
 * 页面现在处在哪一步，加载画面、各个弹窗和"保存位置"那一行都看它。
 * 单独放一个文件、不带任何副作用：page.ts 写它，界面读它。
 * 正式版的共享代码会引用演示界面文件（brand.tsx 引用 ui/badge.tsx），这些文件不能引用 page.ts：它一加载就启动后台，
 * 打包工具会把它当成有副作用的模块带进正式版。只有 demo/main.tsx 这一条路能到的文件（比如 ui/boot-screen.tsx）可以引用它。
 */
export type BootState =
  /** 加载中：下载演示程序、准备样例数据两段，各自 0 到 1 */
  | { phase: "loading"; download: number; prepare: number }
  /** 能用了。recovered：存档升级或读取失败，已经清掉重放了新样例 */
  | { phase: "ready"; storage: StorageKind; recovered: boolean }
  /** 另一个标签页接手了，这个标签页的后台已经关掉 */
  | { phase: "other-tab" }
  /** 打不开：浏览器太旧；程序没下好；存档读不出来 */
  | { phase: "failed"; reason: "old" | BootFailure; error: string };

let state: BootState = { phase: "loading", download: 0, prepare: 0 };
const listeners = new Set<() => void>();

export const getBoot = () => state;

export function setBoot(next: BootState) {
  state = next;
  for (const listener of listeners) listener();
}

export function subscribeBoot(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
