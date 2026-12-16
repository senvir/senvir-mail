import { createFileRoute, Link } from "@tanstack/react-router";
import { Globe, Inbox, MailPlus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { ListHeading } from "@/components/list-heading";
import { MailView } from "@/components/mail/mail-view";
import { NewMailboxDialog } from "@/components/mailbox-dialogs";
import { EmptyState } from "@/components/page";
import { Button } from "@/components/ui/button";
import { LongPicker } from "@/components/view-pickers";
import { mailSearch, validateMailSearch } from "@/lib/mail-search";
import { type MailScope, useDomains, useMailboxes } from "@/lib/queries";
import { settingsLink } from "@/lib/settings-tabs";

export const Route = createFileRoute("/admin/")({
  validateSearch: validateMailSearch,
  component: InboxPage,
});

const ALL: MailScope = { kind: "all" };

/**
 * 全部邮箱：所有长期邮箱的邮件放在一起看。
 * 还没有邮件时，空状态会按现在缺什么来指路：先加域名 → 再建邮箱 → 然后等邮件。
 */
function InboxPage() {
  const { t } = useTranslation();
  const { mail } = Route.useSearch();
  const navigate = Route.useNavigate();
  const domains = useDomains();
  const mailboxes = useMailboxes();
  const [creating, setCreating] = useState(false);
  const unread = (mailboxes.data ?? []).reduce((sum, mailbox) => sum + mailbox.unread, 0);

  const empty =
    domains.data?.length === 0 ? (
      <EmptyState icon={Globe} title={t("inbox.noDomainsTitle")} body={t("inbox.noDomainsBody")}>
        <Button asChild size="sm">
          <Link {...settingsLink("domains")}>{t("inbox.goSettings")}</Link>
        </Button>
      </EmptyState>
    ) : mailboxes.data?.length === 0 ? (
      <EmptyState icon={MailPlus} title={t("inbox.noMailboxesTitle")} body={t("inbox.noMailboxesBody")}>
        <Button type="button" size="sm" onClick={() => setCreating(true)}>
          {t("nav.newMailbox")}
        </Button>
      </EmptyState>
    ) : (
      <EmptyState icon={Inbox} title={t("inbox.emptyTitle")} body={t("inbox.emptyAllBody")} />
    );

  return (
    <>
      <MailView
        scope={ALL}
        selectedId={mail ?? null}
        onSelect={(id, { replace }) => void navigate({ search: mailSearch(id), replace })}
        title={
          <ListHeading
            title={<LongPicker current={null} />}
            meta={[unread > 0 ? t("inbox.unreadCount", { count: unread }) : null]}
          />
        }
        empty={empty}
      />
      <NewMailboxDialog open={creating} onOpenChange={setCreating} />
    </>
  );
}
