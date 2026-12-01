import { createFileRoute } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { AnonSettingsSection } from "@/components/anon-settings";
import { DomainSettings } from "@/components/domain-settings";
import { PageHeader } from "@/components/page";
import { LanguageSelect, ThemeSelect } from "@/components/prefs";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useHealth, useLogout, useServerSettings, useUpdateSettings } from "@/lib/queries";

export const Route = createFileRoute("/admin/settings")({
  component: SettingsPage,
});

function Section({ id, title, hint, children }: { id: string; title: string; hint?: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-4 [&+&]:mt-10">
      <h2 className="border-b pb-2 font-medium text-base">{title}</h2>
      {hint ? <p className="mt-3 text-muted-foreground text-sm">{hint}</p> : null}
      {children}
    </section>
  );
}

/** 设置：域名、阅读、账号跟着账号走（存在服务器上）；界面只存在这台设备的浏览器里；最下面是服务状态。 */
function SettingsPage() {
  const { t } = useTranslation();
  const settings = useServerSettings();
  const updateSettings = useUpdateSettings();
  const logout = useLogout();
  const health = useHealth();

  const schema = health.data?.migrations.join(", ") || t("settings.serviceNone");

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <PageHeader title={t("settings.title")} description={t("settings.description")} />
      <div className="mx-auto w-full max-w-2xl px-4 py-6 md:px-6">
        <Section id="domains" title={t("settings.domains")} hint={t("settings.domainsHint")}>
          <DomainSettings />
        </Section>

        <Section id="anon" title={t("settings.anonPage")} hint={t("settings.anonPageHint")}>
          <AnonSettingsSection />
        </Section>

        <Section id="reading" title={t("settings.reading")}>
          <div className="mt-4 flex items-start gap-4">
            <div className="min-w-0 flex-1">
              <p className="font-medium text-sm">{t("settings.blockImages")}</p>
              <p className="mt-1 text-muted-foreground text-xs">{t("settings.blockImagesHint")}</p>
            </div>
            <Switch
              label={t("settings.blockImages")}
              checked={settings.data?.blockRemoteImages ?? true}
              disabled={!settings.data}
              onCheckedChange={(blockRemoteImages) => updateSettings.mutate({ blockRemoteImages })}
              className="mt-0.5"
            />
          </div>
        </Section>

        <Section id="account" title={t("settings.account")} hint={t("settings.accountHint")}>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={logout.isPending}
            onClick={() => logout.mutate()}
            className="mt-3"
          >
            {t("auth.logout")}
          </Button>
        </Section>

        <Section id="interface" title={t("settings.ui")}>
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
        </Section>

        <Section id="service" title={t("settings.service")}>
          <p className="meta-text mt-3 break-all text-muted-foreground text-xs">
            {health.isPending
              ? t("settings.servicePending")
              : health.isError
                ? t("settings.serviceError", { message: health.error.message })
                : t("settings.serviceOk", { schema })}
          </p>
        </Section>
      </div>
    </div>
  );
}
