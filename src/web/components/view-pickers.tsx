import { useNavigate } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import { ListChecks, Plus } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { type AddressOption, AddressSwitcher, UnreadMark } from "@/components/address-switcher";
import { IconAction } from "@/components/icon-action";
import { NewMailboxDialog } from "@/components/mailbox-dialogs";
import { categoryLabel, categoryUnread } from "@/lib/categories";
import type { Category, Mailbox } from "@/lib/queries";
import { useCounts, useMailboxes } from "@/lib/queries";

function toOption(m: Mailbox, t: TFunction): AddressOption {
  return {
    id: m.id,
    address: m.address,
    hint: m.memo,
    trailing: (
      <>
        {m.paused ? (
          <span className="shrink-0 rounded-sm bg-foreground/8 px-1 text-[11px] text-muted-foreground leading-4">
            {t("nav.paused")}
          </span>
        ) : null}
        <UnreadMark count={m.unread} label={t("nav.unread", { count: m.unread })} />
      </>
    ),
  };
}

/** 分类页和单个邮箱页头部的标题：点开选看这个分类的全部或其中一个邮箱；底部能在这个分类新建邮箱、去邮箱管理 */
export function CategoryPicker({ category, current }: { category: Category; current: Mailbox | null }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const mailboxes = useMailboxes();
  const unclaimed = useCounts().data?.unclaimed ?? 0;
  const count = category.mailboxes;
  const [creating, setCreating] = useState(false);
  const list = mailboxes.data;
  const unread = categoryUnread(list ?? [], category.id);
  // 先把这个分类的邮箱排好序，输入搜索词时只过滤、不再每次重新排序
  const sorted = useMemo(
    () =>
      (list ?? [])
        .filter((m) => m.categoryId === category.id)
        .sort((a, b) => Number(b.unread > 0) - Number(a.unread > 0) || a.address.localeCompare(b.address)),
    [list, category.id],
  );
  const options = useCallback(
    (q: string) => {
      const needle = q.toLowerCase();
      return {
        options: sorted
          .filter((m) => !needle || m.address.includes(needle) || m.memo.toLowerCase().includes(needle))
          .map((m) => toOption(m, t)),
        more: false,
        pending: mailboxes.isPending,
      };
    },
    [sorted, t, mailboxes.isPending],
  );
  const toCategory = category.inbox
    ? ({ to: "/admin" } as const)
    : ({ to: "/admin/category/$categoryId", params: { categoryId: String(category.id) } } as const);
  return (
    <>
      <AddressSwitcher
        address={current?.address ?? null}
        currentId={current?.id ?? null}
        all={{
          label: categoryLabel(category, t("nav.inbox")),
          trailing: <UnreadMark count={unread} label={t("nav.unread", { count: unread })} />,
        }}
        useOptions={options}
        placeholder={t("nav.filterMailboxes", { count })}
        onSwitch={(id) =>
          void navigate(
            id === null ? toCategory : { to: "/admin/mailbox/$mailboxId", params: { mailboxId: String(id) } },
          )
        }
        footer={[
          { icon: Plus, label: t("nav.newMailbox"), onSelect: () => setCreating(true) },
          {
            icon: ListChecks,
            label: t("nav.manageMailboxes"),
            onSelect: () => void navigate({ to: "/admin/manage/$tab", params: { tab: "mailboxes" } }),
            trailing: unclaimed ? (
              <span
                role="img"
                aria-label={t("nav.unclaimedWithMail", { count: unclaimed })}
                className="meta-text min-w-4.5 shrink-0 rounded-full bg-foreground px-1.5 text-center font-medium text-[11px] text-background leading-4.5"
              >
                {unclaimed}
              </span>
            ) : null,
          },
        ]}
      />
      <NewMailboxDialog open={creating} onOpenChange={setCreating} categoryId={category.id} />
    </>
  );
}

/** 分类页列表头部右边的"新建邮箱"：在当前分类里建，只放一个加号 */
export function NewMailboxButton({ categoryId }: { categoryId: number }) {
  const { t } = useTranslation();
  const [creating, setCreating] = useState(false);
  return (
    <>
      <IconAction icon={Plus} label={t("nav.newMailbox")} onClick={() => setCreating(true)} />
      <NewMailboxDialog open={creating} onOpenChange={setCreating} categoryId={categoryId} />
    </>
  );
}
