import { createFileRoute } from "@tanstack/react-router";
import { Star } from "lucide-react";
import { useTranslation } from "react-i18next";

import { ListHeading } from "@/components/list-heading";
import { MailView } from "@/components/mail/mail-view";
import { EmptyState } from "@/components/page";
import { mailSearch, validateMailSearch } from "@/lib/mail-search";
import type { MailScope } from "@/lib/queries";

export const Route = createFileRoute("/admin/starred")({
  validateSearch: validateMailSearch,
  component: StarredPage,
});

const STARRED: MailScope = { kind: "starred" };

/** 星标：所有邮箱里加了星的邮件（回收站除外）；信留在原分类的列表里，同时出现在这里 */
function StarredPage() {
  const { t } = useTranslation();
  const { mail } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <MailView
      scope={STARRED}
      selectedId={mail ?? null}
      onSelect={(id, { replace }) => void navigate({ search: mailSearch(id), replace })}
      title={<ListHeading title={<h1 className="font-medium text-base">{t("nav.starred")}</h1>} />}
      empty={<EmptyState icon={Star} title={t("starred.emptyTitle")} body={t("starred.emptyBody")} />}
    />
  );
}
