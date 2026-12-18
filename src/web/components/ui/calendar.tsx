import { ChevronLeft, ChevronRight } from "lucide-react";
import { DayPicker, type DayPickerProps } from "react-day-picker";
import { enUS, zhCN } from "react-day-picker/locale";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";

const navButton =
  "inline-flex size-9 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-disabled:pointer-events-none aria-disabled:opacity-40";

function Chevron({ orientation }: { orientation?: string }) {
  return orientation === "left" ? <ChevronLeft className="size-4" /> : <ChevronRight className="size-4" />;
}

/**
 * 日历（选一天）。样式全部写在这里，不引用 react-day-picker 自带的样式表；月份和星期按界面语言显示。
 * 宽度跟着外层走，格子是正方形，手机上窄了会自己缩小。
 */
function Calendar({ className, classNames, ...props }: DayPickerProps) {
  const { i18n } = useTranslation();
  return (
    <DayPicker
      showOutsideDays
      locale={i18n.language.startsWith("zh") ? zhCN : enUS}
      className={cn("w-full", className)}
      classNames={{
        root: "w-full",
        months: "relative flex flex-col",
        month: "flex w-full flex-col gap-2",
        nav: "absolute inset-x-0 top-0 flex items-center justify-between",
        button_previous: navButton,
        button_next: navButton,
        month_caption: "flex h-9 items-center justify-center",
        caption_label: "font-medium text-sm",
        month_grid: "w-full table-fixed border-collapse",
        weekday: "h-8 font-normal text-muted-foreground text-xs",
        day: "group/day p-0 text-center",
        day_button: cn(
          "mx-auto flex aspect-square w-full max-w-10 items-center justify-center rounded-md text-sm outline-none transition-colors hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50",
          "group-data-[outside=true]/day:text-muted-foreground group-data-[disabled=true]/day:pointer-events-none group-data-[disabled=true]/day:opacity-40",
          "group-data-[today=true]/day:font-semibold group-data-[today=true]/day:ring-1 group-data-[today=true]/day:ring-primary/40 group-data-[today=true]/day:ring-inset",
          "group-data-[selected=true]/day:bg-primary group-data-[selected=true]/day:text-primary-foreground group-data-[selected=true]/day:hover:bg-primary/90",
        ),
        ...classNames,
      }}
      components={{ Chevron }}
      {...props}
    />
  );
}

export { Calendar };
