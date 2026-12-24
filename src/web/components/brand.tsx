import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";
import { DemoBadge } from "../../../demo/ui/badge";

/** 品牌标记：藏青色块里几片收在一个点上的图形（很多个邮箱，收到一处），加上名字。
 *  这里尺寸小，用三片的小图，和 public/favicon.svg 是同一条路径；五片的大图在 docs/images/logo.svg。 */
export function Brand({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <span className={cn("flex items-center gap-2", className)}>
      <svg aria-hidden="true" viewBox="0 0 512 512" className="size-6 shrink-0">
        <rect width="512" height="512" rx="92" className="fill-brand" />
        <path
          fill="#fff"
          d="M89 458.2C89 457.8 91.7 453.7 95 449.1C153 367.9 186.5 275.3 181.3 211C180.6 202.8 180.3 203.5 187.9 194C199.9 179.1 230.7 154.6 233.7 157.7C235.9 159.9 236.5 197.6 234.4 213.2C224.4 291.1 184.6 362.4 108.1 439.9C102 446.1 97.1 451.3 97.1 451.5C97.1 454.7 126.4 430.1 148 408.8C232 326.4 278.3 224.3 273 133.6L272.5 125.2L274.4 122.5C287.6 103.1 310.3 83.3 332.5 71.7C339.5 68.1 341 67.6 341.7 68.7C343 70.9 344.8 96.1 344.5 109.2C341.4 241.3 254.9 364.5 104.4 451C87.6 460.7 115.6 449.8 142.1 436.4C239.3 387.2 324.5 303.5 357.4 224.9C363.3 210.8 362.7 211.7 368.9 208.1C384.6 199.1 418.8 188.6 432.4 188.6C435.1 188.6 435.1 188.9 432.6 198.4C415 265.9 366.9 328 295.5 375.2C261.3 397.8 226.8 414.8 175.6 434.3C143.6 446.5 89 461.5 89 458.2Z"
        />
      </svg>
      <span className="font-semibold text-[15px] leading-5">{t("app.name")}</span>
      {__DEMO__ ? <DemoBadge /> : null}
    </span>
  );
}
