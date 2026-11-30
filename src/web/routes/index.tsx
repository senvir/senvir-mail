import { createFileRoute, Link } from "@tanstack/react-router";
import { MailPlus } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Brand } from "@/components/brand";
import { EmptyState } from "@/components/page";
import { LanguageSelect, ThemeSelect } from "@/components/prefs";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/")({
  component: HomePage,
});

/** 首页 = 匿名页。第四步才开放生成地址，这里先是诚实的空状态和顶栏。 */
function HomePage() {
  const { t } = useTranslation();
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
            <Link to="/admin">{t("nav.adminLogin")}</Link>
          </Button>
        </div>
      </header>
      <main className="flex flex-1 items-center justify-center px-4 py-10">
        <EmptyState icon={MailPlus} title={t("anon.title")} body={t("anon.body")} />
      </main>
    </div>
  );
}
