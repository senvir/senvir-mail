import { Link } from "@tanstack/react-router";
import { ArrowRight, Check, Clock, Minus, Paperclip, Star } from "lucide-react";
import { useTranslation } from "react-i18next";

import { CodeChip, LinkChip } from "@/components/code-keys";
import { formatFullTime, formatListTime, formatSnoozeTime } from "@/lib/format";
import type { MailItem } from "@/lib/queries";
import { cn } from "@/lib/utils";

/** 两种邮件行里铺满整行的那个按钮：点哪儿都是打开，所以光标用普通箭头，不用全局给按钮的手型 */
export const ROW_BUTTON =
  "absolute inset-0 cursor-default outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset";

/**
 * 两种邮件行共用的字：发件人、主题、附件说明（第一个文件名，多的写"等 N 个附件"，没有附件是 null），
 * 以及整行按钮给读屏软件念的那句话。
 */
/** 外部邮箱的标记：Outlook，和从 Outlook 垃圾箱收到的「垃圾箱」。列表和读信里都跟在发件人后面 */
export function MailTags({ outlook, junk }: { outlook: boolean; junk: boolean }) {
  const { t } = useTranslation();
  if (!outlook && !junk) return null;
  return (
    <>
      {outlook ? (
        <span className="shrink-0 rounded-sm bg-foreground/8 px-1 text-[11px] text-muted-foreground leading-4">
          {t("inbox.outlookTag")}
        </span>
      ) : null}
      {junk ? (
        <span
          title={t("inbox.junkTagHint")}
          className="shrink-0 rounded-sm bg-foreground/8 px-1 text-[11px] text-muted-foreground leading-4"
        >
          {t("inbox.junkTag")}
        </span>
      ) : null}
    </>
  );
}

export function useRowText(
  mail: Pick<MailItem, "fromName" | "fromAddr" | "subject" | "isRead" | "attachment" | "attachmentCount">,
) {
  const { t } = useTranslation();
  const from = mail.fromName || mail.fromAddr;
  const subject = mail.subject || t("inbox.noSubject");
  const more = mail.attachmentCount - 1;
  const files =
    mail.attachment && more > 0
      ? `${mail.attachment} ${t("inbox.moreAttachments", { count: more, total: mail.attachmentCount })}`
      : mail.attachment || null;
  const label = `${mail.isRead ? "" : `${t("inbox.unread")} `}${t("inbox.openMail", { from, subject })}${files ? ` ${t("inbox.filesLabel", { files })}` : ""}`;
  return { from, subject, files, label };
}

/**
 * 第一行时间旁的回形针：鼠标停上去看文件名，点它和点这一行一样（平时是打开，多选时是选上）。
 * 读屏软件跳过它，文件名在整行按钮的说明里念。
 */
export function AttachmentMark({ files, onOpen }: { files: string; onOpen: () => void }) {
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-hidden="true"
      title={files}
      onClick={onOpen}
      className="relative z-10 shrink-0 text-muted-foreground"
    >
      <Paperclip className="size-3.5" />
    </button>
  );
}

/** 多选时的圆圈：选中是实心打勾，选了一部分（只用在"全选"上）是一道横线 */
export function PickMark({ on, partial = false }: { on: boolean; partial?: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid size-4 shrink-0 place-items-center rounded-full border transition-colors duration-150",
        on || partial ? "border-primary bg-primary text-primary-foreground" : "border-foreground/30 bg-card",
      )}
    >
      {on ? <Check className="size-3 stroke-[2.5]" /> : partial ? <Minus className="size-3 stroke-[2.5]" /> : null}
    </span>
  );
}

/**
 * 列表里的一行邮件，每行一样高：发件人和时间、主题、正文开头三行，"全部邮箱"和回收站里最底下再加一行收件地址。
 * 验证码、验证链接在右下角（最底下那行原本右边是空的，放这儿主题能整行显示），附件是第一行时间旁的回形针。
 * 整行是一个铺满的按钮，星标、复制验证码这些小按钮浮在它上面，各管各的。
 * 行上的光标是普通箭头，只有这些小按钮是手型：鼠标停在哪个按钮上一眼就分得清。
 * 平时点一下是打开；多选时点一下是选上或取消，左边多出一个圆圈，选上的整行变色、圆圈里打勾。
 */
export function MailRow({
  mail,
  selected,
  picked,
  selecting,
  showTo,
  toLink,
  place,
  canStar,
  showArchived,
  showSnoozed,
  onOpen,
  onPick,
  onStar,
}: {
  mail: MailItem;
  selected: boolean;
  picked: boolean;
  /** 正在多选：点这一行是选上或取消，不是打开 */
  selecting: boolean;
  /** 在分类、星标和回收站里，显示这封信是发给哪个地址的 */
  showTo: boolean;
  /** 收件地址可以点，去看那个邮箱（未认领地址去未认领页）的信 */
  toLink?: boolean;
  /** 收件地址后面再写一句这封信在哪（分类名、未认领）。搜索结果跨分类，要靠它分清 */
  place?: string | null;
  canStar: boolean;
  /** 归档的信也会出现的列表（星标页）里，给归档的信标上"已归档" */
  showArchived?: boolean;
  /** 提醒中的信也会出现的列表：稍后提醒页（"time"：时间处显示提醒时间）、星标页（"tag"：标上"提醒中"） */
  showSnoozed?: "time" | "tag";
  onOpen: () => void;
  onPick: () => void;
  onStar: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { from, subject, files, label } = useRowText(mail);
  const activate = selecting ? onPick : onOpen;
  const dueAt = showSnoozed === "time" ? mail.snoozedUntil : null;
  // 提醒到点回来、还没打开过的信：标上"提醒"，停上去看它原本是什么时候收到的
  const wokenFrom = mail.isRead ? null : mail.originalReceivedAt;

  return (
    <li
      className={cn(
        "group relative grid gap-x-3 py-3 pr-4 pl-4 text-sm transition-colors duration-150 hover:bg-foreground/4",
        selecting ? "grid-cols-[16px_minmax(0,1fr)]" : "grid-cols-1",
        selecting
          ? picked && "bg-foreground/8 hover:bg-foreground/8"
          : selected && "md:bg-muted md:shadow-[inset_0_1px_0_var(--highlight)] md:hover:bg-muted",
      )}
    >
      <button
        type="button"
        aria-label={selecting ? t("inbox.selectOne", { subject }) : label}
        aria-pressed={selecting ? picked : undefined}
        aria-current={(!selecting && selected) || undefined}
        onClick={activate}
        className={ROW_BUTTON}
      />

      {selecting ? (
        <div className="pt-0.5">
          <PickMark on={picked} />
        </div>
      ) : null}

      <div className="min-w-0">
        <div className="flex items-center gap-2">
          {mail.isRead ? null : <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-foreground" />}
          <span className={cn("min-w-0 truncate", mail.isRead ? "text-foreground-2" : "font-medium text-foreground")}>
            {from}
          </span>
          {/* 只看一个邮箱时（showTo 为 false），整页都是同一个号，不再给每封信标 Outlook；垃圾箱照标 */}
          <MailTags outlook={showTo && mail.addressKind === "external"} junk={mail.fromJunk} />
          <span className="ml-auto flex shrink-0 items-center gap-1.5">
            {files ? <AttachmentMark files={files} onOpen={activate} /> : null}
            <time
              dateTime={new Date(dueAt ?? mail.receivedAt).toISOString()}
              className="meta-text flex items-center gap-1 text-muted-foreground text-xs"
            >
              {dueAt !== null ? <Clock className="size-3" /> : null}
              {dueAt !== null
                ? formatSnoozeTime(dueAt, i18n.language)
                : formatListTime(mail.receivedAt, i18n.language, t("time.yesterday"))}
            </time>
          </span>
        </div>

        <div className="mt-0.5 flex h-5 items-center gap-2">
          <span className={cn("min-w-0 flex-1 truncate", mail.isRead ? "text-foreground-2" : "text-foreground")}>
            {subject}
          </span>
          {wokenFrom !== null ? (
            // 和回形针一样：浮在整行按钮上，点它等于点这一行
            <button
              type="button"
              tabIndex={-1}
              aria-hidden="true"
              title={t("inbox.wokenHint", { time: formatFullTime(wokenFrom, i18n.language) })}
              onClick={activate}
              className="relative z-10 shrink-0 cursor-default rounded-sm bg-foreground/8 px-1 text-[11px] text-muted-foreground leading-4"
            >
              {t("inbox.wokenTag")}
            </button>
          ) : null}
          {showSnoozed === "tag" && mail.snoozedUntil !== null ? (
            <span className="shrink-0 rounded-sm bg-foreground/8 px-1 text-[11px] text-muted-foreground leading-4">
              {t("inbox.snoozedTag")}
            </span>
          ) : null}
          {showArchived && mail.archived ? (
            <span className="shrink-0 rounded-sm bg-foreground/8 px-1 text-[11px] text-muted-foreground leading-4">
              {t("inbox.archivedTag")}
            </span>
          ) : null}
          {canStar ? (
            <button
              type="button"
              aria-pressed={mail.isStarred}
              aria-label={mail.isStarred ? t("inbox.unstar") : t("inbox.star")}
              title={mail.isStarred ? t("inbox.unstar") : t("inbox.star")}
              onClick={onStar}
              className="pointer-events-none relative z-10 grid size-5 shrink-0 place-items-center rounded-sm text-muted-foreground opacity-0 outline-none transition-[opacity,color] duration-150 hover:text-foreground focus-visible:pointer-events-auto focus-visible:opacity-100 focus-visible:ring-[3px] focus-visible:ring-ring/50 group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100 aria-pressed:pointer-events-auto aria-pressed:text-foreground aria-pressed:opacity-100 aria-pressed:[&_svg]:fill-current"
            >
              <Star className="size-4" />
            </button>
          ) : null}
        </div>
        {/* 正文开头（"全部邮箱"和回收站里单占一行，别处在最底下那行）；没有正文时空着，每封信还是一样高 */}
        {showTo ? <p className="h-5 truncate text-[13px] text-muted-foreground leading-5">{mail.preview}</p> : null}
        {/* 最底下一行：收件地址或正文开头，右下角是验证码、验证链接。固定高 24px，正好放下验证码小块 */}
        <div className="flex h-6 items-center gap-2">
          {showTo ? (
            <span className="meta-text flex min-w-0 flex-1 items-center gap-1 text-muted-foreground text-xs">
              <ArrowRight className="size-3 shrink-0" />
              {toLink && !selecting && mail.addressKind !== "external" ? (
                <Link
                  {...(mail.addressKind === "unclaimed"
                    ? { to: "/admin/unclaimed/$addressId", params: { addressId: String(mail.addressId) } }
                    : { to: "/admin/mailbox/$mailboxId", params: { mailboxId: String(mail.addressId) } })}
                  className="relative z-10 truncate rounded-sm underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
                  {mail.toAddr}
                </Link>
              ) : (
                <span className="truncate">{mail.toAddr}</span>
              )}
              {place ? <span className="max-w-[40%] shrink-0 truncate">· {place}</span> : null}
            </span>
          ) : (
            <span className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground">{mail.preview}</span>
          )}
          {mail.code ? <CodeChip code={mail.code} /> : null}
          {mail.link ? <LinkChip link={mail.link} compact={Boolean(mail.code)} /> : null}
        </div>
      </div>
    </li>
  );
}
