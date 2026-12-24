import { UserRound } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Avatar, AvatarFallback } from "@/components/ui/avatar";

/** 侧栏最底下的账号：演示版没有退出登录，所以不是菜单，只是头像和"管理员"（和 AccountMenu 的触发行同样的位置、大小） */
export function DemoAccount() {
  const { t } = useTranslation();
  return (
    <div className="flex h-10 min-w-0 flex-1 items-center gap-2 px-2 text-sidebar-foreground/70 text-sm">
      <Avatar className="size-6">
        <AvatarFallback className="bg-foreground/8">
          <UserRound className="size-3.5 text-muted-foreground" />
        </AvatarFallback>
      </Avatar>
      <span className="min-w-0 flex-1 truncate">{t("nav.admin")}</span>
    </div>
  );
}
