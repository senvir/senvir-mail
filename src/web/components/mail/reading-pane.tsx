import { Link } from "@tanstack/react-router";
import {
  AlarmClockOff,
  Archive,
  ArchiveRestore,
  ArchiveX,
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  Ellipsis,
  Mail,
  MailOpen,
  Paperclip,
  Star,
  Trash2,
} from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { CodeKeys, VerifyLink } from "@/components/code-keys";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { CopyIcon } from "@/components/copy";
import { IconAction } from "@/components/icon-action";
import { type EmbeddedImages, MailBody } from "@/components/mail/mail-body";
import { MailTags } from "@/components/mail/mail-row";
import { RawActions } from "@/components/mail/raw-actions";
import { SnoozeDialog } from "@/components/mail/snooze-dialog";
import { Loading } from "@/components/page-pending";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ApiError } from "@/lib/api";
import { formatFullTime, formatSize } from "@/lib/format";
import { adminFiles, type MailFiles, safeFilename, useDownload } from "@/lib/mail-files";
import {
  leavesScope,
  type MailDetail,
  type MailScope,
  useMailAction,
  useMailDetail,
  useServerSettings,
} from "@/lib/queries";
import { settingsLink } from "@/lib/settings-tabs";
import { cn } from "@/lib/utils";
import { INLINE_IMAGE_TYPES } from "../../../shared/rules";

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
  scope,
  onBack,
  onPrev,
  onNext,
  onRemoved,
}: {
  mailId: number | null;
  /** 正在看的是哪个列表：归档或取消归档之后，这封信还在不在这个列表里，决定要不要跳去下一封 */
  scope: MailScope;
  onBack: () => void;
  onPrev: (() => void) | null;
  onNext: (() => void) | null;
  /** 这封信离开了当前列表（删除、恢复、彻底删除、归档）之后：由外面决定接下来看哪一封 */
  onRemoved: () => void;
}) {
  const { t } = useTranslation();
  const detail = useMailDetail(mailId);
  const settings = useServerSettings();
  const action = useMailAction();
  const [confirmTrash, setConfirmTrash] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [snoozing, setSnoozing] = useState(false);
  const mail = mailId === null ? undefined : detail.data;
  // 归档和取消归档是同一个按钮；未认领的信不能归档、不能稍后提醒，按钮干脆不出现
  const canOrganize = mail !== undefined && mail.addressKind !== "unclaimed";
  const snoozedNow = mail !== undefined && mail.snoozedUntil !== null;
  // 提醒中的信不再给归档按钮：到时间它会回到收件箱，归档了也留不住
  const canArchive = canOrganize && !snoozedNow;
  const archive = () => {
    if (!mail) return;
    const name = mail.archived ? "unarchive" : "archive";
    action.mutate({ ids: [mail.id], action: name });
    if (leavesScope(scope, name)) onRemoved();
  };
  const snooze = (snoozedUntil: number) => {
    if (!mail) return;
    action.mutate({ ids: [mail.id], action: "snooze", snoozedUntil });
    if (leavesScope(scope, "snooze")) onRemoved();
  };
  const unsnooze = () => {
    if (!mail) return;
    action.mutate({ ids: [mail.id], action: "unsnooze" });
    if (leavesScope(scope, "unsnooze")) onRemoved();
  };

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
                  {canArchive ? (
                    <IconAction
                      icon={mail.archived ? ArchiveX : Archive}
                      label={mail.archived ? t("inbox.unarchive") : t("inbox.archive")}
                      onClick={archive}
                      className="max-md:hidden"
                    />
                  ) : null}
                  {canOrganize ? (
                    <IconAction
                      icon={Clock}
                      label={snoozedNow ? t("inbox.snoozeChange") : t("inbox.snooze")}
                      onClick={() => setSnoozing(true)}
                      className="max-md:hidden"
                    />
                  ) : null}
                  {snoozedNow ? (
                    <IconAction
                      icon={AlarmClockOff}
                      label={t("inbox.snoozeCancel")}
                      onClick={unsnooze}
                      className="max-md:hidden"
                    />
                  ) : null}
                  <IconAction icon={Trash2} label={t("inbox.delete")} onClick={() => setConfirmTrash(true)} />
                  {/* 手机上图标排放不下更多按钮：归档、稍后提醒这类不常用的操作收进"⋯" */}
                  {canOrganize ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={t("inbox.more")}
                          className="size-8 text-muted-foreground md:hidden"
                        >
                          <Ellipsis />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="start">
                        {canArchive ? (
                          <DropdownMenuItem onSelect={archive}>
                            {mail.archived ? <ArchiveX /> : <Archive />}
                            {mail.archived ? t("inbox.unarchive") : t("inbox.archive")}
                          </DropdownMenuItem>
                        ) : null}
                        <DropdownMenuItem onSelect={() => setSnoozing(true)}>
                          <Clock />
                          {snoozedNow ? t("inbox.snoozeChange") : t("inbox.snooze")}
                        </DropdownMenuItem>
                        {snoozedNow ? (
                          <DropdownMenuItem onSelect={unsnooze}>
                            <AlarmClockOff />
                            {t("inbox.snoozeCancel")}
                          </DropdownMenuItem>
                        ) : null}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : null}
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
                <RawActions
                  key={mail.id}
                  mail={mail}
                  files={adminFiles}
                  missingHint={mail.storageEnabled ? t("inbox.noRaw") : t("inbox.needStorage")}
                />
              </>
            ) : null}
          </div>
        </div>
      </div>

      {mailId === null ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-5 p-6 text-muted-foreground text-sm">
          <EnvelopeArt />
          <p>{t("inbox.panePlaceholder")}</p>
        </div>
      ) : mail ? (
        // 两边都预留滚动条的位置：长邮件出现滚动条时内容不会横向跳一下，阅读栏也始终正对着上面的图标排
        <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable_both-edges]">
          <MailArticle
            key={mail.id}
            mail={mail}
            files={adminFiles}
            blockImages={settings.data?.blockRemoteImages ?? true}
            // 只看一个邮箱时整页都是同一个号，读信时也不标 Outlook
            outlookTag={scope.kind !== "mailbox"}
          />
        </div>
      ) : detail.isError ? (
        <MailLoadError error={detail.error} onRetry={() => void detail.refetch()} />
      ) : (
        <Loading className="flex-1" />
      )}

      <SnoozeDialog open={snoozing} onOpenChange={setSnoozing} onPick={snooze} current={mail?.snoozedUntil} />
      <ConfirmDialog
        open={confirmTrash}
        onOpenChange={setConfirmTrash}
        title={t("inbox.trashOneConfirmTitle")}
        body={t("inbox.trashConfirmBody")}
        confirmLabel={t("inbox.delete")}
        onConfirm={() => {
          setConfirmTrash(false);
          if (!mail) return;
          action.mutate({ ids: [mail.id], action: "trash" });
          onRemoved();
        }}
      />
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

/**
 * 还没选邮件时读信区中间的插图：一个键帽质感的信封，信抽出来一半，上面是几行空白的字。
 * 颜色全取主题里的灰（键帽的面、厚度、描边），跟着深浅色走。
 */
function EnvelopeArt() {
  const face = useId();
  const keycap = { fill: `url(#${face})`, stroke: "var(--input)" };
  return (
    <svg aria-hidden="true" viewBox="0 0 120 100" className="h-24 w-auto">
      <defs>
        <linearGradient id={face} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" style={{ stopColor: "var(--keycap-top)" }} />
          <stop offset="1" style={{ stopColor: "var(--keycap-bottom)" }} />
        </linearGradient>
      </defs>
      {/* 键帽的厚度：信封往下错开 3 像素的一块 */}
      <rect x="14" y="43" width="92" height="50" rx="9" style={{ fill: "var(--keycap-edge)" }} />
      {/* 信封里面，在信的后面 */}
      <rect x="14" y="40" width="92" height="50" rx="9" className="fill-muted stroke-input" />
      <rect x="30" y="12" width="60" height="56" rx="4" className="fill-card stroke-input" />
      <rect x="40" y="24" width="30" height="4" rx="2" className="fill-muted-foreground/30" />
      <rect x="40" y="34" width="40" height="4" rx="2" className="fill-muted-foreground/30" />
      <rect x="40" y="44" width="22" height="4" rx="2" className="fill-muted-foreground/30" />
      {/* 信封前面的袋子，挡住信的下半截 */}
      <path d="M14 52 L60 74 L106 52 V81 A9 9 0 0 1 97 90 H23 A9 9 0 0 1 14 81 Z" style={keycap} />
    </svg>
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

/** 正文里的随信图片最多取这么多张：再多的基本是排版用的小碎图，一封信不值得为它发上百个请求 */
const EMBEDDED_MAX = 40;

/**
 * 正文里用 cid: 引用的随信图片：一张张从附件里取回来，变成本页面的临时地址，交给正文去填。
 * 这封信没有原文（取不了）时返回 null。
 */
function useEmbeddedImages(mail: MailDetail, files: MailFiles): EmbeddedImages | null {
  const [urls, setUrls] = useState<EmbeddedImages>({});
  const { id, hasRaw, htmlBody, attachments } = mail;
  const wanted = useMemo(
    () =>
      hasRaw && htmlBody?.includes("cid:")
        ? attachments
            .flatMap((file, index) =>
              file.cid && INLINE_IMAGE_TYPES.has(file.mimeType.toLowerCase()) ? [{ cid: file.cid, index }] : [],
            )
            .slice(0, EMBEDDED_MAX)
        : [],
    [hasRaw, htmlBody, attachments],
  );
  useEffect(() => {
    let alive = true;
    const made: string[] = [];
    for (const { cid, index } of wanted) {
      files.attachment(id, index).then(
        (blob) => {
          if (!alive) return;
          const url = URL.createObjectURL(blob);
          made.push(url);
          setUrls((current) => ({ ...current, [cid]: url }));
        },
        // 取不到的那张就空着，和原来一样不显示
        () => {},
      );
    }
    return () => {
      alive = false;
      for (const url of made) URL.revokeObjectURL(url);
    };
  }, [wanted, files, id]);
  return hasRaw ? urls : null;
}

/**
 * 一封邮件的内容：主题、发件人、验证码、正文、附件。后台的读信区和匿名页的读信页共用。
 * files：从哪儿取这封信的附件。isAdmin：看信的是不是后台里登录的管理员（匿名页的访客不是），
 * 决定提示里带不带"去设置"的链接、说不说"开通附件存储"这种只有管理员能办的事。
 */
export function MailArticle({
  mail,
  files,
  blockImages,
  isAdmin = true,
  outlookTag = true,
}: {
  mail: MailDetail;
  files: MailFiles;
  blockImages: boolean;
  isAdmin?: boolean;
  /** 外部邮箱的信要不要标 Outlook */
  outlookTag?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const subject = mail.subject || t("inbox.noSubject");
  const from = mail.fromName || mail.fromAddr;
  const received = mail.originalReceivedAt ?? mail.receivedAt;
  // 附件在接口里的位置（第几个）要留着：下载时按它取
  const attached = mail.attachments.flatMap((file, index) => (file.inline ? [] : [{ file, index }]));
  const column = useRef<HTMLDivElement>(null);
  const embedded = useEmbeddedImages(mail, files);
  const { busy, failed, download } = useDownload();
  // 这封信没有原文时，能不能靠"开通附件存储"解决：只有管理员、而且确实还没开通时才这么说
  const canEnable = isAdmin && !mail.storageEnabled;

  return (
    <article className={cn("pt-6 pb-10 md:pt-8 md:pb-12", PANE_PADDING)}>
      <div ref={column} className={COLUMN}>
        <header>
          <h1 className="mb-3 break-words font-medium text-[22px] leading-7">{subject}</h1>
          <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 text-[13px] text-foreground-2">
            {/* 三列：名字、标记、邮箱。标记不缩；名字先用满剩下的宽度，邮箱最后才有地方，所以长邮箱先被截断、长名字截断时标记还在 */}
            <div className="grid min-w-0 grid-cols-[minmax(0,max-content)_auto_minmax(0,1fr)] items-center">
              <span className="truncate font-medium text-foreground text-sm">{from}</span>
              <span className="col-start-2 ml-1.5 flex items-center gap-1.5 empty:hidden">
                <MailTags outlook={outlookTag && mail.addressKind === "external"} junk={mail.fromJunk} />
              </span>
              {mail.fromName ? (
                <span className="meta-text col-start-3 ml-1.5 min-w-0 truncate text-xs">{mail.fromAddr}</span>
              ) : null}
            </div>
            {/* 提醒到点回来的信，显示它原本收到的时间，不是提醒的时间 */}
            <time dateTime={new Date(received).toISOString()} className="meta-text text-muted-foreground text-xs">
              {formatFullTime(received, i18n.language)}
            </time>
            <div className="col-span-2 flex min-w-0 items-center gap-1">
              <span className="shrink-0">{t("read.to")}</span>
              <span className="meta-text ml-1 min-w-0 truncate text-foreground text-xs">{mail.toAddr}</span>
              <CopyIcon text={mail.toAddr} label={t("inbox.copyAddress")} />
            </div>
          </div>
        </header>

        {mail.code ? <CodeKeys code={mail.code} from={from} /> : null}
        {mail.link ? <VerifyLink link={mail.link} from={from} /> : null}

        <MailBody
          html={mail.htmlBody}
          text={mail.textBody}
          truncatedNote={mail.truncated ? t(mail.hasRaw ? "read.truncatedEml" : "read.truncated") : null}
          blockImages={blockImages}
          isAdmin={isAdmin}
          title={subject}
          column={column}
          embedded={embedded}
          embeddedMissing={(count) => t(canEnable ? "read.embeddedImages" : "read.embeddedImagesLost", { count })}
        />

        {attached.length > 0 ? (
          <section className="mt-8">
            <h2 className="text-[13px] text-muted-foreground leading-5">
              {t("read.attachments", { count: attached.length })}
            </h2>
            <ul className="mt-2 grid gap-2">
              {attached.map(({ file, index }) => {
                const name = file.filename || t("read.unnamedAttachment");
                const what = `file-${index}`;
                return (
                  <li key={index} className="flex items-center gap-3 rounded-lg border py-3 pr-3 pl-4">
                    <Paperclip className="size-4 shrink-0 text-muted-foreground" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-sm">{name}</p>
                      <p className="meta-text text-muted-foreground text-xs">
                        {formatSize(file.size)}
                        {failed === what ? (
                          <span role="alert" className="ml-2 font-sans text-destructive">
                            {t("inbox.downloadFailed")}
                          </span>
                        ) : null}
                      </p>
                    </div>
                    {mail.hasRaw ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-label={t("read.downloadFile", { name })}
                        disabled={busy === what}
                        onClick={() =>
                          void download(
                            what,
                            () => files.attachment(mail.id, index),
                            safeFilename(file.filename, "attachment"),
                          )
                        }
                      >
                        <Download />
                        {busy === what ? t("inbox.downloading") : t("read.download")}
                      </Button>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            {mail.hasRaw ? null : (
              <p className="mt-2 text-muted-foreground text-xs">
                {t(canEnable ? "read.attachmentNeedStorage" : "read.attachmentLost")}
                {canEnable ? (
                  <>
                    {t("common.gap")}
                    <Link
                      {...settingsLink("files")}
                      className="rounded-sm underline decoration-input underline-offset-4 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
                    >
                      {t("read.attachmentStorageLink")}
                    </Link>
                  </>
                ) : null}
              </p>
            )}
          </section>
        ) : null}
      </div>
    </article>
  );
}
