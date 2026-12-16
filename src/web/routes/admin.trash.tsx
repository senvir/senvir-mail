import { createFileRoute, redirect } from "@tanstack/react-router";

import { validateMailSearch } from "@/lib/mail-search";

/** 以前的回收站，现在是邮箱管理的"回收站"一栏；正在看的那封信跟着带过去 */
export const Route = createFileRoute("/admin/trash")({
  validateSearch: validateMailSearch,
  beforeLoad: ({ search }) => {
    throw redirect({ to: "/admin/manage/$tab", params: { tab: "trash" }, search, replace: true });
  },
});
