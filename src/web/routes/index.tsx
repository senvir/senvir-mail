import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { Lock } from "lucide-react";
import { useTranslation } from "react-i18next";

import { AnonGate } from "@/components/anon/gate";
import { AnonWorkspace } from "@/components/anon/workspace";
import { Brand } from "@/components/brand";
import { EmptyState } from "@/components/page";
import { LanguageSelect, ThemeSelect } from "@/components/prefs";
import { Button } from "@/components/ui/button";
import { useAnonState } from "@/lib/anon";
import { mailSearch, validateMailSearch } from "@/lib/mail-search";

export const Route = createFileRoute("/")({
  validateSearch: validateMailSearch,
  component: HomePage,
});

/**
 * 首页 = 匿名页（临时邮箱）。一打开先问服务器"我现在算谁"，再决定显示什么：
 * - 管理员没设口令：不对外开放，只有登录后的管理员能用；
 * - 设了口令、这个浏览器还没输过：先输口令；
 * - 输过口令的访客、或者登录着的管理员：直接用。
 */
function HomePage() {
  const { t } = useTranslation();
  const state = useAnonState();
  const { mail } = Route.useSearch();
  const navigate = Route.useNavigate();
  const access = state.data?.access;

  // 全新部署：还没人设过密码，先去走首次引导
  if (state.data?.fresh) return <Navigate to="/admin" replace />;

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <header className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 border-b bg-sidebar px-4 py-2 md:px-6">
        <div className="flex items-center gap-3">
          <Brand />
          <span className="text-[13px] text-muted-foreground max-sm:hidden">{t("anon.badge")}</span>
        </div>
        <div className="ml-auto flex items-center gap-1">
          <LanguageSelect label={t("prefs.language")} variant="ghost" collapse />
          <ThemeSelect label={t("prefs.appearance")} variant="ghost" collapse />
          <Button asChild variant="outline" size="sm" className="ml-1">
            <Link to="/admin">{access === "admin" ? t("anon.enterAdmin") : t("nav.adminLogin")}</Link>
          </Button>
        </div>
      </header>

      {!state.data ? (
        <main className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-muted-foreground text-sm">
          {state.isError ? (
            <>
              <p role="alert">{t("anon.loadFailed")}</p>
              <Button type="button" variant="outline" size="sm" onClick={() => void state.refetch()}>
                {t("common.retry")}
              </Button>
            </>
          ) : (
            <p role="status">{t("common.loading")}</p>
          )}
        </main>
      ) : access === "closed" ? (
        <main className="flex flex-1 items-center justify-center px-4 py-10">
          <EmptyState icon={Lock} title={t("anon.closedTitle")} body={t("anon.closedBody")} />
        </main>
      ) : access === "locked" ? (
        <AnonGate />
      ) : (
        <AnonWorkspace
          state={state.data}
          mailId={mail ?? null}
          onOpenMail={(id, options) => void navigate({ search: mailSearch(id), replace: options?.replace })}
        />
      )}
    </div>
  );
}
