import { createFileRoute } from "@tanstack/react-router";
import { Archive } from "lucide-react";

import { MailboxScopeView } from "@/components/mail/mailbox-scope-view";
import { type MailSearch, positiveParam, validateMailSearch } from "@/lib/mail-search";

interface ArchivedSearch extends MailSearch {
  /** 只看这个邮箱归档的信；没有就是全部邮箱 */
  mailbox?: number;
}

function validateSearch(search: Record<string, unknown>): ArchivedSearch {
  return { ...validateMailSearch(search), ...positiveParam(search, "mailbox") };
}

export const Route = createFileRoute("/admin/archived")({
  validateSearch,
  component: ArchivedPage,
});

/** 已归档：所有邮箱里归档的邮件；头部下拉可以只看某个邮箱，其余和分类页一样（全部 / 未读、搜索） */
function ArchivedPage() {
  const { mail, mailbox } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <MailboxScopeView
      kind="archived"
      icon={Archive}
      mail={mail}
      mailboxId={mailbox}
      onSearch={(search, replace) => void navigate({ search, replace })}
    />
  );
}
