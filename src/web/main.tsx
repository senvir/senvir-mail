import "@fontsource-variable/geist/index.css";
import "@fontsource-variable/geist-mono/index.css";
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRouter, RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./i18n";
import "./index.css";
import "./theme";
import { PagePending } from "./components/page-pending";
import { anonKeys } from "./lib/anon";
import { ApiError } from "./lib/api";
import { keys, needsKey } from "./lib/queries";
import { routeTree } from "./routeTree.gen";

/**
 * 接口说"你现在的身份不作数了"时，重新问一遍现在的状态，页面自己换成该显示的样子：
 * - 登录过期、匿名页的口令失效（接口回 401）、或者管理员把匿名页关了（anon_closed）：
 *   后台换成登录页，匿名页换成输口令的页面或"没有对外开放"；
 * - Cloudflare 密钥过期或被拒绝了：用到密钥的地方回到输密码 / 粘贴密钥。
 */
function onApiError(error: unknown) {
  if (!(error instanceof ApiError)) return;
  if (error.status === 401) void queryClient.invalidateQueries({ queryKey: keys.auth });
  if (error.status === 401 || error.code === "anon_closed") {
    void queryClient.invalidateQueries({ queryKey: anonKeys.state });
  }
  if (needsKey(error)) void queryClient.invalidateQueries({ queryKey: keys.cfKey });
}

const queryClient: QueryClient = new QueryClient({
  queryCache: new QueryCache({ onError: onApiError }),
  mutationCache: new MutationCache({ onError: onApiError }),
  defaultOptions: {
    queries: {
      // 接口明确说"不行"（4xx）时重试也没用；网络抖动才重试
      retry: (count, error) => !(error instanceof ApiError && error.status >= 400 && error.status < 500) && count < 2,
    },
  },
});
const router = createRouter({
  routeTree,
  context: { queryClient },
  // 点了就切过去：目标页的代码还没下载好时，在那一页的位置上转圈，不停在原来的页面上。
  // 不能设成 0：那样同一页换参数（设置换页签、换邮箱）也会先闪一下转圈再放回页面，页面里的副作用会重跑一遍。
  // 转圈自己会晚一点才淡出来，所以不用再强留它多久。后台各页的代码登录后会在空闲时先下好（见 admin.tsx）
  defaultPendingComponent: PagePending,
  defaultPendingMs: 100,
  defaultPendingMinMs: 0,
  // 鼠标停到链接上（手机上是手指按下）就先把那一页下载好，真点下去时多半已经好了
  defaultPreload: "intent",
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

const root = document.getElementById("root");
if (!root) throw new Error("#root not found");

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
