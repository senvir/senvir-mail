import { ArrowLeft, ChevronDown, ChevronUp } from "lucide-react";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";

import { IconAction } from "@/components/icon-action";
import { RawActions } from "@/components/mail/raw-actions";
import { COLUMN, MailArticle, MailLoadError, PANE_PADDING } from "@/components/mail/reading-pane";
import { Button } from "@/components/ui/button";
import { anonFiles, useAnonMessage } from "@/lib/anon";
import { cn } from "@/lib/utils";

/**
 * 匿名页上读一封信：占满整页，最上面一条是"返回收件箱"和"上一封 / 下一封"，往下滚时它一直贴在顶上。
 * 信的样子和后台读信区是同一个（MailArticle）。打开就算读过，没有别的操作。
 * 远程图片在这里一律先屏蔽（要看可以点"加载图片"），不跟着管理员的设置走：访客改不了那个设置，默认就该是更安全的那种。
 */
export function AnonReading({
  mailId,
  onBack,
  onPrev,
  onNext,
}: {
  mailId: number;
  onBack: () => void;
  onPrev: (() => void) | null;
  onNext: (() => void) | null;
}) {
  const { t } = useTranslation();
  const detail = useAnonMessage(mailId);
  const mail = detail.data;

  // 换一封信就回到页面最上面，不然会停在上一封滚到的位置
  // biome-ignore lint/correctness/useExhaustiveDependencies: 就是要在换信的时候才滚
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [mailId]);

  return (
    <main className="flex flex-1 flex-col">
      <div
        role="toolbar"
        aria-label={t("inbox.toolbar")}
        className={cn("sticky top-0 z-10 h-12 shrink-0 border-b bg-background", PANE_PADDING)}
      >
        <div className={cn("h-full", COLUMN)}>
          <div className="-mx-2 flex h-full items-center gap-1">
            <Button type="button" variant="ghost" size="sm" onClick={onBack} className="text-foreground-2">
              <ArrowLeft />
              {t("anon.backToInbox")}
            </Button>
            <span className="flex-1" />
            {/* 有原文才显示（没开附件存储时访客也做不了什么，不放两个灰按钮） */}
            {mail ? <RawActions key={mail.id} mail={mail} files={anonFiles} /> : null}
            <IconAction icon={ChevronUp} label={t("inbox.prev")} disabled={!onPrev} onClick={onPrev ?? undefined} />
            <IconAction icon={ChevronDown} label={t("inbox.next")} disabled={!onNext} onClick={onNext ?? undefined} />
          </div>
        </div>
      </div>

      {mail ? (
        <MailArticle key={mail.id} mail={mail} files={anonFiles} blockImages settingsLink={false} />
      ) : detail.isError ? (
        <MailLoadError error={detail.error} onRetry={() => void detail.refetch()} />
      ) : (
        <div className="flex flex-1 items-center justify-center p-6 text-muted-foreground text-sm">
          {t("common.loading")}
        </div>
      )}
    </main>
  );
}
