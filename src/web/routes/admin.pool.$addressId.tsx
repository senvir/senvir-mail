import { createFileRoute, redirect } from "@tanstack/react-router";

import { validateMailSearch } from "@/lib/mail-search";

/** 旧的地址页链接：现在所有邮箱都用同一个邮箱页；正在看的那封信跟着带过去 */
export const Route = createFileRoute("/admin/pool/$addressId")({
  validateSearch: validateMailSearch,
  beforeLoad: ({ params, search }) => {
    throw redirect({
      to: "/admin/mailbox/$mailboxId",
      params: { mailboxId: params.addressId },
      search,
      replace: true,
    });
  },
});
