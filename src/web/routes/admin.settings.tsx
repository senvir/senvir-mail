import { createFileRoute, Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { AnonSettingsSection } from "@/components/anon-settings";
import { CloudflareKeySettings } from "@/components/cf-key";
import { DomainSettings } from "@/components/domain-settings";
import { ForwardTargetSettings } from "@/components/forward-settings";
import { PageHeader } from "@/components/page";
import { LanguageSelect, ThemeSelect } from "@/components/prefs";
import { SecuritySettings } from "@/components/totp";
import { Switch } from "@/components/ui/switch";
import { useHealth, useServerSettings, useUpdateSettings } from "@/lib/queries";

export const Route = createFileRoute("/admin/settings")({
  component: SettingsPage,
});

/** 设置页的各个分区，按页面上的顺序。id 同时是网址里 # 后面的那一段（别处会带着它跳过来） */
const SECTIONS = [
  { id: "domains", title: "settings.domains" },
  { id: "forward", title: "forward.title" },
  { id: "cloudflare", title: "cfkey.title" },
  { id: "anon", title: "settings.anonPage" },
  { id: "reading", title: "settings.reading" },
  { id: "account", title: "security.title" },
  { id: "interface", title: "settings.ui" },
  { id: "service", title: "settings.service" },
] as const;

type SectionId = (typeof SECTIONS)[number]["id"];

function Section({ id, hint, children }: { id: SectionId; hint?: string; children: ReactNode }) {
  const { t } = useTranslation();
  const title = SECTIONS.find((section) => section.id === id)?.title ?? "settings.title";
  return (
    <section id={id} className="scroll-mt-16 [&+&]:mt-10">
      <h2 className="border-b pb-2 font-medium text-base">{t(title)}</h2>
      {hint ? <p className="mt-3 text-muted-foreground text-sm">{hint}</p> : null}
      {children}
    </section>
  );
}

/**
 * 设置：一长页加顶部的跳转条。域名、转发、密钥、匿名页、阅读、账号跟着账号走（存在服务器上）；
 * 界面只存在这台设备的浏览器里；最下面是服务状态。
 */
function SettingsPage() {
  const { t } = useTranslation();
  const settings = useServerSettings();
  const updateSettings = useUpdateSettings();
  const health = useHealth();

  const schema = health.data?.migrations.join(", ") || t("settings.serviceNone");

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <PageHeader title={t("settings.title")} description={t("settings.description")} />
      <nav
        aria-label={t("settings.jump")}
        className="sticky top-0 z-10 flex shrink-0 gap-1 overflow-x-auto border-b bg-background px-2 py-1.5 md:px-4"
      >
        {SECTIONS.map((section) => (
          <Link
            key={section.id}
            to="/admin/settings"
            hash={section.id}
            className="shrink-0 rounded-md px-2 py-1 text-foreground-2 text-sm outline-none hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {t(section.title)}
          </Link>
        ))}
      </nav>
      <div className="mx-auto w-full max-w-2xl px-4 py-6 md:px-6">
        <Section id="domains" hint={t("settings.domainsHint")}>
          <DomainSettings />
        </Section>

        <Section id="forward" hint={t("forward.hint")}>
          <ForwardTargetSettings />
        </Section>

        <Section id="cloudflare">
          <CloudflareKeySettings />
        </Section>

        <Section id="anon" hint={t("settings.anonPageHint")}>
          <AnonSettingsSection />
        </Section>

        <Section id="reading">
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

        <Section id="account">
          <SecuritySettings />
        </Section>

        <Section id="interface">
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

        <Section id="service">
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
