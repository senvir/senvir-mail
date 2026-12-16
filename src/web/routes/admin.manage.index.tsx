import { createFileRoute, redirect } from "@tanstack/react-router";

/** 只写 /admin/manage 时去"长期"一栏 */
export const Route = createFileRoute("/admin/manage/")({
  beforeLoad: () => {
    throw redirect({ to: "/admin/manage/$tab", params: { tab: "long" }, replace: true });
  },
});
