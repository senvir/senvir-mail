import { createFileRoute, Link, Navigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { AnonWorkspace } from "@/components/anon/workspace";
import { Brand } from "@/components/brand";
import { LanguageSelect, ThemeSelect } from "@/components/prefs";
import { Button } from "@/components/ui/button";
import { useAnonState } from "@/lib/anon";
import { mailSearch, validateMailSearch } from "@/lib/mail-search";
import { useAuthState } from "@/lib/queries";

export const Route = createFileRoute("/")({
  validateSearch: validateMailSearch,
  component: HomePage,
});

/**
 * 首页 = 临时邮箱页。必须登录才能用：没登录去后台（全新部署在那边走首次引导，否则是登录页）。
 */
function HomePage() {
  const { t } = useTranslation();
  const auth = useAuthState();
  const state = useAnonState(auth.data?.authed === true);
  const { mail } = Route.useSearch();
  const navigate = Route.useNavigate();

  if (auth.data && !auth.data.authed) return <Navigate to="/admin" replace />;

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
            <Link to="/admin">{t("anon.enterAdmin")}</Link>
          </Button>
        </div>
      </header>

      {!auth.data || !state.data ? (
        <main className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-muted-foreground text-sm">
          {auth.isError || state.isError ? (
            <>
              <p role="alert">{t("anon.loadFailed")}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  void auth.refetch();
                  void state.refetch();
                }}
              >
                {t("common.retry")}
              </Button>
            </>
          ) : (
            <p role="status">{t("common.loading")}</p>
          )}
        </main>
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
