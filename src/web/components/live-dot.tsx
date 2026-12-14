import { useTranslation } from "react-i18next";

import { useLive } from "@/lib/realtime";
import { cn } from "@/lib/utils";

/**
 * 列表标题旁的"实时"指示灯：一个绿点加两个字。
 * 只在实时连接通着的时候出现；连接断了（这时列表改成定时刷新）就整个不显示，不摆着骗人。
 */
export function LiveDot({ className, labelClassName }: { className?: string; labelClassName?: string }) {
  const { t } = useTranslation();
  const live = useLive();
  if (!live) return null;
  return (
    <span
      title={t("live.hint")}
      className={cn("inline-flex shrink-0 items-center gap-1.5 text-muted-foreground text-xs", className)}
    >
      <span aria-hidden="true" className="size-2 rounded-full bg-live" />
      <span className={labelClassName}>{t("live.label")}</span>
    </span>
  );
}
