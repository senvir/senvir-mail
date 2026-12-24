import { Ellipsis } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

/** 只有「⋯」图标的菜单按钮，点开是 children 里的菜单项（DropdownMenuItem） */
export function MoreMenu({
  label,
  titled,
  align = "end",
  className,
  children,
}: {
  /** 按钮的无障碍名字 */
  label: string;
  /** 同时把名字写进 title（鼠标停上去时浏览器自带的提示） */
  titled?: boolean;
  /** 菜单对齐按钮的哪一边 */
  align?: "start" | "end";
  /** 加在按钮上的样式，比如只在手机上显示 */
  className?: string;
  children: ReactNode;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={label}
          title={titled ? label : undefined}
          className={cn("size-8 text-muted-foreground", className)}
        >
          <Ellipsis />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align}>{children}</DropdownMenuContent>
    </DropdownMenu>
  );
}
