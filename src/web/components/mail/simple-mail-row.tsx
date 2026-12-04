import { useTranslation } from "react-i18next";

import { CodeChip, LinkChip } from "@/components/code-keys";
import { AttachmentMark, useRowText } from "@/components/mail/mail-row";
import { formatListTime } from "@/lib/format";
import type { MailItem } from "@/lib/queries";
import { cn } from "@/lib/utils";

/**
 * 不带勾选和星标的邮件行：匿名页的收件箱、后台"未认领"每个地址下面露出的那几封用它。
 * 和后台列表的行一样：每行一样高，整行是一个铺满的按钮（点哪儿都是打开），验证码的复制钮浮在它上面。
 */
export function SimpleMailRow({
  mail,
  onOpen,
}: {
  mail: Pick<
    MailItem,
    | "fromName"
    | "fromAddr"
    | "subject"
    | "preview"
    | "code"
    | "link"
    | "attachment"
    | "attachmentCount"
    | "isRead"
    | "receivedAt"
  >;
  onOpen: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { from, subject, files, label } = useRowText(mail);

  return (
    <li className="relative grid grid-cols-[8px_minmax(0,1fr)] gap-x-3 px-4 py-3 text-sm hover:bg-foreground/4">
      <button
        type="button"
        aria-label={label}
        onClick={onOpen}
        className="absolute inset-0 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset"
      />
      <div className="pt-1.5">
        {mail.isRead ? null : <span aria-hidden="true" className="block size-2 rounded-full bg-foreground" />}
      </div>
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span
            className={cn("min-w-0 flex-1 truncate", mail.isRead ? "text-foreground-2" : "font-medium text-foreground")}
          >
            {from}
          </span>
          {files ? <AttachmentMark files={files} onOpen={onOpen} /> : null}
          <time
            dateTime={new Date(mail.receivedAt).toISOString()}
            className="meta-text shrink-0 text-muted-foreground text-xs"
          >
            {formatListTime(mail.receivedAt, i18n.language, t("time.yesterday"))}
          </time>
        </div>
        <div className="mt-0.5 flex h-6 items-center gap-2">
          <span className={cn("min-w-0 flex-1 truncate", mail.isRead ? "text-foreground-2" : "text-foreground")}>
            {subject}
            {mail.preview ? <span className="ml-2 text-muted-foreground">{mail.preview}</span> : null}
          </span>
          {mail.code ? <CodeChip code={mail.code} /> : null}
          {mail.link ? <LinkChip link={mail.link} compact={Boolean(mail.code)} /> : null}
        </div>
      </div>
    </li>
  );
}
