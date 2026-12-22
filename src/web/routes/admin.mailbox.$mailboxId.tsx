import { createFileRoute, Link } from "@tanstack/react-router";
import { Inbox, KeyRound, MailX, Settings2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { CopyIcon } from "@/components/copy";
import { ConnectDialog } from "@/components/external-dialogs";
import { IconAction } from "@/components/icon-action";
import { HEADER_COPY, HeadingTag, ListHeading } from "@/components/list-heading";
import { MailView } from "@/components/mail/mail-view";
import { MailboxSettingsDialog } from "@/components/mailbox-dialogs";
import { EmptyState } from "@/components/page";
import { Loading } from "@/components/page-pending";
import { Button } from "@/components/ui/button";
import { CategoryPicker } from "@/components/view-pickers";
import { fallbackErrorKey } from "@/lib/api";
import { STATUS_KEYS, statusNote } from "@/lib/external-options";
import { mailSearch, validateMailSearch } from "@/lib/mail-search";
import { useCategories, useExternalAccounts, useForwardTargets, useMailboxes } from "@/lib/queries";

export const Route = createFileRoute("/admin/mailbox/$mailboxId")({
  validateSearch: validateMailSearch,
  component: MailboxPage,
});

/** 单个邮箱：头部是所属分类的下拉（选中这个邮箱）和备注，右边复制地址和「邮箱设置」；下面只列发给这个地址的邮件。 */
function MailboxPage() {
  const { t } = useTranslation();
  const { mailboxId } = Route.useParams();
  const { mail } = Route.useSearch();
  const navigate = Route.useNavigate();
  const mailboxes = useMailboxes();
  const categories = useCategories();
  const externalAccounts = useExternalAccounts();
  const targets = useForwardTargets();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [reauthOpen, setReauthOpen] = useState(false);
  const id = Number(mailboxId);
  const mailbox = mailboxes.data?.find((item) => item.id === id);
  const category = categories.data?.find((item) => item.id === mailbox?.categoryId);
  // 外部邮箱也有这个页面（存储页、以后别处点过来）：只列发给这个号的信，头部显示地址和备注
  const account = externalAccounts.data?.find((item) => item.addressId === id);

  if (account) {
    const accountCategory = categories.data?.find((item) => item.id === account.categoryId);
    return (
      <>
        <MailView
          key={account.addressId}
          scope={{ kind: "mailbox", id: account.addressId }}
          selectedId={mail ?? null}
          onSelect={(next, { replace }) => void navigate({ search: mailSearch(next), replace })}
          title={
            <ListHeading
              title={
                accountCategory ? (
                  // 和普通邮箱一样：点开能在这个分类的邮箱和外部邮箱之间切换
                  <CategoryPicker
                    category={accountCategory}
                    current={{ id: account.addressId, address: account.address }}
                  />
                ) : (
                  <span className="meta-text min-w-0 truncate font-medium text-sm">{account.address}</span>
                )
              }
              memo={account.memo}
              // 头部只有 384 像素宽：有状态标记（需要重新授权、已暂停、出错）时不再放"Outlook"，免得挤没了地址
              tags={
                account.status === "ok" ? (
                  <HeadingTag label={t("inbox.outlookTag")} note={t("inbox.externalNote")} />
                ) : (
                  <HeadingTag
                    label={t(STATUS_KEYS[account.status])}
                    note={statusNote(t, account.status, account.statusReason)}
                    alert={account.status === "reauth"}
                  />
                )
              }
            />
          }
          actions={
            <>
              {account.status === "reauth" ? (
                // 和旁边的图标按钮一样大，红色是为了和左边红色的状态标记连成一件事
                <IconAction
                  icon={KeyRound}
                  label={t("external.reauth")}
                  onClick={() => setReauthOpen(true)}
                  className="text-destructive hover:text-destructive"
                />
              ) : null}
              <CopyIcon text={account.address} label={t("inbox.copyAddress")} className={HEADER_COPY} />
            </>
          }
          empty={<EmptyState icon={Inbox} title={t("inbox.emptyTitle")} body={t("inbox.emptyMailboxBody")} />}
        />
        <ConnectDialog
          open={reauthOpen}
          target={account}
          onClose={() => setReauthOpen(false)}
          // 应用编号的设置在设置页「外部邮箱」里
          onOpenAdvanced={() => {
            setReauthOpen(false);
            void navigate({ to: "/admin/settings/$tab", params: { tab: "external" } });
          }}
        />
      </>
    );
  }

  if (!mailbox || !category) {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        {externalAccounts.isPending ? (
          <Loading />
        ) : mailboxes.isError || categories.isError || externalAccounts.isError ? (
          // 先看有没有查询出错：出错时 data 常常也在（旧的），不能把接口失败说成"找不到这个邮箱"
          <p className="text-muted-foreground text-sm">
            {t(fallbackErrorKey(mailboxes.error ?? categories.error ?? externalAccounts.error))}
          </p>
        ) : mailboxes.data && categories.data ? (
          <EmptyState icon={MailX} title={t("mailbox.notFoundTitle")} body={t("mailbox.notFoundBody")}>
            <Button asChild variant="outline">
              <Link to="/admin">{t("inbox.title")}</Link>
            </Button>
          </EmptyState>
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
            title={<CategoryPicker category={category} current={mailbox} />}
            memo={mailbox.memo}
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
