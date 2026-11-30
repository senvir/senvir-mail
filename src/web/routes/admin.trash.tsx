import { createFileRoute } from "@tanstack/react-router";
import { Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { MailView } from "@/components/mail/mail-view";
import { EmptyState } from "@/components/page";
import { Button } from "@/components/ui/button";
import { mailSearch, validateMailSearch } from "@/lib/mail-search";
import { type MailScope, useEmptyTrash, useMailList } from "@/lib/queries";

export const Route = createFileRoute("/admin/trash")({
  validateSearch: validateMailSearch,
  component: TrashPage,
});

const TRASH: MailScope = { kind: "trash" };

/** 回收站：删掉的邮件先到这里，可以恢复，也可以彻底删除；右上角能一次清空。 */
function TrashPage() {
  const { t } = useTranslation();
  const { mail } = Route.useSearch();
  const navigate = Route.useNavigate();
  const emptyTrash = useEmptyTrash();
  const [confirming, setConfirming] = useState(false);
  // 和下面列表用的是同一份数据（同一个缓存），这里只为了知道回收站里有没有东西
  const list = useMailList(TRASH, "all", "");
  const hasMail = (list.data?.pages[0]?.items.length ?? 0) > 0;

  return (
    <>
      <MailView
        scope={TRASH}
        selectedId={mail ?? null}
        onSelect={(id, { replace }) => void navigate({ search: mailSearch(id), replace })}
        title={<h1 className="min-w-0 truncate font-medium text-base">{t("trash.title")}</h1>}
        actions={
          hasMail ? (
            <Button type="button" variant="ghost" size="sm" onClick={() => setConfirming(true)}>
              {t("inbox.emptyTrash")}
            </Button>
          ) : null
        }
        empty={<EmptyState icon={Trash2} title={t("trash.emptyTitle")} body={t("trash.emptyBody")} />}
      />
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t("trash.emptyConfirmTitle")}
        body={t("trash.emptyConfirmBody")}
        confirmLabel={t("inbox.emptyTrash")}
        pending={emptyTrash.isPending}
        onConfirm={() =>
          emptyTrash.mutate(undefined, {
            onSettled: () => {
              setConfirming(false);
              void navigate({ search: mailSearch(null), replace: true });
            },
          })
        }
      />
    </>
  );
}
