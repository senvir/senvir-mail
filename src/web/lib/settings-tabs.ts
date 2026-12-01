/**
 * 设置页的页签，按页面上的顺序。选中哪个写在网址里（/admin/settings?tab=storage），不写就是第一个。
 * 别的页面带着它跳过来；页签里的某一块还可以再加 # 定位（比如 ?tab=domains#forward）。
 */
export const SETTINGS_TABS = ["domains", "anon", "storage", "account", "general"] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

export interface SettingsSearch {
  tab?: SettingsTab;
}

export function validateSettingsSearch(search: Record<string, unknown>): SettingsSearch {
  const tab = SETTINGS_TABS.find((id) => id === search.tab);
  return tab ? { tab } : {};
}
