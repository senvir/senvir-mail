import { useTranslation } from "react-i18next";

import type { StorageAlert } from "@/components/storage-alert";
import { useCounts } from "@/lib/queries";

/**
 * 有外部邮箱需要重新授权时的提醒（只有"需要重新授权"提醒，"出错"会自己重试，不打扰）。
 * 侧栏"设置"图标上的红点、设置里「外部邮箱」页签旁边的数字都挂它，数字来自 /api/mailboxes/counts。
 * 形状和存储提醒一样，页签那边直接用同一个 AlertBadge
 */
export function useExternalAlert(): StorageAlert | null {
  const { t } = useTranslation();
  const count = useCounts().data?.externalReauth ?? 0;
  if (count <= 0) return null;
  return { text: String(count), label: t("nav.externalReauth", { count }), strong: true };
}
