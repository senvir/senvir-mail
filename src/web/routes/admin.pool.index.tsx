import { createFileRoute, redirect } from "@tanstack/react-router";

/** 旧的地址池列表链接：现在是邮箱管理的「邮箱」一栏 */
export const Route = createFileRoute("/admin/pool/")({
  beforeLoad: () => {
    throw redirect({ to: "/admin/manage/$tab", params: { tab: "mailboxes" }, replace: true });
  },
});
