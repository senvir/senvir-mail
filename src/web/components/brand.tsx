import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";

/** 品牌标记：键帽里的"@"加上名字。键帽是这套主题的招牌细节，只用在 logo、验证码和匿名地址上。 */
export function Brand({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <span className={cn("flex items-center gap-2", className)}>
      <span aria-hidden="true" className="keycap size-6 rounded-sm text-[13px]">
        @
      </span>
      <span className="font-semibold text-[15px] leading-5">{t("app.name")}</span>
    </span>
  );
}
