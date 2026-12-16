import { createFileRoute } from "@tanstack/react-router";
import { Ghost } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { NewAnonDialog } from "@/components/anon/new-anon-dialog";
import { HeadingTag, ListHeading } from "@/components/list-heading";
import { MailView } from "@/components/mail/mail-view";
import { EmptyState } from "@/components/page";
import { Button } from "@/components/ui/button";
import { AnonPicker, NewAnonButton } from "@/components/view-pickers";
import { mailSearch, validateMailSearch } from "@/lib/mail-search";
import { type MailScope, useCounts } from "@/lib/queries";

export const Route = createFileRoute("/admin/anon/")({
  validateSearch: validateMailSearch,
  component: AnonInboxPage,
});

const ANON: MailScope = { kind: "anon" };

/** 所有匿名信：每个匿名地址收到的信按时间排在一起，每封都标出收件地址，点地址（或在头部下拉里选）去看那个地址的信 */
function AnonInboxPage() {
  const { t } = useTranslation();
  const { mail } = Route.useSearch();
  const navigate = Route.useNavigate();
  const [creating, setCreating] = useState(false);
  const unread = useCounts().data?.anonUnread ?? 0;

  return (
    <>
      <MailView
        scope={ANON}
        selectedId={mail ?? null}
        onSelect={(id, { replace }) => void navigate({ search: mailSearch(id), replace })}
        title={
          <ListHeading
            title={<AnonPicker current={null} />}
            meta={[unread > 0 ? t("inbox.unreadCount", { count: unread }) : null]}
            tags={<HeadingTag label={t("address.temporary")} note={t("pool.detailNote")} />}
          />
        }
        actions={<NewAnonButton />}
        empty={
          <EmptyState icon={Ghost} title={t("anonInbox.emptyTitle")} body={t("anonInbox.emptyBody")}>
            <Button type="button" variant="outline" size="sm" onClick={() => setCreating(true)}>
              {t("nav.newAnon")}
            </Button>
          </EmptyState>
        }
      />
      <NewAnonDialog open={creating} onOpenChange={setCreating} />
    </>
  );
}
