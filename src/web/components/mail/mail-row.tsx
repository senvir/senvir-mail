import { ArrowRight, Paperclip, Star } from "lucide-react";
import { useTranslation } from "react-i18next";

import { CodeChip, LinkChip } from "@/components/code-keys";
import { formatListTime } from "@/lib/format";
import type { MailItem } from "@/lib/queries";
import { cn } from "@/lib/utils";

/**
 * 两种邮件行共用的字：发件人、主题、附件说明（第一个文件名，多的写"等 N 个附件"，没有附件是 null），
 * 以及整行按钮给读屏软件念的那句话。
 */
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
 * 第一行时间旁的回形针：鼠标停上去看文件名，点它和点这一行一样是打开邮件。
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

/**
 * 列表里的一行邮件，每行一样高（固定两行）：验证码、验证链接在第二行右边，附件是第一行时间旁的回形针。
 * 整行是一个铺满的按钮（点哪儿都是打开），勾选框、星标、复制验证码这些小按钮浮在它上面，各管各的。
 * 左边那一格：未读时是一个圆点；鼠标移上来、键盘走到这行、或者正在多选时，换成勾选框。触屏上一直是勾选框。
 */
export function MailRow({
  mail,
  selected,
  picked,
  picking,
  showTo,
  canStar,
  onOpen,
  onPick,
  onStar,
}: {
  mail: MailItem;
  selected: boolean;
  picked: boolean;
  /** 已经勾了至少一封：所有行都亮出勾选框 */
  picking: boolean;
  /** 在"全部邮箱"和回收站里，显示这封信是发给哪个地址的 */
  showTo: boolean;
  canStar: boolean;
  onOpen: () => void;
  onPick: () => void;
  onStar: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { from, subject, files, label } = useRowText(mail);

  return (
    <li
      className={cn(
        "group relative grid grid-cols-[16px_minmax(0,1fr)] gap-x-2 py-2.5 pr-4 pl-3 text-sm hover:bg-foreground/4",
        selected && "md:bg-muted md:shadow-[inset_0_1px_0_var(--highlight)] md:hover:bg-muted",
      )}
    >
      <button
        type="button"
        aria-label={label}
        aria-current={selected || undefined}
        onClick={onOpen}
        className="absolute inset-0 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset"
      />

      <div className="flex justify-center pt-1.5">
        {mail.isRead ? null : (
          <span
            aria-hidden="true"
            className={cn(
              "size-2 rounded-full bg-foreground group-focus-within:hidden group-hover:hidden [@media(hover:none)]:hidden",
              picking && "hidden",
            )}
          />
        )}
        <input
          type="checkbox"
          checked={picked}
          onChange={onPick}
          aria-label={t("inbox.selectOne", { subject })}
          className={cn(
            "relative z-10 -mt-[3px] hidden size-3.5 cursor-pointer accent-primary group-focus-within:block group-hover:block [@media(hover:none)]:block",
            picking && "block",
          )}
        />
      </div>

      <div className="min-w-0">
        <div className="flex items-center gap-2">
          {/* 触屏上左边那格一直是勾选框，未读的圆点挪到发件人前面 */}
          {mail.isRead ? null : (
            <span
              aria-hidden="true"
              className="-mr-0.5 hidden size-1.5 shrink-0 rounded-full bg-foreground [@media(hover:none)]:block"
            />
          )}
          <span
            className={cn("min-w-0 shrink truncate", mail.isRead ? "text-foreground-2" : "font-medium text-foreground")}
          >
            {from}
          </span>
          {showTo ? (
            <span className="meta-text flex min-w-0 flex-1 basis-0 items-center gap-1 text-muted-foreground text-xs">
              <ArrowRight className="size-3 shrink-0" />
              <span className="truncate">{mail.toAddr}</span>
            </span>
          ) : null}
          <span className="ml-auto flex shrink-0 items-center gap-1.5">
            {files ? <AttachmentMark files={files} onOpen={onOpen} /> : null}
            <time
              dateTime={new Date(mail.receivedAt).toISOString()}
              className="meta-text text-muted-foreground text-xs"
            >
              {formatListTime(mail.receivedAt, i18n.language, t("time.yesterday"))}
            </time>
          </span>
        </div>

        {/* 固定高 24px，正好放下验证码小块：有没有验证码，每行都一样高 */}
        <div className="mt-0.5 flex h-6 items-center gap-2">
          <span className={cn("min-w-0 flex-1 truncate", mail.isRead ? "text-foreground-2" : "text-foreground")}>
            {subject}
            {mail.preview ? <span className="ml-2 text-muted-foreground">{mail.preview}</span> : null}
          </span>
          {mail.code ? <CodeChip code={mail.code} /> : null}
          {mail.link ? <LinkChip link={mail.link} compact={Boolean(mail.code)} /> : null}
          {canStar ? (
            <button
              type="button"
              aria-pressed={mail.isStarred}
              aria-label={mail.isStarred ? t("inbox.unstar") : t("inbox.star")}
              title={mail.isStarred ? t("inbox.unstar") : t("inbox.star")}
              onClick={onStar}
              className="invisible relative z-10 grid size-5 shrink-0 place-items-center rounded-sm text-muted-foreground outline-none hover:text-foreground focus-visible:visible focus-visible:ring-[3px] focus-visible:ring-ring/50 group-focus-within:visible group-hover:visible aria-pressed:visible aria-pressed:text-foreground aria-pressed:[&_svg]:fill-current"
            >
              <Star className="size-4" />
            </button>
          ) : null}
        </div>
      </div>
    </li>
  );
}
