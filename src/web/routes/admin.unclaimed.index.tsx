import { createFileRoute, redirect } from "@tanstack/react-router";

/** 以前的未认领列表，现在是邮箱管理的"未认领"一栏 */
export const Route = createFileRoute("/admin/unclaimed/")({
  beforeLoad: () => {
    throw redirect({ to: "/admin/manage/$tab", params: { tab: "unclaimed" }, replace: true });
  },
});
