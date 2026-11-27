import { createFileRoute, Link } from "@tanstack/react-router";

// 后台（第三步实现）
export const Route = createFileRoute("/admin")({
  component: AdminPage,
});

function AdminPage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-4 p-6">
      <h1 className="font-semibold text-3xl">senvir-mail admin</h1>
      <Link to="/" className="text-sm underline">
        /
      </Link>
    </main>
  );
}
