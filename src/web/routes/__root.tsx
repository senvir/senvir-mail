import type { QueryClient } from "@tanstack/react-query";
import { createRootRouteWithContext, Link, Outlet } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: Outlet,
  notFoundComponent: NotFound,
});

function NotFound() {
  const { t } = useTranslation();
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-2 bg-background px-6 text-center text-foreground">
      <p className="font-medium text-lg">{t("notFound.title")}</p>
      <p className="text-muted-foreground text-sm">{t("notFound.body")}</p>
      <Link className="mt-2 font-medium text-sm underline decoration-input underline-offset-4" to="/">
        {t("notFound.back")}
      </Link>
    </main>
  );
}
