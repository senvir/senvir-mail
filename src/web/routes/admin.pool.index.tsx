import { createFileRoute, Link } from "@tanstack/react-router";
import { Ghost, Search, Trash2, X } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { CopyIcon } from "@/components/copy";
import { IconAction } from "@/components/icon-action";
import { LiveDot } from "@/components/live-dot";
import { EmptyState, PageHeader } from "@/components/page";
import { DeletePoolDialog, type PoolTarget, PromoteDialog } from "@/components/pool-dialogs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatListTime, splitAddress } from "@/lib/format";
import { useDebounced } from "@/lib/hooks";
import { type PoolItem, usePoolList, useUpdatePoolMemo } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { MEMO_MAX } from "../../shared/rules";

export const Route = createFileRoute("/admin/pool/")({
  component: PoolPage,
});

/**
 * 匿名池：匿名页生成过的所有地址，不管是谁生成的。
 * 能搜地址或备注、直接在行里写备注、勾选一批删除、把一个地址转成长期邮箱；点地址进去看它的邮件。
 */
function PoolPage() {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const q = useDebounced(query.trim(), 300);
  const list = usePoolList(q);
  const items = useMemo(() => list.data?.pages.flatMap((page) => page.items) ?? [], [list.data]);
  const total = list.data?.pages[0]?.total;

  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
  // 只认还在列表里的勾选（地址被删掉或搜索词变了之后，它的勾选自然作废）
  const pickedItems = useMemo(() => items.filter((item) => picked.has(item.id)), [items, picked]);
  const picking = pickedItems.length > 0;
  const allPicked = picking && pickedItems.length === items.length;
  const togglePick = (id: number) =>
    setPicked((current) => {
      const copy = new Set(current);
      if (!copy.delete(id)) copy.add(id);
      return copy;
    });

  const [promoting, setPromoting] = useState<PoolTarget | null>(null);
  const [promoteOpen, setPromoteOpen] = useState(false);
  const [deleting, setDeleting] = useState<PoolTarget[]>([]);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const askDelete = (targets: PoolTarget[]) => {
    setDeleting(targets);
    setDeleteOpen(true);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title={t("pool.title")} description={t("pool.description")} actions={<LiveDot />} />

      <div className="flex h-12 shrink-0 items-center gap-3 border-b pr-2 pl-4 md:pr-4 md:pl-6">
        <input
          type="checkbox"
          aria-label={t("pool.selectAll")}
          disabled={items.length === 0}
          checked={allPicked}
          ref={(el) => {
            if (el) el.indeterminate = picking && !allPicked;
          }}
          onChange={() => setPicked(allPicked ? new Set() : new Set(items.map((item) => item.id)))}
          className="size-3.5 shrink-0 cursor-pointer accent-primary disabled:cursor-default"
        />
        {picking ? (
          <>
            <span className="min-w-0 flex-1 truncate text-[13px] text-foreground-2">
              {t("pool.selected", { count: pickedItems.length })}
            </span>
            <Button type="button" variant="outline" size="sm" onClick={() => askDelete(pickedItems)}>
              <Trash2 />
              {t("pool.deleteManyAction", { count: pickedItems.length })}
            </Button>
            <IconAction icon={X} label={t("inbox.clearSelection")} onClick={() => setPicked(new Set())} />
          </>
        ) : (
          <>
            <div className="relative min-w-0 flex-1 md:max-w-xs">
              <Search className="pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t("pool.searchPlaceholder")}
                aria-label={t("pool.searchLabel")}
                className="h-8 bg-card pr-2 pl-8 shadow-none md:text-[13px]"
              />
            </div>
            <span className="flex-1 max-md:hidden" />
            {total === undefined ? null : (
              <span className="mr-2 shrink-0 text-muted-foreground text-xs">{t("pool.count", { count: total })}</span>
            )}
          </>
        )}
      </div>

      {list.isPending ? (
        <p className="p-6 text-center text-muted-foreground text-sm">{t("common.loading")}</p>
      ) : list.isError ? (
        <div className="flex flex-col items-center gap-3 p-6 text-center text-muted-foreground text-sm">
          <p>{t("pool.loadFailed")}</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void list.refetch()}>
            {t("common.retry")}
          </Button>
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-1 items-center justify-center overflow-y-auto p-6">
          {q ? (
            <p className="text-muted-foreground text-sm">{t("pool.noMatch")}</p>
          ) : (
            <EmptyState icon={Ghost} title={t("pool.emptyTitle")} body={t("pool.emptyBody")}>
              <Button asChild variant="outline">
                <Link to="/">{t("nav.openAnon")}</Link>
              </Button>
            </EmptyState>
          )}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <ul className="divide-y border-b">
            {items.map((item) => (
              <PoolRow
                key={item.id}
                item={item}
                picked={picked.has(item.id)}
                onPick={() => togglePick(item.id)}
                onPromote={() => {
                  setPromoting(item);
                  setPromoteOpen(true);
                }}
                onDelete={() => askDelete([item])}
              />
            ))}
          </ul>
          {list.hasNextPage ? (
            <div className="flex justify-center py-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={list.isFetchingNextPage}
                onClick={() => void list.fetchNextPage()}
              >
                {list.isFetchingNextPage ? t("common.loading") : t("pool.loadMore")}
              </Button>
            </div>
          ) : null}
        </div>
      )}

      <PromoteDialog target={promoting} open={promoteOpen} onOpenChange={setPromoteOpen} />
      <DeletePoolDialog
        targets={deleting}
        open={deleteOpen}
        onOpenChange={setDeleteOpen}
        onDeleted={() => setPicked(new Set())}
      />
    </div>
  );
}

function PoolRow({
  item,
  picked,
  onPick,
  onPromote,
  onDelete,
}: {
  item: PoolItem;
  picked: boolean;
  onPick: () => void;
  onPromote: () => void;
  onDelete: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [local, domain] = splitAddress(item.address);
  const time = (ms: number) => formatListTime(ms, i18n.language, t("time.yesterday"));
  const mine = item.owner === "me";

  return (
    <li
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5 pr-2 pl-4 hover:bg-foreground/4 md:pr-4 md:pl-6",
        picked && "bg-foreground/4",
      )}
    >
      <input
        type="checkbox"
        checked={picked}
        onChange={onPick}
        aria-label={t("pool.selectOne", { address: item.address })}
        className="size-3.5 shrink-0 cursor-pointer accent-primary"
      />
      <div className="min-w-0 flex-1 basis-60">
        <div className="flex items-center gap-1.5">
          <Link
            to="/admin/pool/$addressId"
            params={{ addressId: String(item.id) }}
            className="meta-text min-w-0 truncate rounded-sm font-medium text-sm underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            {local}
            <span className="font-normal text-muted-foreground">{domain}</span>
          </Link>
          <CopyIcon text={item.address} label={t("inbox.copyAddress")} />
          <span
            title={mine ? t("pool.ownerMeHint") : t("pool.ownerVisitorHint")}
            className={cn(
              "inline-flex h-5 shrink-0 items-center rounded-sm border px-1.5 text-[11px] leading-none",
              mine ? "border-transparent bg-primary text-primary-foreground" : "text-foreground-2",
            )}
          >
            {mine ? t("pool.ownerMe") : t("pool.ownerVisitor")}
          </span>
        </div>
        <p className="mt-0.5 flex flex-wrap gap-x-3 text-muted-foreground text-xs">
          <span>{t("pool.mails", { count: item.messages })}</span>
          <span>{t("pool.created", { time: time(item.createdAt) })}</span>
          {item.lastMailAt === null ? null : <span>{t("pool.lastMail", { time: time(item.lastMailAt) })}</span>}
        </p>
      </div>
      <MemoInput item={item} />
      <Button type="button" variant="outline" size="sm" onClick={onPromote}>
        {t("pool.promote")}
      </Button>
      <IconAction icon={Trash2} label={t("pool.delete")} onClick={onDelete} />
    </li>
  );
}

/** 行里的备注：直接在这儿打字，点到别处或者按回车就保存了，没有单独的保存按钮 */
function MemoInput({ item }: { item: PoolItem }) {
  const { t } = useTranslation();
  const save = useUpdatePoolMemo();
  // 正在改的时候才有值；没在改就显示服务器上的备注
  const [draft, setDraft] = useState<string | null>(null);

  const commit = () => {
    if (draft === null) return;
    const memo = draft.trim();
    if (memo === item.memo) return setDraft(null);
    // 等列表拉回来（里面已经是新备注）再放手，中间不会闪回旧的
    save.mutate({ id: item.id, memo }, { onSettled: () => setDraft(null) });
  };

  return (
    <Input
      value={draft ?? item.memo}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
      maxLength={MEMO_MAX}
      placeholder={t("pool.memoPlaceholder")}
      aria-label={t("pool.memoLabel", { address: item.address })}
      className="h-8 w-full border-transparent bg-transparent px-2 shadow-none hover:border-input focus-visible:bg-card sm:w-52 md:text-[13px] dark:bg-transparent"
    />
  );
}
