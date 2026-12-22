import { MailPlus, Plus, Upload } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { ExternalAccounts } from "@/components/external-accounts";
import { ConnectDialog, outlookDocs } from "@/components/external-dialogs";
import { ImportDialog } from "@/components/external-import-dialog";
import { Disclosure, ErrorText, linkClass, SwitchRow } from "@/components/form";
import { EmptyState, LoadFailed } from "@/components/page";
import { Loading } from "@/components/page-pending";
import { NumberSetting, SettingsBlock } from "@/components/settings-parts";
import { useSettingsSave } from "@/components/settings-save";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fallbackErrorKey } from "@/lib/api";
import { formatListTime } from "@/lib/format";
import {
  type ExternalAccount,
  type ExternalReceiving,
  useCategories,
  useExternalAccounts,
  useExternalReceiving,
  useServerSettings,
  useUpdateSettings,
} from "@/lib/queries";
import { cn } from "@/lib/utils";
import { EXTERNAL_CLIENT_ID_PATTERN, EXTERNAL_INTERVAL } from "../../shared/rules";

/**
 * 设置页的「外部邮箱」：上面是收信方式（推送、检查间隔、高级里的自己的应用编号），下面是已接入的 Outlook 号列表
 * （概况和筛选、搜索、勾选后的批量操作、每行的操作见 external-accounts.tsx 和 external-row.tsx），
 * 右上角能添加一个号，或者整批粘贴导入。
 */
export function ExternalSettings() {
  const { t } = useTranslation();
  const accounts = useExternalAccounts();
  const categories = useCategories().data ?? [];
  // 接入弹窗：target 是要重新授权的号。关的时候只关 open，target 留着，免得关的那一下标题闪一下
  const [connect, setConnect] = useState<{ open: boolean; target?: ExternalAccount }>({ open: false });
  const [importing, setImporting] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const list = accounts.data ?? [];

  const openAdvanced = () => {
    setConnect((current) => ({ ...current, open: false }));
    setAdvancedOpen(true);
    // 弹窗收起、「高级」展开之后再滚过去
    window.setTimeout(
      () => document.getElementById(ADVANCED_ID)?.scrollIntoView({ block: "center", behavior: "smooth" }),
      150,
    );
  };

  return (
    <>
      <ReceivingBlock advancedOpen={advancedOpen} onAdvancedToggle={setAdvancedOpen} />
      <SettingsBlock
        title={t("external.title")}
        action={
          <>
            <Button type="button" size="sm" variant="outline" onClick={() => setImporting(true)}>
              <Upload />
              {t("external.importOpen")}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setConnect({ open: true })}>
              <Plus />
              {t("external.add")}
            </Button>
          </>
        }
      >
        {accounts.isPending ? (
          <Loading />
        ) : accounts.isError ? (
          <LoadFailed text={t(fallbackErrorKey(accounts.error))} onRetry={() => void accounts.refetch()} />
        ) : list.length === 0 ? (
          <div className="py-6">
            <EmptyState icon={MailPlus} title={t("external.emptyTitle")} body={t("external.emptyBody")}>
              <Button type="button" size="sm" onClick={() => setConnect({ open: true })}>
                <Plus />
                {t("external.emptyAction")}
              </Button>
            </EmptyState>
          </div>
        ) : (
          <ExternalAccounts
            accounts={list}
            categories={categories}
            onReauth={(account) => setConnect({ open: true, target: account })}
          />
        )}
      </SettingsBlock>
      <ConnectDialog
        open={connect.open}
        target={connect.target}
        onClose={() => setConnect((current) => ({ ...current, open: false }))}
        onOpenAdvanced={openAdvanced}
      />
      <ImportDialog open={importing} onClose={() => setImporting(false)} />
    </>
  );
}

const PUSH_REASON_KEYS = {
  local: "external.receiving.reason.local",
  not_https: "external.receiving.reason.not_https",
  access: "external.receiving.reason.access",
  unreachable: "external.receiving.reason.unreachable",
  failed: "external.receiving.reason.failed",
} as const;

/** 推送状态：一个小圆点加一两句话。收不到推送时写明原因，并说新信最晚要等多久 */
function PushStatus({
  push,
  minutes,
  hasAccounts,
}: {
  push: ExternalReceiving["push"] | undefined;
  minutes: number | undefined;
  /** 有没有接入过号（不管状态）：没有会检查的号时，要分清是一个号都没接，还是号都停了 */
  hasAccounts: boolean;
}) {
  const { t } = useTranslation();
  if (!push) return <p className="text-muted-foreground text-sm">…</p>;
  if (push.state === "none") {
    return (
      <p className="text-muted-foreground text-sm">
        {t(hasAccounts ? "external.receiving.pushIdle" : "external.receiving.pushNone")}
      </p>
    );
  }
  if (push.state === "pending") {
    return <p className="text-muted-foreground text-sm">{t("external.receiving.pushPending")}</p>;
  }
  const ok = push.state === "ok";
  const partial = !ok && push.ok > 0;
  return (
    <p className="flex items-start gap-2 text-sm">
      <span aria-hidden="true" className={cn("mt-1.5 size-2.5 shrink-0 rounded-full", ok ? "bg-live" : "bg-unsaved")} />
      <span>
        <b>
          {ok
            ? t("external.receiving.pushOk")
            : partial
              ? t("external.receiving.pushPartial", { failed: push.failed })
              : t("external.receiving.pushFallback")}
        </b>
        <br />
        <span className="text-muted-foreground">
          {ok
            ? t("external.receiving.pushOkBody")
            : `${minutes ? `${t("external.receiving.pushFallbackNote", { minutes })} ` : ""}${t(PUSH_REASON_KEYS[push.reason ?? "failed"])}`}
        </span>
      </span>
    </p>
  );
}

/** 设置页上面那块"收信方式"：推送是否正常、兜底检查的间隔、上一轮检查的结果 */
function ReceivingBlock({
  advancedOpen,
  onAdvancedToggle,
}: {
  advancedOpen: boolean;
  onAdvancedToggle: (open: boolean) => void;
}) {
  const { t, i18n } = useTranslation();
  const receiving = useExternalReceiving();
  const hasAccounts = (useExternalAccounts().data?.length ?? 0) > 0;
  const settings = useServerSettings();
  const update = useUpdateSettings();
  const lastRun = receiving.data?.lastRun;
  return (
    <SettingsBlock title={t("external.receiving.title")} hint={t("external.receiving.hint")}>
      <div className="grid gap-5">
        <div className="grid gap-1.5">
          <span className="font-medium text-sm">{t("external.receiving.push")}</span>
          <PushStatus
            push={receiving.data?.push}
            minutes={settings.data?.external.interval}
            hasAccounts={hasAccounts}
          />
        </div>
        <NumberSetting
          label={t("external.receiving.interval")}
          hint={t("external.receiving.intervalHint")}
          unit={t("external.receiving.intervalUnit")}
          value={settings.data?.external.interval}
          range={EXTERNAL_INTERVAL}
          onSave={(interval) => update.mutateAsync({ external: { interval } })}
        />
        <div className="grid gap-1.5">
          <span className="font-medium text-sm">{t("external.receiving.lastRun")}</span>
          <p className="text-sm">
            {lastRun
              ? t("external.receiving.lastRunBody", {
                  time: formatListTime(lastRun.at, i18n.language, t("time.yesterday")),
                  minutes: lastRun.minutes,
                  accounts: lastRun.accounts,
                  added: lastRun.added,
                  failed: lastRun.failed,
                })
              : t("external.receiving.lastRunNone")}
          </p>
        </div>
        <div id={ADVANCED_ID}>
          <Disclosure title={t("external.advanced")} open={advancedOpen} onToggle={onAdvancedToggle}>
            <ClientIdSetting />
          </Disclosure>
        </div>
      </div>
    </SettingsBlock>
  );
}

/** 「高级」里的应用编号输入框的网页 id：接入弹窗说编号有问题时，带用户滚到这里 */
const ADVANCED_ID = "external-advanced";

/**
 * 用自己的微软应用编号：默认借用 Thunderbird 的，不用去微软注册；万一哪天它用不了，部署者填自己的编号自救。
 * 和别的设置一样先暂存，由设置页右上角的"保存"一起存；保存时检查格式。只用在之后的接入和重新授权上
 */
function ClientIdSetting() {
  const { t, i18n } = useTranslation();
  const settings = useServerSettings();
  const update = useUpdateSettings();
  const inputId = useId();
  const saved = settings.data?.external.clientId ?? "";
  // 没在改的时候跟着存着的值走；开关关着时输入框里的字也留着，再打开还在
  const [draft, setDraft] = useState<{ own: boolean; id: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const own = draft?.own ?? saved !== "";
  const id = draft?.id ?? saved;
  const next = own ? id.trim().toLowerCase() : "";
  const dirty = draft !== null && next !== saved;

  const saveAll = useSettingsSave(dirty, async () => {
    if (own && !EXTERNAL_CLIENT_ID_PATTERN.test(next)) {
      setError(t("external.clientIdFormat"));
      return false;
    }
    try {
      await update.mutateAsync({ external: { clientId: next } });
    } catch (cause) {
      setError(t(fallbackErrorKey(cause)));
      return false;
    }
    setError(null);
    setDraft(null);
    return true;
  });

  return (
    <form
      noValidate
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void saveAll?.();
      }}
    >
      <SwitchRow
        label={t("external.own")}
        hint={t("external.ownHint")}
        checked={own}
        disabled={settings.data === undefined}
        onCheckedChange={(checked) => {
          setError(null);
          setDraft({ own: checked, id });
        }}
      />
      <a
        href={outlookDocs(i18n.language, "ownApp")}
        target="_blank"
        rel="noreferrer"
        className={cn(linkClass, "w-fit text-xs")}
      >
        {t("external.ownDocs")}
      </a>
      {own ? (
        <div className="grid gap-1.5">
          <label htmlFor={inputId} className="font-medium text-sm">
            {t("external.clientId")}
          </label>
          <Input
            id={inputId}
            value={id}
            spellCheck={false}
            autoComplete="off"
            placeholder="00000000-0000-0000-0000-000000000000"
            aria-invalid={error ? true : undefined}
            onChange={(event) => {
              setError(null);
              setDraft({ own, id: event.target.value });
            }}
            className="meta-text bg-card sm:max-w-sm"
          />
          <ErrorText>{error}</ErrorText>
          <p className="text-muted-foreground text-xs">{t("external.ownNote")}</p>
        </div>
      ) : null}
    </form>
  );
}
