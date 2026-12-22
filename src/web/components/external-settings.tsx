import { useQueryClient } from "@tanstack/react-query";
import { Check, Ellipsis, ExternalLink, Loader2, MailPlus, Plus, RefreshCw } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { CategorySelect } from "@/components/category-select";
import { CopyButton, CopyIcon } from "@/components/copy";
import { ErrorText } from "@/components/form";
import { Chip, MemoInput } from "@/components/manage/memo-input";
import { EmptyState, LoadFailed } from "@/components/page";
import { Loading } from "@/components/page-pending";
import { NumberSetting, SettingsBlock } from "@/components/settings-parts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { errorCode, fallbackErrorKey } from "@/lib/api";
import { categoryLabel } from "@/lib/categories";
import { formatFullTime, formatListTime, splitAddress } from "@/lib/format";
import {
  type Category,
  type ExternalAccount,
  type ExternalDeviceStart,
  type ExternalReceiving,
  keys,
  pollExternalDevice,
  startExternalDevice,
  useCategories,
  useCheckExternalAccount,
  useExternalAccounts,
  useExternalReceiving,
  useServerSettings,
  useUpdateExternalMemo,
  useUpdateSettings,
} from "@/lib/queries";
import { cn } from "@/lib/utils";
import { EXTERNAL_INTERVAL, INBOX_CATEGORY_ID } from "../../shared/rules";

type ReasonKey =
  | "external.reason.invalid_grant"
  | "external.reason.network"
  | "external.reason.rate_limited"
  | "external.reason.http"
  | "external.reason.unknown"
  | "external.reason.not_found";

/** 服务端存的是原因代码，界面按语言翻成白话；不认识的代码当通用原因 */
const REASON_KEYS: Record<string, ReasonKey | undefined> = {
  invalid_grant: "external.reason.invalid_grant",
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

type DialogErrorKey =
  | "external.startFailed"
  | "external.errorDenied"
  | "external.errorLoginFailed"
  | "external.errorConflict"
  | "external.errorGeneric"
  | "common.network"
  | "common.failed";

/** 输码登录时微软/后端返回的错误码 → 界面上的说法 */
function dialogErrorKey(code: string): DialogErrorKey {
  if (code === "access_denied" || code === "authorization_declined") return "external.errorDenied";
  if (code === "login_failed") return "external.errorLoginFailed";
  if (code === "address_conflict") return "external.errorConflict";
  return "external.errorGeneric";
}

/**
 * 设置页的「外部邮箱」：已接入的 Outlook 号列表，右上角按钮走输码登录添加。
 * 每行显示地址、分类、状态、最近新信、封数，备注直接在行里改；「⋯」里的"立即检查"马上收一次新信。
 */
export function ExternalSettings() {
  const { t } = useTranslation();
  const accounts = useExternalAccounts();
  const categories = useCategories().data ?? [];
  const [adding, setAdding] = useState(false);
  const list = accounts.data ?? [];

  return (
    <>
      <ReceivingBlock />
      <SettingsBlock
        title={t("external.title")}
        action={
          <Button type="button" size="sm" variant="outline" onClick={() => setAdding(true)}>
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
              <Button type="button" size="sm" onClick={() => setAdding(true)}>
                <Plus />
                {t("external.emptyAction")}
              </Button>
            </EmptyState>
          </div>
        ) : (
          <ul className="-mx-1 divide-y overflow-hidden rounded-md border bg-card md:-mx-2">
            {list.map((account) => (
              <ExternalRow key={account.id} account={account} categories={categories} />
            ))}
          </ul>
        )}
      </SettingsBlock>
      <AddOutlookDialog open={adding} onOpenChange={setAdding} />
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
function ReceivingBlock() {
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
      </div>
    </SettingsBlock>
  );
}

function ExternalRow({ account, categories }: { account: ExternalAccount; categories: readonly Category[] }) {
  const { t, i18n } = useTranslation();
  const check = useCheckExternalAccount();
  const saveMemo = useUpdateExternalMemo();
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const [local, domain] = splitAddress(account.address);
  const category = categories.find((item) => item.id === account.categoryId);
  const categoryName = category ? categoryLabel(category, t("nav.inbox")) : null;
  const canCheck = account.status === "ok" || account.status === "error";

  // 检查结果放一会儿就收起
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
          <span>{t("external.mails", { count: account.messages })}</span>
          {check.isPending ? <span role="status">{t("external.checking")}</span> : null}
          {notice ? (
            <span role="status" className={notice.error ? "text-destructive" : undefined}>
              {notice.text}
            </span>
          ) : null}
        </p>
        {account.status !== "ok" && account.statusReason ? (
          <p className={cn("mt-1 text-xs", account.status === "reauth" ? "text-destructive" : "text-muted-foreground")}>
            {t(reasonKey(account.statusReason))}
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
      {canCheck ? (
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
            <DropdownMenuItem disabled={check.isPending} onSelect={runCheck}>
              <RefreshCw />
              {t("external.check")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </li>
  );
}

type Phase =
  | { name: "starting" }
  | { name: "code"; session: ExternalDeviceStart }
  | { name: "expired"; userCode: string }
  | { name: "error"; errorKey: DialogErrorKey }
  | { name: "done"; address: string; reauthorized: boolean; categoryId: number };

/** 添加 Outlook 号：输码登录。码过期能换新码；登录好了弹窗自己变成"已接入 xxx@outlook.com" */
function AddOutlookDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("external.dialogTitle")}</DialogTitle>
        </DialogHeader>
        {/* 每次打开都是新的一张：关掉再开不会带着上次的码和状态 */}
        {open ? <AddOutlookForm onClose={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function StepNumber({ children }: { children: ReactNode }) {
  return (
    <span
      aria-hidden="true"
      className="grid size-5 shrink-0 place-items-center rounded-full border font-medium text-[11px]"
    >
      {children}
    </span>
  );
}

function AddOutlookForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const categories = useCategories().data ?? [];
  const categoryIdInput = useId();
  const [categoryId, setCategoryId] = useState(INBOX_CATEGORY_ID);
  const categoryRef = useRef(categoryId);
  categoryRef.current = categoryId;
  const [phase, setPhase] = useState<Phase>({ name: "starting" });

  const begin = useCallback(async () => {
    setPhase({ name: "starting" });
    try {
      const started = await startExternalDevice();
      setPhase({ name: "code", session: started });
    } catch (cause) {
      const key: DialogErrorKey =
        errorCode(cause) === "microsoft_unavailable" ? "external.startFailed" : fallbackErrorKey(cause);
      setPhase({ name: "error", errorKey: key });
    }
  }, []);

  // 一打开就向微软要一个码（只要一次：开发时 StrictMode 会把 effect 跑两遍）
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    void begin();
  }, [begin]);

  const session = phase.name === "code" ? phase.session : null;
  // 在等登录时，隔几秒问一次后端（后端再去问微软）；登录好、过期了就停下
  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    let timer: number | undefined;
    const tick = async () => {
      try {
        const result = await pollExternalDevice(session.sessionId, categoryRef.current);
        if (cancelled) return;
        if (result.status === "pending") {
          timer = window.setTimeout(() => void tick(), result.interval * 1000);
        } else if (result.status === "expired") {
          setPhase({ name: "expired", userCode: session.userCode });
        } else if (result.status === "error") {
          setPhase({ name: "error", errorKey: dialogErrorKey(result.code) });
        } else {
          setPhase({
            name: "done",
            address: result.address,
            reauthorized: result.reauthorized,
            categoryId: categoryRef.current,
          });
          void qc.invalidateQueries({ queryKey: keys.externalAccounts });
          void qc.invalidateQueries({ queryKey: keys.categories });
        }
      } catch {
        // 偶尔网络抖一下不算失败：过一会儿再问
        if (!cancelled) timer = window.setTimeout(() => void tick(), session.interval * 1000);
      }
    };
    timer = window.setTimeout(() => void tick(), session.interval * 1000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [session, qc]);

  if (phase.name === "done") {
    const category = categories.find((item) => item.id === phase.categoryId);
    const categoryName = category ? categoryLabel(category, t("nav.inbox")) : t("nav.inbox");
    return (
      <div className="grid gap-4">
        <p className="flex items-center gap-2 text-base">
          <Check aria-hidden="true" className="size-5 shrink-0" />
          <b className="min-w-0 break-all">{phase.address}</b>
        </p>
        <p className="text-sm">
          {phase.reauthorized ? t("external.doneReauthBody") : t("external.doneBody", { category: categoryName })}
        </p>
        {phase.reauthorized ? null : <p className="text-muted-foreground text-sm">{t("external.doneHint")}</p>}
        <DialogFooter>
          {phase.reauthorized ? null : (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setCategoryId(INBOX_CATEGORY_ID);
                void begin();
              }}
            >
              {t("external.addAnother")}
            </Button>
          )}
          <Button type="button" onClick={onClose}>
            {t("external.done")}
          </Button>
        </DialogFooter>
      </div>
    );
  }

  if (phase.name === "error") {
    return (
      <div className="grid gap-4">
        <ErrorText>{t(phase.errorKey)}</ErrorText>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t("external.cancel")}
          </Button>
          <Button type="button" onClick={() => void begin()}>
            {t("external.retry")}
          </Button>
        </DialogFooter>
      </div>
    );
  }

  if (phase.name === "expired") {
    return (
      <div className="grid gap-4">
        <p className="flex flex-wrap items-center gap-2 text-sm">
          <span className="meta-text rounded-md border border-dashed px-3 py-0.5 font-semibold text-muted-foreground text-xl line-through tracking-[0.15em]">
            {phase.userCode}
          </span>
          <span>{t("external.expired")}</span>
          <Button type="button" size="sm" variant="outline" onClick={() => void begin()}>
            <RefreshCw />
            {t("external.newCode")}
          </Button>
        </p>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t("external.cancel")}
          </Button>
        </DialogFooter>
      </div>
    );
  }

  if (phase.name === "starting") {
    return (
      <div className="grid gap-4">
        <p className="flex items-center gap-2 text-muted-foreground text-sm">
          <Loader2 aria-hidden="true" className="size-4 shrink-0 animate-spin motion-reduce:animate-none" />
          {t("external.starting")}
        </p>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t("external.cancel")}
          </Button>
        </DialogFooter>
      </div>
    );
  }

  const { session: current } = phase;
  let linkText = current.verificationUri;
  try {
    const url = new URL(current.verificationUri);
    linkText = `${url.host.replace(/^www\./, "")}${url.pathname}`;
  } catch {
    // 网址不标准就原样显示
  }

  return (
    <div className="grid gap-4">
      <ol className="grid gap-2.5 text-sm">
        <li className="flex flex-wrap items-center gap-2">
          <StepNumber>1</StepNumber>
          <span className="min-w-0 flex-1">{t("external.stepOpen", { url: linkText })}</span>
          <Button type="button" size="sm" variant="outline" asChild>
            <a href={current.verificationUri} target="_blank" rel="noreferrer">
              <ExternalLink />
              {t("external.openUrl")}
            </a>
          </Button>
        </li>
        <li className="flex flex-wrap items-center gap-2">
          <StepNumber>2</StepNumber>
          <span className="min-w-0 flex-1">{t("external.stepCode")}</span>
          <span className="meta-text rounded-md border border-dashed px-3 py-0.5 font-semibold text-xl tracking-[0.15em]">
            {current.userCode}
          </span>
          <CopyButton text={current.userCode} label={t("external.copyCode")} variant="outline" />
        </li>
        <li className="flex flex-wrap items-center gap-2">
          <StepNumber>3</StepNumber>
          <span className="min-w-0 flex-1">{t("external.stepSignIn")}</span>
        </li>
      </ol>
      <p role="status" className="flex items-center gap-2 text-muted-foreground text-sm">
        <Loader2 aria-hidden="true" className="size-4 shrink-0 animate-spin motion-reduce:animate-none" />
        {t("external.waiting")}
      </p>
      <div className="grid gap-1.5">
        <label htmlFor={categoryIdInput} className="font-medium text-sm">
          {t("external.category")}
        </label>
        <CategorySelect
          id={categoryIdInput}
          value={categoryId}
          onChange={setCategoryId}
          categories={categories}
          ariaLabel={t("external.category")}
        />
      </div>
      <div className="rounded-md border bg-muted/50 p-3 text-[13px]">
        <p>{t("external.notice")}</p>
        <details className="mt-2">
          <summary className="w-fit cursor-pointer text-muted-foreground">{t("external.whyThunderbird")}</summary>
          <p className="mt-1.5 text-muted-foreground">{t("external.whyThunderbirdBody")}</p>
        </details>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {t("external.cancel")}
        </Button>
      </DialogFooter>
    </div>
  );
}
