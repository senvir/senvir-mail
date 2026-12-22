import type { TFunction } from "i18next";

import type { ExternalAccount } from "@/lib/queries";

type ReasonKey =
  | "external.reason.invalid_grant"
  | "external.reason.interaction_required"
  | "external.reason.network"
  | "external.reason.rate_limited"
  | "external.reason.http"
  | "external.reason.unknown"
  | "external.reason.not_found";

/** 服务端存的是原因代码，界面按语言翻成白话；不认识的代码当通用原因 */
const REASON_KEYS: Record<string, ReasonKey | undefined> = {
  invalid_grant: "external.reason.invalid_grant",
  interaction_required: "external.reason.interaction_required",
  network: "external.reason.network",
  rate_limited: "external.reason.rate_limited",
  http: "external.reason.http",
  unknown: "external.reason.unknown",
  not_found: "external.reason.not_found",
};
export const reasonKey = (reason: string | null): ReasonKey =>
  (reason ? REASON_KEYS[reason] : undefined) ?? "external.reason.unknown";

export const STATUS_KEYS = {
  ok: "external.status.ok",
  reauth: "external.status.reauth",
  paused: "external.status.paused",
  error: "external.status.error",
} as const;

/** 状态不正常的号，鼠标放上去（或头部标记旁）看的说明：暂停的说已暂停，其余是出问题的原因 */
export const statusNote = (t: TFunction, status: ExternalAccount["status"], reason: string | null) =>
  status === "paused" ? t("external.pausedMeta") : t(reasonKey(reason));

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
