import * as DialogPrimitive from "@radix-ui/react-dialog";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, Outlet, useMatchRoute, useRouter, useRouterState } from "@tanstack/react-router";
import { Menu, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { AdminSidebar } from "@/components/admin-sidebar";
import { AuthNotice, LoginScreen, SetupScreen } from "@/components/auth-screens";
import { Brand } from "@/components/brand";
import { linkClass } from "@/components/form";
import { GlobalSearchProvider } from "@/components/global-search";
import { Onboarding } from "@/components/onboarding";
import { Button } from "@/components/ui/button";
import { DialogOverlay } from "@/components/ui/dialog";
import { RefreshBanner } from "@/components/update";
import { DESKTOP_QUERY } from "@/lib/hooks";
import type { MailSearch } from "@/lib/mail-search";
import { refreshExternalData, refreshMailData, refreshOnNewMail, useAuthState, useCounts } from "@/lib/queries";
import { useRealtime } from "@/lib/realtime";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/admin")({
  component: AdminGate,
});

/**
 * 后台的门：全新部署 → 首次引导（从设密码开始，中途刷新接着走）；密码被手动清掉了 → 重新设密码；
 * 没登录 → 登录（忘记密码的重置表单也在登录页里）；登录了才看得到后台。
 * 真正的把关在后端（每个接口都验登录），这里只决定显示哪个页面。
 */
function AdminGate() {
  const { t } = useTranslation();
  const auth = useAuthState();
  const state = auth.data;
  if (!state) {
    if (auth.isError) return <AuthNotice text={t("auth.checkFailed")} onRetry={() => void auth.refetch()} />;
    // 问登录状态通常只要一眨眼：先留白，不闪一行字
    return (
      <div role="status" className="min-h-dvh bg-background">
        <span className="sr-only">{t("auth.checking")}</span>
      </div>
    );
  }
  // 引导第 1 步设完密码后状态会从"没密码"变成"已登录、第 2 步"，两种情况都要落在同一个 <Onboarding>
  // 上（不能重新挂载）：它记着刚设的密码，第 2 步给密钥加锁时要用
  if (state.onboarding !== null && (state.authed || !state.hasPassword)) {
    return <Onboarding initialStep={state.onboarding} />;
  }
  if (!state.hasPassword) return <SetupScreen />;
  if (!state.authed) return <LoginScreen totp={state.totp} reset={state.reset} />;
  return (
    <GlobalSearchProvider>
      <AdminLayout />
    </GlobalSearchProvider>
  );
}

/** 后台骨架：电脑上左侧固定侧边栏，手机上是抽屉（顶部菜单按钮打开）。 */
function AdminLayout() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [drawerOpen, setDrawerOpen] = useState(false);

  // 后台开着就保持实时连接：来了新邮件，或者断线后重新连上，都把邮件列表和各处的数字重新拉一遍
  useRealtime(true, {
    onMail: () => refreshOnNewMail(queryClient),
    onExternal: () => void refreshExternalData(queryClient),
    onResume: () => void refreshMailData(queryClient),
  });

  // 手机上正在读信时，读信区自己有"返回"那一排，顶上这条就让出来
  const reading = useRouterState({ select: (state) => (state.location.search as MailSearch).mail != null });

  // 数据库写满时（新邮件在被拒收），后台每一页顶上都挂一条提醒；设置里"存储与清理"那一页自己有更详细的那条，就不重复了
  const matchRoute = useMatchRoute();
  const onStorageTab = Boolean(matchRoute({ to: "/admin/settings/$tab", params: { tab: "storage" } }));
  const full = useCounts().data?.storage.level === "full" && !onStorageTab;

  // 进了后台就在空闲时把后台各页的代码先下好：网速慢时点到哪一页都能立刻显示，不用干等下载。
  // 下载失败不要紧，真点过去时路由会再下一次
  const router = useRouter();
  useEffect(() => {
    const timer = window.setTimeout(() => {
      for (const route of Object.values(router.routesById)) {
        if (route.id.startsWith("/admin")) router.loadRouteChunk(route)?.catch(() => {});
      }
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [router]);

  // 抽屉开着的时候把窗口拉宽到电脑的宽度：抽屉自己收起来，不然页面会被它锁住
  useEffect(() => {
    const desktop = window.matchMedia(DESKTOP_QUERY);
    const onChange = () => {
      if (desktop.matches) setDrawerOpen(false);
    };
    desktop.addEventListener("change", onChange);
    return () => desktop.removeEventListener("change", onChange);
  }, []);

  return (
    <div className="flex h-dvh overflow-hidden bg-background text-foreground">
      <aside className="hidden w-62 shrink-0 border-sidebar-border border-r bg-sidebar text-sidebar-foreground md:block">
        <AdminSidebar />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <DialogPrimitive.Root open={drawerOpen} onOpenChange={setDrawerOpen}>
          <header
            className={cn(
              "flex h-12 shrink-0 items-center gap-1 border-b bg-sidebar px-2 md:hidden",
              reading && "hidden",
            )}
          >
            <DialogPrimitive.Trigger asChild>
              <Button variant="ghost" size="icon" aria-label={t("nav.openMenu")}>
                <Menu />
              </Button>
            </DialogPrimitive.Trigger>
            <Brand />
          </header>
          <DialogPrimitive.Portal>
            <DialogOverlay className="z-40 md:hidden" />
            <DialogPrimitive.Content
              aria-describedby={undefined}
              // 打开时焦点落在抽屉本身，而不是里面第一个按钮（否则一打开就弹出"新建邮箱"的提示）
              onOpenAutoFocus={(event) => {
                event.preventDefault();
                if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus();
              }}
              // 从抽屉里点了搜索：焦点已经在搜索框里，抽屉收起后别再把它抢回"打开导航"按钮
              onCloseAutoFocus={(event) => {
                if (document.activeElement?.closest('[role="dialog"]')) event.preventDefault();
              }}
              className="data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left fixed inset-y-0 left-0 z-40 w-64 max-w-[85vw] border-sidebar-border border-r bg-sidebar text-sidebar-foreground outline-none data-[state=closed]:animate-out data-[state=open]:animate-in md:hidden"
            >
              <DialogPrimitive.Title className="sr-only">{t("nav.label")}</DialogPrimitive.Title>
              <AdminSidebar onNavigate={() => setDrawerOpen(false)} />
            </DialogPrimitive.Content>
          </DialogPrimitive.Portal>
        </DialogPrimitive.Root>
        <main className="flex min-h-0 flex-1 flex-col">
          {full ? (
            <p
              role="alert"
              className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-destructive/40 border-b bg-destructive/5 px-4 py-2 text-sm md:px-6"
            >
              <TriangleAlert className="size-4 shrink-0 text-destructive" aria-hidden="true" />
              <span className="min-w-0 flex-1">{t("storage.fullBanner")}</span>
              <Link to="/admin/settings/$tab" params={{ tab: "storage" }} className={linkClass}>
                {t("storage.fullBannerLink")}
              </Link>
            </p>
          ) : null}
          <RefreshBanner />
          <Outlet />
        </main>
      </div>
    </div>
  );
}
