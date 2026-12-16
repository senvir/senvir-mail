import { createFileRoute } from "@tanstack/react-router";
import { Ghost } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { NewAnonDialog } from "@/components/anon/new-anon-dialog";
import { MailView } from "@/components/mail/mail-view";
import { EmptyState } from "@/components/page";
import { Button } from "@/components/ui/button";
import { mailSearch, validateMailSearch } from "@/lib/mail-search";
import type { MailScope } from "@/lib/queries";

export const Route = createFileRoute("/admin/anon/")({
  validateSearch: validateMailSearch,
  component: AnonInboxPage,
});

const ANON: MailScope = { kind: "anon" };

/** 所有匿名信：每个匿名地址收到的信按时间排在一起，每封都标出收件地址，点地址去看那个地址的信 */
function AnonInboxPage() {
  const { t } = useTranslation();
  const { mail } = Route.useSearch();
  const navigate = Route.useNavigate();
  const [creating, setCreating] = useState(false);

  return (
    <>
      <MailView
        scope={ANON}
        selectedId={mail ?? null}
        onSelect={(id, { replace }) => void navigate({ search: mailSearch(id), replace })}
        title={<h1 className="min-w-0 truncate font-medium text-base">{t("anonInbox.title")}</h1>}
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
