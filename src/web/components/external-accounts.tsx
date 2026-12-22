import { FolderInput, Pause, Play, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import {
  DeleteExternalDialog,
  DeleteExternalManyDialog,
  MoveExternalDialog,
  MoveExternalManyDialog,
} from "@/components/external-dialogs";
import { ExternalRow } from "@/components/external-row";
import { BatchButton, PickBar, usePicked } from "@/components/manage/pick-bar";
import { SearchField } from "@/components/page";
import { ToggleGroup } from "@/components/toggle-group";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { fallbackErrorKey } from "@/lib/api";
import { categoryLabel } from "@/lib/categories";
import { type Category, type ExternalAccount, useExternalBatch } from "@/lib/queries";
import { cn } from "@/lib/utils";

type StatusFilter = "all" | ExternalAccount["status"];
const STATUS_ORDER = ["ok", "reauth", "paused", "error"] as const;

/**
 * 「已接入的邮箱」列表：上面一行概况兼状态筛选（一共几个、各状态几个，点「需要重新授权」只看出问题的号），
 * 能搜地址和备注、按分类筛；勾选几个号以后，一起改分类、暂停、恢复、删除。
 * 筛选都在页面上做（列表本来就整个在页面上），不用再问服务器。
 */
export function ExternalAccounts({
  accounts,
  categories,
  onReauth,
}: {
  accounts: readonly ExternalAccount[];
  categories: readonly Category[];
  onReauth: (account: ExternalAccount) => void;
}) {
  const { t } = useTranslation();
  const batch = useExternalBatch();
  const [status, setStatus] = useState<StatusFilter>("all");
  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [moving, setMoving] = useState<ExternalAccount[] | null>(null);
  const [deleting, setDeleting] = useState<ExternalAccount[] | null>(null);

  const counts = useMemo(() => {
    const result = { ok: 0, reauth: 0, paused: 0, error: 0 };
    for (const account of accounts) result[account.status] += 1;
    return result;
  }, [accounts]);
  // 筛的那个状态一个号也没有了（比如最后一个"需要重新授权"修好了）：回到看全部
  const active: StatusFilter = status !== "all" && counts[status] === 0 ? "all" : status;
  const items = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const categoryId = categoryFilter === "all" ? null : Number(categoryFilter);
    return accounts.filter(
      (account) =>
        (active === "all" || account.status === active) &&
        (categoryId === null || account.categoryId === categoryId) &&
        (!needle || account.address.includes(needle) || account.memo.toLowerCase().includes(needle)),
    );
  }, [accounts, active, query, categoryFilter]);
  // 勾选一变，上一次批量操作没成功的提示就不再算数
  const picks = usePicked(items, batch.reset);
  const picked = picks.pickedItems;

  const run = (action: "pause" | "resume", from: (account: ExternalAccount) => boolean) => {
    const ids = picked.filter(from).map((account) => account.id);
    if (ids.length > 0) batch.mutate({ action, ids });
  };

  const options = [
    { value: "all" as const, label: <Count name={t("external.filter.all")} count={accounts.length} /> },
    ...STATUS_ORDER.filter((key) => counts[key] > 0).map((key) => ({
      value: key,
      label: <Count name={t(`external.status.${key}`)} count={counts[key]} alert={key === "reauth"} />,
    })),
  ];

  return (
    <div className="grid gap-3">
      <ToggleGroup value={active} options={options} onChange={setStatus} label={t("external.filter.status")} />
      <div className="-mx-1 overflow-hidden rounded-md border bg-card md:-mx-2">
        <PickBar
          picks={picks}
          total={items.length}
          className="max-w-none pr-3 pl-3 md:pr-4 md:pl-4"
          error={batch.error ? t(fallbackErrorKey(batch.error)) : null}
          actions={
            <>
              {picked.some((account) => account.status !== "paused") ? (
                <BatchButton
                  icon={<Pause />}
                  label={t("external.pause")}
                  onClick={() => run("pause", (account) => account.status !== "paused")}
                />
              ) : null}
              {picked.some((account) => account.status === "paused") ? (
                <BatchButton
                  icon={<Play />}
                  label={t("external.resume")}
                  onClick={() => run("resume", (account) => account.status === "paused")}
                />
              ) : null}
              <BatchButton
                icon={<FolderInput />}
                label={t("external.moveCategory")}
                onClick={() => setMoving(picked)}
              />
              <BatchButton icon={<Trash2 />} label={t("external.remove")} onClick={() => setDeleting(picked)} />
            </>
          }
        >
          <SearchField
            value={query}
            onChange={setQuery}
            placeholder={t("external.filter.search")}
            label={t("external.filter.searchLabel")}
          />
          <Select value={categoryFilter} onValueChange={setCategoryFilter}>
            <SelectTrigger aria-label={t("manage.filterCategory")} className="h-8 w-28 shrink-0 text-[13px] sm:w-32">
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
        </PickBar>
        {items.length === 0 ? (
          <p className="px-4 py-8 text-center text-muted-foreground text-sm">{t("external.filter.noMatch")}</p>
        ) : (
          <ul className="divide-y">
            {items.map((account) => (
              <ExternalRow
                key={account.id}
                account={account}
                categories={categories}
                onReauth={() => onReauth(account)}
                picked={picks.has(account.id)}
                onPick={() => picks.toggle(account.id)}
              />
            ))}
          </ul>
        )}
      </div>
      {moving?.length === 1 ? (
        <MoveExternalDialog
          account={moving[0] as ExternalAccount}
          categories={categories}
          onClose={() => setMoving(null)}
          onMoved={() => picks.clear()}
        />
      ) : moving ? (
        <MoveExternalManyDialog accounts={moving} categories={categories} onClose={() => setMoving(null)} />
      ) : null}
      {deleting?.length === 1 ? (
        <DeleteExternalDialog account={deleting[0] as ExternalAccount} onClose={() => setDeleting(null)} />
      ) : deleting ? (
        <DeleteExternalManyDialog accounts={deleting} onClose={() => setDeleting(null)} />
      ) : null}
    </div>
  );
}

/** 状态按钮上的字：名字加个数；出问题的（需要重新授权）数字用红色 */
function Count({ name, count, alert = false }: { name: string; count: number; alert?: boolean }) {
  return (
    <>
      {name} <span className={cn("meta-text font-medium", alert && "text-destructive")}>{count}</span>
    </>
  );
}
