import { createFileRoute, Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { AnonSettingsSection } from "@/components/anon-settings";
import { CloudflareKeySettings } from "@/components/cf-key";
import { DomainSettings } from "@/components/domain-settings";
import { linkClass, SwitchRow } from "@/components/form";
import { ForwardTargetSettings } from "@/components/forward-settings";
import { PageHeader } from "@/components/page";
import { LanguageSelect, ThemeSelect } from "@/components/prefs";
import { SettingsBlock } from "@/components/settings-parts";
import { AlertBadge, useStorageAlert } from "@/components/storage-alert";
import { StorageSettings } from "@/components/storage-settings";
import { SecuritySettings } from "@/components/totp";
import { useHealth, useServerSettings, useUpdateSettings } from "@/lib/queries";
import { SETTINGS_TABS, type SettingsTab, validateSettingsSearch } from "@/lib/settings-tabs";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/admin/settings")({
  validateSearch: validateSettingsSearch,
  component: SettingsPage,
});

/**
 * 设置：左边一列页签，右边只显示选中那个页签的内容（屏幕窄时页签横着排在内容上面，可以左右滑）。
 * 域名与转发、匿名页、存储与清理、账号与安全都存在服务器上，跟着账号走；
 * 通用里的语言和外观只存在这台设备的浏览器里，最下面是服务状态。
 */
function SettingsPage() {
  const { t } = useTranslation();
  const { tab = SETTINGS_TABS[0] } = Route.useSearch();
  const storageAlert = useStorageAlert();

  // 每个页签里放什么。页签名在语言文件里（settings.tabs.<页签名>）；加页签时这里和 SETTINGS_TABS 各添一处，类型会提醒
  const content: Record<SettingsTab, ReactNode> = {
    domains: (
      <>
        <DomainSettings />
        <ForwardTargetSettings />
        <CloudflareKeySettings />
      </>
    ),
    anon: (
      <SettingsBlock title={t("settings.anonPage")} hint={t("settings.anonPageHint")}>
        <AnonSettingsSection />
      </SettingsBlock>
    ),
    storage: <StorageSettings />,
    account: <SecuritySettings />,
    general: <GeneralSettings />,
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title={t("settings.title")} />
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <nav
          aria-label={t("settings.jump")}
          // 横着排时可以左右滑，但不画滚动条（它会压在页签下面，像一条多出来的线）
          className="flex shrink-0 gap-1 overflow-x-auto border-b px-2 py-1.5 [scrollbar-width:none] md:px-4 lg:w-48 lg:flex-col lg:gap-0.5 lg:overflow-y-auto lg:border-r lg:border-b-0 lg:px-2 lg:py-4 [&::-webkit-scrollbar]:hidden"
        >
          {SETTINGS_TABS.map((id) => (
            <Link
              key={id}
              to="/admin/settings"
              search={{ tab: id }}
              aria-current={id === tab ? "page" : undefined}
              className={cn(
                "flex h-8 shrink-0 items-center gap-2 rounded-md px-2.5 text-foreground-2 text-sm outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50",
                id === tab && "bg-accent font-medium text-foreground",
              )}
            >
              <span className="min-w-0 flex-1 truncate">{t(`settings.tabs.${id}`)}</span>
              {id === "storage" && storageAlert ? <AlertBadge alert={storageAlert} /> : null}
            </Link>
          ))}
        </nav>
        {/* key：换页签时内容区回到顶上 */}
        <div key={tab} className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-3xl px-4 py-6 md:px-6">{content[tab]}</div>
        </div>
      </div>
    </div>
  );
}

/** 上游项目的仓库。不链到用户自己的：一键部署建的是一份独立的仓库，那里没有 Issues，文档也不会跟着更新 */
const UPSTREAM = "https://github.com/senvir/senvir-mail";

/** 通用：语言和外观（只存在这台设备上）、读信时要不要屏蔽远程图片、版本号和帮助链接、服务状态 */
function GeneralSettings() {
  const { t, i18n } = useTranslation();
  const settings = useServerSettings();
  const updateSettings = useUpdateSettings();
  const health = useHealth();
  const schema = health.data?.migrations.join(", ") || t("settings.serviceNone");
  // 英文界面链到英文 README；"#…"是两份 README 里那一节的标题，改标题时要跟着改
  const en = i18n.language === "en";
  const readme = en ? `${UPSTREAM}/blob/main/README.en.md` : UPSTREAM;
  const links = [
    { label: t("settings.docs"), href: `${readme}#${en ? "docs" : "文档"}` },
    { label: t("settings.roadmap"), href: `${readme}#${en ? "roadmap" : "路线图"}` },
    { label: t("settings.feedback"), href: `${UPSTREAM}/issues` },
  ];

  return (
    <>
      <SettingsBlock title={t("settings.ui")} hint={t("settings.uiHint")}>
        <div className="grid gap-5 sm:grid-cols-2">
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
      </SettingsBlock>

      <SettingsBlock id="reading" title={t("settings.reading")}>
        <SwitchRow
          label={t("settings.blockImages")}
          hint={t("settings.blockImagesHint")}
          checked={settings.data?.blockRemoteImages ?? true}
          disabled={!settings.data}
          onCheckedChange={(blockRemoteImages) => updateSettings.mutate({ blockRemoteImages })}
        />
      </SettingsBlock>

      <SettingsBlock title={t("settings.about")}>
        <div className="grid gap-3 text-sm">
          <p>{t("settings.version", { version: __APP_VERSION__ })}</p>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            {links.map(({ label, href }) => (
              <a key={label} href={href} target="_blank" rel="noreferrer" className={linkClass}>
                {label}
              </a>
            ))}
          </div>
          <p className="meta-text break-all text-muted-foreground text-xs">
            {health.isPending
              ? t("settings.servicePending")
              : health.isError
                ? t("settings.serviceError", { message: health.error.message })
                : t("settings.serviceOk", { schema })}
          </p>
        </div>
      </SettingsBlock>
    </>
  );
}
