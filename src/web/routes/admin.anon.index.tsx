import { createFileRoute, redirect } from "@tanstack/react-router";

import { validateMailSearch } from "@/lib/mail-search";

/** 以前的临时邮箱页，现在临时地址并进了收件箱；正在看的那封信跟着带过去 */
export const Route = createFileRoute("/admin/anon/")({
  validateSearch: validateMailSearch,
  beforeLoad: ({ search }) => {
    throw redirect({ to: "/admin", search, replace: true });
  },
});
