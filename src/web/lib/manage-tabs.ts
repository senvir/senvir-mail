/** 邮箱管理的页签，按页面上的顺序。每个页签是一个网址（/admin/manage/mailboxes），只写 /admin/manage 就去第一个 */
export const MANAGE_TABS = ["mailboxes", "unclaimed", "trash"] as const;
export type ManageTab = (typeof MANAGE_TABS)[number];

/** 网址里的那段是不是一个页签，不是就给 undefined */
export function toManageTab(value: unknown): ManageTab | undefined {
  return MANAGE_TABS.find((id) => id === value);
}
