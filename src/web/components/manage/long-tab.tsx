import { Link } from "@tanstack/react-router";
import { Ellipsis, Forward, MailPlus, Pause, Play, Plus, Settings2, Trash2 } from "lucide-react";
import { type ReactNode, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { CopyIcon } from "@/components/copy";
import { ErrorText, linkClass } from "@/components/form";
import { MailboxSettingsDialog, NewMailboxDialog } from "@/components/mailbox-dialogs";
import { addressLinkClass, MemoInput } from "@/components/manage/memo-input";
import { PickBar, PickBox, usePicked } from "@/components/manage/pick-bar";
import { EmptyState, LoadFailed, SearchField } from "@/components/page";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { errorCode, fallbackErrorKey } from "@/lib/api";
import { splitAddress } from "@/lib/format";
import {
  type Mailbox,
  useBatchMailboxes,
  useDeleteMailboxes,
  useForwardTargets,
  useMailboxes,
  useUpdateMailbox,
} from "@/lib/queries";
import { settingsLink } from "@/lib/settings-tabs";
import { cn } from "@/lib/utils";

const NO_MAILBOXES: Mailbox[] = [];

/**
 * 邮箱管理 · 长期：勾选一批一起暂停/恢复收信、统一设置转发、删除；行里直接改备注，行尾「⋯」打开邮箱设置或删除。
 * 批量操作点了就生效（暂停、恢复不弹确认，随时能改回去），删除先确认。
 */
export function LongTab() {
  const { t } = useTranslation();
  const mailboxes = useMailboxes();
  const targets = useForwardTargets();
  const batch = useBatchMailboxes();
  const [query, setQuery] = useState("");
  const all = mailboxes.data ?? NO_MAILBOXES;
  // 邮箱列表本来就整个在页面上（侧栏也用它），搜索就在这儿筛，不用再问服务器
  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? all.filter((m) => m.address.includes(q) || m.memo.toLowerCase().includes(q)) : all;
  }, [all, query]);
  const picks = usePicked(items);
  const picked = picks.pickedItems;
  const emailOf = (id: number | null) => targets.data?.find((target) => target.id === id)?.email;

  const [creating, setCreating] = useState(false);
  const [forwarding, setForwarding] = useState(false);
  const [deleting, setDeleting] = useState<Mailbox[]>([]);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [settingsId, setSettingsId] = useState<number | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsFor = all.find((m) => m.id === settingsId);
  const askDelete = (list: Mailbox[]) => {
    setDeleting(list);
    setDeleteOpen(true);
  };
  const setPaused = (paused: boolean) =>
    batch.mutate({ ids: picked.filter((m) => m.paused !== paused).map((m) => m.id), paused });

  return (
    <>
      <PickBar
        picks={picks}
        total={items.length}
        actions={
          <>
            {picked.some((m) => !m.paused) ? (
              <BatchButton icon={<Pause />} label={t("manage.pause")} onClick={() => setPaused(true)} />
            ) : null}
            {picked.some((m) => m.paused) ? (
              <BatchButton icon={<Play />} label={t("manage.resume")} onClick={() => setPaused(false)} />
            ) : null}
            <BatchButton icon={<Forward />} label={t("manage.forward")} onClick={() => setForwarding(true)} />
            <BatchButton icon={<Trash2 />} label={t("manage.delete")} onClick={() => askDelete(picked)} />
          </>
        }
      >
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder={t("pool.searchPlaceholder")}
          label={t("nav.filterLabel")}
          className="md:max-w-xs"
        />
        <span className="flex-1 max-md:hidden" />
        <Button type="button" variant="outline" size="sm" onClick={() => setCreating(true)}>
          <Plus />
          <span className="max-sm:sr-only">{t("nav.newMailbox")}</span>
        </Button>
      </PickBar>

      {mailboxes.isPending ? (
        <Loading />
      ) : mailboxes.isError ? (
        <LoadFailed text={t(fallbackErrorKey(mailboxes.error))} onRetry={() => void mailboxes.refetch()} />
      ) : items.length === 0 ? (
        <div className="flex flex-1 items-center justify-center overflow-y-auto p-6">
          {query.trim() ? (
            <p className="text-muted-foreground text-sm">{t("nav.noMatch")}</p>
          ) : (
            <EmptyState icon={MailPlus} title={t("inbox.noMailboxesTitle")} body={t("inbox.noMailboxesBody")}>
              <Button type="button" variant="outline" onClick={() => setCreating(true)}>
                {t("nav.newMailbox")}
              </Button>
            </EmptyState>
          )}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <ul className="mx-auto w-full max-w-3xl divide-y border-b">
            {items.map((mailbox) => (
              <MailboxRow
                key={mailbox.id}
                mailbox={mailbox}
                forwardTo={emailOf(mailbox.forwardTargetId)}
                picked={picks.has(mailbox.id)}
                onPick={() => picks.toggle(mailbox.id)}
                onSettings={() => {
                  setSettingsId(mailbox.id);
                  setSettingsOpen(true);
                }}
                onDelete={() => askDelete([mailbox])}
              />
            ))}
          </ul>
        </div>
      )}

      <NewMailboxDialog open={creating} onOpenChange={setCreating} />
      <ForwardDialog mailboxes={picked} open={forwarding} onOpenChange={setForwarding} />
      <DeleteMailboxesDialog
        mailboxes={deleting}
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        onDeleted={picks.clear}
      />
      {settingsFor ? (
        <MailboxSettingsDialog
          mailbox={settingsFor}
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          onDeleted={picks.clear}
        />
      ) : null}
    </>
  );
}

/** 批量操作的按钮：手机上只剩图标，把位置让给"已选 N 个" */
function BatchButton({ icon, label, onClick }: { icon: ReactNode; label: string; onClick: () => void }) {
  return (
    <Button type="button" variant="outline" size="sm" onClick={onClick} title={label} className="max-sm:px-2">
      {icon}
      <span className="max-sm:sr-only">{label}</span>
    </Button>
  );
}

function MailboxRow({
  mailbox,
  forwardTo,
  picked,
  onPick,
  onSettings,
  onDelete,
}: {
  mailbox: Mailbox;
  forwardTo: string | undefined;
  picked: boolean;
  onPick: () => void;
  onSettings: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const save = useUpdateMailbox();
  const [local, domain] = splitAddress(mailbox.address);

  return (
    <li
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5 pr-2 pl-4 hover:bg-foreground/4 md:pr-4 md:pl-6",
        picked && "bg-foreground/4",
      )}
    >
      <PickBox checked={picked} onChange={onPick} label={t("manage.selectOne", { address: mailbox.address })} />
      <div className="min-w-0 flex-1 basis-60">
        <div className="flex items-center gap-1.5">
          <Link to="/admin/mailbox/$mailboxId" params={{ mailboxId: String(mailbox.id) }} className={addressLinkClass}>
            {local}
            <span className="font-normal text-muted-foreground">{domain}</span>
          </Link>
          <CopyIcon text={mailbox.address} label={t("inbox.copyAddress")} />
          {mailbox.paused ? <Chip>{t("nav.paused")}</Chip> : null}
          {mailbox.unread > 0 ? <Chip solid>{t("nav.unread", { count: mailbox.unread })}</Chip> : null}
        </div>
        <p className="mt-0.5 flex flex-wrap gap-x-3 text-muted-foreground text-xs">
          <span>{t("pool.mails", { count: mailbox.messages })}</span>
          {forwardTo ? (
            <span className="min-w-0 truncate">
              {t(mailbox.forwardKeep ? "inbox.forwardNote" : "inbox.forwardOnlyNote", { email: forwardTo })}
            </span>
          ) : null}
        </p>
      </div>
      <MemoInput
        address={mailbox.address}
        memo={mailbox.memo}
        onSave={(memo, done) => save.mutate({ id: mailbox.id, memo }, { onSettled: done })}
      />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={t("address.more")}
            title={t("address.more")}
            className="size-8 text-muted-foreground"
          >
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={onSettings}>
            <Settings2 />
            {t("manage.settings")}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onDelete}>
            <Trash2 />
            {t("manage.delete")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
}

function Chip({ children, solid = false }: { children: ReactNode; solid?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 shrink-0 items-center rounded-sm border px-1.5 text-[11px] leading-none",
        solid ? "border-transparent bg-primary text-primary-foreground" : "text-foreground-2",
      )}
    >
      {children}
    </span>
  );
}

/** 给选中的邮箱统一设置转发：选一个验证过的目标（或不转发），选要不要在站内留一份。会替掉它们各自原来的设置 */
function ForwardDialog({
  mailboxes,
  open,
  onOpenChange,
}: {
  mailboxes: Mailbox[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("manage.forwardTitle", { count: mailboxes.length })}</DialogTitle>
          <DialogDescription>{t("manage.forwardBody")}</DialogDescription>
        </DialogHeader>
        {/* 表单放在里面一层：每次打开都从头选 */}
        {open ? <ForwardForm mailboxes={mailboxes} onDone={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function ForwardForm({ mailboxes, onDone }: { mailboxes: Mailbox[]; onDone: () => void }) {
  const { t } = useTranslation();
  const targets = useForwardTargets();
  const batch = useBatchMailboxes();
  const verified = (targets.data ?? []).filter((target) => target.verified);
  const [chosen, setChosen] = useState<number | null | undefined>(undefined);
  const [keep, setKeep] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const selectId = useId();
  // 没动过就默认第一个验证过的目标；一个都没有就是"不转发"
  const targetId = chosen === undefined ? (verified[0]?.id ?? null) : chosen;

  if (targets.isPending) return <Loading />;

  const save = () => {
    setError(null);
    batch.mutate(
      { ids: mailboxes.map((m) => m.id), forwardTargetId: targetId, forwardKeep: keep },
      {
        onSuccess: onDone,
        onError: (cause) =>
          setError(
            errorCode(cause) === "target_not_verified" ? t("mailbox.forwardNotVerified") : t(fallbackErrorKey(cause)),
          ),
      },
    );
  };

  return (
    <div className="grid gap-4">
      <div className="grid gap-1.5">
        <label htmlFor={selectId} className="font-medium text-sm">
          {t("mailbox.forwardTo")}
        </label>
        <Select
          value={String(targetId ?? "none")}
          onValueChange={(next) => setChosen(next === "none" ? null : Number(next))}
        >
          <SelectTrigger id={selectId}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">{t("mailbox.forwardNone")}</SelectItem>
            {verified.map((target) => (
              <SelectItem key={target.id} value={String(target.id)}>
                {target.email}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="text-muted-foreground text-xs">
          {t("mailbox.forwardHint")}
          {t("common.gap")}
          <Link {...settingsLink("forward")} onClick={onDone} className={linkClass}>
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
          <Switch checked={keep} onCheckedChange={setKeep} label={t("mailbox.forwardKeep")} className="mt-0.5" />
        </div>
      )}
      <ErrorText>{error}</ErrorText>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          {t("common.cancel")}
        </Button>
        <Button type="button" disabled={batch.isPending} onClick={save}>
          {t("manage.forwardApply", { count: mailboxes.length })}
        </Button>
      </DialogFooter>
    </div>
  );
}

/** 删除一个或一批长期邮箱前的确认：写明一共会删掉多少封邮件（回收站里的也算） */
function DeleteMailboxesDialog({
  mailboxes,
  open,
  onOpenChange,
  onDeleted,
}: {
  mailboxes: Mailbox[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted: () => void;
}) {
  const { t } = useTranslation();
  const remove = useDeleteMailboxes();
  const many = mailboxes.length > 1;
  const count = mailboxes.reduce((sum, m) => sum + m.messages, 0);
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        many
          ? t("manage.deleteManyTitle", { count: mailboxes.length })
          : t("mailbox.deleteTitle", { address: mailboxes[0]?.address ?? "" })
      }
      body={
        many
          ? count > 0
            ? t("manage.deleteManyBody", { count })
            : t("manage.deleteManyBodyEmpty")
          : count > 0
            ? t("mailbox.deleteBody", { count })
            : t("mailbox.deleteBodyEmpty")
      }
      confirmLabel={
        many
          ? t("manage.deleteManyAction", { count: mailboxes.length })
          : count > 0
            ? t("mailbox.deleteAction", { count })
            : t("mailbox.deleteActionEmpty")
      }
      pending={remove.isPending}
      onConfirm={() =>
        remove.mutate(
          mailboxes.map((m) => m.id),
          { onSuccess: onDeleted, onSettled: () => onOpenChange(false) },
        )
      }
    />
  );
}
