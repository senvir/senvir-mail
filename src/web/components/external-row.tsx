import { Ellipsis, FolderInput, KeyRound, Pause, Play, RefreshCw, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { CopyIcon } from "@/components/copy";
import { DeleteExternalDialog, MoveExternalDialog } from "@/components/external-dialogs";
import { Chip, MemoInput } from "@/components/manage/memo-input";
import { PickBox } from "@/components/manage/pick-bar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { fallbackErrorKey } from "@/lib/api";
import { categoryLabel } from "@/lib/categories";
import { formatFullTime, formatListTime, splitAddress } from "@/lib/format";
import {
  type Category,
  type ExternalAccount,
  useCheckExternalAccount,
  useExternalAction,
  useExternalTotals,
  useUpdateExternalMemo,
} from "@/lib/queries";
import { cn } from "@/lib/utils";

export type ReasonKey =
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
export const reasonKey = (reason: string | null): ReasonKey =>
  (reason ? REASON_KEYS[reason] : undefined) ?? "external.reason.unknown";

export const STATUS_KEYS = {
  ok: "external.status.ok",
  reauth: "external.status.reauth",
  paused: "external.status.paused",
  error: "external.status.error",
} as const;

/**
 * 设置页「外部邮箱」列表里的一行：地址、分类、状态、最近新信、封数；出问题的号把原因写在这一行里，
 * 需要重新授权的后面紧跟「重新授权」。备注直接在行里改，其余操作（立即检查、重新授权、改分类、暂停或恢复、删除）在「⋯」里。
 * 行首的勾选框用来一起改分类、暂停、恢复、删除。
 */
export function ExternalRow({
  account,
  categories,
  onReauth,
  picked,
  onPick,
}: {
  account: ExternalAccount;
  categories: readonly Category[];
  onReauth: () => void;
  picked: boolean;
  onPick: () => void;
}) {
  const { t, i18n } = useTranslation();
  const check = useCheckExternalAccount();
  const saveMemo = useUpdateExternalMemo();
  const action = useExternalAction();
  // 封数单独取（要把信都数一遍），还没数出来时这一项先不显示
  const messages = useExternalTotals().data?.get(account.id);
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
    <li
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-3 hover:bg-foreground/4 md:px-4",
        picked && "bg-foreground/4",
      )}
    >
      <PickBox checked={picked} onChange={onPick} label={t("manage.selectOne", { address: account.address })} />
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
          {messages === undefined ? null : <span>{t("external.mails", { count: messages })}</span>}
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
