import {
  ArchiveRestore,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Code,
  Download,
  Mail,
  MailOpen,
  Paperclip,
  Star,
  Trash2,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { CodeKeys } from "@/components/code-keys";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { CopyIcon } from "@/components/copy";
import { IconAction } from "@/components/icon-action";
import { MailBody } from "@/components/mail/mail-body";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api";
import { formatFullTime, formatSize } from "@/lib/format";
import { type MailDetail, useMailAction, useMailDetail, useServerSettings } from "@/lib/queries";
import { cn } from "@/lib/utils";

/**
 * 读信区的左右留白和居中的阅读栏。上面的图标排和下面的正文用的是同一套，所以两边天然对齐，改宽度只改这一处。
 * 阅读栏宽度跟着内容走，不跟着屏幕走：平时是适合阅读的 680 宽（再宽一行字太长，读着累）；
 * 邮件自己排得更宽时，正文会把下面那一栏加宽到邮件要的宽度（见 MailBody）。屏幕比它宽多少，多出来的就平分在两边。
 */
export const PANE_PADDING = "px-4 md:px-10";
export const COLUMN = "mx-auto max-w-[680px]";

/**
 * 读信区：上面一排图标是对这封信的操作，下面是主题、发件人、验证码、正文、附件。
 * 手机上它占满整屏，图标排最左边多一个"返回列表"，右边多"上一封 / 下一封"。
 */
export function ReadingPane({
  mailId,
  onBack,
  onPrev,
  onNext,
  onRemoved,
}: {
  mailId: number | null;
  onBack: () => void;
  onPrev: (() => void) | null;
  onNext: (() => void) | null;
  /** 这封信被删除、恢复或彻底删除之后：由外面决定接下来看哪一封 */
  onRemoved: () => void;
}) {
  const { t } = useTranslation();
  const detail = useMailDetail(mailId);
  const settings = useServerSettings();
  const action = useMailAction();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const mail = mailId === null ? undefined : detail.data;

  // 点开一封未读的信，自动标成已读。每次点开只标一回：
  // 这样用户接着点"标为未读"时，不会又被马上标回已读。
  const autoRead = useRef<number | null>(null);
  const mutateAction = action.mutate;
  useEffect(() => {
    if (!mail || autoRead.current === mail.id) return;
    autoRead.current = mail.id;
    if (!mail.isRead && !mail.inTrash) mutateAction({ ids: [mail.id], action: "read", quiet: true });
  }, [mail, mutateAction]);
  useEffect(() => {
    if (mailId === null) autoRead.current = null;
  }, [mailId]);

  const needStorage = t("inbox.needStorage");

  return (
    <>
      <div
        role="toolbar"
        aria-label={t("inbox.toolbar")}
        // 和下面的滚动区一样两边预留滚动条的位置（这里不会真的滚动），图标才能和正文的左右边对齐
        className={cn("h-14 shrink-0 overflow-hidden border-b [scrollbar-gutter:stable_both-edges]", PANE_PADDING)}
      >
        {/* 图标排和下面的阅读栏一样居中，位置固定不跟着邮件变。图标自己四周有 8px 留白，所以往两边各伸出 8px，图标才和文字对齐 */}
        <div className={cn("h-full", COLUMN)}>
          <div className="-mx-2 flex h-full items-center gap-1">
            <IconAction icon={ArrowLeft} label={t("inbox.back")} onClick={onBack} className="md:hidden" />
            {mail ? (
              mail.inTrash ? (
                <>
                  <IconAction
                    icon={ArchiveRestore}
                    label={t("inbox.restore")}
                    onClick={() => {
                      action.mutate({ ids: [mail.id], action: "restore" });
                      onRemoved();
                    }}
                  />
                  <IconAction icon={Trash2} label={t("inbox.deleteForever")} onClick={() => setConfirmDelete(true)} />
                </>
              ) : (
                <>
                  <IconAction
                    icon={Star}
                    label={mail.isStarred ? t("inbox.unstar") : t("inbox.star")}
                    pressed={mail.isStarred}
                    onClick={() => action.mutate({ ids: [mail.id], action: mail.isStarred ? "unstar" : "star" })}
                  />
                  <IconAction
                    icon={mail.isRead ? Mail : MailOpen}
                    label={mail.isRead ? t("inbox.markUnread") : t("inbox.markRead")}
                    onClick={() => action.mutate({ ids: [mail.id], action: mail.isRead ? "unread" : "read" })}
                  />
                  <IconAction
                    icon={Trash2}
                    label={t("inbox.delete")}
                    onClick={() => {
                      action.mutate({ ids: [mail.id], action: "trash" });
                      onRemoved();
                    }}
                  />
                </>
              )
            ) : null}
            <span className="flex-1" />
            {mailId !== null ? (
              <>
                <IconAction
                  icon={ChevronUp}
                  label={t("inbox.prev")}
                  disabled={!onPrev}
                  onClick={onPrev ?? undefined}
                  className="md:hidden"
                />
                <IconAction
                  icon={ChevronDown}
                  label={t("inbox.next")}
                  disabled={!onNext}
                  onClick={onNext ?? undefined}
                  className="md:hidden"
                />
              </>
            ) : null}
            {mail && !mail.inTrash ? (
              <>
                <span aria-hidden="true" className="mx-2 h-4 w-px shrink-0 bg-input max-md:hidden" />
                <IconAction icon={Code} label={t("inbox.viewRaw")} hint={needStorage} disabled={!mail.hasRaw} />
                <IconAction icon={Download} label={t("inbox.downloadEml")} hint={needStorage} disabled={!mail.hasRaw} />
              </>
            ) : null}
          </div>
        </div>
      </div>

      {mailId === null ? (
        <div className="flex flex-1 items-center justify-center p-6 text-muted-foreground text-sm">
          {t("inbox.panePlaceholder")}
        </div>
      ) : mail ? (
        // 两边都预留滚动条的位置：长邮件出现滚动条时内容不会横向跳一下，阅读栏也始终正对着上面的图标排
        <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable_both-edges]">
          <MailArticle key={mail.id} mail={mail} blockImages={settings.data?.blockRemoteImages ?? true} />
        </div>
      ) : detail.isError ? (
        <MailLoadError error={detail.error} onRetry={() => void detail.refetch()} />
      ) : (
        <div className="flex flex-1 items-center justify-center p-6 text-muted-foreground text-sm">
          {t("common.loading")}
        </div>
      )}

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t("trash.deleteOneConfirmTitle")}
        body={t("trash.deleteConfirmBody")}
        confirmLabel={t("inbox.deleteForever")}
        onConfirm={() => {
          setConfirmDelete(false);
          if (!mail) return;
          action.mutate({ ids: [mail.id], action: "delete" });
          onRemoved();
        }}
      />
    </>
  );
}

/** 一封信没读出来（后台和匿名页共用）：信已经不在了就直说，别的情况给一个"重试" */
export function MailLoadError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-muted-foreground text-sm">
      {error instanceof ApiError && error.status === 404 ? (
        <p>{t("read.notFound")}</p>
      ) : (
        <>
          <p>{t("read.loadFailed")}</p>
          <Button type="button" variant="outline" size="sm" onClick={onRetry}>
            {t("common.retry")}
          </Button>
        </>
      )}
    </div>
  );
}

/**
 * 一封邮件的内容：主题、发件人、验证码、正文、附件。后台的读信区和匿名页的读信页共用。
 * settingsLink：屏蔽图片的提示条上带不带"去设置里关掉屏蔽"（匿名页不带）。
 */
export function MailArticle({
  mail,
  blockImages,
  settingsLink = true,
}: {
  mail: MailDetail;
  blockImages: boolean;
  settingsLink?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const subject = mail.subject || t("inbox.noSubject");
  const from = mail.fromName || mail.fromAddr;
  const files = mail.attachments.filter((file) => !file.inline);
  const column = useRef<HTMLDivElement>(null);

  return (
    <article className={cn("pt-6 pb-10 md:pt-8 md:pb-12", PANE_PADDING)}>
      <div ref={column} className={COLUMN}>
        <header>
          <h1 className="mb-3 break-words font-medium text-[22px] leading-7">{subject}</h1>
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 text-[13px] text-foreground-2">
            <div className="min-w-0 truncate">
              <span className="mr-2 font-medium text-foreground text-sm">{from}</span>
              {mail.fromName ? <span className="meta-text text-xs">{mail.fromAddr}</span> : null}
            </div>
            <time
              dateTime={new Date(mail.receivedAt).toISOString()}
              className="meta-text text-muted-foreground text-xs"
            >
              {formatFullTime(mail.receivedAt, i18n.language)}
            </time>
            <div className="col-span-2 flex min-w-0 items-center gap-1">
              <span className="shrink-0">{t("read.to")}</span>
              <span className="meta-text ml-1 min-w-0 truncate text-foreground text-xs">{mail.toAddr}</span>
              <CopyIcon text={mail.toAddr} label={t("inbox.copyAddress")} />
            </div>
          </div>
        </header>

        {mail.code ? <CodeKeys code={mail.code} from={from} /> : null}

        <MailBody
          html={mail.htmlBody}
          text={mail.textBody}
          truncated={mail.truncated}
          blockImages={blockImages}
          settingsLink={settingsLink}
          title={subject}
          column={column}
        />

        {files.length > 0 ? (
          <section className="mt-8">
            <h2 className="text-[13px] text-muted-foreground leading-5">
              {t("read.attachments", { count: files.length })}
            </h2>
            <ul className="mt-2 grid gap-2">
              {files.map((file, index) => (
                <li
                  // biome-ignore lint/suspicious/noArrayIndexKey: 附件顺序固定，文件名可能重复
                  key={index}
                  className="flex items-center gap-3 rounded-lg border py-3 pr-3 pl-4"
                >
                  <Paperclip className="size-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0">
                    <p className="truncate font-medium text-sm">{file.filename || t("read.unnamedAttachment")}</p>
                    <p className="meta-text text-muted-foreground text-xs">{formatSize(file.size)}</p>
                  </div>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-muted-foreground text-xs">{t("read.attachmentNeedStorage")}</p>
          </section>
        ) : null}
      </div>
    </article>
  );
}
