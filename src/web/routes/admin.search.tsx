import { createFileRoute, redirect } from "@tanstack/react-router";
import { Search, SearchX } from "lucide-react";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { useGlobalSearch } from "@/components/global-search";
import { ListHeading } from "@/components/list-heading";
import { MailView } from "@/components/mail/mail-view";
import { EmptyState } from "@/components/page";
import { type MailSearch, mailSearch, validateMailSearch } from "@/lib/mail-search";
import type { MailScope } from "@/lib/queries";

/** 搜索词（最多 100 个字，和后端一致）和正在看的那封信都记在网址里，刷新、前进后退都不会丢 */
interface SearchPageSearch extends MailSearch {
  q?: string;
}

export const Route = createFileRoute("/admin/search")({
  validateSearch: (search: Record<string, unknown>): SearchPageSearch => {
    const q = typeof search.q === "string" ? search.q.trim().slice(0, 100) : "";
    return { ...validateMailSearch(search), ...(q ? { q } : {}) };
  },
  // 没有搜索词就没有可看的结果，回收件箱
  beforeLoad: ({ search }) => {
    if (!search.q) throw redirect({ to: "/admin", replace: true });
  },
  component: SearchPage,
});

/**
 * 全局搜索的结果页：所有邮箱、所有分类（含未认领，回收站除外）里匹配的邮件，列表样式和收件箱一样。
 * 搜索词在工具栏上，点一下回到搜索弹窗改词。
 */
function SearchPage() {
  const { t } = useTranslation();
  const { q = "", mail } = Route.useSearch();
  const navigate = Route.useNavigate();
  const open = useGlobalSearch();
  const scope = useMemo<MailScope>(() => ({ kind: "search", q }), [q]);
  return (
    <MailView
      scope={scope}
      selectedId={mail ?? null}
      onSelect={(id, { replace }) => void navigate({ search: { q, ...mailSearch(id) }, replace })}
      title={<ListHeading title={<h1 className="font-medium text-base">{t("search.resultsTitle")}</h1>} />}
      toolbar={
        <button
          type="button"
          title={t("search.editTerm")}
          aria-label={t("search.editTermLabel", { q })}
          onClick={() => open(q)}
          className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md border bg-card px-2 text-left text-[13px] outline-none transition-colors hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <Search className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">{q}</span>
        </button>
      }
      empty={<EmptyState icon={SearchX} title={t("search.noResultsTitle")} body={t("search.noResultsBody", { q })} />}
    />
  );
}
