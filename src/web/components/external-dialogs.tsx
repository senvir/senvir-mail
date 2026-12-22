import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ExternalLink, Loader2, RefreshCw } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { CategorySelect } from "@/components/category-select";
import { CopyButton } from "@/components/copy";
import { ErrorText, linkClass, textareaClass } from "@/components/form";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { errorCode, fallbackErrorKey } from "@/lib/api";
import { categoryLabel } from "@/lib/categories";
import {
  type Category,
  type ExternalAccount,
  fetchExternalStats,
  fetchExternalStatsMany,
  finishExternalUrl,
  keys,
  pollExternalDevice,
  startExternalDevice,
  startExternalUrl,
  useCategories,
  useExternalAction,
  useExternalBatch,
} from "@/lib/queries";
import { INBOX_CATEGORY_ID } from "../../shared/rules";

/** 微软的授权管理页：删除号之后，要彻底断开得去这里移除授权 */
const MICROSOFT_APPS_URL = "https://account.live.com/consent/Manage";

/** 「接入 Outlook」说明里各节的标题锚点（中文、英文）：改文档里的标题时要跟着改 */
const DOCS_SECTIONS = {
  thunderbird: { zh: "为什么授权页显示-thunderbird", en: "why-the-consent-page-says-thunderbird" },
  ownApp: { zh: "换用自己的微软应用编号", en: "use-your-own-microsoft-app-id" },
} as const;

/** 上游仓库里「接入 Outlook」说明某一节的网址 */
export function outlookDocs(language: string, section: keyof typeof DOCS_SECTIONS): string {
  const en = language === "en";
  return `https://github.com/${__UPSTREAM_REPO__}/blob/main/docs/guide/${en ? "outlook.en.md" : "outlook.md"}#${DOCS_SECTIONS[section][en ? "en" : "zh"]}`;
}

/** 接入时微软/后端返回的错误码 → 界面上的说法 */
const CONNECT_ERROR_KEYS = {
  access_denied: "external.errorDenied",
  authorization_declined: "external.errorDenied",
  login_failed: "external.errorLoginFailed",
  address_conflict: "external.errorConflict",
  no_code: "external.errorNoCode",
  state_mismatch: "external.errorStateMismatch",
  code_expired: "external.errorCodeExpired",
  microsoft_unavailable: "external.errorUnavailable",
  app_not_found: "external.errorAppNotFound",
  public_client_off: "external.errorPublicClientOff",
  app_unsupported: "external.errorAppUnsupported",
  app_problem: "external.errorAppProblem",
} as const;

/** 应用编号出问题的几种：说明里指向「高级」，旁边带一个直接打开它的按钮 */
const APP_PROBLEMS = new Set(["app_not_found", "public_client_off", "app_unsupported", "app_problem"]);

type ConnectErrorKey =
  | (typeof CONNECT_ERROR_KEYS)[keyof typeof CONNECT_ERROR_KEYS]
  | "external.startFailed"
  | "external.errorGeneric"
  | "common.network"
  | "common.failed";

interface ConnectError {
  key: ConnectErrorKey;
  /** 是应用编号的问题：显示「打开高级」 */
  advanced: boolean;
}

function connectError(code: string): ConnectError {
  const key = (CONNECT_ERROR_KEYS as Record<string, ConnectErrorKey | undefined>)[code] ?? "external.errorGeneric";
  return { key, advanced: APP_PROBLEMS.has(code) };
}

/** 向微软要码（要授权网址）没成：编号有问题单独说，微软连不上说"没要到码"，其余按通用错误 */
function startError(cause: unknown): ConnectError {
  const code = errorCode(cause) ?? "";
  if (code === "microsoft_unavailable") return { key: "external.startFailed", advanced: false };
  if (code in CONNECT_ERROR_KEYS) return connectError(code);
  return { key: fallbackErrorKey(cause), advanced: false };
}

type CodeSession = Awaited<ReturnType<typeof startExternalDevice>>;
type UrlSession = Awaited<ReturnType<typeof startExternalUrl>>;
type LoginResult = Awaited<ReturnType<typeof pollExternalDevice>>;

type Phase =
  | { name: "starting" }
  | { name: "code"; session: CodeSession }
  | { name: "expired"; userCode: string }
  | { name: "url"; session: UrlSession; text: string; busy: boolean; error: ConnectError | null; expired: boolean }
  | { name: "error"; error: ConnectError }
  | { name: "done"; address: string; reauthorized: boolean; accountId: number; paused: boolean; categoryId: number };

/**
 * 接入 Outlook 号的弹窗：输码登录（默认），输码用不了时换复制网址；传了 target 就是给这个号重新授权。
 * 每次打开都是新的一张：关掉再开不会带着上次的码和状态。
 */
export function ConnectDialog({
  open,
  target,
  onClose,
  onOpenAdvanced,
}: {
  open: boolean;
  /** 要重新授权的号；不传是添加新号 */
  target?: ExternalAccount;
  onClose: () => void;
  /** 应用编号有问题时，关掉弹窗并打开收信方式里的「高级」 */
  onOpenAdvanced: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        {open ? <ConnectForm target={target} onClose={onClose} onOpenAdvanced={onOpenAdvanced} /> : null}
      </DialogContent>
    </Dialog>
  );
}

/**
 * 弹窗里的一步：序号在左边，说明占满右边的宽度；这一步要点的按钮放在说明下面一行（不挤在说明旁边把文字压窄）。
 * 同一行的几个按钮用同样的尺寸（size="sm" 的 outline）
 */
function Step({ n, children, actions }: { n: number; children: ReactNode; actions?: ReactNode }) {
  return (
    <li className="flex gap-2">
      <span
        aria-hidden="true"
        className="grid size-5 shrink-0 place-items-center rounded-full border font-medium text-[11px]"
      >
        {n}
      </span>
      <div className="grid min-w-0 flex-1 gap-2">
        <span>{children}</span>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </li>
  );
}

function ConnectForm({
  target,
  onClose,
  onOpenAdvanced,
}: {
  target?: ExternalAccount;
  onClose: () => void;
  onOpenAdvanced: () => void;
}) {
  const { t, i18n } = useTranslation();
  const qc = useQueryClient();
  const categories = useCategories().data ?? [];
  const categoryIdInput = useId();
  const urlInput = useId();
  // 重新授权时不让选分类：登录的要是别的号，就放进这个号所在的分类
  const [categoryId, setCategoryId] = useState(target?.categoryId ?? INBOX_CATEGORY_ID);
  const categoryRef = useRef(categoryId);
  categoryRef.current = categoryId;
  const [phase, setPhase] = useState<Phase>({ name: "starting" });

  const begin = useCallback(async (mode: "code" | "url") => {
    setPhase({ name: "starting" });
    try {
      if (mode === "code") {
        setPhase({ name: "code", session: await startExternalDevice() });
      } else {
        setPhase({
          name: "url",
          session: await startExternalUrl(),
          text: "",
          busy: false,
          error: null,
          expired: false,
        });
      }
    } catch (cause) {
      setPhase({ name: "error", error: startError(cause) });
    }
  }, []);

  // 一打开就向微软要一个码（只要一次：开发时 StrictMode 会把 effect 跑两遍）
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current) return;
    asked.current = true;
    void begin("code");
  }, [begin]);

  /** 登录好了：建好号，列表、分类、红点上的数字都重拉 */
  const finished = useCallback(
    (result: Extract<LoginResult, { status: "done" }>) => {
      setPhase({
        name: "done",
        address: result.address,
        reauthorized: result.reauthorized,
        accountId: result.accountId,
        paused: result.paused,
        categoryId: categoryRef.current,
      });
      for (const queryKey of [keys.externalAccounts, keys.externalTotals, keys.categories, keys.counts]) {
        void qc.invalidateQueries({ queryKey });
      }
    },
    [qc],
  );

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
          setPhase({ name: "error", error: connectError(result.code) });
        } else {
          finished(result);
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
  }, [session, finished]);

  const submitUrl = async () => {
    if (phase.name !== "url" || phase.busy) return;
    const { session: current, text } = phase;
    setPhase({ ...phase, busy: true, error: null });
    try {
      const result = await finishExternalUrl(current.sessionId, text, categoryRef.current);
      if (result.status === "done") return finished(result);
      if (result.status === "expired") return setPhase({ ...phase, busy: false, expired: true });
      if (result.status === "error") return setPhase({ ...phase, busy: false, error: connectError(result.code) });
      setPhase({ ...phase, busy: false, error: connectError("login_failed") });
    } catch (cause) {
      setPhase({ ...phase, busy: false, error: { key: fallbackErrorKey(cause), advanced: false } });
    }
  };

  // 放在说明下面时用 sm；放在底部和取消、重试并排时用一样大的默认尺寸
  const advancedButton = (size?: "sm") => (
    <Button type="button" size={size} variant="outline" onClick={onOpenAdvanced}>
      {t("external.openAdvanced")}
    </Button>
  );
  const cancelButton = (
    <Button type="button" variant="outline" onClick={onClose}>
      {t("external.cancel")}
    </Button>
  );
  const title = (() => {
    if (phase.name === "done") return t(phase.reauthorized ? "external.doneReauthTitle" : "external.doneTitle");
    if (phase.name === "url") {
      return target ? t("external.urlReauthTitle", { address: target.address }) : t("external.urlTitle");
    }
    return target ? t("external.reauthTitle", { address: target.address }) : t("external.dialogTitle");
  })();
  const header = (
    <DialogHeader>
      <DialogTitle className="break-all">{title}</DialogTitle>
      {target && phase.name !== "done" ? (
        <DialogDescription>{t("external.reauthIntro", { address: target.address })}</DialogDescription>
      ) : (
        <DialogDescription className="sr-only">{title}</DialogDescription>
      )}
    </DialogHeader>
  );

  if (phase.name === "done") {
    const category = categories.find((item) => item.id === phase.categoryId);
    const categoryName = category ? categoryLabel(category, t("nav.inbox")) : t("nav.inbox");
    // 重新授权时登录的可能不是要修的那个号：说清楚发生了什么，那个号还要不要再来一遍
    const sameAccount = !target || phase.accountId === target.id;
    return (
      <div className="grid gap-4">
        {header}
        <p className="flex items-center gap-2 text-base">
          <Check aria-hidden="true" className="size-5 shrink-0" />
          <b className="min-w-0 break-all">{phase.address}</b>
        </p>
        <p className="text-sm">
          {phase.paused
            ? // 暂停是用户自己选的：重新授权只换了令牌，号还停着
              t("external.doneReauthPausedBody")
            : target
              ? sameAccount
                ? t("external.doneReauthBody")
                : t(phase.reauthorized ? "external.doneOtherUpdated" : "external.doneOtherNew", {
                    target: target.address,
                  })
              : phase.reauthorized
                ? t("external.doneReauthBody")
                : t("external.doneBody", { category: categoryName })}
        </p>
        {phase.reauthorized || target ? null : (
          <p className="text-muted-foreground text-sm">{t("external.doneHint")}</p>
        )}
        <DialogFooter>
          {phase.reauthorized || target ? null : (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setCategoryId(INBOX_CATEGORY_ID);
                void begin("code");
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
        {header}
        <ErrorText>{t(phase.error.key)}</ErrorText>
        <DialogFooter>
          {cancelButton}
          {phase.error.advanced ? advancedButton() : null}
          <Button type="button" onClick={() => void begin("code")}>
            {t("external.retry")}
          </Button>
        </DialogFooter>
      </div>
    );
  }

  if (phase.name === "expired") {
    return (
      <div className="grid gap-4">
        {header}
        <div className="grid gap-2 text-sm">
          <p className="flex flex-wrap items-center gap-2">
            <span className="meta-text rounded-md border border-dashed px-3 py-0.5 font-semibold text-muted-foreground text-xl line-through tracking-[0.15em]">
              {phase.userCode}
            </span>
            <span>{t("external.expired")}</span>
          </p>
          <div>
            <Button type="button" size="sm" variant="outline" onClick={() => void begin("code")}>
              <RefreshCw />
              {t("external.newCode")}
            </Button>
          </div>
        </div>
        <DialogFooter>{cancelButton}</DialogFooter>
      </div>
    );
  }

  if (phase.name === "starting") {
    return (
      <div className="grid gap-4">
        {header}
        <p className="flex items-center gap-2 text-muted-foreground text-sm">
          <Loader2 aria-hidden="true" className="size-4 shrink-0 animate-spin motion-reduce:animate-none" />
          {t("external.starting")}
        </p>
        <DialogFooter>{cancelButton}</DialogFooter>
      </div>
    );
  }

  const categoryField = target ? null : (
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
  );

  if (phase.name === "url") {
    const { session: current, text, busy, error, expired } = phase;
    return (
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void submitUrl();
        }}
      >
        {header}
        <ol className="grid gap-2.5 text-sm">
          <Step
            n={1}
            actions={
              <>
                <Button type="button" size="sm" variant="outline" asChild>
                  <a href={current.url} target="_blank" rel="noreferrer">
                    <ExternalLink />
                    {t("external.openAuth")}
                  </a>
                </Button>
                <CopyButton text={current.url} label={t("external.copyAuthUrl")} variant="outline" size="sm" />
              </>
            }
          >
            {t("external.urlStep1")}
          </Step>
          <Step n={2}>{t("external.urlStep2")}</Step>
          <Step n={3}>{t("external.urlStep3")}</Step>
        </ol>
        <div className="grid gap-1.5">
          <label htmlFor={urlInput} className="font-medium text-sm">
            {t("external.urlLabel")}
          </label>
          <textarea
            id={urlInput}
            rows={3}
            value={text}
            placeholder={t("external.urlPlaceholder")}
            spellCheck={false}
            autoComplete="off"
            aria-invalid={error ? true : undefined}
            onChange={(event) => setPhase({ ...phase, text: event.target.value, error: null })}
            className={textareaClass}
          />
          <ErrorText>{error ? t(error.key) : expired ? t("external.urlExpired") : null}</ErrorText>
          {error?.advanced ? <div>{advancedButton("sm")}</div> : null}
        </div>
        {categoryField}
        <div className="rounded-md border bg-muted/50 p-3 text-[13px]">
          <p>{current.ownApp ? t("external.noticeOwn") : t("external.notice")}</p>
        </div>
        <p className="text-sm">
          <button type="button" className={linkClass} onClick={() => void begin("code")}>
            {t("external.toCode")}
          </button>
        </p>
        <DialogFooter>
          {cancelButton}
          {expired ? (
            <Button type="button" onClick={() => void begin("url")}>
              {t("external.urlRestart")}
            </Button>
          ) : (
            <Button type="submit" disabled={busy || text.trim() === ""}>
              {busy ? t("external.urlSubmitting") : t("external.urlSubmit")}
            </Button>
          )}
        </DialogFooter>
      </form>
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
      {header}
      <ol className="grid gap-2.5 text-sm">
        <Step
          n={1}
          actions={
            <Button type="button" size="sm" variant="outline" asChild>
              <a href={current.verificationUri} target="_blank" rel="noreferrer">
                <ExternalLink />
                {t("external.openUrl")}
              </a>
            </Button>
          }
        >
          {t("external.stepOpen", { url: linkText })}
        </Step>
        <Step
          n={2}
          actions={
            <>
              <span className="meta-text rounded-md border border-dashed px-3 py-0.5 font-semibold text-xl tracking-[0.15em]">
                {current.userCode}
              </span>
              <CopyButton text={current.userCode} label={t("external.copyCode")} variant="outline" size="sm" />
            </>
          }
        >
          {t("external.stepCode")}
        </Step>
        <Step n={3}>{t("external.stepSignIn")}</Step>
      </ol>
      <p role="status" className="flex items-center gap-2 text-muted-foreground text-sm">
        <Loader2 aria-hidden="true" className="size-4 shrink-0 animate-spin motion-reduce:animate-none" />
        {t("external.waiting")}
      </p>
      {categoryField}
      <div className="rounded-md border bg-muted/50 p-3 text-[13px]">
        {current.ownApp ? (
          <p>{t("external.noticeOwn")}</p>
        ) : (
          <>
            <p>{t("external.notice")}</p>
            <details className="mt-2">
              <summary className="w-fit cursor-pointer text-muted-foreground">{t("external.whyThunderbird")}</summary>
              <p className="mt-1.5 text-muted-foreground">{t("external.whyThunderbirdBody")}</p>
              <a
                href={outlookDocs(i18n.language, "thunderbird")}
                target="_blank"
                rel="noreferrer"
                className={`${linkClass} mt-1.5 inline-block`}
              >
                {t("external.docsMore")}
              </a>
            </details>
          </>
        )}
      </div>
      <p className="text-sm">
        <button type="button" className={linkClass} onClick={() => void begin("url")}>
          {t("external.toUrl")}
        </button>
      </p>
      <DialogFooter>{cancelButton}</DialogFooter>
    </div>
  );
}

/** 删除一个号：先说清楚会一起删几封信，并提示去微软账号里移除授权 */
export function DeleteExternalDialog({ account, onClose }: { account: ExternalAccount; onClose: () => void }) {
  const { t } = useTranslation();
  const { remove } = useExternalAction();
  const [error, setError] = useState<string | null>(null);
  const stats = useQuery({
    queryKey: [...keys.externalAccounts, account.id, "stats"],
    queryFn: () => fetchExternalStats(account.id),
    staleTime: 0,
    gcTime: 0,
  });
  const count = stats.data?.messages;
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="break-all">{t("external.deleteTitle", { address: account.address })}</DialogTitle>
          <DialogDescription>
            {count === undefined
              ? stats.isError
                ? t("common.failed")
                : t("external.deleteCounting")
              : count > 0
                ? t("external.deleteBody", { count })
                : t("external.deleteBodyEmpty")}
          </DialogDescription>
        </DialogHeader>
        <p className="text-muted-foreground text-sm">
          {t(account.ownApp ? "external.deleteHintOwn" : "external.deleteHint")}{" "}
          <a href={MICROSOFT_APPS_URL} target="_blank" rel="noreferrer" className={linkClass}>
            {t("external.deleteHow")}
          </a>
        </p>
        <ErrorText>{error}</ErrorText>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t("external.cancel")}
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={count === undefined || remove.isPending}
            onClick={() => {
              setError(null);
              remove.mutate(account.id, {
                onSuccess: onClose,
                onError: (cause) => setError(t(fallbackErrorKey(cause))),
              });
            }}
          >
            {count ? t("external.deleteAction", { count }) : t("external.deleteActionEmpty")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 改分类：已经收进来的信跟着一起移过去 */
export function MoveExternalDialog({
  account,
  categories,
  onClose,
  onMoved,
}: {
  account: ExternalAccount;
  categories: readonly Category[];
  onClose: () => void;
  onMoved: () => void;
}) {
  const { t } = useTranslation();
  const { move } = useExternalAction();
  const id = useId();
  const [categoryId, setCategoryId] = useState(account.categoryId ?? INBOX_CATEGORY_ID);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (categoryId === account.categoryId) return onClose();
            setError(null);
            move.mutate(
              { id: account.id, categoryId },
              {
                onSuccess: () => {
                  onMoved();
                  onClose();
                },
                onError: (cause) => setError(t(fallbackErrorKey(cause))),
              },
            );
          }}
        >
          <DialogHeader>
            <DialogTitle className="break-all">{t("external.moveTitle", { address: account.address })}</DialogTitle>
            <DialogDescription>{t("external.moveHint")}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <label htmlFor={id} className="font-medium text-sm">
              {t("mailbox.category")}
            </label>
            <CategorySelect
              id={id}
              value={categoryId}
              onChange={setCategoryId}
              categories={categories}
              ariaLabel={t("mailbox.category")}
            />
          </div>
          <ErrorText>{error}</ErrorText>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("external.cancel")}
            </Button>
            <Button type="submit" disabled={move.isPending}>
              {t("external.moveAction")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** 勾选多个号一起改分类：已经收进来的信跟着一起移过去 */
export function MoveExternalManyDialog({
  accounts,
  categories,
  onClose,
}: {
  accounts: readonly ExternalAccount[];
  categories: readonly Category[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const batch = useExternalBatch();
  const id = useId();
  const [categoryId, setCategoryId] = useState(INBOX_CATEGORY_ID);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            setError(null);
            batch.mutate(
              { action: "move", ids: accounts.map((account) => account.id), categoryId },
              { onSuccess: onClose, onError: (cause) => setError(t(fallbackErrorKey(cause))) },
            );
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("external.moveManyTitle", { count: accounts.length })}</DialogTitle>
            <DialogDescription>{t("external.moveHint")}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <label htmlFor={id} className="font-medium text-sm">
              {t("mailbox.category")}
            </label>
            <CategorySelect
              id={id}
              value={categoryId}
              onChange={setCategoryId}
              categories={categories}
              ariaLabel={t("mailbox.category")}
            />
          </div>
          <ErrorText>{error}</ErrorText>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("external.cancel")}
            </Button>
            <Button type="submit" disabled={batch.isPending}>
              {t("external.moveAction")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** 勾选多个号一起删除：先说清楚一共会删几封信，并提示去微软账号里移除授权 */
export function DeleteExternalManyDialog({
  accounts,
  onClose,
}: {
  accounts: readonly ExternalAccount[];
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const batch = useExternalBatch();
  const [error, setError] = useState<string | null>(null);
  const ids = accounts.map((account) => account.id);
  const stats = useQuery({
    queryKey: [...keys.externalAccounts, "stats", ids.join(",")],
    queryFn: () => fetchExternalStatsMany(ids),
    staleTime: 0,
    gcTime: 0,
  });
  const count = stats.data?.messages;
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("external.deleteManyTitle", { count: accounts.length })}</DialogTitle>
          <DialogDescription>
            {count === undefined
              ? stats.isError
                ? t("common.failed")
                : t("external.deleteCounting")
              : count > 0
                ? t("external.deleteManyBody", { count })
                : t("external.deleteManyBodyEmpty")}
          </DialogDescription>
        </DialogHeader>
        <p className="text-muted-foreground text-sm">
          {t(accounts.some((account) => account.ownApp) ? "external.deleteManyHintOwn" : "external.deleteManyHint")}{" "}
          <a href={MICROSOFT_APPS_URL} target="_blank" rel="noreferrer" className={linkClass}>
            {t("external.deleteHow")}
          </a>
        </p>
        <ErrorText>{error}</ErrorText>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t("external.cancel")}
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={count === undefined || batch.isPending}
            onClick={() => {
              setError(null);
              batch.mutate(
                { action: "remove", ids },
                { onSuccess: onClose, onError: (cause) => setError(t(fallbackErrorKey(cause))) },
              );
            }}
          >
            {count
              ? t("external.deleteManyAction", { count: accounts.length, mails: count })
              : t("external.deleteManyActionEmpty", { count: accounts.length })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
