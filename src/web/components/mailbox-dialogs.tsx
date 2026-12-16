import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { Shuffle } from "lucide-react";
import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { ErrorText, linkClass } from "@/components/form";
import { IconAction } from "@/components/icon-action";
import { Loading } from "@/components/page-pending";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { errorCode, fallbackErrorKey } from "@/lib/api";
import {
  fetchMailboxStats,
  type Mailbox,
  useCreateMailbox,
  useDeleteMailbox,
  useDomains,
  useForwardTargets,
  useUpdateMailbox,
} from "@/lib/queries";
import { settingsLink } from "@/lib/settings-tabs";
import { randomLocalPart } from "../../shared/random";
import { LOCAL_PART, MEMO_MAX } from "../../shared/rules";

/** 点"随机"填进去的前缀长度：够长不撞，又短到能记 */
const RANDOM_PREFIX_LENGTH = 8;

/**
 * 新建长期邮箱：前缀 + 域名（只列用途包含"长期"的），可以顺手写个备注。建好后直接进到这个邮箱。
 * 前缀旁边的按钮随机填一个，填好了照样能改。
 */
export function NewMailboxDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("mailbox.newTitle")}</DialogTitle>
        </DialogHeader>
        {/* 表单放在里面一层：每次打开都是一张新的空表 */}
        <NewMailboxForm onClose={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  );
}

function NewMailboxForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const domains = useDomains();
  const create = useCreateMailbox();
  const usable = (domains.data ?? []).filter((domain) => domain.purpose !== "anon");
  const [localPart, setLocalPart] = useState("");
  const [domainId, setDomainId] = useState<number | null>(null);
  const [memo, setMemo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const prefixId = useId();
  const memoId = useId();
  const chosen = usable.find((domain) => domain.id === domainId) ?? usable[0];

  if (domains.isPending) return <Loading />;
  if (!chosen) {
    return (
      <>
        <DialogDescription>{t("nav.newMailboxNeedsDomain")}</DialogDescription>
        <DialogFooter>
          <Button asChild>
            <Link {...settingsLink("domains")} onClick={onClose}>
              {t("inbox.goSettings")}
            </Link>
          </Button>
        </DialogFooter>
      </>
    );
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const prefix = localPart.trim().toLowerCase();
    if (!LOCAL_PART.test(prefix)) {
      setError(t("mailbox.invalidLocalPart"));
      return;
    }
    setError(null);
    create.mutate(
      { localPart: prefix, domainId: chosen.id, memo: memo.trim() },
      {
        onSuccess: (mailbox) => {
          onClose();
          void navigate({ to: "/admin/mailbox/$mailboxId", params: { mailboxId: String(mailbox.id) } });
        },
        onError: (cause) => {
          const code = errorCode(cause);
          setError(
            code === "address_taken"
              ? t("mailbox.taken")
              : code === "invalid_input"
                ? t("mailbox.invalidLocalPart")
                : t(fallbackErrorKey(cause)),
          );
        },
      },
    );
  };

  return (
    <form onSubmit={submit} className="grid gap-4">
      <div className="grid gap-1.5">
        <label htmlFor={prefixId} className="font-medium text-sm">
          {t("mailbox.address")}
        </label>
        <div className="flex items-center gap-1.5">
          {/* 随机按钮放在输入框里面的右端：一看就是管这一格的，也不把"前缀@域名"断开 */}
          <div className="relative min-w-0 flex-1">
            <Input
              id={prefixId}
              value={localPart}
              onChange={(event) => setLocalPart(event.target.value)}
              placeholder="hello"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              aria-invalid={error ? true : undefined}
              className="meta-text bg-card pr-9"
            />
            <IconAction
              icon={Shuffle}
              label={t("mailbox.randomPrefix")}
              onClick={() => {
                setLocalPart(randomLocalPart(RANDOM_PREFIX_LENGTH));
                setError(null);
              }}
              className="absolute top-1/2 right-0.5 -translate-y-1/2"
            />
          </div>
          <span aria-hidden="true" className="meta-text text-muted-foreground">
            @
          </span>
          <Select value={String(chosen.id)} onValueChange={(next) => setDomainId(Number(next))}>
            <SelectTrigger aria-label={t("mailbox.domain")} className="meta-text flex-1">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="meta-text">
              {usable.map((domain) => (
                <SelectItem key={domain.id} value={String(domain.id)}>
                  {domain.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <p className="text-muted-foreground text-xs">{t("mailbox.domainHint")}</p>
      </div>
      <div className="grid gap-1.5">
        <label htmlFor={memoId} className="font-medium text-sm">
          {t("mailbox.memoOptional")}
        </label>
        <Input
          id={memoId}
          value={memo}
          maxLength={MEMO_MAX}
          onChange={(event) => setMemo(event.target.value)}
          className="bg-card"
        />
      </div>
      <ErrorText>{error}</ErrorText>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" disabled={create.isPending}>
          {t("mailbox.create")}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** 邮箱设置：备注、暂停收信、转发；最下面是删除（要再确认一次，并告诉用户会删掉多少封邮件）。 */
export function MailboxSettingsDialog({
  mailbox,
  open,
  onOpenChange,
  onDeleted,
}: {
  mailbox: Mailbox;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** 删掉之后去哪；不给就回"全部邮箱"（在这个邮箱自己的页面上删时，这一页已经没了） */
  onDeleted?: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <MailboxSettingsForm mailbox={mailbox} onDone={() => onOpenChange(false)} onDeleted={onDeleted} />
      </DialogContent>
    </Dialog>
  );
}

/** 转发到哪个目标（或不转发）、转发后站内留不留一份。单个邮箱的设置和邮箱管理里的批量转发共用 */
export function ForwardFields({
  choices,
  targetId,
  onTargetChange,
  keep,
  onKeepChange,
  onLeave,
}: {
  choices: { id: number; email: string }[];
  targetId: number | null;
  onTargetChange: (id: number | null) => void;
  keep: boolean;
  onKeepChange: (keep: boolean) => void;
  /** 点"管理转发目标"去设置页时，先把弹窗关掉 */
  onLeave: () => void;
}) {
  const { t } = useTranslation();
  const selectId = useId();
  return (
    <>
      <div className="grid gap-1.5">
        <label htmlFor={selectId} className="font-medium text-sm">
          {t("mailbox.forwardTo")}
        </label>
        {/* 选项的值不能是空字符串，"不转发"用 none 代替 */}
        <Select
          value={String(targetId ?? "none")}
          onValueChange={(next) => onTargetChange(next === "none" ? null : Number(next))}
        >
          <SelectTrigger id={selectId}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">{t("mailbox.forwardNone")}</SelectItem>
            {choices.map((target) => (
              <SelectItem key={target.id} value={String(target.id)}>
                {target.email}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-muted-foreground text-xs">
          {t("mailbox.forwardHint")}
          {t("common.gap")}
          <Link {...settingsLink("forward")} onClick={onLeave} className={linkClass}>
            {t("mailbox.forwardManage")}
          </Link>
        </p>
      </div>
      {targetId === null ? null : (
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <p className="font-medium text-sm">{t("mailbox.forwardKeep")}</p>
            <p className="mt-0.5 text-muted-foreground text-xs">
              {keep ? t("mailbox.forwardKeepOn") : t("mailbox.forwardKeepOff")}
            </p>
          </div>
          <Switch checked={keep} onCheckedChange={onKeepChange} label={t("mailbox.forwardKeep")} className="mt-0.5" />
        </div>
      )}
    </>
  );
}

function MailboxSettingsForm({
  mailbox,
  onDone,
  onDeleted,
}: {
  mailbox: Mailbox;
  onDone: () => void;
  onDeleted?: () => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const update = useUpdateMailbox();
  const remove = useDeleteMailbox();
  const targets = useForwardTargets();
  const [memo, setMemo] = useState(mailbox.memo);
  const [paused, setPaused] = useState(mailbox.paused);
  const [forwardTargetId, setForwardTargetId] = useState(mailbox.forwardTargetId);
  const [forwardKeep, setForwardKeep] = useState(mailbox.forwardKeep);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const memoId = useId();
  // 只能选验证过的；这个邮箱现在用着的那个不管怎样都留在选项里
  const choices = (targets.data ?? []).filter((target) => target.verified || target.id === mailbox.forwardTargetId);
  const stats = useQuery({
    queryKey: ["mailboxes", mailbox.id, "stats"],
    queryFn: () => fetchMailboxStats(mailbox.id),
    enabled: deleting,
    staleTime: 0,
    gcTime: 0,
  });
  const fail = (cause: unknown) => setError(t(fallbackErrorKey(cause)));

  if (deleting) {
    const count = stats.data?.messages;
    return (
      <>
        <DialogHeader>
          <DialogTitle className="break-all">{t("mailbox.deleteTitle", { address: mailbox.address })}</DialogTitle>
          <DialogDescription>
            {count === undefined
              ? stats.isError
                ? t("common.failed")
                : t("mailbox.deleteCounting")
              : count > 0
                ? t("mailbox.deleteBody", { count })
                : t("mailbox.deleteBodyEmpty")}
          </DialogDescription>
        </DialogHeader>
        <ErrorText>{error}</ErrorText>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setDeleting(false)}>
            {t("common.cancel")}
          </Button>
          <Button
            type="button"
            disabled={count === undefined || remove.isPending}
            onClick={() =>
              remove.mutate(mailbox.id, {
                onSuccess: () => {
                  onDone();
                  if (onDeleted) onDeleted();
                  else void navigate({ to: "/admin" });
                },
                onError: fail,
              })
            }
          >
            {count ? t("mailbox.deleteAction", { count }) : t("mailbox.deleteActionEmpty")}
          </Button>
        </DialogFooter>
      </>
    );
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    update.mutate(
      { id: mailbox.id, memo: memo.trim(), paused, forwardTargetId, forwardKeep },
      {
        onSuccess: onDone,
        onError: (cause) =>
          errorCode(cause) === "target_not_verified" ? setError(t("mailbox.forwardNotVerified")) : fail(cause),
      },
    );
  };

  return (
    <form onSubmit={submit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{t("mailbox.settingsTitle")}</DialogTitle>
        <DialogDescription className="meta-text break-all text-[13px]">{mailbox.address}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-1.5">
        <label htmlFor={memoId} className="font-medium text-sm">
          {t("mailbox.memo")}
        </label>
        <Input
          id={memoId}
          value={memo}
          maxLength={MEMO_MAX}
          onChange={(event) => setMemo(event.target.value)}
          className="bg-card"
        />
      </div>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-medium text-sm">{t("mailbox.paused")}</p>
          <p className="mt-0.5 text-muted-foreground text-xs">{t("mailbox.pausedHint")}</p>
        </div>
        <Switch checked={paused} onCheckedChange={setPaused} label={t("mailbox.paused")} className="mt-0.5" />
      </div>
      <fieldset className="grid gap-3 border-t pt-4">
        <legend className="sr-only">{t("mailbox.forward")}</legend>
        <ForwardFields
          choices={choices}
          targetId={forwardTargetId}
          onTargetChange={setForwardTargetId}
          keep={forwardKeep}
          onKeepChange={setForwardKeep}
          onLeave={onDone}
        />
      </fieldset>
      <ErrorText>{error}</ErrorText>
      <DialogFooter className="sm:items-center">
        <button
          type="button"
          onClick={() => {
            setError(null);
            setDeleting(true);
          }}
          className="rounded-sm py-2 text-destructive text-sm underline decoration-destructive/30 underline-offset-4 outline-none hover:decoration-destructive focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:mr-auto sm:py-0"
        >
          {t("mailbox.deleteMailbox")}
        </button>
        <Button type="button" variant="outline" onClick={onDone}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" disabled={update.isPending}>
          {t("common.save")}
        </Button>
      </DialogFooter>
    </form>
  );
}
