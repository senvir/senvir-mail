import { Link, useRouterState } from "@tanstack/react-router";
import { ChevronsUpDown, ExternalLink, Ghost, Inbox, LogOut, type LucideIcon, Settings, UserRound } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Brand } from "@/components/brand";
import { ThemeToggle } from "@/components/prefs";
import { useStorageAlert } from "@/components/storage-alert";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useHasNewVersion } from "@/components/update";
import { useCounts, useLogout, useMailboxes } from "@/lib/queries";
import { cn } from "@/lib/utils";

const navItemClass =
  "group flex h-8 shrink-0 items-center gap-2 rounded-md px-2 text-sidebar-foreground/70 text-sm outline-none transition-colors hover:bg-foreground/6 hover:text-sidebar-foreground focus-visible:ring-[3px] focus-visible:ring-sidebar-ring/50";
const navActiveClass =
  "bg-sidebar-accent font-medium text-sidebar-accent-foreground shadow-[inset_0_1px_0_var(--highlight)] hover:bg-sidebar-accent";

function NavItem({
  to,
  icon: Icon,
  label,
  count,
  onNavigate,
}: {
  to: string;
  icon: LucideIcon;
  label: string;
  /** 右边的灰色数字（未读数），0 不显示 */
  count?: number;
  onNavigate?: () => void;
}) {
  // 高亮和 aria-current 交给 Link 自己判断，不算网址里"正在看哪封信"的参数
  return (
    <Link
      to={to}
      onClick={onNavigate}
      activeOptions={{ exact: true, includeSearch: false }}
      className={navItemClass}
      activeProps={{ className: navActiveClass }}
    >
      <Icon className="size-4 shrink-0 text-muted-foreground group-data-[status=active]:text-sidebar-accent-foreground" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count ? <span className="meta-text shrink-0 text-muted-foreground text-xs">{count}</span> : null}
    </Link>
  );
}

/**
 * 侧栏各项点过去的地方：已经在看某个地址时点自己那一项，留在这个地址上（以后加了星标、已发送这些，
 * 在它们之间换来换去时也一样）；从另一边过来就回到"全部"
 */
function useNavTargets() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  return {
    inbox: /^\/admin\/mailbox\/\d+/.exec(pathname)?.[0] ?? "/admin",
    anon: /^\/admin\/anon\/\d+/.exec(pathname)?.[0] ?? "/admin/anon",
  };
}

/**
 * 后台侧边栏：顶上是名字和深浅色切换；上面一区是"看哪一类信"（收件箱、匿名，以后加星标、已发送这些和标签），
 * 最底下是账号和设置图标。看哪个邮箱、去邮箱管理都在邮件列表头部的下拉里。手机里放进抽屉，内容不变。
 */
export function AdminSidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation();
  const targets = useNavTargets();
  const unread = (useMailboxes().data ?? []).reduce((sum, mailbox) => sum + mailbox.unread, 0);
  const anonUnread = useCounts().data?.anonUnread;

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 pr-2.5 pl-4">
        <Brand className="min-w-0" />
        <ThemeToggle />
      </div>

      <nav aria-label={t("nav.label")} className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-2">
        <NavItem to={targets.inbox} icon={Inbox} label={t("nav.inbox")} count={unread} onNavigate={onNavigate} />
        <NavItem to={targets.anon} icon={Ghost} label={t("nav.anon")} count={anonUnread} onNavigate={onNavigate} />
        {/* 下面空着：以后放星标、已发送这些和标签 */}
      </nav>

      <div className="flex shrink-0 items-center gap-1 px-2 pb-2">
        <AccountMenu onNavigate={onNavigate} />
        <SettingsLink onNavigate={onNavigate} />
      </div>
    </div>
  );
}

/** 侧栏最底下的账号：头像和"管理员"，点开是打开匿名页、退出登录 */
function AccountMenu({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation();
  const logout = useLogout();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={cn(
          navItemClass,
          "h-10 min-w-0 flex-1 text-left data-[state=open]:bg-foreground/6 data-[state=open]:text-sidebar-foreground",
        )}
      >
        <Avatar className="size-6">
          <AvatarFallback className="bg-foreground/8">
            <UserRound className="size-3.5 text-muted-foreground" />
          </AvatarFallback>
        </Avatar>
        <span className="min-w-0 flex-1 truncate">{t("nav.admin")}</span>
        <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-(--radix-dropdown-menu-trigger-width)">
        <DropdownMenuItem asChild>
          <Link to="/" onClick={onNavigate}>
            <ExternalLink />
            {t("nav.openAnon")}
          </Link>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={logout.isPending} onSelect={() => logout.mutate()}>
          <LogOut />
          {t("auth.logout")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** 账号右边的设置：只有图标。存储快满（红点）或有新版本（黑点）时右上角带个小圆点，说明在提示里 */
function SettingsLink({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation();
  const storageAlert = useStorageAlert();
  const newVersion = useHasNewVersion();
  const note = storageAlert?.label ?? (newVersion ? t("nav.newVersion") : null);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Link
          to="/admin/settings"
          onClick={onNavigate}
          activeOptions={{ includeSearch: false }}
          className={cn(navItemClass, "relative size-10 justify-center px-0")}
          activeProps={{ className: navActiveClass }}
        >
          <Settings className="size-4 text-muted-foreground group-data-[status=active]:text-sidebar-accent-foreground" />
          <span className="sr-only">{t("nav.settings")}</span>
          {note ? (
            <span
              role="img"
              aria-label={note}
              className={cn(
                "absolute top-2 right-2 size-2 rounded-full ring-2 ring-sidebar",
                storageAlert ? "bg-destructive" : "bg-foreground",
              )}
            />
          ) : null}
        </Link>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        <span className="block">{t("nav.settings")}</span>
        {note ? <span className="block opacity-75">{note}</span> : null}
      </TooltipContent>
    </Tooltip>
  );
}
