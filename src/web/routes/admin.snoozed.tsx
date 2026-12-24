import { createFileRoute } from "@tanstack/react-router";
import { Clock } from "lucide-react";

import { MailboxScopeView } from "@/components/mail/mailbox-scope-view";
import { type MailSearch, positiveParam, validateMailSearch } from "@/lib/mail-search";

interface SnoozedSearch extends MailSearch {
  /** 只看这个邮箱里等着提醒的信；没有就是全部邮箱 */
  mailbox?: number;
}

function validateSearch(search: Record<string, unknown>): SnoozedSearch {
  return { ...validateMailSearch(search), ...positiveParam(search, "mailbox") };
}

export const Route = createFileRoute("/admin/snoozed")({
  validateSearch,
  component: SnoozedPage,
});

/** 稍后提醒：所有邮箱里还在等提醒的邮件，提醒时间近的排前面；头部下拉可以只看某个邮箱，没有全部 / 未读筛选 */
function SnoozedPage() {
  const { mail, mailbox } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <MailboxScopeView
      kind="snoozed"
      icon={Clock}
      mail={mail}
      mailboxId={mailbox}
      onSearch={(search, replace) => void navigate({ search, replace })}
    />
  );
}
