import { Link } from "@tanstack/react-router";
import { Ellipsis, FolderInput, Forward, MailPlus, Pause, Play, Plus, Settings2, Trash2 } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { CategorySelect } from "@/components/category-select";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { CopyIcon } from "@/components/copy";
import { ErrorText } from "@/components/form";
import { ForwardFields, MailboxSettingsDialog, NewMailboxDialog } from "@/components/mailbox-dialogs";
import { addressLinkClass, Chip, MemoInput } from "@/components/manage/memo-input";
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
import { errorCode, fallbackErrorKey } from "@/lib/api";
import { categoryLabel } from "@/lib/categories";
import { splitAddress } from "@/lib/format";
import {
  type Mailbox,
  useBatchMailboxes,
  useCategories,
  useDeleteMailboxes,
  useForwardTargets,
  useMailboxes,
  useMailboxTotals,
  useUpdateMailbox,
} from "@/lib/queries";
import { cn } from "@/lib/utils";
import { INBOX_CATEGORY_ID } from "../../../shared/rules";

const NO_MAILBOXES: Mailbox[] = [];

/**
 * 邮箱管理 · 邮箱：所有正式邮箱。能按分类筛选；勾选一批一起暂停/恢复收信、统一转发、移到别的分类、删除；
 * 行里直接改备注，行尾「⋯」打开邮箱设置、移到别的分类或删除。
 */
export function MailboxesTab() {
  const { t } = useTranslation();
  const mailboxes = useMailboxes();
  const totals = useMailboxTotals().data;
  const categories = useCategories().data ?? [];
  const targets = useForwardTargets();
  const batch = useBatchMailboxes();
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const all = mailboxes.data ?? NO_MAILBOXES;
  const categoryName = (id: number | null) => {
    const category = categories.find((item) => item.id === id);
    return category ? categoryLabel(category, t("nav.inbox")) : "";
  };
  // 邮箱列表本来就整个在页面上（侧栏也用它），搜索和按分类筛就在这儿做，不用再问服务器
  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const categoryId = categoryFilter === "all" ? null : Number(categoryFilter);
    return all.filter(
      (m) =>
        (categoryId === null || m.categoryId === categoryId) &&
        (!q || m.address.includes(q) || m.memo.toLowerCase().includes(q)),
    );
  }, [all, query, categoryFilter]);
  // 勾选一变，上一次暂停、恢复没成功的提示就不再算数
  const picks = usePicked(items, batch.reset);
  const picked = picks.pickedItems;
  const emailOf = (id: number | null) => targets.data?.find((target) => target.id === id)?.email;

  const [creating, setCreating] = useState(false);
  const [forwarding, setForwarding] = useState(false);
  const [moving, setMoving] = useState<Mailbox[] | null>(null);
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
        error={batch.error ? t(fallbackErrorKey(batch.error)) : null}
        actions={
          <>
            {picked.some((m) => !m.paused) ? (
              <BatchButton icon={<Pause />} label={t("manage.pause")} onClick={() => setPaused(true)} />
            ) : null}
            {picked.some((m) => m.paused) ? (
              <BatchButton icon={<Play />} label={t("manage.resume")} onClick={() => setPaused(false)} />
            ) : null}
            <BatchButton icon={<Forward />} label={t("manage.forward")} onClick={() => setForwarding(true)} />
            <BatchButton icon={<FolderInput />} label={t("manage.move")} onClick={() => setMoving(picked)} />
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
        <Select value={categoryFilter} onValueChange={setCategoryFilter}>
          <SelectTrigger aria-label={t("manage.filterCategory")} className="h-8 w-32 shrink-0 text-[13px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("manage.allCategories")}</SelectItem>
            {categories.map((category) => (
              <SelectItem key={category.id} value={String(category.id)}>
                {categoryLabel(category, t("nav.inbox"))}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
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
          {query.trim() || categoryFilter !== "all" ? (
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
                categoryName={categoryName(mailbox.categoryId)}
                messages={totals?.get(mailbox.id)}
                forwardTo={emailOf(mailbox.forwardTargetId)}
                picked={picks.has(mailbox.id)}
                onPick={() => picks.toggle(mailbox.id)}
                onSettings={() => {
                  setSettingsId(mailbox.id);
                  setSettingsOpen(true);
                }}
                onMove={() => setMoving([mailbox])}
                onDelete={() => askDelete([mailbox])}
              />
            ))}
          </ul>
        </div>
      )}

      <NewMailboxDialog open={creating} onOpenChange={setCreating} />
      <ForwardDialog mailboxes={picked} open={forwarding} onOpenChange={setForwarding} />
      <MoveDialog mailboxes={moving ?? []} open={moving !== null} onOpenChange={(open) => !open && setMoving(null)} />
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
  categoryName,
  messages,
  forwardTo,
  picked,
  onPick,
  onSettings,
  onMove,
  onDelete,
}: {
  mailbox: Mailbox;
  categoryName: string;
  /** 有几封信；还没数出来时不显示 */
  messages: number | undefined;
  forwardTo: string | undefined;
  picked: boolean;
  onPick: () => void;
  onSettings: () => void;
  onMove: () => void;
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
          {categoryName ? <Chip title={t("mailbox.category")}>{categoryName}</Chip> : null}
          {mailbox.paused ? <Chip>{t("nav.paused")}</Chip> : null}
          {mailbox.unread > 0 ? <Chip solid>{t("nav.unread", { count: mailbox.unread })}</Chip> : null}
        </div>
        <p className="mt-0.5 flex flex-wrap gap-x-3 text-muted-foreground text-xs">
          {messages === undefined ? null : <span>{t("pool.mails", { count: messages })}</span>}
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
        onSave={(memo) => save.mutateAsync({ id: mailbox.id, memo })}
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
          <DropdownMenuItem onSelect={onMove}>
            <FolderInput />
            {t("manage.move")}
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
      <ForwardFields
        choices={verified}
        targetId={targetId}
        onTargetChange={setChosen}
        keep={keep}
        onKeepChange={setKeep}
        onLeave={onDone}
      />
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

/** 把选中的一个或一批邮箱移到别的分类 */
function MoveDialog({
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
          <DialogTitle>{t("manage.moveTitle", { count: mailboxes.length })}</DialogTitle>
          <DialogDescription>{t("manage.moveBody")}</DialogDescription>
        </DialogHeader>
        {/* 表单放在里面一层：每次打开都从头选、没有上次残留的分类和报错 */}
        {open ? <MoveForm mailboxes={mailboxes} onDone={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function MoveForm({ mailboxes, onDone }: { mailboxes: Mailbox[]; onDone: () => void }) {
  const { t } = useTranslation();
  const categories = useCategories().data ?? [];
  const batch = useBatchMailboxes();
  const [target, setTarget] = useState(INBOX_CATEGORY_ID);
  const [error, setError] = useState<string | null>(null);

  const save = () => {
    setError(null);
    batch.mutate(
      { ids: mailboxes.map((m) => m.id), categoryId: target },
      {
        onSuccess: onDone,
        onError: (cause) => setError(t(fallbackErrorKey(cause))),
      },
    );
  };

  return (
    <div className="grid gap-4">
      <CategorySelect value={target} onChange={setTarget} categories={categories} ariaLabel={t("manage.moveTo")} />
      <ErrorText>{error}</ErrorText>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          {t("common.cancel")}
        </Button>
        <Button type="button" disabled={batch.isPending} onClick={save}>
          {t("manage.moveAction")}
        </Button>
      </DialogFooter>
    </div>
  );
}

/** 删除一个或一批邮箱前的确认：写明一共会删掉多少封邮件（回收站里的也算） */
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
  const totals = useMailboxTotals();
  const many = mailboxes.length > 1;
  // 还没数出来时不让删：不能在不知道有几封信的情况下说"没有邮件"
  const perMailbox = totals.data;
  const count = perMailbox ? mailboxes.reduce((sum, m) => sum + (perMailbox.get(m.id) ?? 0), 0) : undefined;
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
        count === undefined
          ? t(totals.isError ? "common.failed" : "common.loading")
          : many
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
          : count
            ? t("mailbox.deleteAction", { count })
            : t("mailbox.deleteActionEmpty")
      }
      pending={remove.isPending || count === undefined}
      onConfirm={() => remove.mutateAsync(mailboxes.map((m) => m.id)).then(onDeleted)}
    />
  );
}
