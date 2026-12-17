import { createFileRoute, redirect } from "@tanstack/react-router";

import { validateMailSearch } from "@/lib/mail-search";

/** 以前单独一类的临时地址页，现在所有正式邮箱都用同一个邮箱页 */
export const Route = createFileRoute("/admin/anon/$addressId")({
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
