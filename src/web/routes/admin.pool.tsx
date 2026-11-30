import { createFileRoute } from "@tanstack/react-router";
import { Ghost } from "lucide-react";
import { useTranslation } from "react-i18next";

import { EmptyPage } from "@/components/page";

export const Route = createFileRoute("/admin/pool")({
  component: PoolPage,
});

function PoolPage() {
  const { t } = useTranslation();
  return (
    <EmptyPage
      icon={Ghost}
      title={t("pool.title")}
      description={t("pool.description")}
      emptyTitle={t("pool.emptyTitle")}
      emptyBody={t("pool.emptyBody")}
    />
  );
}
