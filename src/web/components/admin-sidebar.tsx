import { Link } from "@tanstack/react-router";
import {
  ExternalLink,
  Ghost,
  HardDrive,
  Inbox,
  type LucideIcon,
  Plus,
  Settings,
  Trash2,
  UserRoundX,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { Brand } from "@/components/brand";
import { IconAction } from "@/components/icon-action";
import { PrefsFields } from "@/components/prefs";

const navItemClass =
  "group flex h-8 shrink-0 items-center gap-2 rounded-md px-2 text-sidebar-foreground/70 text-sm outline-none transition-colors hover:bg-foreground/6 hover:text-sidebar-foreground focus-visible:ring-[3px] focus-visible:ring-sidebar-ring/50";

function NavItem({
  to,
  exact = false,
  icon: Icon,
  label,
  onNavigate,
}: {
  to: string;
  exact?: boolean;
  icon: LucideIcon;
  label: string;
  onNavigate?: () => void;
}) {
  // 高亮和 aria-current 交给 Link 自己判断，只在 /admin 这一项要求精确匹配
  return (
    <Link
      to={to}
      onClick={onNavigate}
      activeOptions={{ exact }}
      className={navItemClass}
      activeProps={{
        className:
          "bg-sidebar-accent font-medium text-sidebar-accent-foreground shadow-[inset_0_1px_0_var(--highlight)] hover:bg-sidebar-accent",
      }}
    >
      <Icon className="size-4 shrink-0 text-muted-foreground group-data-[status=active]:text-sidebar-accent-foreground" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </Link>
  );
}

/** 后台侧边栏：导航 + 底部的语言、外观切换。手机里放进抽屉，内容不变。 */
export function AdminSidebar({ onNavigate }: { onNavigate?: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex h-full flex-col">
      <Brand className="h-14 shrink-0 px-4" />

      <nav aria-label={t("app.name")} className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-2">
        <NavItem to="/admin" exact icon={Inbox} label={t("nav.all")} onNavigate={onNavigate} />

        {/* 长期邮箱：标题行右边是"新建邮箱"的"＋"；邮箱列表在第三步接上（超过 8 个时这一行换成筛选框） */}
        <div className="mt-5 mb-1 flex h-6 shrink-0 items-center gap-1 pr-1 pl-2">
          <h2 className="min-w-0 flex-1 truncate text-muted-foreground text-xs">{t("nav.longTerm")}</h2>
          <IconAction
            icon={Plus}
            label={t("nav.newMailbox")}
            hint={t("nav.newMailboxHint")}
            disabled
            className="size-6"
          />
        </div>
        <p className="px-2 py-1 text-muted-foreground text-xs">{t("nav.noMailboxes")}</p>

        <div className="mt-5 mb-1 flex h-6 shrink-0 items-center px-2 text-muted-foreground text-xs">
          {t("nav.other")}
        </div>
        <NavItem to="/admin/unclaimed" icon={UserRoundX} label={t("nav.unclaimed")} onNavigate={onNavigate} />
        <NavItem to="/admin/pool" icon={Ghost} label={t("nav.pool")} onNavigate={onNavigate} />
        <NavItem to="/admin/trash" icon={Trash2} label={t("nav.trash")} onNavigate={onNavigate} />

        <div className="mt-4 grid gap-0.5">
          <NavItem to="/admin/storage" icon={HardDrive} label={t("nav.storage")} onNavigate={onNavigate} />
          <NavItem to="/admin/settings" icon={Settings} label={t("nav.settings")} onNavigate={onNavigate} />
        </div>

        <div className="mt-auto pt-4">
          <Link to="/" onClick={onNavigate} className={navItemClass}>
            <ExternalLink className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">{t("nav.openAnon")}</span>
          </Link>
        </div>
      </nav>

      <div className="shrink-0 border-sidebar-border border-t p-2">
        <PrefsFields />
      </div>
    </div>
  );
}
