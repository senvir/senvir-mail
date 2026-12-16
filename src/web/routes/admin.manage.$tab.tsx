import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { Trash2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { LiveDot } from "@/components/live-dot";
import { MailView } from "@/components/mail/mail-view";
import { AnonTab } from "@/components/manage/anon-tab";
import { LongTab } from "@/components/manage/long-tab";
import { UnclaimedTab } from "@/components/manage/unclaimed-tab";
import { EmptyState, PageHeader } from "@/components/page";
import { Button } from "@/components/ui/button";
import { mailSearch, validateMailSearch } from "@/lib/mail-search";
import { MANAGE_TABS, type ManageTab, toManageTab } from "@/lib/manage-tabs";
import { type MailScope, useCounts, useEmptyTrash, useMailboxes, useMailList } from "@/lib/queries";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/admin/manage/$tab")({
  // 回收站那一栏在网址里记着正在看哪封信
  validateSearch: validateMailSearch,
  // 网址里写了不认识的页签就去"长期"
  beforeLoad: ({ params }) => {
    if (!toManageTab(params.tab)) throw redirect({ to: "/admin/manage/$tab", params: { tab: "long" }, replace: true });
  },
  component: ManagePage,
});

/**
 * 邮箱管理：长期、匿名、未认领、回收站四栏，每栏一个网址。勾选几个可以一起操作，点了就生效（删除类先确认）；
 * 点地址名去看它的信，按后退回到原来那一栏。
 */
function ManagePage() {
  const { t } = useTranslation();
  const tab = toManageTab(Route.useParams().tab) ?? "long";
  // 手机上在回收站里读信时，读信区占满整屏，标题和页签让出来（和别处读信时一样）
  const reading = Route.useSearch().mail !== undefined;
  const mailboxes = useMailboxes();
  const counts = useCounts();
  // 页签上的数字：都是页面上已经有的数，不为这儿多问服务器。回收站没有现成的数，就不标
  const numbers: Partial<Record<ManageTab, number>> = {
    long: mailboxes.data?.length,
    anon: counts.data?.pool,
    unclaimed: counts.data?.unclaimed,
  };

  const content: Record<ManageTab, ReactNode> = {
    long: <LongTab />,
    anon: <AnonTab />,
    unclaimed: <UnclaimedTab />,
    trash: <TrashTab />,
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader
        title={t("manage.title")}
        actions={<LiveDot />}
        className={cn("border-b-0 pb-1", reading && "max-md:hidden")}
      />
      <nav
        aria-label={t("manage.title")}
        className={cn("flex shrink-0 gap-1 overflow-x-auto border-b px-2 md:px-4", reading && "max-md:hidden")}
      >
        {MANAGE_TABS.map((id) => (
          <Link
            key={id}
            to="/admin/manage/$tab"
            params={{ tab: id }}
            className="flex h-10 shrink-0 items-center gap-1.5 border-transparent border-b-2 px-2.5 text-foreground-2 text-sm outline-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[status=active]:border-foreground data-[status=active]:font-medium data-[status=active]:text-foreground"
          >
            {t(`manage.tabs.${id}`)}
            {numbers[id] ? (
              <span className="meta-text font-normal text-muted-foreground text-xs">{numbers[id]}</span>
            ) : null}
          </Link>
        ))}
      </nav>
      {/* 换页签就是一张新的列表：搜索词、勾选都从头来 */}
      <div key={tab} className="flex min-h-0 flex-1 flex-col">
        {content[tab]}
      </div>
    </div>
  );
}

const TRASH: MailScope = { kind: "trash" };

/** 回收站：左边列表、右边读信区；可以恢复、彻底删除（多选），也可以一次清空 */
function TrashTab() {
  const { t } = useTranslation();
  const { mail } = Route.useSearch();
  const navigate = Route.useNavigate();
  const emptyTrash = useEmptyTrash();
  const [confirming, setConfirming] = useState(false);
  // 和下面列表用的是同一份数据（同一个缓存），这里只为了知道回收站里有没有东西
  const list = useMailList(TRASH, "all", "");
  const hasMail = (list.data?.pages[0]?.items.length ?? 0) > 0;

  return (
    <>
      <MailView
        scope={TRASH}
        selectedId={mail ?? null}
        onSelect={(id, { replace }) => void navigate({ search: mailSearch(id), replace })}
        title={<p className="min-w-0 truncate text-muted-foreground text-xs">{t("trash.hint")}</p>}
        actions={
          hasMail ? (
            <Button type="button" variant="ghost" size="sm" onClick={() => setConfirming(true)}>
              {t("inbox.emptyTrash")}
            </Button>
          ) : null
        }
        empty={<EmptyState icon={Trash2} title={t("trash.emptyTitle")} body={t("trash.emptyBody")} />}
      />
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t("trash.emptyConfirmTitle")}
        body={t("trash.emptyConfirmBody")}
        confirmLabel={t("inbox.emptyTrash")}
        pending={emptyTrash.isPending}
        onConfirm={() =>
          emptyTrash.mutate(undefined, {
            onSettled: () => {
              setConfirming(false);
              void navigate({ search: mailSearch(null), replace: true });
            },
          })
        }
      />
    </>
  );
}
