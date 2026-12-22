import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { OpenApiSettings } from "@/components/api-keys";
import { CloudflareKeySettings } from "@/components/cf-key";
import { DomainSettings } from "@/components/domain-settings";
import { useExternalAlert } from "@/components/external-alert";
import { ExternalSettings } from "@/components/external-settings";
import { ErrorText, FieldLabel, linkClass, SwitchRow } from "@/components/form";
import { ForwardTargetSettings } from "@/components/forward-settings";
import { NewMailboxSettings } from "@/components/new-mailbox-settings";
import { PageHeader } from "@/components/page";
import { LanguageSelect, ThemeSelect } from "@/components/prefs";
import { SearchBlock } from "@/components/search-settings";
import { SettingsBlock } from "@/components/settings-parts";
import {
  SettingsSaveButton,
  SettingsSaveProvider,
  UnsavedChangesGuard,
  useSettingsSave,
  useSettingsSaveRoot,
} from "@/components/settings-save";
import { AlertBadge, useStorageAlert } from "@/components/storage-alert";
import { StorageSettings } from "@/components/storage-settings";
import { TimeSelect } from "@/components/time-select";
import { SecuritySettings } from "@/components/totp";
import { NewVersionChip, UpdateBlock, useHasNewVersion } from "@/components/update";
import { fallbackErrorKey } from "@/lib/api";
import { useHealth, useServerSettings, useUpdateSettings } from "@/lib/queries";
import { SETTINGS_TABS, type SettingsTab, toSettingsTab } from "@/lib/settings-tabs";
import { SNOOZE_TIMES } from "../../shared/rules";

export const Route = createFileRoute("/admin/settings/$tab")({
  // 网址里写了不认识的页签（手打错、以后删掉的页签）就回到设置首页，由它去第一个
  beforeLoad: ({ params }) => {
    if (!toSettingsTab(params.tab)) throw redirect({ to: "/admin/settings", replace: true });
  },
  component: SettingsPage,
});

/**
 * 设置：左边一列页签（和内容并排、合起来居中），右边只显示选中那个页签的内容（屏幕窄时页签横着排在内容上面，一行排不下就换行）。
 * 每个页签是一个网址；换页签只是同一页换了参数，页面不重新加载。
 * 域名与转发、存储与清理、账号与安全、开放 API 都存在服务器上，跟着账号走；
 * 通用里的语言和外观只存在这台设备的浏览器里，最下面是服务状态。
 * 改动先暂存，点标题栏右边的"保存"一起生效（弹窗里的操作、语言和外观除外，当场生效）。
 */
function SettingsPage() {
  const { t } = useTranslation();
  const tab = toSettingsTab(Route.useParams().tab) ?? SETTINGS_TABS[0];
  const storageAlert = useStorageAlert();
  const externalAlert = useExternalAlert();
  const newVersion = useHasNewVersion();
  const { registry, dirty, status } = useSettingsSaveRoot();

  // 每个页签里放什么。页签名在语言文件里（settings.tabs.<页签名>）；加页签时这里和 SETTINGS_TABS 各添一处，类型会提醒
  const content: Record<SettingsTab, ReactNode> = {
    domains: (
      <>
        <DomainSettings />
        <NewMailboxSettings />
        <ForwardTargetSettings />
        <CloudflareKeySettings />
      </>
    ),
    external: <ExternalSettings />,
    storage: <StorageSettings />,
    account: <SecuritySettings />,
    api: <OpenApiSettings />,
    general: <GeneralSettings />,
  };

  // 换页签时内容区回到顶上。页签和内容在同一个滚动区里，不能靠换 key 重建（那样键盘焦点会从页签上丢掉）
  const scroller = useRef<HTMLDivElement>(null);
  const tabs = useRef<HTMLElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 就是要在换页签的时候才滚
  useLayoutEffect(() => {
    scroller.current?.scrollTo(0, 0);
  }, [tab]);
  // 窄屏页签换行后高度不固定，滚动留白跟着页签条走，避免盖住锚点和键盘焦点
  useLayoutEffect(() => {
    const el = scroller.current;
    const bar = tabs.current;
    const parent = bar?.parentElement;
    if (!el || !bar || !parent) return;
    const apply = () => {
      const beside = getComputedStyle(parent).flexDirection === "row";
      el.style.scrollPaddingTop = beside ? "0px" : `${bar.offsetHeight}px`;
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(bar);
    return () => observer.disconnect();
  }, []);

  return (
    <SettingsSaveProvider registry={registry}>
      <div className="flex min-h-0 flex-1 flex-col">
        <PageHeader
          title={t("settings.title")}
          actions={<SettingsSaveButton registry={registry} dirty={dirty} status={status} />}
        />
        {/* 窄屏时页签条吸在顶上。滚动留白由上面的 effect 按页签条实际高度设置。
            滚动条的位置一直留着：有的页签长、有的短，不留的话换页签时整页会左右跳一下 */}
        <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable] lg:px-6">
          {/* 宽屏时页签和内容并排、合起来居中，页签和内容顶端对齐，往下滚时停在顶上 */}
          <div className="mx-auto flex w-full flex-col lg:max-w-[60.5rem] lg:flex-row lg:gap-6">
            <nav
              ref={tabs}
              aria-label={t("settings.jump")}
              // 窄屏横着贴在顶上，一行排不下就换行，几个页签都看得到。宽屏改成左边一列
              className="sticky top-0 z-10 flex shrink-0 flex-wrap gap-1 border-b bg-background px-2 py-1.5 md:px-4 lg:w-44 lg:flex-col lg:flex-nowrap lg:gap-0.5 lg:self-start lg:border-b-0 lg:bg-transparent lg:px-0 lg:py-6"
            >
              {SETTINGS_TABS.map((id) => (
                <Link
                  key={id}
                  to="/admin/settings/$tab"
                  params={{ tab: id }}
                  className="flex h-8 shrink-0 items-center gap-2 rounded-md px-2.5 text-foreground-2 text-sm outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[status=active]:bg-accent data-[status=active]:font-medium data-[status=active]:text-foreground"
                >
                  <span className="min-w-0 flex-1 truncate">{t(`settings.tabs.${id}`)}</span>
                  {id === "external" && externalAlert ? <AlertBadge alert={externalAlert} /> : null}
                  {id === "storage" && storageAlert ? <AlertBadge alert={storageAlert} /> : null}
                  {id === "general" && newVersion ? <NewVersionChip /> : null}
                </Link>
              ))}
            </nav>
            {/* 保存的那一会儿不让改：存完各块会清掉暂存，期间新改的会被一起清掉 */}
            <div
              inert={status === "saving"}
              className="mx-auto w-full min-w-0 max-w-3xl px-4 py-6 md:px-6 lg:mx-0 lg:flex-1 lg:px-0"
            >
              {content[tab]}
            </div>
          </div>
        </div>
      </div>
      <UnsavedChangesGuard dirty={dirty} />
    </SettingsSaveProvider>
  );
}

/** 上游项目的仓库（构建时读进来的 __UPSTREAM_REPO__）。不链到用户自己的：一键部署建的是一份独立的仓库，那里没有 Issues，文档也不会跟着更新 */
const UPSTREAM = `https://github.com/${__UPSTREAM_REPO__}`;

/** 通用：语言和外观（只存在这台设备上，选了就生效）、读信时要不要屏蔽远程图片、稍后提醒的两个时间、更新、版本号和帮助链接、服务状态 */
function GeneralSettings() {
  const { t, i18n } = useTranslation();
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
        <div className="grid gap-5">
          <div className="grid content-start gap-1.5">
            <FieldLabel tip={t("settings.languageHint")} className="font-medium text-sm">
              {t("prefs.language")}
            </FieldLabel>
            <LanguageSelect label={t("prefs.language")} className="h-9 text-sm sm:max-w-sm" />
          </div>
          <div className="grid content-start gap-1.5">
            <FieldLabel tip={t("settings.appearanceHint")} className="font-medium text-sm">
              {t("prefs.appearance")}
            </FieldLabel>
            <ThemeSelect label={t("prefs.appearance")} className="h-9 text-sm sm:max-w-sm" />
          </div>
        </div>
      </SettingsBlock>

      <SettingsBlock id="reading" title={t("settings.reading")}>
        <ReadingSettings />
      </SettingsBlock>

      <SettingsBlock id="snooze" title={t("settings.snooze.title")}>
        <SnoozeSettings />
      </SettingsBlock>

      <SearchBlock />

      <UpdateBlock />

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

/** 阅读：要不要屏蔽远程图片。拨开关只是暂存，点右上角"保存"才生效 */
function ReadingSettings() {
  const { t } = useTranslation();
  const settings = useServerSettings();
  const update = useUpdateSettings();
  const saved = settings.data?.blockRemoteImages;
  const [draft, setDraft] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);

  useSettingsSave(draft !== null && draft !== saved, async () => {
    try {
      await update.mutateAsync({ blockRemoteImages: draft ?? undefined });
    } catch (cause) {
      setError(t(fallbackErrorKey(cause)));
      return false;
    }
    setError(null);
    setDraft(null);
    return true;
  });

  return (
    <div className="grid gap-3">
      <SwitchRow
        label={t("settings.blockImages")}
        hint={t("settings.blockImagesHint")}
        checked={draft ?? saved ?? true}
        disabled={saved === undefined}
        onCheckedChange={setDraft}
      />
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

/** 稍后提醒：现成选项里"早上"和"晚些时候"是几点。选时间只是暂存，点右上角"保存"才生效 */
function SnoozeSettings() {
  const { t } = useTranslation();
  const settings = useServerSettings();
  const update = useUpdateSettings();
  const saved = settings.data?.snooze;
  const [draft, setDraft] = useState<{ morning?: number; evening?: number }>({});
  const [error, setError] = useState<string | null>(null);
  const dirty = (["morning", "evening"] as const).some(
    (key) => draft[key] !== undefined && draft[key] !== saved?.[key],
  );

  useSettingsSave(dirty, async () => {
    try {
      await update.mutateAsync({ snooze: draft });
    } catch (cause) {
      setError(t(fallbackErrorKey(cause)));
      return false;
    }
    setError(null);
    setDraft({});
    return true;
  });

  return (
    <div className="grid gap-5">
      {(["morning", "evening"] as const).map((key) => (
        <fieldset
          key={key}
          aria-label={t(`settings.snooze.${key}`)}
          className="grid min-w-0 content-start gap-1.5 sm:max-w-sm"
        >
          <FieldLabel tip={t(`settings.snooze.${key}Hint`)} className="font-medium text-sm">
            {t(`settings.snooze.${key}`)}
          </FieldLabel>
          <TimeSelect
            value={draft[key] ?? saved?.[key] ?? SNOOZE_TIMES.fallback[key]}
            onChange={(minutes) => setDraft((current) => ({ ...current, [key]: minutes }))}
          />
        </fieldset>
      ))}
      <ErrorText>{error}</ErrorText>
    </div>
  );
}
