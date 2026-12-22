import type { ExternalAccount } from "@/lib/queries";

/** 收件箱头部下拉里「外部邮箱」那一组的一项 */
export interface ExternalOption {
  /** 地址编号：和单个邮箱页的网址一样（/admin/mailbox/:编号） */
  id: number;
  address: string;
  memo: string;
  status: ExternalAccount["status"];
  /** 状态不正常时的原因代码，鼠标放上去看 */
  reason: string | null;
  unread: number;
}

/**
 * 这个分类里的外部邮箱，按搜索词过滤（地址或备注）。
 * 排序和普通邮箱一样：有未读的在前，再按地址
 */
export function externalOptions(
  accounts: readonly Pick<
    ExternalAccount,
    "addressId" | "address" | "memo" | "status" | "statusReason" | "unread" | "categoryId"
  >[],
  categoryId: number,
  query: string,
): ExternalOption[] {
  const needle = query.trim().toLowerCase();
  return accounts
    .filter(
      (account) =>
        account.categoryId === categoryId &&
        (!needle || account.address.includes(needle) || account.memo.toLowerCase().includes(needle)),
    )
    .map((account) => ({
      id: account.addressId,
      address: account.address,
      memo: account.memo,
      status: account.status,
      reason: account.statusReason,
      unread: account.unread,
    }))
    .sort((a, b) => Number(b.unread > 0) - Number(a.unread > 0) || a.address.localeCompare(b.address));
}
