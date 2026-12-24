import { Link, Navigate } from "@tanstack/react-router";
import { Globe, Inbox, MailPlus } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { ListHeading } from "@/components/list-heading";
import { MailView } from "@/components/mail/mail-view";
import { NewMailboxDialog } from "@/components/mailbox-dialogs";
import { EmptyState, LoadFailed } from "@/components/page";
import { Loading } from "@/components/page-pending";
import { Button } from "@/components/ui/button";
import { CategoryPicker, NewMailboxButton } from "@/components/view-pickers";
import { fallbackErrorKey } from "@/lib/api";
import { categoryLabel } from "@/lib/categories";
import { type MailScope, useCategories, useDomains } from "@/lib/queries";
import { settingsLink } from "@/lib/settings-tabs";
import { DemoInboxActions } from "../../../demo/ui/inbox-actions";

/** 一个分类的邮件列表：头部下拉列出这个分类的邮箱，+ 在当前分类里新建邮箱；还没有邮件时按缺什么指路 */
export function CategoryPage({
  categoryId,
  mailId,
  onSelect,
}: {
  categoryId: number;
  mailId: number | null;
  onSelect: (id: number | null, options: { replace: boolean }) => void;
}) {
  const { t } = useTranslation();
  const categories = useCategories();
  const domains = useDomains();
  const [creating, setCreating] = useState(false);
  const scope: MailScope = { kind: "category", id: categoryId };
  const category = categories.data?.find((item) => item.id === categoryId);

  if (categories.isPending) return <Loading />;
  if (categories.isError) {
    return <LoadFailed text={t(fallbackErrorKey(categories.error))} onRetry={() => void categories.refetch()} />;
  }
  if (!category) return <Navigate to="/admin" replace />;

  const name = categoryLabel(category, t("nav.inbox"));
  const empty =
    (domains.data?.length ?? 0) === 0 ? (
      <EmptyState icon={Globe} title={t("inbox.noDomainsTitle")} body={t("inbox.noDomainsBody")}>
        <Button asChild size="sm">
          <Link {...settingsLink("domains")}>{t("inbox.goSettings")}</Link>
        </Button>
      </EmptyState>
    ) : category.mailboxes === 0 ? (
      <EmptyState
        icon={MailPlus}
        title={t("inbox.noMailboxesTitle")}
        body={t("inbox.noMailboxesInCategory", { category: name })}
      >
        <Button type="button" size="sm" onClick={() => setCreating(true)}>
          {t("nav.newMailbox")}
        </Button>
      </EmptyState>
    ) : (
      <EmptyState icon={Inbox} title={t("inbox.emptyTitle")} body={t("inbox.emptyCategoryBody", { category: name })} />
    );

  return (
    <>
      <MailView
        key={category.id}
        scope={scope}
        selectedId={mailId}
        onSelect={onSelect}
        title={<ListHeading title={<CategoryPicker category={category} current={null} />} />}
        actions={__DEMO__ ? <DemoInboxActions category={category} /> : <NewMailboxButton categoryId={category.id} />}
        empty={empty}
      />
      <NewMailboxDialog open={creating} onOpenChange={setCreating} categoryId={category.id} />
    </>
  );
}
