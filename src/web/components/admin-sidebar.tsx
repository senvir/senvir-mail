import { Link, useNavigate } from "@tanstack/react-router";
import {
  ChevronsUpDown,
  ExternalLink,
  Ghost,
  Inbox,
  LogOut,
  type LucideIcon,
  Plus,
  Search,
  Settings,
  Trash2,
  UserRound,
  UserRoundX,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Brand } from "@/components/brand";
import { IconAction } from "@/components/icon-action";
import { NewMailboxDialog } from "@/components/mailbox-dialogs";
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
import { splitAddress } from "@/lib/format";
import { type Mailbox, useCounts, useLogout, useMailboxes } from "@/lib/queries";
import { cn } from "@/lib/utils";

const navItemClass =
  "group flex h-8 shrink-0 items-center gap-2 rounded-md px-2 text-sidebar-foreground/70 text-sm outline-none transition-colors hover:bg-foreground/6 hover:text-sidebar-foreground focus-visible:ring-[3px] focus-visible:ring-sidebar-ring/50";
const navActiveClass =
  "bg-sidebar-accent font-medium text-sidebar-accent-foreground shadow-[inset_0_1px_0_var(--highlight)] hover:bg-sidebar-accent";

/** 邮箱超过这么多个时，标题行换成筛选框，列表限高、自己滚动 */
const FILTER_FROM = 8;

function NavItem({
  to,
  exact = false,
  icon: Icon,
  label,
  count,
  alert,
  newVersion = false,
  onNavigate,
}: {
  to: string;
  exact?: boolean;
  icon: LucideIcon;
  label: string;
  /** 右边的数字（未读数、地址数之类），0 不显示 */
  count?: number;
  /** 右边红色的提醒（存储快满、已满） */
  alert?: StorageAlert | null;
  /** 右边的"新版本"小角标（有红色提醒时让位给提醒） */
  newVersion?: boolean;
  onNavigate?: () => void;
}) {
  // 高亮和 aria-current 交给 Link 自己判断，只在 /admin 这一项要求精确匹配（不算网址里"正在看哪封信"的参数）
  return (
    <Link
      to={to}
      onClick={onNavigate}
      activeOptions={{ exact, includeSearch: false }}
      className={navItemClass}
      activeProps={{ className: navActiveClass }}
    >
      <Icon className="size-4 shrink-0 text-muted-foreground group-data-[status=active]:text-sidebar-accent-foreground" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count ? <span className="meta-text shrink-0 text-muted-foreground text-xs">{count}</span> : null}
      {alert ? <AlertBadge alert={alert} /> : newVersion ? <NewVersionChip /> : null}
    </Link>
  );
}

function MailboxItem({ mailbox, onNavigate }: { mailbox: Mailbox; onNavigate?: () => void }) {
  const { t } = useTranslation();
  const [local, domain] = splitAddress(mailbox.address);
  return (
    <Link
      to="/admin/mailbox/$mailboxId"
      params={{ mailboxId: String(mailbox.id) }}
      onClick={onNavigate}
      activeOptions={{ includeSearch: false }}
      title={mailbox.memo ? `${mailbox.address}\n${mailbox.memo}` : mailbox.address}
      className={navItemClass}
      activeProps={{ className: navActiveClass }}
    >
      <span className="meta-text min-w-0 flex-1 truncate text-[13px]">
        <span className={cn(mailbox.unread > 0 ? "font-medium text-sidebar-foreground" : "text-sidebar-foreground/85")}>
          {local}
        </span>
        <span className="text-muted-foreground">{domain}</span>
      </span>
      {mailbox.paused ? (
        <span className="shrink-0 rounded-sm bg-foreground/8 px-1 text-[11px] text-muted-foreground leading-4">
          {t("nav.paused")}
        </span>
      ) : null}
      {mailbox.unread > 0 ? (
        <span
          role="img"
          className="meta-text shrink-0 text-sidebar-foreground text-xs"
          aria-label={t("nav.unread", { count: mailbox.unread })}
        >
          {mailbox.unread}
        </span>
      ) : null}
    </Link>
  );
}

/** 长期邮箱这一段：有未读的排前面；多了可以筛选，列表限高，下面还有内容时底部渐隐。 */
function MailboxSection({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const mailboxes = useMailboxes();
  const [creating, setCreating] = useState(false);
  const [filter, setFilter] = useState("");
  const scroller = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);

  const all = mailboxes.data;
  const sorted = useMemo(
    () =>
      [...(all ?? [])].sort(
        (a, b) => Number(b.unread > 0) - Number(a.unread > 0) || a.address.localeCompare(b.address),
      ),
    [all],
  );
  const filterable = sorted.length > FILTER_FROM;
  const needle = filterable ? filter.trim().toLowerCase() : "";
  const shown = needle
    ? sorted.filter((m) => m.address.includes(needle) || m.memo.toLowerCase().includes(needle))
    : sorted;

  // 下面还有没露出来的邮箱时，底部渐隐，提示可以往下滚
  const shownCount = shown.length;
  useEffect(() => {
    const el = scroller.current;
    // 一个邮箱都没显示时没有滚动区；显示的个数变了要重新量一次
    if (!el || shownCount === 0) return;
    const update = () => setMore(el.scrollHeight - el.scrollTop - el.clientHeight > 4);
    update();
    el.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [shownCount]);

  const openFirst = () => {
    const first = shown[0];
    if (!first) return;
    onNavigate?.();
    void navigate({ to: "/admin/mailbox/$mailboxId", params: { mailboxId: String(first.id) } });
  };

  return (
    <>
      <div className="mt-5 mb-1 flex h-7 shrink-0 items-center gap-1 pr-1 pl-2">
        {filterable ? (
          <div className="relative -ml-1 min-w-0 flex-1">
            <Search className="pointer-events-none absolute top-1/2 left-1.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") openFirst();
                if (event.key === "Escape" && filter) {
                  event.stopPropagation();
                  setFilter("");
                }
              }}
              placeholder={t("nav.filterMailboxes", { count: sorted.length })}
              aria-label={t("nav.filterLabel")}
              className="h-7 w-full min-w-0 rounded-md bg-foreground/6 pr-2 pl-6 text-base outline-none placeholder:text-muted-foreground focus-visible:ring-[3px] focus-visible:ring-sidebar-ring/50 md:text-xs"
            />
          </div>
        ) : (
          <h2 className="min-w-0 flex-1 truncate text-muted-foreground text-xs">{t("nav.longTerm")}</h2>
        )}
        <IconAction icon={Plus} label={t("nav.newMailbox")} onClick={() => setCreating(true)} className="size-6" />
      </div>

      {sorted.length === 0 ? (
        <p className="px-2 py-1 text-muted-foreground text-xs">
          {mailboxes.isPending ? t("common.loading") : t("nav.noMailboxes")}
        </p>
      ) : shown.length === 0 ? (
        <p className="px-2 py-1 text-muted-foreground text-xs">{t("nav.noMatch")}</p>
      ) : (
        <div
          ref={scroller}
          className={cn(
            "quiet-scroll -mx-2 grid max-h-[274px] shrink-0 content-start gap-0.5 px-2",
            more && "fade-bottom",
          )}
        >
          {shown.map((mailbox) => (
            <MailboxItem key={mailbox.id} mailbox={mailbox} onNavigate={onNavigate} />
          ))}
        </div>
      )}

      <NewMailboxDialog open={creating} onOpenChange={setCreating} onLeave={onNavigate} />
    </>
  );
}

/** 后台侧边栏：顶上是名字和深浅色切换，下面是导航和邮箱列表。手机里放进抽屉，内容不变。 */
export function AdminSidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation();
  const mailboxes = useMailboxes();
  // 未认领旁边是邮件数，匿名池旁边是地址数
  const counts = useCounts();
  const unread = (mailboxes.data ?? []).reduce((sum, mailbox) => sum + mailbox.unread, 0);
  const storageAlert = useStorageAlert();
  const newVersion = useHasNewVersion();

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 pr-2.5 pl-4">
        <Brand className="min-w-0" />
        <ThemeToggle />
      </div>

      <nav aria-label={t("nav.label")} className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-2">
        <NavItem to="/admin" exact icon={Inbox} label={t("nav.all")} count={unread} onNavigate={onNavigate} />

        <MailboxSection onNavigate={onNavigate} />

        <div className="mt-5 mb-1 flex h-6 shrink-0 items-center px-2 text-muted-foreground text-xs">
          {t("nav.other")}
        </div>
        <NavItem
          to="/admin/unclaimed"
          icon={UserRoundX}
          label={t("nav.unclaimed")}
          count={counts.data?.unclaimed}
          onNavigate={onNavigate}
        />
        <NavItem
          to="/admin/pool"
          icon={Ghost}
          label={t("nav.pool")}
          count={counts.data?.pool}
          onNavigate={onNavigate}
        />
        <NavItem to="/admin/trash" icon={Trash2} label={t("nav.trash")} onNavigate={onNavigate} />

        <div className="mt-4 grid shrink-0 gap-0.5">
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

      {/* 放在导航外面：邮箱多到导航要滚动时，它也一直在最底下 */}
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
