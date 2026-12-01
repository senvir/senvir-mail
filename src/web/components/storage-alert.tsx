import { useTranslation } from "react-i18next";

import { useCounts } from "@/lib/queries";
import { cn } from "@/lib/utils";

/** 数据库快满 / 写满时的那条红色提醒：text 是显示的字，label 是念给读屏软件的整句话，strong 是更醒目的那种（已满） */
export interface StorageAlert {
  text: string;
  label: string;
  strong: boolean;
}

/** 数据库用到八成起的提醒。侧边栏的"设置"和设置里的"存储与清理"页签都挂它 */
export function useStorageAlert(): StorageAlert | null {
  const { t } = useTranslation();
  const usage = useCounts().data?.storage;
  if (!usage || usage.level === "ok") return null;
  return {
    text: usage.level === "full" ? t("nav.storageFull") : `${usage.percent}%`,
    label: t("nav.storageUsed", { percent: usage.percent }),
    strong: usage.level === "full",
  };
}

/** 那条红色提醒本身。侧边栏的导航项和设置页的页签长得一样 */
export function AlertBadge({ alert }: { alert: StorageAlert }) {
  return (
    <span
      role="img"
      aria-label={alert.label}
      title={alert.label}
      className={cn(
        "shrink-0 text-destructive",
        alert.strong ? "rounded-sm bg-destructive/10 px-1 text-[11px] leading-4" : "meta-text text-xs",
      )}
    >
      {alert.text}
    </span>
  );
}
