/**
 * 设置页的页签，按页面上的顺序。每个页签是一个网址（/admin/settings/storage），只写 /admin/settings 就去第一个。
 * 别的页面带着它跳过来；页签里的某一块还可以再加 # 定位（比如 /admin/settings/domains#forward）。
 */
export const SETTINGS_TABS = ["domains", "external", "storage", "account", "api", "general"] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

/** 网址里的那段是不是一个页签，不是就给 undefined */
export function toSettingsTab(value: unknown): SettingsTab | undefined {
  return SETTINGS_TABS.find((id) => id === value);
}

/** 设置页里带 # 的那几块各在哪个页签下。挪块的时候只改这一张表，别处带锚点的链接都跟着对 */
export const SETTINGS_BLOCKS = {
  domains: "domains",
  newMailbox: "domains",
  forward: "domains",
  cloudflare: "domains",
  files: "storage",
  cleanup: "storage",
  retention: "storage",
  reading: "general",
  search: "general",
  update: "general",
} as const satisfies Record<string, SettingsTab>;
export type SettingsBlockId = keyof typeof SETTINGS_BLOCKS;

/** 跳到设置页某一块：页签和 # 一起给，调用处只写块名 */
export function settingsLink(block: SettingsBlockId) {
  return { to: "/admin/settings/$tab" as const, params: { tab: SETTINGS_BLOCKS[block] }, hash: block };
}
