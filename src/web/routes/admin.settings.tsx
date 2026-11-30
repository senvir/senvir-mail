import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { PageHeader } from "@/components/page";
import { LanguageSelect, ThemeSelect } from "@/components/prefs";
import { api } from "@/lib/api";

export const Route = createFileRoute("/admin/settings")({
  component: SettingsPage,
});

/** 设置：现在只有真能用的"界面"分区，最下面是服务状态（部署后用来看接口和数据库通没通）。 */
function SettingsPage() {
  const { t } = useTranslation();
  const health = useQuery({
    queryKey: ["health"],
    queryFn: async () => {
      const res = await api.health.$get();
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
  });

  const schema = health.data?.migrations.join(", ") || t("settings.serviceNone");

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <PageHeader title={t("settings.title")} description={t("settings.description")} />
      <div className="mx-auto w-full max-w-2xl px-4 py-6 md:px-6">
        <section>
          <h2 className="border-b pb-2 font-medium text-base">{t("settings.ui")}</h2>
          <div className="mt-4 grid gap-5 sm:grid-cols-2">
            <div className="grid content-start gap-1.5">
              <span className="font-medium text-sm">{t("prefs.language")}</span>
              <LanguageSelect label={t("prefs.language")} className="h-9 text-sm" />
              <p className="text-muted-foreground text-xs">{t("settings.languageHint")}</p>
            </div>
            <div className="grid content-start gap-1.5">
              <span className="font-medium text-sm">{t("prefs.appearance")}</span>
              <ThemeSelect label={t("prefs.appearance")} className="h-9 text-sm" />
              <p className="text-muted-foreground text-xs">{t("settings.appearanceHint")}</p>
            </div>
          </div>
        </section>

        <section className="mt-10">
          <h2 className="border-b pb-2 font-medium text-base">{t("settings.service")}</h2>
          <p className="meta-text mt-3 break-all text-muted-foreground text-xs">
            {health.isPending
              ? t("settings.servicePending")
              : health.isError
                ? t("settings.serviceError", { message: health.error.message })
                : t("settings.serviceOk", { schema })}
          </p>
        </section>
      </div>
    </div>
  );
}
