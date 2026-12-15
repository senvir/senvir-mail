import { createFileRoute } from "@tanstack/react-router";
import { Inbox, MailX, Settings2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { CopyIcon } from "@/components/copy";
import { IconAction } from "@/components/icon-action";
import { MailView } from "@/components/mail/mail-view";
import { MailboxSettingsDialog } from "@/components/mailbox-dialogs";
import { EmptyState } from "@/components/page";
import { Loading } from "@/components/page-pending";
import { fallbackErrorKey } from "@/lib/api";
import { splitAddress } from "@/lib/format";
import { mailSearch, validateMailSearch } from "@/lib/mail-search";
import { useForwardTargets, useMailboxes } from "@/lib/queries";

export const Route = createFileRoute("/admin/mailbox/$mailboxId")({
  validateSearch: validateMailSearch,
  component: MailboxPage,
});

/** 单个长期邮箱：头部是地址（可复制）和"邮箱设置"，下面只列发给这个地址的邮件。 */
function MailboxPage() {
  const { t } = useTranslation();
  const { mailboxId } = Route.useParams();
  const { mail } = Route.useSearch();
  const navigate = Route.useNavigate();
  const mailboxes = useMailboxes();
  const targets = useForwardTargets();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const id = Number(mailboxId);
  const mailbox = mailboxes.data?.find((item) => item.id === id);

  if (!mailbox) {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        {mailboxes.data ? (
          <EmptyState icon={MailX} title={t("mailbox.notFoundTitle")} body={t("mailbox.notFoundBody")} />
        ) : mailboxes.isError ? (
          <p className="text-muted-foreground text-sm">{t(fallbackErrorKey(mailboxes.error))}</p>
        ) : (
          <Loading />
        )}
      </div>
    );
  }

  const [local, domain] = splitAddress(mailbox.address);
  /** 这个邮箱正转发到哪个邮箱。转发目标的列表还没读回来时先不显示 */
  const forwardTo = targets.data?.find((target) => target.id === mailbox.forwardTargetId)?.email;
  const hasSub = mailbox.paused || mailbox.unread > 0 || mailbox.memo !== "" || forwardTo !== undefined;

  return (
    <>
      <MailView
        // 换一个邮箱就是一张新的列表：搜索词、筛选、勾选都从头来
        key={mailbox.id}
        scope={{ kind: "mailbox", id: mailbox.id }}
        selectedId={mail ?? null}
        onSelect={(next, { replace }) => void navigate({ search: mailSearch(next), replace })}
        title={
          <div className="min-w-0">
            <div className="flex items-center gap-1">
              <h1 className="meta-text min-w-0 truncate font-medium text-sm">
                {local}
                <span className="font-normal text-muted-foreground">{domain}</span>
              </h1>
              <CopyIcon text={mailbox.address} label={t("inbox.copyAddress")} />
            </div>
            {hasSub ? (
              <p className="flex min-w-0 gap-2 text-muted-foreground text-xs">
                {mailbox.paused ? (
                  <span className="truncate">{t("inbox.pausedNote")}</span>
                ) : (
                  <>
                    {mailbox.unread > 0 ? (
                      <span className="shrink-0">{t("inbox.unreadCount", { count: mailbox.unread })}</span>
                    ) : null}
                    {forwardTo ? (
                      <span className="truncate">
                        {t(mailbox.forwardKeep ? "inbox.forwardNote" : "inbox.forwardOnlyNote", { email: forwardTo })}
                      </span>
                    ) : null}
                    {mailbox.memo ? <span className="truncate">{mailbox.memo}</span> : null}
                  </>
                )}
              </p>
            ) : null}
          </div>
        }
        actions={
          <IconAction icon={Settings2} label={t("inbox.mailboxSettings")} onClick={() => setSettingsOpen(true)} />
        }
        empty={<EmptyState icon={Inbox} title={t("inbox.emptyTitle")} body={t("inbox.emptyMailboxBody")} />}
      />
      <MailboxSettingsDialog mailbox={mailbox} open={settingsOpen} onOpenChange={setSettingsOpen} />
    </>
  );
}
