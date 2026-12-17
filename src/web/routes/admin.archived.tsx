import { createFileRoute } from "@tanstack/react-router";
import { Archive } from "lucide-react";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";

import { AddressSwitcher } from "@/components/address-switcher";
import { ListHeading } from "@/components/list-heading";
import { MailView } from "@/components/mail/mail-view";
import { EmptyState } from "@/components/page";
import { type MailSearch, mailSearch, validateMailSearch } from "@/lib/mail-search";
import { useMailboxes } from "@/lib/queries";

interface ArchivedSearch extends MailSearch {
  /** 只看这个邮箱归档的信；没有就是全部邮箱 */
  mailbox?: number;
}

function validateSearch(search: Record<string, unknown>): ArchivedSearch {
  const mailbox = Number(search.mailbox);
  return { ...validateMailSearch(search), ...(Number.isInteger(mailbox) && mailbox > 0 ? { mailbox } : {}) };
}

export const Route = createFileRoute("/admin/archived")({
  validateSearch,
  component: ArchivedPage,
});

/** 已归档：所有邮箱里归档的邮件；头部下拉可以只看某个邮箱，其余和分类页一样（全部 / 未读 / 星标、搜索） */
function ArchivedPage() {
  const { t } = useTranslation();
  const { mail, mailbox: mailboxId } = Route.useSearch();
  const navigate = Route.useNavigate();
  const mailboxes = useMailboxes();
  const current = mailboxes.data?.find((item) => item.id === mailboxId);
  const options = useCallback(
    (q: string) => {
      const needle = q.toLowerCase();
      return {
        options: (mailboxes.data ?? [])
          .filter((m) => !needle || m.address.includes(needle) || m.memo.toLowerCase().includes(needle))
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
      scope={{ kind: "archived", mailboxId }}
      selectedId={mail ?? null}
      onSelect={(id, { replace }) =>
        void navigate({ search: { ...mailSearch(id), ...(mailboxId ? { mailbox: mailboxId } : {}) }, replace })
      }
      title={
        <ListHeading
          title={
            <AddressSwitcher
              address={current?.address ?? null}
              currentId={current?.id ?? null}
              all={{ label: t("nav.archived") }}
              useOptions={options}
              placeholder={t("nav.filterMailboxes", { count: mailboxes.data?.length ?? 0 })}
              onSwitch={(id) => void navigate({ search: id === null ? {} : { mailbox: id } })}
            />
          }
        />
      }
      empty={<EmptyState icon={Archive} title={t("archived.emptyTitle")} body={t("archived.emptyBody")} />}
    />
  );
}
