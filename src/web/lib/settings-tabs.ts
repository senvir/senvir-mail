/**
 * 设置页的页签，按页面上的顺序。选中哪个写在网址里（/admin/settings?tab=storage），不写就是第一个。
 * 别的页面带着它跳过来；页签里的某一块还可以再加 # 定位（比如 ?tab=domains#forward）。
 */
export const SETTINGS_TABS = ["domains", "anon", "storage", "account", "api", "general"] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

/** 设置页里带 # 的那几块各在哪个页签下。挪块的时候只改这一张表，别处带锚点的链接都跟着对 */
export const SETTINGS_BLOCKS = {
  domains: "domains",
  forward: "domains",
  cloudflare: "domains",
  files: "storage",
  cleanup: "storage",
  reading: "general",
  update: "general",
} as const satisfies Record<string, SettingsTab>;
export type SettingsBlockId = keyof typeof SETTINGS_BLOCKS;

/** 跳到设置页某一块：页签和 # 一起给，调用处只写块名 */
export function settingsLink(block: SettingsBlockId) {
  return { to: "/admin/settings" as const, search: { tab: SETTINGS_BLOCKS[block] }, hash: block };
}

export interface SettingsSearch {
  tab?: SettingsTab;
}

export function validateSettingsSearch(search: Record<string, unknown>): SettingsSearch {
  const tab = SETTINGS_TABS.find((id) => id === search.tab);
  return tab ? { tab } : {};
}
