import { createFileRoute } from "@tanstack/react-router";
import { Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { EmptyPage } from "@/components/page";

export const Route = createFileRoute("/admin/trash")({
  component: TrashPage,
});

function TrashPage() {
  const { t } = useTranslation();
  return (
    <EmptyPage
      icon={Trash2}
      title={t("trash.title")}
      description={t("trash.description")}
      emptyTitle={t("trash.emptyTitle")}
      emptyBody={t("trash.emptyBody")}
    />
  );
}
