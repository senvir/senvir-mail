import { createFileRoute, Link } from "@tanstack/react-router";
import { Inbox, MailX, Settings2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { CopyIcon } from "@/components/copy";
import { IconAction } from "@/components/icon-action";
import { HEADER_COPY, HeadingTag, ListHeading } from "@/components/list-heading";
import { MailView } from "@/components/mail/mail-view";
import { MailboxSettingsDialog } from "@/components/mailbox-dialogs";
import { EmptyState } from "@/components/page";
import { Loading } from "@/components/page-pending";
import { Button } from "@/components/ui/button";
import { LongPicker } from "@/components/view-pickers";
import { fallbackErrorKey } from "@/lib/api";
import { mailSearch, validateMailSearch } from "@/lib/mail-search";
import { useForwardTargets, useMailboxes } from "@/lib/queries";

export const Route = createFileRoute("/admin/mailbox/$mailboxId")({
  validateSearch: validateMailSearch,
  component: MailboxPage,
});

/** 单个长期邮箱：头部是邮箱下拉（选中这个）、备注和未读，右边复制地址和"邮箱设置"；下面只列发给这个地址的邮件。 */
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
          <EmptyState icon={MailX} title={t("mailbox.notFoundTitle")} body={t("mailbox.notFoundBody")}>
            <Button asChild variant="outline">
              <Link to="/admin">{t("inbox.title")}</Link>
            </Button>
          </EmptyState>
        ) : mailboxes.isError ? (
          <p className="text-muted-foreground text-sm">{t(fallbackErrorKey(mailboxes.error))}</p>
        ) : (
          <Loading />
        )}
      </div>
    );
  }

  /** 这个邮箱正转发到哪个邮箱。转发目标的列表还没读回来时先不显示 */
  const forwardTo = targets.data?.find((target) => target.id === mailbox.forwardTargetId)?.email;

  return (
    <>
      <MailView
        // 换一个邮箱就是一张新的列表：搜索词、筛选、勾选都从头来
        key={mailbox.id}
        scope={{ kind: "mailbox", id: mailbox.id }}
        selectedId={mail ?? null}
        onSelect={(next, { replace }) => void navigate({ search: mailSearch(next), replace })}
        title={
          <ListHeading
            title={<LongPicker current={mailbox} />}
            memo={mailbox.memo}
            meta={[mailbox.unread > 0 ? t("inbox.unreadCount", { count: mailbox.unread }) : null]}
            tags={
              <>
                {mailbox.paused ? <HeadingTag label={t("nav.paused")} note={t("inbox.pausedNote")} /> : null}
                {forwardTo ? (
                  <HeadingTag
                    label={t("inbox.forwardTag")}
                    note={t(mailbox.forwardKeep ? "inbox.forwardNote" : "inbox.forwardOnlyNote", { email: forwardTo })}
                  />
                ) : null}
              </>
            }
          />
        }
        actions={
          <>
            <CopyIcon text={mailbox.address} label={t("inbox.copyAddress")} className={HEADER_COPY} />
            <IconAction icon={Settings2} label={t("inbox.mailboxSettings")} onClick={() => setSettingsOpen(true)} />
          </>
        }
        empty={<EmptyState icon={Inbox} title={t("inbox.emptyTitle")} body={t("inbox.emptyMailboxBody")} />}
      />
      <MailboxSettingsDialog mailbox={mailbox} open={settingsOpen} onOpenChange={setSettingsOpen} />
    </>
  );
}
