import { Link, useRouterState } from "@tanstack/react-router";
import {
  Archive,
  Bookmark,
  ChevronsUpDown,
  Clock,
  Ellipsis,
  Folder,
  Inbox,
  LogOut,
  type LucideIcon,
  Plus,
  Search,
  Settings,
  Star,
  UserRound,
} from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { Brand } from "@/components/brand";
import { CategoryDialog } from "@/components/category-dialogs";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { useExternalAlert } from "@/components/external-alert";
import { DisclosureChevron } from "@/components/form";
import { useGlobalSearch } from "@/components/global-search";
import { IconAction } from "@/components/icon-action";
import { ThemeToggle } from "@/components/prefs";
import { RenameSavedSearchDialog } from "@/components/saved-search-dialogs";
import { useStorageAlert } from "@/components/storage-alert";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useHasNewVersion } from "@/components/update";
import { categoryLabel, categoryUnread } from "@/lib/categories";
import {
  type Category,
  type SavedSearch,
  useCategories,
  useDeleteSavedSearch,
  useExternalAccounts,
  useLogout,
  useMailboxes,
  useMoveCategory,
  useMoveSavedSearch,
  useSavedSearches,
} from "@/lib/queries";
import { searchKey, termsFromSearch } from "@/lib/search-terms";
import { cn } from "@/lib/utils";
import { DemoAccount } from "../../../demo/ui/account";

const navItemClass =
  "group flex h-8 shrink-0 items-center gap-2 rounded-md px-2 text-sidebar-foreground/70 text-sm outline-none transition-colors hover:bg-foreground/6 hover:text-sidebar-foreground focus-visible:ring-[3px] focus-visible:ring-sidebar-ring/50";
const navActiveClass =
  "bg-sidebar-accent font-medium text-sidebar-accent-foreground shadow-[inset_0_1px_0_var(--highlight)] hover:bg-sidebar-accent";
const moreButtonClass =
  "mr-0.5 size-7 shrink-0 text-muted-foreground opacity-0 transition-opacity focus-visible:opacity-100 group-hover/category:opacity-100 pointer-coarse:opacity-100 data-[state=open]:opacity-100";

/**
 * 侧栏里的一行：整行是一块按钮（悬停和高亮铺满整行），给的菜单（分类行尾的「⋯」）放在这一行里面。
 * 菜单平时隐身，鼠标停在行上、键盘移到它上面或者菜单打开时才露出来。
 */
function NavItem({
  to,
  params,
  search,
  icon: Icon,
  label,
  count,
  active,
  menu,
  onNavigate,
}: {
  to: string;
  params?: Record<string, string>;
  /** 网址里的查询参数（常用搜索靠它带上条件） */
  search?: Record<string, unknown>;
  icon: LucideIcon;
  label: string;
  /** 右边的灰色数字（未读数），0 不显示 */
  count?: number;
  active: boolean;
  menu?: ReactNode;
  onNavigate?: () => void;
}) {
  return (
    <div
      className={cn(
        "group/category flex h-8 shrink-0 items-center gap-0.5 rounded-md text-sm transition-colors has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-sidebar-ring/50",
        active ? navActiveClass : "text-sidebar-foreground/70 hover:bg-foreground/6 hover:text-sidebar-foreground",
      )}
    >
      <Link
        to={to}
        params={params}
        search={search}
        onClick={onNavigate}
        className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-md px-2 outline-none"
      >
        <Icon className={cn("size-4 shrink-0", active ? "text-sidebar-accent-foreground" : "text-muted-foreground")} />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {count ? (
          <span className={cn("meta-text shrink-0 text-xs", active ? "" : "text-muted-foreground")}>{count}</span>
        ) : null}
      </Link>
      {menu}
    </div>
  );
}

/** 分类行尾的「⋯」菜单：点开是编辑、上下移或保留天数 */
function CategoryMenu({
  label,
  items,
}: {
  label: string;
  items: { label: string; disabled?: boolean; onSelect: () => void }[];
}) {
  const { t } = useTranslation();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={t("category.more", { name: label })}
          title={t("category.more", { name: label })}
          className={moreButtonClass}
        >
          <Ellipsis className="size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {items.map((item) => (
          <DropdownMenuItem key={item.label} disabled={item.disabled} onSelect={item.onSelect}>
            {item.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * 后台侧边栏：顶上是名字和深浅色切换。上面一区是分类（收件箱和自建分类），中间一条细线隔开，
 * 下面一区是邮件状态（星标、已归档；以后的草稿、已发送这些加在这里）。最底下是账号和设置图标。
 * 看哪个邮箱都在邮件列表头部的下拉里。手机里放进抽屉，内容不变。
 */
export function AdminSidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation();
  const openSearch = useGlobalSearch();
  const categories = useCategories().data ?? [];
  const mailboxes = useMailboxes().data ?? [];
  const externalAccounts = useExternalAccounts().data ?? [];
  // 外部邮箱的未读也算进它所在分类的数字里
  const counted = [...mailboxes, ...externalAccounts];
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const currentMailboxId = /^\/admin\/mailbox\/(\d+)/.exec(pathname)?.[1];
  const currentMailbox = mailboxes.find((mailbox) => String(mailbox.id) === currentMailboxId);
  const move = useMoveCategory();
  const [editing, setEditing] = useState<{ category: Category | null } | null>(null);
  const custom = categories.filter((category) => !category.inbox);

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 pr-2.5 pl-4">
        <Brand className="min-w-0" />
        <div className="flex shrink-0 items-center gap-0.5">
          {/* 手机上没有 ⌘K，放大镜在抽屉里：先收起抽屉再打开搜索。电脑上有快捷键和列表头部的标记，这里不放 */}
          <IconAction
            icon={Search}
            label={t("search.open")}
            className="md:hidden"
            onClick={() => {
              onNavigate?.();
              openSearch();
            }}
          />
          <ThemeToggle />
        </div>
      </div>

      <nav aria-label={t("nav.label")} className="flex min-h-0 flex-1 flex-col overflow-y-auto px-2 pb-2">
        <div className="flex flex-col gap-0.5">
          {categories.map((category) => {
            const label = categoryLabel(category, t("nav.inbox"));
            const stays = currentMailbox && currentMailbox.categoryId === category.id;
            const target: { to: string; params?: Record<string, string>; path: string } = stays
              ? {
                  to: "/admin/mailbox/$mailboxId",
                  params: { mailboxId: String(currentMailbox.id) },
                  path: `/admin/mailbox/${currentMailbox.id}`,
                }
              : category.inbox
                ? { to: "/admin", path: "/admin" }
                : {
                    to: "/admin/category/$categoryId",
                    params: { categoryId: String(category.id) },
                    path: `/admin/category/${category.id}`,
                  };
            const index = custom.findIndex((item) => item.id === category.id);
            const items = category.inbox
              ? [{ label: t("category.retentionMenu"), onSelect: () => setEditing({ category }) }]
              : [
                  { label: t("category.edit"), onSelect: () => setEditing({ category }) },
                  {
                    label: t("category.moveUp"),
                    disabled: index <= 0,
                    onSelect: () => move.mutate({ id: category.id, direction: "up" }),
                  },
                  {
                    label: t("category.moveDown"),
                    disabled: index === -1 || index >= custom.length - 1,
                    onSelect: () => move.mutate({ id: category.id, direction: "down" }),
                  },
                ];
            return (
              <NavItem
                key={category.id}
                to={target.to}
                params={target.params}
                icon={category.inbox ? Inbox : Folder}
                label={label}
                count={categoryUnread(counted, category.id)}
                active={pathname === target.path}
                onNavigate={onNavigate}
                menu={<CategoryMenu label={label} items={items} />}
              />
            );
          })}
          <button type="button" onClick={() => setEditing({ category: null })} className={cn(navItemClass, "w-full")}>
            <Plus className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate text-left">{t("category.new")}</span>
          </button>
        </div>

        <hr className="my-2 border-sidebar-border" />

        <div className="flex flex-col gap-0.5">
          <NavItem
            to="/admin/starred"
            icon={Star}
            label={t("nav.starred")}
            active={pathname === "/admin/starred"}
            onNavigate={onNavigate}
          />
          <NavItem
            to="/admin/snoozed"
            icon={Clock}
            label={t("nav.snoozed")}
            active={pathname === "/admin/snoozed"}
            onNavigate={onNavigate}
          />
          <NavItem
            to="/admin/archived"
            icon={Archive}
            label={t("nav.archived")}
            active={pathname === "/admin/archived"}
            onNavigate={onNavigate}
          />
          {/* 下面空着：以后加草稿、已发送这些邮件状态，哪个功能做了对应那一项才出现 */}
        </div>

        <SavedSearchGroup onNavigate={onNavigate} />
      </nav>

      <div className="flex shrink-0 items-center gap-1 px-2 pb-2">
        {__DEMO__ ? <DemoAccount /> : <AccountMenu />}
        <SettingsLink onNavigate={onNavigate} />
      </div>

      {editing ? <CategoryDialog category={editing.category} onClose={() => setEditing(null)} /> : null}
    </div>
  );
}

const SAVED_OPEN_KEY = "senvir-mail:saved-searches-open";

/** 「常用搜索」组展开了没有：记在这个浏览器里，没记过就是展开 */
function useSavedGroupOpen() {
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(SAVED_OPEN_KEY) !== "closed";
    } catch {
      return true;
    }
  });
  const change = (next: boolean) => {
    setOpen(next);
    try {
      localStorage.setItem(SAVED_OPEN_KEY, next ? "open" : "closed");
    } catch {
      // 存不进就只在这次生效，不影响使用
    }
  };
  return [open, change] as const;
}

/**
 * 侧栏最下面的「常用搜索」组：一条分隔线加可以折叠的一组，一个都没存过就整组不显示。不显示数字（每项都要查一遍才有数）。
 * 正在看的搜索条件和某一项一样时，那一项高亮。每项的「⋯」里是重命名、上移、下移、删除。
 */
function SavedSearchGroup({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation();
  const saved = useSavedSearches().data ?? [];
  const move = useMoveSavedSearch();
  const remove = useDeleteSavedSearch();
  const [open, setOpen] = useSavedGroupOpen();
  const [renaming, setRenaming] = useState<SavedSearch | null>(null);
  const [deleting, setDeleting] = useState<SavedSearch | null>(null);
  const bodyId = useId();
  // 正在看的是搜索结果页时，它的条件换成一个字符串，和各项存的条件比
  const current = useRouterState({
    select: (state) =>
      state.location.pathname === "/admin/search" ? searchKey(termsFromSearch(state.location.search)) : null,
  });
  if (saved.length === 0) return null;

  return (
    <>
      <hr className="my-2 border-sidebar-border" />
      <div>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={bodyId}
          onClick={() => setOpen(!open)}
          className="flex h-7 w-full items-center gap-1 rounded-md px-2 text-left text-muted-foreground text-xs outline-none transition-colors hover:text-sidebar-foreground focus-visible:ring-[3px] focus-visible:ring-sidebar-ring/50"
        >
          <DisclosureChevron open={open} />
          {t("savedSearch.title")}
        </button>
        <div
          id={bodyId}
          inert={!open}
          aria-hidden={!open}
          className={cn(
            "grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none",
            open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
          )}
        >
          {/* 四周多留一点裁剪边距，聚焦时的光环不会被裁掉 */}
          <div className="-mx-1 min-h-0 overflow-hidden px-1">
            <div className="flex flex-col gap-0.5 pt-0.5">
              {saved.map((item, index) => (
                <NavItem
                  key={item.id}
                  to="/admin/search"
                  search={{ ...item.terms, saved: item.id }}
                  icon={Bookmark}
                  label={item.name}
                  active={current !== null && current === searchKey(item.terms)}
                  onNavigate={onNavigate}
                  menu={
                    <CategoryMenu
                      label={item.name}
                      items={[
                        { label: t("savedSearch.rename"), onSelect: () => setRenaming(item) },
                        {
                          label: t("savedSearch.moveUp"),
                          disabled: index === 0,
                          onSelect: () => move.mutate({ id: item.id, direction: "up" }),
                        },
                        {
                          label: t("savedSearch.moveDown"),
                          disabled: index === saved.length - 1,
                          onSelect: () => move.mutate({ id: item.id, direction: "down" }),
                        },
                        { label: t("savedSearch.delete"), onSelect: () => setDeleting(item) },
                      ]}
                    />
                  }
                />
              ))}
            </div>
          </div>
        </div>
      </div>

      {renaming ? <RenameSavedSearchDialog saved={renaming} onClose={() => setRenaming(null)} /> : null}
      {deleting ? (
        <ConfirmDialog
          open
          onOpenChange={(next) => {
            if (!next) setDeleting(null);
          }}
          title={t("savedSearch.deleteTitle", { name: deleting.name })}
          body={t("savedSearch.deleteBody")}
          confirmLabel={t("savedSearch.delete")}
          pending={remove.isPending}
          onConfirm={() => remove.mutateAsync(deleting.id)}
        />
      ) : null}
    </>
  );
}

/** 侧栏最底下的账号：头像和"管理员"，点开是退出登录 */
function AccountMenu() {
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
        <DropdownMenuItem disabled={logout.isPending} onSelect={() => logout.mutate()}>
          <LogOut />
          {t("auth.logout")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * 账号右边的设置：只有图标。存储快满、有外部邮箱要重新授权（红点）或有新版本（黑点）时右上角带个小圆点，
 * 说明在悬停的提示里；手机上没有悬停，「外部邮箱」页签旁边的数字补上这一块
 */
function SettingsLink({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation();
  const storageAlert = useStorageAlert();
  const externalAlert = useExternalAlert();
  const newVersion = useHasNewVersion();
  const red = storageAlert !== null || externalAlert !== null;
  const notes = [storageAlert?.label, externalAlert?.label, newVersion ? t("nav.newVersion") : null].filter(
    (note): note is string => !!note,
  );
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
          {notes.length > 0 ? (
            <span
              role="img"
              aria-label={notes.join(", ")}
              className={cn(
                "absolute top-2 right-2 size-2 rounded-full ring-2 ring-sidebar",
                red ? "bg-destructive" : "bg-foreground",
              )}
            />
          ) : null}
        </Link>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        <span className="block">{t("nav.settings")}</span>
        {notes.map((note) => (
          <span key={note} className="block opacity-75">
            {note}
          </span>
        ))}
      </TooltipContent>
    </Tooltip>
  );
}
