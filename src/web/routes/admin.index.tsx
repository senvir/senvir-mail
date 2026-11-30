import { createFileRoute } from "@tanstack/react-router";
import { Code, Download, Inbox, Mail, Search, Star, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { IconAction } from "@/components/icon-action";
import { EmptyState } from "@/components/page";
import { Input } from "@/components/ui/input";

export const Route = createFileRoute("/admin/")({
  component: InboxPage,
});

/**
 * 全部邮箱：三栏结构（侧边栏 + 列表 + 阅读区）。
 * 列表和阅读区各有自己的头部，一样高，底边连成一条线；邮件操作是阅读区头部的一排图标。
 * 第三步接好收信前，列表和阅读区都是空状态，图标排也都点不了。
 */
function InboxPage() {
  const { t } = useTranslation();
  const needMail = t("inbox.selectFirst");
  return (
    <div className="flex min-h-0 flex-1">
      <section className="flex min-w-0 flex-1 flex-col border-r md:w-96 md:max-w-96 md:shrink-0">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
          <h1 className="min-w-0 truncate font-medium text-base">{t("inbox.title")}</h1>
        </header>
        <div className="flex h-12 shrink-0 items-center border-b px-4">
          <div className="relative w-full">
            <Search className="pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              disabled
              placeholder={t("inbox.searchPlaceholder")}
              aria-label={t("inbox.searchPlaceholder")}
              title={t("inbox.searchDisabled")}
              className="h-8 bg-card pl-8 text-[13px] shadow-none md:text-[13px]"
            />
          </div>
        </div>
        <div className="flex flex-1 items-center justify-center overflow-y-auto p-6">
          <EmptyState icon={Inbox} title={t("inbox.emptyTitle")} body={t("inbox.emptyBody")} />
        </div>
      </section>
      <section className="hidden min-w-0 flex-1 flex-col md:flex">
        <div
          role="toolbar"
          aria-label={t("inbox.toolbar")}
          className="flex h-14 shrink-0 items-center gap-1 border-b px-4"
        >
          <IconAction icon={Star} label={t("inbox.star")} hint={needMail} disabled />
          <IconAction icon={Mail} label={t("inbox.markUnread")} hint={needMail} disabled />
          <IconAction icon={Trash2} label={t("inbox.delete")} hint={needMail} disabled />
          <span className="flex-1" />
          <IconAction icon={Code} label={t("inbox.viewRaw")} hint={needMail} disabled />
          <IconAction icon={Download} label={t("inbox.downloadEml")} hint={needMail} disabled />
        </div>
        <div className="flex flex-1 items-center justify-center p-6 text-muted-foreground text-sm">
          {t("inbox.panePlaceholder")}
        </div>
      </section>
    </div>
  );
}
