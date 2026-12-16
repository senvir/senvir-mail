import { Link, useNavigate, useRouterState } from "@tanstack/react-router";
import {
  ChevronsUpDown,
  ExternalLink,
  Ghost,
  Inbox,
  ListChecks,
  LogOut,
  type LucideIcon,
  Plus,
  Search,
  Settings,
  UserRound,
} from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { NewAnonDialog } from "@/components/anon/new-anon-dialog";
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
import { formatListTime, splitAddress } from "@/lib/format";
import { useDebounced } from "@/lib/hooks";
import { type Mailbox, type PoolItem, useCounts, useLogout, useMailboxes, usePoolList } from "@/lib/queries";
import { cn } from "@/lib/utils";

const navItemClass =
  "group flex h-8 shrink-0 items-center gap-2 rounded-md px-2 text-sidebar-foreground/70 text-sm outline-none transition-colors hover:bg-foreground/6 hover:text-sidebar-foreground focus-visible:ring-[3px] focus-visible:ring-sidebar-ring/50";
const navActiveClass =
  "bg-sidebar-accent font-medium text-sidebar-accent-foreground shadow-[inset_0_1px_0_var(--highlight)] hover:bg-sidebar-accent";

/** 侧栏是长期还是匿名那一边 */
type Side = "long" | "anon";
const SIDE_KEY = "senvir-mail:sidebar-side";

/** 看匿名信的页面是匿名这边，看长期邮箱的页面是长期这边；别的页面（管理、设置、未认领）不改变 */
function sideOfPath(pathname: string): Side | null {
  if (pathname.startsWith("/admin/anon")) return "anon";
  if (/^\/admin\/?$/.test(pathname) || pathname.startsWith("/admin/mailbox/")) return "long";
  return null;
}

/** 侧栏在哪一边跟着网址走；到了不改变它的页面，就留在上一次的那边（记在这个标签页里，刷新也不变） */
function useSidebarSide(): Side {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const fromUrl = sideOfPath(pathname);
  useEffect(() => {
    if (fromUrl) sessionStorage.setItem(SIDE_KEY, fromUrl);
  }, [fromUrl]);
  return fromUrl ?? (sessionStorage.getItem(SIDE_KEY) === "anon" ? "anon" : "long");
}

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
  /** 右边的数字（未读数之类），0 不显示 */
  count?: number;
  /** 右边红色的提醒（存储快满、已满） */
  alert?: StorageAlert | null;
  /** 右边的"新版本"小角标（有红色提醒时让位给提醒） */
  newVersion?: boolean;
  onNavigate?: () => void;
}) {
  // 高亮和 aria-current 交给 Link 自己判断，第一行那一项要求精确匹配（不算网址里"正在看哪封信"的参数）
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

/** 列表里的一个地址：前缀在前、域名淡一点，右边放各自的小标记 */
function AddressItem({
  address,
  memo,
  strong = false,
  to,
  onNavigate,
  children,
}: {
  address: string;
  memo: string;
  strong?: boolean;
  to:
    | { to: "/admin/mailbox/$mailboxId"; params: { mailboxId: string } }
    | { to: "/admin/anon/$addressId"; params: { addressId: string } };
  onNavigate?: () => void;
  children?: ReactNode;
}) {
  const [local, domain] = splitAddress(address);
  return (
    <Link
      {...to}
      onClick={onNavigate}
      activeOptions={{ includeSearch: false }}
      title={memo ? `${address}\n${memo}` : address}
      className={navItemClass}
      activeProps={{ className: navActiveClass }}
    >
      <span className="meta-text min-w-0 flex-1 truncate text-[13px]">
        <span className={cn(strong ? "font-medium text-sidebar-foreground" : "text-sidebar-foreground/85")}>
          {local}
        </span>
        <span className="text-muted-foreground">{domain}</span>
      </span>
      {children}
    </Link>
  );
}

/**
 * 列表上面那一行：标题、筛选、邮箱管理、加号，四样东西一直在。
 * 点筛选图标，标题换成输入框；按 Esc、或者空着点到别处就收起来。
 */
function TitleRow({
  title,
  filter,
  onFilter,
  placeholder,
  filterLabel,
  onEnter,
  side,
  plus,
  onNavigate,
}: {
  title: string;
  filter: string;
  onFilter: (value: string) => void;
  placeholder: string;
  filterLabel: string;
  /** 在筛选框里按回车：打开第一个 */
  onEnter: () => void;
  side: Side;
  plus: ReactNode;
  onNavigate?: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const unclaimed = useCounts().data?.unclaimed ?? 0;
  const [searching, setSearching] = useState(false);
  const open = searching || filter !== "";
  const row = useRef<HTMLDivElement>(null);

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") onEnter();
    if (event.key === "Escape") {
      // 别让外面的抽屉也跟着收起来
      event.stopPropagation();
      onFilter("");
      setSearching(false);
      // 输入框收起后，键盘焦点回到筛选图标上
      requestAnimationFrame(() => row.current?.querySelector("button")?.focus());
    }
  };

  return (
    <div ref={row} className="mt-5 mb-1 flex h-8 shrink-0 items-center gap-0.5 pl-2">
      {open ? (
        <div className="relative -ml-1 min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-1.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            // biome-ignore lint/a11y/noAutofocus: 点了筛选图标才出现，出现就是要打字
            autoFocus
            value={filter}
            onChange={(event) => onFilter(event.target.value)}
            onKeyDown={onKeyDown}
            onBlur={() => {
              if (!filter) setSearching(false);
            }}
            placeholder={placeholder}
            aria-label={filterLabel}
            className="h-7 w-full min-w-0 rounded-md bg-foreground/6 pr-2 pl-6 text-base outline-none placeholder:text-muted-foreground focus-visible:ring-[3px] focus-visible:ring-sidebar-ring/50 md:text-xs"
          />
        </div>
      ) : (
        <>
          <h2 className="min-w-0 flex-1 truncate text-muted-foreground text-xs">{title}</h2>
          <IconAction icon={Search} label={filterLabel} onClick={() => setSearching(true)} />
        </>
      )}
      <IconAction
        icon={ListChecks}
        label={unclaimed ? t("nav.manageUnclaimed", { count: unclaimed }) : t("nav.manage")}
        badge={unclaimed}
        onClick={() => {
          onNavigate?.();
          void navigate({ to: "/admin/manage/$tab", params: { tab: side } });
        }}
      />
      {plus}
    </div>
  );
}

/** 地址列表：限高、自己滚动，下面还有没露出来的时底部渐隐；onNearEnd 是滚到快底时（匿名那边用来加载更多） */
function SideList({ count, onNearEnd, children }: { count: number; onNearEnd?: () => void; children: ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [more, setMore] = useState(false);
  const nearEnd = useRef(onNearEnd);
  nearEnd.current = onNearEnd;

  useEffect(() => {
    const el = scroller.current;
    // 一个都没显示时没有滚动区；显示的个数变了要重新量一次
    if (!el || count === 0) return;
    const update = () => {
      const left = el.scrollHeight - el.scrollTop - el.clientHeight;
      setMore(left > 4);
      if (left < 80) nearEnd.current?.();
    };
    update();
    el.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [count]);

  return (
    <div
      ref={scroller}
      // 列宽固定成侧栏宽：地址太长时自己截断，右边的标记不会被挤出去
      className={cn(
        "quiet-scroll -mx-2 grid max-h-[274px] shrink-0 grid-cols-[minmax(0,1fr)] content-start gap-0.5 px-2",
        more && "fade-bottom",
      )}
    >
      {children}
    </div>
  );
}

function Hint({ children }: { children: ReactNode }) {
  return <p className="px-2 py-1 text-muted-foreground text-xs">{children}</p>;
}

/** 长期这一边的列表：有未读的排前面；可以筛选 */
function MailboxSection({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const mailboxes = useMailboxes();
  const [creating, setCreating] = useState(false);
  const [filter, setFilter] = useState("");

  const all = mailboxes.data;
  const sorted = useMemo(
    () =>
      [...(all ?? [])].sort(
        (a, b) => Number(b.unread > 0) - Number(a.unread > 0) || a.address.localeCompare(b.address),
      ),
    [all],
  );
  const needle = filter.trim().toLowerCase();
  const shown = needle
    ? sorted.filter((m) => m.address.includes(needle) || m.memo.toLowerCase().includes(needle))
    : sorted;

  const openFirst = () => {
    const first = shown[0];
    if (!first) return;
    onNavigate?.();
    void navigate({ to: "/admin/mailbox/$mailboxId", params: { mailboxId: String(first.id) } });
  };

  return (
    <>
      <TitleRow
        title={t("nav.longTerm")}
        filter={filter}
        onFilter={setFilter}
        placeholder={t("nav.filterMailboxes", { count: sorted.length })}
        filterLabel={t("nav.filterLabel")}
        onEnter={openFirst}
        side="long"
        onNavigate={onNavigate}
        plus={<IconAction icon={Plus} label={t("nav.newMailbox")} onClick={() => setCreating(true)} />}
      />

      {sorted.length === 0 ? (
        <Hint>{mailboxes.isPending ? t("common.loading") : t("nav.noMailboxes")}</Hint>
      ) : shown.length === 0 ? (
        <Hint>{t("nav.noMatch")}</Hint>
      ) : (
        <SideList count={shown.length}>
          {shown.map((mailbox) => (
            <MailboxItem key={mailbox.id} mailbox={mailbox} onNavigate={onNavigate} />
          ))}
        </SideList>
      )}

      <NewMailboxDialog open={creating} onOpenChange={setCreating} onLeave={onNavigate} />
    </>
  );
}

function MailboxItem({ mailbox, onNavigate }: { mailbox: Mailbox; onNavigate?: () => void }) {
  const { t } = useTranslation();
  return (
    <AddressItem
      address={mailbox.address}
      memo={mailbox.memo}
      strong={mailbox.unread > 0}
      to={{ to: "/admin/mailbox/$mailboxId", params: { mailboxId: String(mailbox.id) } }}
      onNavigate={onNavigate}
    >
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
    </AddressItem>
  );
}

/** 匿名这一边的列表：新生成的在前；筛选到服务器上找，滚到快底时加载下一批 */
function AnonSection({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [filter, setFilter] = useState("");
  const [creating, setCreating] = useState(false);
  const q = useDebounced(filter.trim(), 300);
  const list = usePoolList(q, true);
  const items = useMemo(() => list.data?.pages.flatMap((page) => page.items) ?? [], [list.data]);
  const total = list.data?.pages[0]?.total ?? 0;

  const openFirst = () => {
    const first = items[0];
    if (!first) return;
    onNavigate?.();
    void navigate({ to: "/admin/anon/$addressId", params: { addressId: String(first.id) } });
  };

  return (
    <>
      <TitleRow
        title={t("nav.anonAddresses")}
        filter={filter}
        onFilter={setFilter}
        placeholder={t("nav.filterAnon", { count: total })}
        filterLabel={t("nav.filterAnonLabel")}
        onEnter={openFirst}
        side="anon"
        onNavigate={onNavigate}
        plus={<IconAction icon={Plus} label={t("nav.newAnon")} onClick={() => setCreating(true)} />}
      />

      {items.length === 0 ? (
        <Hint>{list.isPending ? t("common.loading") : q ? t("nav.noMatch") : t("nav.noAnon")}</Hint>
      ) : (
        <SideList
          count={items.length}
          onNearEnd={() => {
            if (list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage();
          }}
        >
          {items.map((item) => (
            <AnonItem key={item.id} item={item} onNavigate={onNavigate} />
          ))}
        </SideList>
      )}

      <NewAnonDialog open={creating} onOpenChange={setCreating} onLeave={onNavigate} />
    </>
  );
}

function AnonItem({ item, onNavigate }: { item: PoolItem; onNavigate?: () => void }) {
  const { t, i18n } = useTranslation();
  return (
    <AddressItem
      address={item.address}
      memo={item.memo}
      to={{ to: "/admin/anon/$addressId", params: { addressId: String(item.id) } }}
      onNavigate={onNavigate}
    >
      {item.lastMailAt === null ? null : (
        <span className="meta-text shrink-0 text-muted-foreground text-xs">
          {formatListTime(item.lastMailAt, i18n.language, t("time.yesterday"))}
        </span>
      )}
    </AddressItem>
  );
}

/**
 * 后台侧边栏：顶上是名字和深浅色切换，下面是导航和地址列表。手机里放进抽屉，内容不变。
 * 分长期、匿名两边，第一行右边的按钮整体切换；匿名那边底色略深，一眼看得出在哪边。
 */
export function AdminSidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const side = useSidebarSide();
  const anon = side === "anon";
  const mailboxes = useMailboxes();
  const unread = (mailboxes.data ?? []).reduce((sum, mailbox) => sum + mailbox.unread, 0);
  const storageAlert = useStorageAlert();
  const newVersion = useHasNewVersion();
  const go = (to: "/admin" | "/admin/anon") => {
    onNavigate?.();
    void navigate({ to });
  };

  return (
    <div data-side={side} className={cn("flex h-full flex-col", anon && "bg-foreground/5")}>
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 pr-2.5 pl-4">
        <Brand className="min-w-0" />
        <ThemeToggle />
      </div>

      <nav aria-label={t("nav.label")} className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-2">
        <div className="flex shrink-0 items-center gap-0.5">
          <div className="min-w-0 flex-1">
            {anon ? (
              <NavItem to="/admin/anon" exact icon={Ghost} label={t("nav.anonAll")} onNavigate={onNavigate} />
            ) : (
              <NavItem to="/admin" exact icon={Inbox} label={t("nav.all")} count={unread} onNavigate={onNavigate} />
            )}
          </div>
          {/* 匿名那边切回长期的按钮上带着长期邮箱的未读数，在匿名这边也不会漏掉新信 */}
          {anon ? (
            <IconAction
              icon={Inbox}
              label={unread ? t("nav.toLongUnread", { count: unread }) : t("nav.toLong")}
              badge={unread}
              onClick={() => go("/admin")}
            />
          ) : (
            <IconAction icon={Ghost} label={t("nav.toAnon")} onClick={() => go("/admin/anon")} />
          )}
        </div>

        {anon ? <AnonSection onNavigate={onNavigate} /> : <MailboxSection onNavigate={onNavigate} />}

        {/* 列表下面空着：以后放标签和分组 */}
        <div className="mt-auto grid shrink-0 gap-0.5 pt-4">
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

      {/* 放在导航外面：地址多到导航要滚动时，它也一直在最底下 */}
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
