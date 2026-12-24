import { createFileRoute, redirect } from "@tanstack/react-router";
import { Search, SearchX, SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useGlobalSearch } from "@/components/global-search";
import { ListHeading } from "@/components/list-heading";
import { MailView } from "@/components/mail/mail-view";
import { EmptyState } from "@/components/page";
import { SearchConditionChips, SearchConditionsDialog } from "@/components/search-conditions";
import { Button } from "@/components/ui/button";
import { mailSearch, validateMailSearch } from "@/lib/mail-search";
import { type MailScope, useCategories } from "@/lib/queries";
import { termsToText } from "@/lib/search-query";
import { conditionsOf, isEmptyTerms, type SearchTerms, termsFromSearch } from "@/lib/search-terms";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/admin/search")({
  // 搜索词、各项条件和正在看的那封信都记在网址里，刷新、前进后退、收藏都不会丢
  validateSearch: (search: Record<string, unknown>) => ({ ...validateMailSearch(search), ...termsFromSearch(search) }),
  // 字词和条件一个都没有就没有可看的结果，回收件箱
  beforeLoad: ({ search }) => {
    if (isEmptyTerms(termsFromSearch(search))) throw redirect({ to: "/admin", replace: true });
  },
  component: SearchPage,
});

/**
 * 全局搜索的结果页：所有邮箱、所有分类（含已归档、提醒中、未认领，回收站除外）里匹配的邮件，列表样式和收件箱一样。
 * 工具栏上是搜索词（点一下回到搜索弹窗改词）和"条件"按钮，用了的条件在下面排成标签，每个都能单独去掉。
 */
function SearchPage() {
  const { t } = useTranslation();
  // validateSearch 已经把网址读成了条件（加上 mail），拆开用就行
  const { mail, ...terms } = Route.useSearch();
  const navigate = Route.useNavigate();
  const open = useGlobalSearch();
  const categories = useCategories().data ?? [];
  const [editing, setEditing] = useState(false);
  const scope: MailScope = { kind: "search", terms };
  const count = conditionsOf(terms).length;
  // 改条件等于换了一次搜索：记一条新的历史，正在看的邮件放下
  const change = (next: SearchTerms) => void navigate({ search: next });
  return (
    <>
      <MailView
        scope={scope}
        selectedId={mail ?? null}
        onSelect={(id, { replace }) => void navigate({ search: { ...terms, ...mailSearch(id) }, replace })}
        title={<ListHeading title={<h1 className="font-medium text-base">{t("search.resultsTitle")}</h1>} />}
        toolbar={
          <>
            <button
              type="button"
              title={t("search.editTerm")}
              aria-label={terms.q ? t("search.editTermLabel", { q: terms.q }) : t("search.addTerm")}
              // 搜索框里写出字词和全部条件的搜索写法，直接改就行
              onClick={() => open(termsToText(terms, categories, t("nav.inbox")))}
              className="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md border bg-card px-2 text-left text-[13px] outline-none transition-colors hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50"
            >
              <Search className="size-4 shrink-0 text-muted-foreground" />
              <span className={cn("min-w-0 flex-1 truncate", !terms.q && "text-muted-foreground")}>
                {terms.q ?? t("search.addTerm")}
              </span>
            </button>
            <Button type="button" variant="outline" size="sm" className="shrink-0" onClick={() => setEditing(true)}>
              <SlidersHorizontal />
              {t("search.conditions")}
              {count > 0 ? (
                <span className="rounded-full bg-primary px-1.5 text-[11px] text-primary-foreground leading-4">
                  {count}
                </span>
              ) : null}
            </Button>
          </>
        }
        chips={<SearchConditionChips terms={terms} onChange={change} />}
        empty={
          <EmptyState
            icon={SearchX}
            title={t("search.noResultsTitle")}
            // 除了字词还有别的条件时，不能只怪字词没匹配上
            body={
              terms.q && count === 0 ? t("search.noResultsBody", { q: terms.q }) : t("search.noResultsConditionsBody")
            }
          />
        }
      />
      <SearchConditionsDialog open={editing} onOpenChange={setEditing} terms={terms} onApply={change} />
    </>
  );
}
