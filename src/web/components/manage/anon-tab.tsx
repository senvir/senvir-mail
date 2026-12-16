import { Link } from "@tanstack/react-router";
import { Ghost, Plus, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { NewAnonDialog } from "@/components/anon/new-anon-dialog";
import { CopyIcon } from "@/components/copy";
import { IconAction } from "@/components/icon-action";
import { addressLinkClass, MemoInput } from "@/components/manage/memo-input";
import { PickBar, PickBox, usePicked } from "@/components/manage/pick-bar";
import { EmptyState, LoadFailed, SearchField } from "@/components/page";
import { Loading } from "@/components/page-pending";
import { DeletePoolDialog, type PoolTarget, PromoteDialog } from "@/components/pool-dialogs";
import { Button } from "@/components/ui/button";
import { formatListTime } from "@/lib/format";
import { useDebounced } from "@/lib/hooks";
import { type PoolItem, usePoolList, useSplitAddress, useUpdatePoolMemo } from "@/lib/queries";
import { cn } from "@/lib/utils";

/**
 * 邮箱管理 · 匿名：匿名页生成过的所有地址，不管是谁生成的。
 * 能搜地址或备注、直接在行里写备注、勾选一批删除、把一个地址转成长期邮箱；点地址进去看它的邮件。
 */
export function AnonTab() {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const q = useDebounced(query.trim(), 300);
  const list = usePoolList(q);
  const items = useMemo(() => list.data?.pages.flatMap((page) => page.items) ?? [], [list.data]);
  const picks = usePicked(items);

  const [promoting, setPromoting] = useState<PoolTarget | null>(null);
  const [promoteOpen, setPromoteOpen] = useState(false);
  const [deleting, setDeleting] = useState<PoolTarget[]>([]);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const askDelete = (targets: PoolTarget[]) => {
    setDeleting(targets);
    setDeleteOpen(true);
  };

  return (
    <>
      <PickBar
        picks={picks}
        total={items.length}
        actions={
          <Button type="button" variant="outline" size="sm" onClick={() => askDelete(picks.pickedItems)}>
            <Trash2 />
            {t("pool.deleteManyAction", { count: picks.pickedItems.length })}
          </Button>
        }
      >
        <SearchField
          value={query}
          onChange={setQuery}
          placeholder={t("pool.searchPlaceholder")}
          label={t("pool.searchLabel")}
          className="md:max-w-xs"
        />
        <span className="flex-1 max-md:hidden" />
        <Button type="button" variant="outline" size="sm" onClick={() => setCreating(true)}>
          <Plus />
          <span className="max-sm:sr-only">{t("nav.newAnon")}</span>
        </Button>
      </PickBar>

      {list.isPending ? (
        <Loading />
      ) : list.isError ? (
        <LoadFailed text={t("pool.loadFailed")} onRetry={() => void list.refetch()} />
      ) : items.length === 0 ? (
        <div className="flex flex-1 items-center justify-center overflow-y-auto p-6">
          {q ? (
            <p className="text-muted-foreground text-sm">{t("pool.noMatch")}</p>
          ) : (
            <EmptyState icon={Ghost} title={t("pool.emptyTitle")} body={t("pool.emptyBody")}>
              <Button type="button" variant="outline" onClick={() => setCreating(true)}>
                {t("nav.newAnon")}
              </Button>
            </EmptyState>
          )}
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <ul className="mx-auto w-full max-w-3xl divide-y border-b">
            {items.map((item) => (
              <PoolRow
                key={item.id}
                item={item}
                picked={picks.has(item.id)}
                onPick={() => picks.toggle(item.id)}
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

      <NewAnonDialog open={creating} onOpenChange={setCreating} />
      <PromoteDialog target={promoting} open={promoteOpen} onOpenChange={setPromoteOpen} />
      <DeletePoolDialog targets={deleting} open={deleteOpen} onOpenChange={setDeleteOpen} onDeleted={picks.clear} />
    </>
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
  const save = useUpdatePoolMemo();
  const [local, domain] = useSplitAddress()(item.address);
  const time = (ms: number) => formatListTime(ms, i18n.language, t("time.yesterday"));
  const mine = item.owner === "me";

  return (
    <li
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5 pr-2 pl-4 hover:bg-foreground/4 md:pr-4 md:pl-6",
        picked && "bg-foreground/4",
      )}
    >
      <PickBox checked={picked} onChange={onPick} label={t("manage.selectOne", { address: item.address })} />
      <div className="min-w-0 flex-1 basis-60">
        <div className="flex items-center gap-1.5">
          <Link to="/admin/anon/$addressId" params={{ addressId: String(item.id) }} className={addressLinkClass}>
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
      <MemoInput
        address={item.address}
        memo={item.memo}
        onSave={(memo, done) => save.mutate({ id: item.id, memo }, { onSettled: done })}
      />
      <Button type="button" variant="outline" size="sm" onClick={onPromote}>
        {t("pool.promote")}
      </Button>
      <IconAction icon={Trash2} label={t("pool.delete")} onClick={onDelete} />
    </li>
  );
}
