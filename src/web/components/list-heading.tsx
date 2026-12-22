import type { ReactNode } from "react";

import { Badge } from "@/components/ui/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/**
 * 邮件列表头部左边那一行：标题（多半是邮箱下拉）后面跟着灰色的备注，再是两个字的小标记。
 * 未读数只在侧栏和下拉里显示，这里不重复。只占一行，放不下时先截备注，小标记不截，备注截没了才截地址；
 * 手机上备注不显示（下拉里看得到）。
 */
export function ListHeading({ title, memo = "", tags }: { title: ReactNode; memo?: string; tags?: ReactNode }) {
  return (
    // 按内容宽、放不下才缩：多出来的地方留给后面的空白，不和它平分
    <div className="flex min-w-0 items-center gap-2">
      {title}
      {/* 备注缩得比地址快得多（按宽度乘系数分摊），所以总是它先被截 */}
      {memo ? (
        <span className="min-w-0 shrink-[10000] truncate text-[13px] text-muted-foreground max-sm:hidden">{memo}</span>
      ) : null}
      {tags}
    </div>
  );
}

/** 头部右边的复制地址钮：和旁边的图标按钮一样大 */
export const HEADER_COPY = "size-8 rounded-md [&_svg]:size-4";

/**
 * 头部的两个字小标记（临时、已暂停、转发）：平时只占两个字，鼠标放上去才显示完整的说明（读屏软件直接读出来）。
 * alert：出了要处理的事（比如需要重新授权），换成红底
 */
export function HeadingTag({ label, note, alert = false }: { label: string; note: string; alert?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Badge
          variant="outline"
          className={cn(
            "shrink-0 cursor-default font-normal max-sm:px-1.5",
            alert ? "border-transparent bg-destructive text-white" : "text-muted-foreground",
          )}
        >
          {label}
          <span className="sr-only">: {note}</span>
        </Badge>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={4}>
        {note}
      </TooltipContent>
    </Tooltip>
  );
}
