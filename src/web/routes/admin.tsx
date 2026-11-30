import { createFileRoute, Outlet } from "@tanstack/react-router";
import { Menu } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { AdminSidebar } from "@/components/admin-sidebar";
import { Brand } from "@/components/brand";
import { Button } from "@/components/ui/button";

export const Route = createFileRoute("/admin")({
  component: AdminLayout,
});

/** 后台骨架：电脑上左侧固定侧边栏，手机上是抽屉（顶部菜单按钮打开）。 */
function AdminLayout() {
  const { t } = useTranslation();
  const [drawerOpen, setDrawerOpen] = useState(false);

  useEffect(() => {
    if (!drawerOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [drawerOpen]);

  return (
    <div className="flex h-dvh overflow-hidden bg-background text-foreground">
      <aside className="hidden w-62 shrink-0 border-sidebar-border border-r bg-sidebar text-sidebar-foreground md:block">
        <AdminSidebar />
      </aside>

      {drawerOpen ? (
        <div className="fixed inset-0 z-40 flex md:hidden">
          <button
            type="button"
            aria-label={t("nav.closeMenu")}
            className="absolute inset-0 cursor-default bg-black/40"
            onClick={() => setDrawerOpen(false)}
          />
          <div className="relative w-64 border-sidebar-border border-r bg-sidebar text-sidebar-foreground">
            <AdminSidebar onNavigate={() => setDrawerOpen(false)} />
          </div>
        </div>
      ) : null}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center gap-1 border-b bg-sidebar px-2 md:hidden">
          <Button variant="ghost" size="icon" aria-label={t("nav.openMenu")} onClick={() => setDrawerOpen(true)}>
            <Menu />
          </Button>
          <Brand />
        </header>
        <main className="flex min-h-0 flex-1 flex-col">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
