import { Link, useRouterState } from "@tanstack/react-router";
import {
  ChevronsUpDown,
  ExternalLink,
  Ghost,
  Inbox,
  ListChecks,
  LogOut,
  type LucideIcon,
  Settings,
  UserRound,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { Brand } from "@/components/brand";
import { ThemeToggle } from "@/components/prefs";
import { AlertBadge, type StorageAlert, useStorageAlert } from "@/components/storage-alert";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { NewVersionChip, useHasNewVersion } from "@/components/update";
import { type ManageTab, toManageTab } from "@/lib/manage-tabs";
import { useCounts, useLogout, useMailboxes } from "@/lib/queries";
import { cn } from "@/lib/utils";

const navItemClass =
  "group flex h-8 shrink-0 items-center gap-2 rounded-md px-2 text-sidebar-foreground/70 text-sm outline-none transition-colors hover:bg-foreground/6 hover:text-sidebar-foreground focus-visible:ring-[3px] focus-visible:ring-sidebar-ring/50";
const navActiveClass =
  "bg-sidebar-accent font-medium text-sidebar-accent-foreground shadow-[inset_0_1px_0_var(--highlight)] hover:bg-sidebar-accent";

function NavItem({
  to,
  params,
  exact = false,
  icon: Icon,
  label,
  count,
  badge,
  badgeLabel,
  alert,
  newVersion = false,
  onNavigate,
}: {
  to: string;
  params?: Record<string, string>;
  exact?: boolean;
  icon: LucideIcon;
  label: string;
  /** 右边的灰色数字（未读数），0 不显示 */
  count?: number;
  /** 右边实心的小圆数字（要去处理的事，比如未认领），0 不显示；意思写在 badgeLabel 里给读屏软件 */
  badge?: number;
  badgeLabel?: string;
  /** 右边红色的提醒（存储快满、已满） */
  alert?: StorageAlert | null;
  /** 右边的"新版本"小角标（有红色提醒时让位给提醒） */
  newVersion?: boolean;
  onNavigate?: () => void;
}) {
  // 高亮和 aria-current 交给 Link 自己判断，不算网址里"正在看哪封信"的参数
  return (
    <Link
      to={to}
      params={params}
      onClick={onNavigate}
      activeOptions={{ exact, includeSearch: false }}
      className={navItemClass}
      activeProps={{ className: navActiveClass }}
    >
      <Icon className="size-4 shrink-0 text-muted-foreground group-data-[status=active]:text-sidebar-accent-foreground" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count ? <span className="meta-text shrink-0 text-muted-foreground text-xs">{count}</span> : null}
      {badge ? (
        <span
          role="img"
          aria-label={badgeLabel}
          className="meta-text min-w-4.5 shrink-0 rounded-full bg-foreground px-1.5 text-center font-medium text-[11px] text-background leading-4.5"
        >
          {badge}
        </span>
      ) : null}
      {alert ? <AlertBadge alert={alert} /> : newVersion ? <NewVersionChip /> : null}
    </Link>
  );
}

/**
 * 侧栏各项点过去的地方。收件箱、匿名：已经在看某个地址时点自己那一项，留在这个地址上（以后加了星标、已发送这些，
 * 在它们之间换来换去时也一样）；从另一边过来就回到"全部"。邮箱管理：已经在管理页就留在当前那栏，从匿名、未认领的地址过来打开对应那栏
 */
function useNavTargets() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const manageTab: ManageTab =
    toManageTab(/^\/admin\/manage\/([^/]+)/.exec(pathname)?.[1]) ??
    (pathname.startsWith("/admin/anon") ? "anon" : pathname.startsWith("/admin/unclaimed") ? "unclaimed" : "long");
  return {
    inbox: /^\/admin\/mailbox\/\d+/.exec(pathname)?.[0] ?? "/admin",
    anon: /^\/admin\/anon\/\d+/.exec(pathname)?.[0] ?? "/admin/anon",
    manageTab,
  };
}

/**
 * 后台侧边栏：顶上是名字和深浅色切换；上面一区是"看哪一类信"（收件箱、匿名，以后加星标、已发送这些和标签），
 * 底部是邮箱管理、设置和账号。看哪个邮箱在邮件列表头部的下拉里选。手机里放进抽屉，内容不变。
 */
export function AdminSidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation();
  const targets = useNavTargets();
  const unread = (useMailboxes().data ?? []).reduce((sum, mailbox) => sum + mailbox.unread, 0);
  const counts = useCounts().data;
  const unclaimed = counts?.unclaimed ?? 0;
  const storageAlert = useStorageAlert();
  const newVersion = useHasNewVersion();

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 pr-2.5 pl-4">
        <Brand className="min-w-0" />
        <ThemeToggle />
      </div>

      <nav aria-label={t("nav.label")} className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-2">
        <NavItem to={targets.inbox} exact icon={Inbox} label={t("nav.inbox")} count={unread} onNavigate={onNavigate} />
        <NavItem
          to={targets.anon}
          exact
          icon={Ghost}
          label={t("nav.anon")}
          count={counts?.anonUnread}
          onNavigate={onNavigate}
        />

        {/* 中间空着：以后放星标、已发送这些和标签 */}
        <div className="mt-auto grid shrink-0 gap-0.5 pt-4">
          <NavItem
            to="/admin/manage/$tab"
            params={{ tab: targets.manageTab }}
            icon={ListChecks}
            label={t("nav.manage")}
            badge={unclaimed}
            badgeLabel={t("nav.unclaimedWithMail", { count: unclaimed })}
            onNavigate={onNavigate}
          />
          <NavItem
            to="/admin/settings"
            icon={Settings}
            label={t("nav.settings")}
            alert={storageAlert}
            newVersion={newVersion}
            onNavigate={onNavigate}
          />
        </div>
      </nav>

      <div className="shrink-0 px-2 pb-2">
        <AccountMenu onNavigate={onNavigate} />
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
          "h-10 w-full text-left data-[state=open]:bg-foreground/6 data-[state=open]:text-sidebar-foreground",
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
