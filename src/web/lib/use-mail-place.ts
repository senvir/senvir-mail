import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { categoryLabel } from "@/lib/categories";
import { type MailItem, useCategories, useExternalAccounts, useMailboxes } from "@/lib/queries";

/**
 * 一封信现在放在哪：未认领，或者它所在邮箱的分类名（"工作""收件箱"这样）。
 * 搜索结果是跨分类的，靠这个让人知道每封信在哪；邮箱或分类还没拉下来、查不到就返回 null，不写。
 */
export function useMailPlace() {
  const { t } = useTranslation();
  const categories = useCategories().data;
  const mailboxes = useMailboxes().data;
  const accounts = useExternalAccounts().data;
  const categoryOf = useMemo(
    () =>
      new Map([
        ...(mailboxes ?? []).map((mailbox) => [mailbox.id, mailbox.categoryId] as const),
        ...(accounts ?? []).map((account) => [account.addressId, account.categoryId] as const),
      ]),
    [mailboxes, accounts],
  );
  return (mail: Pick<MailItem, "addressId" | "addressKind">) => {
    if (mail.addressKind === "unclaimed") return t("search.unclaimed");
    const category = categories?.find((item) => item.id === categoryOf.get(mail.addressId));
    return category ? categoryLabel(category, t("nav.inbox")) : null;
  };
}
