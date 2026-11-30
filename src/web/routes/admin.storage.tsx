import { createFileRoute } from "@tanstack/react-router";
import { HardDrive } from "lucide-react";
import { useTranslation } from "react-i18next";

import { EmptyPage } from "@/components/page";

export const Route = createFileRoute("/admin/storage")({
  component: StoragePage,
});

function StoragePage() {
  const { t } = useTranslation();
  return (
    <EmptyPage
      icon={HardDrive}
      title={t("storage.title")}
      description={t("storage.description")}
      emptyTitle={t("storage.emptyTitle")}
      emptyBody={t("storage.emptyBody")}
    />
  );
}
