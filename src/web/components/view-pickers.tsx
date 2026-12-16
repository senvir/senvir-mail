import { useNavigate } from "@tanstack/react-router";
import { ListChecks, Plus } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { type AddressOption, AddressSwitcher, UnreadMark } from "@/components/address-switcher";
import { NewAnonDialog } from "@/components/anon/new-anon-dialog";
import { IconAction } from "@/components/icon-action";
import { NewMailboxDialog } from "@/components/mailbox-dialogs";
import { formatListTime } from "@/lib/format";
import { useCounts, useMailboxes, usePoolList } from "@/lib/queries";

/** 现在选中的那个地址；null 是"全部" */
type Current = { id: number; address: string } | null;

/** 长期邮箱的候选：有未读的排前面，再按地址排；按地址或备注筛 */
function useMailboxOptions(q: string) {
  const { t } = useTranslation();
  const mailboxes = useMailboxes();
  const needle = q.toLowerCase();
  const options = useMemo(
    () =>
      [...(mailboxes.data ?? [])]
        .filter((m) => !needle || m.address.includes(needle) || m.memo.toLowerCase().includes(needle))
        .sort((a, b) => Number(b.unread > 0) - Number(a.unread > 0) || a.address.localeCompare(b.address))
        .map(
          (m): AddressOption => ({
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
          }),
        ),
    [mailboxes.data, needle, t],
  );
  return { options, more: false, pending: mailboxes.isPending };
}

/** 匿名地址的候选：新生成的在前，筛选到服务器上找；只列第一页，其余的用搜索找 */
function useAnonOptions(q: string) {
  const { t, i18n } = useTranslation();
  const list = usePoolList(q, true);
  const items = list.data?.pages[0]?.items ?? [];
  return {
    options: items.map(
      (item): AddressOption => ({
        id: item.id,
        address: item.address,
        hint: item.memo,
        trailing: (
          <>
            <UnreadMark count={item.unread} label={t("nav.unread", { count: item.unread })} />
            {item.lastMailAt === null ? null : (
              <span className="meta-text shrink-0 text-muted-foreground text-xs">
                {formatListTime(item.lastMailAt, i18n.language, t("time.yesterday"))}
              </span>
            )}
          </>
        ),
      }),
    ),
    more: list.hasNextPage,
    pending: list.isPending,
  };
}

/** 收件箱头部的标题：选看全部长期邮箱还是其中一个；底部能新建邮箱、去邮箱管理（未认领有信时带个数字） */
export function LongPicker({ current }: { current: Current }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const mailboxes = useMailboxes().data ?? [];
  const unread = mailboxes.reduce((sum, mailbox) => sum + mailbox.unread, 0);
  const unclaimed = useCounts().data?.unclaimed ?? 0;
  const [creating, setCreating] = useState(false);
  return (
    <>
      <AddressSwitcher
        address={current?.address ?? null}
        currentId={current?.id ?? null}
        all={{
          label: t("inbox.title"),
          trailing: <UnreadMark count={unread} label={t("nav.unread", { count: unread })} />,
        }}
        useOptions={useMailboxOptions}
        placeholder={t("nav.filterMailboxes", { count: mailboxes.length })}
        onSwitch={(id) =>
          void navigate(
            id === null ? { to: "/admin" } : { to: "/admin/mailbox/$mailboxId", params: { mailboxId: String(id) } },
          )
        }
        footer={[
          { icon: Plus, label: t("nav.newMailbox"), onSelect: () => setCreating(true) },
          {
            icon: ListChecks,
            label: t("nav.manageMailboxes"),
            onSelect: () => void navigate({ to: "/admin/manage/$tab", params: { tab: "long" } }),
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
      <NewMailboxDialog open={creating} onOpenChange={setCreating} />
    </>
  );
}

/** 「匿名」头部的标题：选看全部匿名地址还是其中一个；底部能新建匿名地址、去邮箱管理的匿名那栏 */
export function AnonPicker({ current }: { current: Current }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const counts = useCounts().data;
  const unread = counts?.anonUnread ?? 0;
  const [creating, setCreating] = useState(false);
  return (
    <>
      <AddressSwitcher
        address={current?.address ?? null}
        currentId={current?.id ?? null}
        all={{
          label: t("anonInbox.allAddresses"),
          trailing: <UnreadMark count={unread} label={t("nav.unread", { count: unread })} />,
        }}
        useOptions={useAnonOptions}
        placeholder={t("nav.filterAnon", { count: counts?.pool ?? 0 })}
        onSwitch={(id) =>
          void navigate(
            id === null ? { to: "/admin/anon" } : { to: "/admin/anon/$addressId", params: { addressId: String(id) } },
          )
        }
        footer={[
          { icon: Plus, label: t("nav.newAnon"), onSelect: () => setCreating(true) },
          {
            icon: ListChecks,
            label: t("nav.manageAnon"),
            onSelect: () => void navigate({ to: "/admin/manage/$tab", params: { tab: "anon" } }),
          },
        ]}
      />
      <NewAnonDialog open={creating} onOpenChange={setCreating} />
    </>
  );
}

/** 「匿名」头部右边的"新建匿名地址"：列表那栏窄，只放加号，和旁边的图标按钮一样大 */
export function NewAnonButton() {
  const { t } = useTranslation();
  const [creating, setCreating] = useState(false);
  return (
    <>
      <IconAction icon={Plus} label={t("nav.newAnon")} onClick={() => setCreating(true)} />
      <NewAnonDialog open={creating} onOpenChange={setCreating} />
    </>
  );
}
