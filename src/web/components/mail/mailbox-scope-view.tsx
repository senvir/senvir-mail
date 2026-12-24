import type { LucideIcon } from "lucide-react";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";

import { AddressSwitcher } from "@/components/address-switcher";
import { ListHeading } from "@/components/list-heading";
import { MailView } from "@/components/mail/mail-view";
import { EmptyState } from "@/components/page";
import { matchesAddress } from "@/lib/format";
import { type MailSearch, mailSearch } from "@/lib/mail-search";
import { useMailboxes } from "@/lib/queries";

/**
 * 已归档、稍后提醒这类"所有邮箱里满足某个条件的邮件"页：头部下拉可以只看某个邮箱（不选就是全部邮箱），
 * 列表、搜索和勾选和分类页一样。页面的网址参数由路由文件管，这里只读它们、通过 onSearch 改它们
 */
export function MailboxScopeView({
  kind,
  icon,
  mail,
  mailboxId,
  onSearch,
}: {
  /** 哪一种页；界面文字的 key 也由它来定（nav.<kind>、<kind>.emptyTitle、<kind>.emptyBody） */
  kind: "archived" | "snoozed";
  /** 空状态里的图标 */
  icon: LucideIcon;
  /** 网址里正在看的那封信 */
  mail?: number;
  /** 网址里只看哪个邮箱；没有就是全部邮箱 */
  mailboxId?: number;
  /** 改网址参数：换信、换邮箱都走这里；replace 为真时不留历史记录 */
  onSearch: (search: MailSearch & { mailbox?: number }, replace?: boolean) => void;
}) {
  const { t } = useTranslation();
  const mailboxes = useMailboxes();
  const current = mailboxes.data?.find((item) => item.id === mailboxId);
  const options = useCallback(
    (q: string) => {
      const needle = q.toLowerCase();
      return {
        options: (mailboxes.data ?? [])
          .filter((m) => matchesAddress(m, needle))
          .sort((a, b) => a.address.localeCompare(b.address))
          .map((m) => ({ id: m.id, address: m.address, hint: m.memo })),
        more: false,
        pending: mailboxes.isPending,
      };
    },
    [mailboxes.data, mailboxes.isPending],
  );
  return (
    <MailView
      // 换一个邮箱就是一张新的列表：搜索词、筛选、勾选都从头来
      key={mailboxId ?? "all"}
      scope={{ kind, mailboxId }}
      selectedId={mail ?? null}
      onSelect={(id, { replace }) =>
        onSearch({ ...mailSearch(id), ...(mailboxId ? { mailbox: mailboxId } : {}) }, replace)
      }
      title={
        <ListHeading
          title={
            <AddressSwitcher
              address={current?.address ?? null}
              currentId={current?.id ?? null}
              all={{ label: t(`nav.${kind}`) }}
              useOptions={options}
              placeholder={t("nav.filterMailboxes", { count: mailboxes.data?.length ?? 0 })}
              onSwitch={(id) => onSearch(id === null ? {} : { mailbox: id })}
            />
          }
        />
      }
      empty={<EmptyState icon={icon} title={t(`${kind}.emptyTitle`)} body={t(`${kind}.emptyBody`)} />}
    />
  );
}
