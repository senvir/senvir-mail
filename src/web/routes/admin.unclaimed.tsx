import { createFileRoute } from "@tanstack/react-router";
import { UserRoundX } from "lucide-react";
import { useTranslation } from "react-i18next";

import { EmptyPage } from "@/components/page";

export const Route = createFileRoute("/admin/unclaimed")({
  component: UnclaimedPage,
});

function UnclaimedPage() {
  const { t } = useTranslation();
  return (
    <EmptyPage
      icon={UserRoundX}
      title={t("unclaimed.title")}
      description={t("unclaimed.description")}
      emptyTitle={t("unclaimed.emptyTitle")}
      emptyBody={t("unclaimed.emptyBody")}
    />
  );
}
