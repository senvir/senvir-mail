import { useQueryClient } from "@tanstack/react-query";
import {
  AlarmClockOff,
  Archive,
  ArchiveRestore,
  ArchiveX,
  Clock,
  Ellipsis,
  ListChecks,
  Mail,
  MailOpen,
  RefreshCw,
  SearchX,
  Star,
  Trash2,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { ShortcutMark } from "@/components/global-search";
import { IconAction } from "@/components/icon-action";
import { MailRow, PickMark } from "@/components/mail/mail-row";
import { ReadingPane } from "@/components/mail/reading-pane";
import { SnoozeDialog } from "@/components/mail/snooze-dialog";
import { EmptyState, LoadFailed, SearchField } from "@/components/page";
import { Loading } from "@/components/page-pending";
import { ToggleGroup } from "@/components/toggle-group";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { isDesktop, useDebounced, useSpinning } from "@/lib/hooks";
import {
  keys,
  leavesScope,
  type MailAction,
  type MailFilter,
  type MailScope,
  useMailAction,
  useMailList,
} from "@/lib/queries";
import { useMailPlace } from "@/lib/use-mail-place";
import { cn } from "@/lib/utils";

const FILTERS = ["all", "unread", "starred"] as const;
const FILTER_LABEL = { all: "inbox.filterAll", unread: "inbox.filterUnread", starred: "inbox.filterStarred" } as const;

/**
 * 收件箱的主体：左边邮件列表，右边读信区。全部邮箱、单个邮箱、星标、回收站和搜索结果共用。
 * 电脑上两栏并排；手机上一次只显示一栏，点开邮件后列表让位给读信区。
 * 现在看的是哪一封记在网址里（由外面的页面传进来），所以刷新、前进后退都不会丢。
 */
export function MailView({
  scope,
  selectedId,
  onSelect,
  title,
  actions,
  toolbar,
  chips,
  empty,
}: {
  scope: MailScope;
  selectedId: number | null;
  onSelect: (id: number | null, options: { replace: boolean }) => void;
  /** 列表头部左边：标题、未读数之类 */
  title: ReactNode;
  /** 列表头部右边、刷新钮之前的操作 */
  actions?: ReactNode;
  /** 换掉工具栏里的搜索框和筛选（搜索结果页用：搜的词是页面定的，不在列表里再筛一遍） */
  toolbar?: ReactNode;
  /** 工具栏下面一行：搜索条件的标签（搜索结果页用） */
  chips?: ReactNode;
  /** 一封邮件都没有时显示什么（搜不到结果时另有说明，不用这个） */
  empty: ReactNode;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const inTrash = scope.kind === "trash";
  const inSnoozed = scope.kind === "snoozed";
  const searching = scope.kind === "search";
  const place = useMailPlace();
  const showFilter = !inTrash && !inSnoozed && scope.kind !== "starred";
  const [filter, setFilter] = useState<MailFilter>("all");
  const [query, setQuery] = useState("");
  const q = useDebounced(query.trim(), 300);
  // 搜索一次只查最近一段，没查完时列表底部是「继续往前搜」；稍后提醒页的搜索不分段
  const segmented = searching || (q !== "" && !inSnoozed);
  // 星标页和搜索结果里什么邮件都有，行上要带"已归档""提醒中"的标记
  const mixed = scope.kind === "starred" || searching;
  const list = useMailList(scope, filter, q);
  const action = useMailAction();
  // 多选是一个单独的状态：点"多选"进入，一封都没选时也还在多选里，点"完成"或按 Esc 才退出。null 就是没在多选
  const [picked, setPicked] = useState<ReadonlySet<number> | null>(null);
  const selecting = picked !== null;
  const [confirmTrash, setConfirmTrash] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [snoozing, setSnoozing] = useState(false);

  const items = useMemo(() => list.data?.pages.flatMap((page) => page.items) ?? [], [list.data]);
  // 只认还在列表里的勾选（邮件被删掉或筛掉之后，它的勾选自然作废）
  const pickedMails = useMemo(() => items.filter((mail) => picked?.has(mail.id)), [items, picked]);
  const pickedIds = useMemo(() => pickedMails.map((mail) => mail.id), [pickedMails]);
  const picking = pickedIds.length > 0;
  const allPicked = picking && pickedIds.length === items.length;
  // 勾选的全是已归档的，按钮是"取消归档"，否则是"归档"；勾的全是未认领的信时归档和稍后提醒都灰掉（未认领的不能归档、不能提醒）
  const unarchiving = picking && pickedMails.every((mail) => mail.archived);
  const organizable = pickedMails.some((mail) => mail.addressKind !== "unclaimed");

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

  // 多选时按 Esc 退出。弹窗、提示框自己用掉的那一下 Esc（它们会标记 defaultPrevented）不算
  useEffect(() => {
    if (!selecting) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) setPicked(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selecting]);

  const runBatch = (name: MailAction, snoozedUntil?: number) => {
    action.mutate({ ids: pickedIds, action: name, snoozedUntil });
    if (leavesScope(scope, name) && selectedId !== null && pickedIds.includes(selectedId)) {
      onSelect(null, { replace: true });
    }
    setPicked(null);
  };

  const refresh = () => {
    void list.refetch();
    void queryClient.invalidateQueries({ queryKey: keys.mailboxes });
  };
  const refreshSpin = useSpinning(list.isRefetching && !list.isFetchingNextPage);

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
          {actions}
          <IconAction icon={RefreshCw} label={t("common.refresh")} onClick={refresh} {...refreshSpin} />
        </header>

        {/* 批量栏有 5 个图标：间距收紧、"全选"只留圆圈（文字在提示里），才放得下"已选 N 封" */}
        <div className={cn("flex h-12 shrink-0 items-center border-b pr-2 pl-3", selecting ? "gap-1" : "gap-2")}>
          {selecting ? (
            <>
              {/* 圆圈和下面每一行的圆圈对齐，位置和平时的"多选"图标一样 */}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t("inbox.selectAll")}
                title={t("inbox.selectAll")}
                aria-pressed={allPicked}
                onClick={() => setPicked(allPicked ? new Set() : new Set(items.map((mail) => mail.id)))}
                className="-ml-1 size-8"
              >
                <PickMark on={allPicked} partial={picking && !allPicked} />
              </Button>
              <span className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground">
                {t("inbox.selected", { count: pickedIds.length })}
              </span>
              {inTrash ? (
                <>
                  <IconAction
                    icon={ArchiveRestore}
                    label={t("inbox.restore")}
                    disabled={!picking}
                    onClick={() => runBatch("restore")}
                  />
                  <IconAction
                    icon={Trash2}
                    label={t("inbox.deleteForever")}
                    disabled={!picking}
                    onClick={() => setConfirmDelete(true)}
                  />
                </>
              ) : (
                <>
                  {/* 稍后提醒页里的信本来就不算未读，也不归档（到点会回分类），所以只有星标、改时间、取消提醒、删除 */}
                  {inSnoozed ? null : (
                    <>
                      <IconAction
                        icon={MailOpen}
                        label={t("inbox.markRead")}
                        disabled={!picking}
                        onClick={() => runBatch("read")}
                      />
                      <IconAction
                        icon={Mail}
                        label={t("inbox.markUnread")}
                        disabled={!picking}
                        onClick={() => runBatch("unread")}
                      />
                    </>
                  )}
                  <IconAction
                    icon={Star}
                    label={t("inbox.star")}
                    disabled={!picking}
                    onClick={() => runBatch("star")}
                  />
                  {inSnoozed ? null : (
                    <IconAction
                      icon={unarchiving ? ArchiveX : Archive}
                      label={t(unarchiving ? "inbox.unarchive" : "inbox.archive")}
                      disabled={!organizable}
                      onClick={() => runBatch(unarchiving ? "unarchive" : "archive")}
                      className="max-md:hidden"
                    />
                  )}
                  <IconAction
                    icon={Clock}
                    label={t(inSnoozed ? "inbox.snoozeChange" : "inbox.snooze")}
                    disabled={!organizable}
                    onClick={() => setSnoozing(true)}
                    className={inSnoozed ? undefined : "max-md:hidden"}
                  />
                  {inSnoozed ? (
                    <IconAction
                      icon={AlarmClockOff}
                      label={t("inbox.snoozeCancel")}
                      disabled={!picking}
                      onClick={() => runBatch("unsnooze")}
                    />
                  ) : null}
                  <IconAction
                    icon={Trash2}
                    label={t("inbox.delete")}
                    disabled={!picking}
                    onClick={() => setConfirmTrash(true)}
                  />
                  {/* 手机上一排放不下这么多图标：归档、稍后提醒收进"⋯" */}
                  {inSnoozed ? null : (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={t("inbox.more")}
                          disabled={!organizable}
                          className="size-8 text-muted-foreground md:hidden"
                        >
                          <Ellipsis />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => runBatch(unarchiving ? "unarchive" : "archive")}>
                          {unarchiving ? <ArchiveX /> : <Archive />}
                          {t(unarchiving ? "inbox.unarchive" : "inbox.archive")}
                        </DropdownMenuItem>
                        <DropdownMenuItem onSelect={() => setSnoozing(true)}>
                          <Clock />
                          {t("inbox.snooze")}
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </>
              )}
              <Button type="button" variant="ghost" size="sm" onClick={() => setPicked(null)}>
                {t("inbox.selectDone")}
              </Button>
            </>
          ) : (
            <>
              <IconAction
                icon={ListChecks}
                label={t("inbox.selectMode")}
                disabled={items.length === 0}
                onClick={() => setPicked(new Set())}
                className="-ml-1"
              />
              {toolbar ?? (
                <>
                  <SearchField
                    value={query}
                    onChange={setQuery}
                    placeholder={t("inbox.searchPlaceholder")}
                    label={t("inbox.searchLabel")}
                    title={t("inbox.searchLabel")}
                    // 框里有字时右边是清除叉，快捷键标记先让出来
                    end={query ? undefined : <ShortcutMark />}
                  />
                  {showFilter ? (
                    <ToggleGroup
                      className="mr-2 shrink-0"
                      label={t("inbox.filterLabel")}
                      value={filter}
                      options={FILTERS.map((value) => ({ value, label: t(FILTER_LABEL[value]) }))}
                      onChange={setFilter}
                    />
                  ) : null}
                </>
              )}
            </>
          )}
        </div>
        {chips}

        {list.isPending ? (
          <Loading />
        ) : list.isError ? (
          <LoadFailed text={t("inbox.loadFailed")} onRetry={() => void list.refetch()} />
        ) : items.length === 0 && !(segmented && list.hasNextPage) ? (
          <div className="flex flex-1 items-center justify-center overflow-y-auto p-6">
            {q || filter !== "all" ? (
              <EmptyState icon={SearchX} title={t("inbox.noResultsTitle")} body={t("inbox.noResultsBody")} />
            ) : (
              empty
            )}
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto">
            {/* 搜索一次只查最近的一段邮件，这一段里可能一封都没有，但后面还有，所以空列表下面也要有"继续"（别处的空列表走上面的空状态） */}
            {items.length === 0 ? (
              <p className="px-6 pt-8 pb-1 text-center text-muted-foreground text-sm">{t("search.notRecentList")}</p>
            ) : null}
            <ul className="divide-y">
              {items.map((mail) => (
                <MailRow
                  key={mail.id}
                  mail={mail}
                  selected={mail.id === selectedId}
                  picked={picked?.has(mail.id) ?? false}
                  selecting={selecting}
                  showTo={scope.kind !== "mailbox"}
                  toLink={scope.kind !== "mailbox"}
                  place={searching ? place(mail) : null}
                  canStar={!inTrash}
                  showArchived={mixed}
                  showSnoozed={inSnoozed ? "time" : mixed ? "tag" : undefined}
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
                  {list.isFetchingNextPage ? t("common.loading") : t(segmented ? "search.continue" : "inbox.loadMore")}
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
          scope={scope}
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

      {/* 只勾了一封时，弹窗里写出它现在的提醒时间 */}
      <SnoozeDialog
        open={snoozing}
        onOpenChange={setSnoozing}
        onPick={(snoozedUntil) => runBatch("snooze", snoozedUntil)}
        current={pickedMails.length === 1 ? pickedMails[0]?.snoozedUntil : null}
      />
      <ConfirmDialog
        open={confirmTrash}
        onOpenChange={setConfirmTrash}
        title={t("inbox.trashConfirmTitle", { count: pickedIds.length })}
        body={t("inbox.trashConfirmBody")}
        confirmLabel={t("inbox.delete")}
        onConfirm={() => {
          setConfirmTrash(false);
          runBatch("trash");
        }}
      />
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
