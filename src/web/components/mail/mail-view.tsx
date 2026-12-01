import { useQueryClient } from "@tanstack/react-query";
import { ArchiveRestore, Mail, MailOpen, RefreshCw, Search, SearchX, Star, Trash2, X } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { IconAction } from "@/components/icon-action";
import { LiveDot } from "@/components/live-dot";
import { MailRow } from "@/components/mail/mail-row";
import { ReadingPane } from "@/components/mail/reading-pane";
import { EmptyState } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { isDesktop, useDebounced } from "@/lib/hooks";
import {
  keys,
  type MailAction,
  type MailFilter,
  type MailScope,
  movesMail,
  useMailAction,
  useMailList,
} from "@/lib/queries";
import { cn } from "@/lib/utils";

const FILTERS = ["all", "unread", "starred"] as const;
const FILTER_LABEL = { all: "inbox.filterAll", unread: "inbox.filterUnread", starred: "inbox.filterStarred" } as const;

/**
 * 收件箱的主体：左边邮件列表，右边读信区。全部邮箱、单个邮箱、回收站三处共用。
 * 电脑上两栏并排；手机上一次只显示一栏，点开邮件后列表让位给读信区。
 * 现在看的是哪一封记在网址里（由外面的页面传进来），所以刷新、前进后退都不会丢。
 */
export function MailView({
  scope,
  selectedId,
  onSelect,
  title,
  actions,
  empty,
}: {
  scope: MailScope;
  selectedId: number | null;
  onSelect: (id: number | null, options: { replace: boolean }) => void;
  /** 列表头部左边：标题、未读数之类 */
  title: ReactNode;
  /** 列表头部右边、刷新钮之前的操作 */
  actions?: ReactNode;
  /** 一封邮件都没有时显示什么（搜不到结果时另有说明，不用这个） */
  empty: ReactNode;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const inTrash = scope.kind === "trash";
  const [filter, setFilter] = useState<MailFilter>("all");
  const [query, setQuery] = useState("");
  const q = useDebounced(query.trim(), 300);
  const list = useMailList(scope, filter, q);
  const action = useMailAction();
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState(false);

  const items = useMemo(() => list.data?.pages.flatMap((page) => page.items) ?? [], [list.data]);
  // 只认还在列表里的勾选（邮件被删掉或筛掉之后，它的勾选自然作废）
  const pickedIds = useMemo(() => items.filter((mail) => picked.has(mail.id)).map((mail) => mail.id), [items, picked]);
  const picking = pickedIds.length > 0;
  const allPicked = picking && pickedIds.length === items.length;

  const index = selectedId === null ? -1 : items.findIndex((mail) => mail.id === selectedId);
  const prev = index > 0 ? items[index - 1] : undefined;
  const next = index >= 0 ? items[index + 1] : undefined;

  const open = (id: number) => onSelect(id, { replace: isDesktop() });
  const togglePick = (id: number) =>
    setPicked((current) => {
      const copy = new Set(current);
      if (!copy.delete(id)) copy.add(id);
      return copy;
    });

  const runBatch = (name: MailAction) => {
    action.mutate({ ids: pickedIds, action: name });
    if (movesMail(name) && selectedId !== null && pickedIds.includes(selectedId)) onSelect(null, { replace: true });
    setPicked(new Set());
  };

  const refresh = () => {
    void list.refetch();
    void queryClient.invalidateQueries({ queryKey: keys.mailboxes });
  };
  const refreshing = list.isRefetching && !list.isFetchingNextPage;

  return (
    <div className="flex min-h-0 flex-1">
      <section
        aria-label={t("inbox.listLabel")}
        className={cn(
          "flex min-w-0 flex-1 flex-col md:w-96 md:max-w-96 md:shrink-0 md:border-r",
          selectedId !== null && "max-md:hidden",
        )}
      >
        <header className="flex h-14 shrink-0 items-center gap-2 border-b pr-2 pl-4">
          {title}
          <span className="flex-1" />
          {/* 回收站不会自己多出邮件，不挂"实时" */}
          {inTrash ? null : <LiveDot className="mr-1" />}
          {actions}
          <IconAction
            icon={RefreshCw}
            label={t("common.refresh")}
            onClick={refresh}
            className={cn(refreshing && "motion-safe:[&_svg]:animate-spin")}
          />
        </header>

        <div className="flex h-12 shrink-0 items-center gap-2 border-b pr-2 pl-3">
          <span className="grid w-4 shrink-0 place-items-center">
            <input
              type="checkbox"
              aria-label={t("inbox.selectAll")}
              disabled={items.length === 0}
              checked={allPicked}
              ref={(el) => {
                if (el) el.indeterminate = picking && !allPicked;
              }}
              onChange={() => setPicked(allPicked ? new Set() : new Set(items.map((mail) => mail.id)))}
              className="size-3.5 cursor-pointer accent-primary disabled:cursor-default"
            />
          </span>
          {picking ? (
            <>
              <span className="min-w-0 flex-1 truncate text-[13px] text-foreground-2">
                {t("inbox.selected", { count: pickedIds.length })}
              </span>
              {inTrash ? (
                <>
                  <IconAction icon={ArchiveRestore} label={t("inbox.restore")} onClick={() => runBatch("restore")} />
                  <IconAction icon={Trash2} label={t("inbox.deleteForever")} onClick={() => setConfirmDelete(true)} />
                </>
              ) : (
                <>
                  <IconAction icon={MailOpen} label={t("inbox.markRead")} onClick={() => runBatch("read")} />
                  <IconAction icon={Mail} label={t("inbox.markUnread")} onClick={() => runBatch("unread")} />
                  <IconAction icon={Star} label={t("inbox.star")} onClick={() => runBatch("star")} />
                  <IconAction icon={Trash2} label={t("inbox.delete")} onClick={() => runBatch("trash")} />
                </>
              )}
              <IconAction icon={X} label={t("inbox.clearSelection")} onClick={() => setPicked(new Set())} />
            </>
          ) : (
            <>
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder={t("inbox.searchPlaceholder")}
                  aria-label={t("inbox.searchLabel")}
                  title={t("inbox.searchLabel")}
                  className="h-8 bg-card pr-2 pl-8 shadow-none md:text-[13px]"
                />
              </div>
              {inTrash ? null : (
                // biome-ignore lint/a11y/useSemanticElements: 这是一组互斥的筛选按钮，不是表单分组
                <div
                  role="group"
                  aria-label={t("inbox.filterLabel")}
                  className="mr-2 flex shrink-0 gap-0.5 rounded-md bg-muted p-0.5"
                >
                  {FILTERS.map((value) => (
                    <button
                      key={value}
                      type="button"
                      aria-pressed={filter === value}
                      onClick={() => setFilter(value)}
                      className="h-7 rounded-sm px-2 text-[13px] text-foreground-2 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-xs"
                    >
                      {t(FILTER_LABEL[value])}
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        {list.isPending ? (
          <p className="p-6 text-center text-muted-foreground text-sm">{t("common.loading")}</p>
        ) : list.isError ? (
          <div className="flex flex-col items-center gap-3 p-6 text-center text-muted-foreground text-sm">
            <p>{t("inbox.loadFailed")}</p>
            <Button type="button" variant="outline" size="sm" onClick={() => void list.refetch()}>
              {t("common.retry")}
            </Button>
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-1 items-center justify-center overflow-y-auto p-6">
            {q || filter !== "all" ? (
              <EmptyState icon={SearchX} title={t("inbox.noResultsTitle")} body={t("inbox.noResultsBody")} />
            ) : (
              empty
            )}
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            <ul>
              {items.map((mail) => (
                <MailRow
                  key={mail.id}
                  mail={mail}
                  selected={mail.id === selectedId}
                  picked={picked.has(mail.id)}
                  picking={picking}
                  showTo={scope.kind !== "mailbox"}
                  canStar={!inTrash}
                  onOpen={() => open(mail.id)}
                  onPick={() => togglePick(mail.id)}
                  onStar={() => action.mutate({ ids: [mail.id], action: mail.isStarred ? "unstar" : "star" })}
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
                  {list.isFetchingNextPage ? t("common.loading") : t("inbox.loadMore")}
                </Button>
              </div>
            ) : null}
          </div>
        )}
      </section>

      <section
        aria-label={t("inbox.paneLabel")}
        className={cn("min-w-0 flex-1 flex-col", selectedId === null ? "hidden md:flex" : "flex")}
      >
        <ReadingPane
          mailId={selectedId}
          onBack={() => onSelect(null, { replace: true })}
          onPrev={prev ? () => onSelect(prev.id, { replace: true }) : null}
          onNext={next ? () => onSelect(next.id, { replace: true }) : null}
          onRemoved={() => {
            // 电脑上接着看下一封（没有就上一封）；手机上回到列表
            const following = isDesktop() ? (next ?? prev) : undefined;
            onSelect(following?.id ?? null, { replace: true });
          }}
        />
      </section>

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={t("trash.deleteConfirmTitle", { count: pickedIds.length })}
        body={t("trash.deleteConfirmBody")}
        confirmLabel={t("inbox.deleteForever")}
        onConfirm={() => {
          setConfirmDelete(false);
          runBatch("delete");
        }}
      />
    </div>
  );
}
