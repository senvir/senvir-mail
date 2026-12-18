import { createFileRoute } from "@tanstack/react-router";
import { Clock } from "lucide-react";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";

import { AddressSwitcher } from "@/components/address-switcher";
import { ListHeading } from "@/components/list-heading";
import { MailView } from "@/components/mail/mail-view";
import { EmptyState } from "@/components/page";
import { type MailSearch, mailSearch, validateMailSearch } from "@/lib/mail-search";
import { useMailboxes } from "@/lib/queries";

interface SnoozedSearch extends MailSearch {
  /** 只看这个邮箱里等着提醒的信；没有就是全部邮箱 */
  mailbox?: number;
}

function validateSearch(search: Record<string, unknown>): SnoozedSearch {
  const mailbox = Number(search.mailbox);
  return { ...validateMailSearch(search), ...(Number.isInteger(mailbox) && mailbox > 0 ? { mailbox } : {}) };
}

export const Route = createFileRoute("/admin/snoozed")({
  validateSearch,
  component: SnoozedPage,
});

/** 稍后提醒：所有邮箱里还在等提醒的邮件，提醒时间近的排前面；头部下拉可以只看某个邮箱，没有全部 / 未读 / 星标筛选 */
function SnoozedPage() {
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
      // 换一个邮箱就是一张新的列表：搜索词、勾选都从头来
      key={mailboxId ?? "all"}
      scope={{ kind: "snoozed", mailboxId }}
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
              all={{ label: t("nav.snoozed") }}
              useOptions={options}
              placeholder={t("nav.filterMailboxes", { count: mailboxes.data?.length ?? 0 })}
              onSwitch={(id) => void navigate({ search: id === null ? {} : { mailbox: id } })}
            />
          }
        />
      }
      empty={<EmptyState icon={Clock} title={t("snoozed.emptyTitle")} body={t("snoozed.emptyBody")} />}
    />
  );
}
