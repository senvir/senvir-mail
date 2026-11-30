import { ArrowRight, Paperclip, Star } from "lucide-react";
import { useTranslation } from "react-i18next";

import { CodeChip } from "@/components/code-keys";
import { formatListTime } from "@/lib/format";
import type { MailItem } from "@/lib/queries";
import { cn } from "@/lib/utils";

/**
 * 列表里的一行邮件。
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
  const from = mail.fromName || mail.fromAddr;
  const subject = mail.subject || t("inbox.noSubject");
  const label = `${mail.isRead ? "" : `${t("inbox.unread")} `}${t("inbox.openMail", { from, subject })}`;
  const extraFiles = mail.attachmentCount - 1;

  return (
    <li
      className={cn(
        "group relative mb-0.5 grid grid-cols-[16px_minmax(0,1fr)] gap-x-2 rounded-md py-2 pr-3 pl-2 text-sm hover:bg-foreground/4",
        selected && "md:bg-muted md:shadow-[inset_0_1px_0_var(--highlight)] md:hover:bg-muted",
      )}
    >
      <button
        type="button"
        aria-label={label}
        aria-current={selected || undefined}
        onClick={onOpen}
        className="absolute inset-0 rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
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
          <time
            dateTime={new Date(mail.receivedAt).toISOString()}
            className="meta-text ml-auto shrink-0 text-muted-foreground text-xs"
          >
            {formatListTime(mail.receivedAt, i18n.language, t("time.yesterday"))}
          </time>
        </div>

        <div className="mt-0.5 flex items-center gap-2">
          <span className={cn("min-w-0 flex-1 truncate", mail.isRead ? "text-foreground-2" : "text-foreground")}>
            {subject}
            {mail.preview ? <span className="ml-2 text-muted-foreground">{mail.preview}</span> : null}
          </span>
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

        {mail.code || mail.attachment ? (
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
            {mail.code ? <CodeChip code={mail.code} /> : null}
            {mail.attachment ? (
              <span className="flex min-w-0 items-center gap-1 text-foreground-2 text-xs">
                <Paperclip className="size-3 shrink-0 text-muted-foreground" />
                <span className="truncate">{mail.attachment}</span>
                {extraFiles > 0 ? (
                  <span className="shrink-0 text-muted-foreground">
                    {t("inbox.moreAttachments", { count: extraFiles })}
                  </span>
                ) : null}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
    </li>
  );
}
