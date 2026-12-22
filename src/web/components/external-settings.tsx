import { Ellipsis, FolderInput, KeyRound, MailPlus, Pause, Play, Plus, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { CopyIcon } from "@/components/copy";
import { ConnectDialog, DeleteExternalDialog, MoveExternalDialog } from "@/components/external-dialogs";
import { Disclosure, ErrorText, SwitchRow } from "@/components/form";
import { Chip, MemoInput } from "@/components/manage/memo-input";
import { EmptyState, LoadFailed } from "@/components/page";
import { Loading } from "@/components/page-pending";
import { NumberSetting, SettingsBlock } from "@/components/settings-parts";
import { useSettingsSave } from "@/components/settings-save";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { fallbackErrorKey } from "@/lib/api";
import { categoryLabel } from "@/lib/categories";
import { formatFullTime, formatListTime, splitAddress } from "@/lib/format";
import {
  type Category,
  type ExternalAccount,
  type ExternalReceiving,
  useCategories,
  useCheckExternalAccount,
  useExternalAccounts,
  useExternalAction,
  useExternalReceiving,
  useServerSettings,
  useUpdateExternalMemo,
  useUpdateSettings,
} from "@/lib/queries";
import { cn } from "@/lib/utils";
import { EXTERNAL_CLIENT_ID_PATTERN, EXTERNAL_INTERVAL } from "../../shared/rules";

type ReasonKey =
  | "external.reason.invalid_grant"
  | "external.reason.interaction_required"
  | "external.reason.network"
  | "external.reason.rate_limited"
  | "external.reason.http"
  | "external.reason.unknown"
  | "external.reason.not_found";

/** 服务端存的是原因代码，界面按语言翻成白话；不认识的代码当通用原因 */
const REASON_KEYS: Record<string, ReasonKey | undefined> = {
  invalid_grant: "external.reason.invalid_grant",
  interaction_required: "external.reason.interaction_required",
  network: "external.reason.network",
  rate_limited: "external.reason.rate_limited",
  http: "external.reason.http",
  unknown: "external.reason.unknown",
  not_found: "external.reason.not_found",
};
const reasonKey = (reason: string | null): ReasonKey =>
  (reason ? REASON_KEYS[reason] : undefined) ?? "external.reason.unknown";

const STATUS_KEYS = {
  ok: "external.status.ok",
  reauth: "external.status.reauth",
  paused: "external.status.paused",
  error: "external.status.error",
} as const;

/**
 * 设置页的「外部邮箱」：上面是收信方式（推送、检查间隔、高级里的自己的应用编号），下面是已接入的 Outlook 号列表。
 * 每行显示地址、分类、状态、最近新信、封数；出问题的号把原因写在这一行里，需要重新授权的后面紧跟「重新授权」。
 * 备注直接在行里改，其余操作（立即检查、重新授权、改分类、暂停或恢复、删除）在「⋯」里。
 */
export function ExternalSettings() {
  const { t } = useTranslation();
  const accounts = useExternalAccounts();
  const categories = useCategories().data ?? [];
  // 接入弹窗：target 是要重新授权的号。关的时候只关 open，target 留着，免得关的那一下标题闪一下
  const [connect, setConnect] = useState<{ open: boolean; target?: ExternalAccount }>({ open: false });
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
          <Button type="button" size="sm" variant="outline" onClick={() => setConnect({ open: true })}>
            <Plus />
            {t("external.add")}
          </Button>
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
          <ul className="-mx-1 divide-y overflow-hidden rounded-md border bg-card md:-mx-2">
            {list.map((account) => (
              <ExternalRow
                key={account.id}
                account={account}
                categories={categories}
                onReauth={() => setConnect({ open: true, target: account })}
              />
            ))}
          </ul>
        )}
      </SettingsBlock>
      <ConnectDialog
        open={connect.open}
        target={connect.target}
        onClose={() => setConnect((current) => ({ ...current, open: false }))}
        onOpenAdvanced={openAdvanced}
      />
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
function PushStatus({ push, minutes }: { push: ExternalReceiving["push"] | undefined; minutes: number | undefined }) {
  const { t } = useTranslation();
  if (!push) return <p className="text-muted-foreground text-sm">…</p>;
  if (push.state === "none") return <p className="text-muted-foreground text-sm">{t("external.receiving.pushNone")}</p>;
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
  const settings = useServerSettings();
  const update = useUpdateSettings();
  const lastRun = receiving.data?.lastRun;
  return (
    <SettingsBlock title={t("external.receiving.title")} hint={t("external.receiving.hint")}>
      <div className="grid gap-5">
        <div className="grid gap-1.5">
          <span className="font-medium text-sm">{t("external.receiving.push")}</span>
          <PushStatus push={receiving.data?.push} minutes={settings.data?.external.interval} />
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
  const { t } = useTranslation();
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

function ExternalRow({
  account,
  categories,
  onReauth,
}: {
  account: ExternalAccount;
  categories: readonly Category[];
  onReauth: () => void;
}) {
  const { t, i18n } = useTranslation();
  const check = useCheckExternalAccount();
  const saveMemo = useUpdateExternalMemo();
  const action = useExternalAction();
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [dialog, setDialog] = useState<"move" | "remove" | null>(null);
  const [local, domain] = splitAddress(account.address);
  const category = categories.find((item) => item.id === account.categoryId);
  const categoryName = category ? categoryLabel(category, t("nav.inbox")) : null;
  const canCheck = account.status === "ok" || account.status === "error";
  const paused = account.status === "paused";

  // 操作结果放一会儿就收起
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const runCheck = () => {
    setNotice(null);
    check.mutate(account.id, {
      onSuccess: (result) => {
        if (result.status === "ok") {
          setNotice({
            error: result.failed > 0,
            text:
              result.failed > 0
                ? t("external.checkedPartial", { added: result.added, failed: result.failed })
                : result.added > 0
                  ? t("external.checkedAdded", { count: result.added })
                  : t("external.checkedNone"),
          });
        } else {
          setNotice({
            error: true,
            text: t("external.checkedFailed", { reason: t(reasonKey(result.reason)) }),
          });
        }
      },
      onError: (cause) => setNotice({ error: true, text: t(fallbackErrorKey(cause)) }),
    });
  };

  const togglePause = () => {
    setNotice(null);
    (paused ? action.resume : action.pause).mutate(account.id, {
      onSuccess: () => setNotice({ error: false, text: t(paused ? "external.resumedDone" : "external.pausedDone") }),
      onError: () => setNotice({ error: true, text: t("external.actionFailed") }),
    });
  };

  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-3 hover:bg-foreground/4 md:px-4">
      <div className="min-w-0 flex-1 basis-48">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="meta-text min-w-0 truncate font-medium text-sm">
            {local}
            <span className="font-normal text-muted-foreground">{domain}</span>
          </span>
          <CopyIcon text={account.address} label={t("inbox.copyAddress")} />
          {categoryName ? <Chip title={t("mailbox.category")}>{categoryName}</Chip> : null}
          {account.status !== "ok" ? (
            <Chip
              solid={account.status === "reauth"}
              className={account.status === "reauth" ? "bg-destructive text-white" : undefined}
            >
              {t(STATUS_KEYS[account.status])}
            </Chip>
          ) : null}
        </div>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-3 text-muted-foreground text-xs">
          <span>{t("external.provider.outlook")}</span>
          {paused ? (
            <span>{t("external.pausedMeta")}</span>
          ) : (
            <span
              title={
                account.lastMailAt ? formatFullTime(new Date(account.lastMailAt).getTime(), i18n.language) : undefined
              }
            >
              {account.lastMailAt
                ? t("external.lastMail", {
                    time: formatListTime(new Date(account.lastMailAt).getTime(), i18n.language, t("time.yesterday")),
                  })
                : t("external.noMailYet")}
            </span>
          )}
          <span>{t("external.mails", { count: account.messages })}</span>
          {check.isPending ? <span role="status">{t("external.checking")}</span> : null}
          {notice ? (
            <span role="status" className={notice.error ? "text-destructive" : undefined}>
              {notice.text}
            </span>
          ) : null}
        </p>
        {account.status === "reauth" || (account.status === "error" && account.statusReason) ? (
          // 原因写成一段，需要重新授权的，按钮紧跟在原因后面（一行放得下就在同一行）
          <p
            className={cn(
              "mt-1 text-xs leading-6",
              account.status === "reauth" ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {t(reasonKey(account.statusReason))}
            {account.status === "reauth" ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="ml-2 h-6 gap-1 px-2 align-middle text-xs"
                onClick={onReauth}
              >
                <KeyRound className="size-3.5" />
                {t("external.reauth")}
              </Button>
            ) : null}
          </p>
        ) : null}
      </div>
      <div className="max-sm:order-last max-sm:basis-full sm:ml-auto">
        <MemoInput
          address={account.address}
          memo={account.memo}
          onSave={(memo) => saveMemo.mutateAsync({ id: account.id, memo })}
          className="max-sm:ml-0"
        />
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t("external.more")}
            title={t("external.more")}
            className="size-8 text-muted-foreground"
          >
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {canCheck ? (
            <DropdownMenuItem disabled={check.isPending} onSelect={runCheck}>
              <RefreshCw />
              {t("external.check")}
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem onSelect={onReauth}>
            <KeyRound />
            {t("external.reauth")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setDialog("move")}>
            <FolderInput />
            {t("external.moveCategory")}
          </DropdownMenuItem>
          <DropdownMenuItem disabled={action.pause.isPending || action.resume.isPending} onSelect={togglePause}>
            {paused ? <Play /> : <Pause />}
            {t(paused ? "external.resume" : "external.pause")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem className="text-destructive focus:text-destructive" onSelect={() => setDialog("remove")}>
            <Trash2 className="text-destructive" />
            {t("external.remove")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {dialog === "move" ? (
        <MoveExternalDialog
          account={account}
          categories={categories}
          onClose={() => setDialog(null)}
          onMoved={() => setNotice({ error: false, text: t("external.movedDone") })}
        />
      ) : null}
      {dialog === "remove" ? <DeleteExternalDialog account={account} onClose={() => setDialog(null)} /> : null}
    </li>
  );
}
