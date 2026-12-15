import { createFileRoute, redirect } from "@tanstack/react-router";

import { SETTINGS_TABS, toSettingsTab } from "@/lib/settings-tabs";

/** 只写 /admin/settings 时去第一个页签；以前的书签是 ?tab=storage 这种写法，也换成对应的新网址（# 定位跟着带过去） */
export const Route = createFileRoute("/admin/settings/")({
  validateSearch: (search: Record<string, unknown>): { tab?: string } =>
    typeof search.tab === "string" ? { tab: search.tab } : {},
  beforeLoad: ({ search, location }) => {
    throw redirect({
      to: "/admin/settings/$tab",
      params: { tab: toSettingsTab(search.tab) ?? SETTINGS_TABS[0] },
      hash: location.hash,
      replace: true,
    });
  },
});
