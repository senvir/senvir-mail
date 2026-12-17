import { createFileRoute, redirect } from "@tanstack/react-router";

/** 打开根网址直接进后台（没登录去登录页，全新部署先进首次引导）；原来的临时邮箱首页已经删掉 */
export const Route = createFileRoute("/")({
  beforeLoad: () => {
    throw redirect({ to: "/admin", replace: true });
  },
});
