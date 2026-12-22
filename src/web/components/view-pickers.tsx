import { useNavigate } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import { ListChecks, Plus, Settings2 } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { type AddressOption, AddressSwitcher, UnreadMark } from "@/components/address-switcher";
import { reasonKey } from "@/components/external-row";
import { IconAction } from "@/components/icon-action";
import { NewMailboxDialog } from "@/components/mailbox-dialogs";
import { categoryLabel, categoryUnread } from "@/lib/categories";
import { type ExternalOption, externalOptions } from "@/lib/external-options";
import type { Category, Mailbox } from "@/lib/queries";
import { useCounts, useExternalAccounts, useMailboxes } from "@/lib/queries";
import { cn } from "@/lib/utils";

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

/** 外部邮箱在下拉里的一项：地址、备注，右边是状态（不正常才写）和未读数 */
function toExternalOption(o: ExternalOption, t: TFunction): AddressOption {
  return {
    id: o.id,
    address: o.address,
    hint: o.memo,
    trailing: (
      <>
        {o.status === "ok" ? null : (
          <span
            title={o.status === "paused" ? t("external.pausedMeta") : t(reasonKey(o.reason))}
            className={cn(
              "shrink-0 rounded-sm px-1 text-[11px] leading-4",
              o.status === "reauth" ? "bg-destructive text-white" : "bg-foreground/8 text-muted-foreground",
            )}
          >
            {t(`external.status.${o.status}`)}
          </span>
        )}
        <UnreadMark count={o.unread} label={t("nav.unread", { count: o.unread })} />
      </>
    ),
  };
}

/**
 * 分类页和单个邮箱页头部的标题：点开选看这个分类的全部或其中一个邮箱；底部能在这个分类新建邮箱、去邮箱管理。
 * 这个分类里有外部邮箱时，下拉里多一组「外部邮箱」（带状态），选一个就只看它的信（和普通邮箱一样去单个邮箱页）。
 * current 是正在看的那一个，普通邮箱和外部邮箱都行
 */
export function CategoryPicker({
  category,
  current,
}: {
  category: Category;
  current: { id: number; address: string } | null;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const mailboxes = useMailboxes();
  const externals = useExternalAccounts().data;
  const unclaimed = useCounts().data?.unclaimed ?? 0;
  // 分类里的邮箱数已经把外部邮箱算进去了
  const count = category.mailboxes;
  const [creating, setCreating] = useState(false);
  const list = mailboxes.data;
  // "全部"那一行的未读数：外部邮箱的也算进去，和侧栏一样
  const unread = categoryUnread([...(list ?? []), ...(externals ?? [])], category.id);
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
      const normal = sorted
        .filter((m) => !needle || m.address.includes(needle) || m.memo.toLowerCase().includes(needle))
        .map((m) => toOption(m, t));
      const external = externalOptions(externals ?? [], category.id, q).map((o) => toExternalOption(o, t));
      return {
        // 有外部邮箱才分组、加小标题；没有就和以前一样
        options:
          external.length === 0
            ? normal
            : [
                ...normal.map((o) => ({ ...o, group: t("nav.mailboxGroup") })),
                ...external.map((o) => ({ ...o, group: t("nav.externalGroup") })),
              ],
        more: false,
        pending: mailboxes.isPending,
      };
    },
    [sorted, externals, category.id, t, mailboxes.isPending],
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
          ...(externals && externals.length > 0
            ? [
                {
                  icon: Settings2,
                  label: t("nav.manageExternal"),
                  onSelect: () => void navigate({ to: "/admin/settings/$tab", params: { tab: "external" } }),
                },
              ]
            : []),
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
