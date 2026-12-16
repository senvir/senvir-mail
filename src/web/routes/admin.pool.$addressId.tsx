import { createFileRoute, redirect } from "@tanstack/react-router";

import { validateMailSearch } from "@/lib/mail-search";

/** 以前的匿名地址页，现在在 /admin/anon 下面；正在看的那封信跟着带过去 */
export const Route = createFileRoute("/admin/pool/$addressId")({
  validateSearch: validateMailSearch,
  beforeLoad: ({ params, search }) => {
    throw redirect({ to: "/admin/anon/$addressId", params, search, replace: true });
  },
});
