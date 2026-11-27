import { useQuery } from "@tanstack/react-query";
import { createFileRoute, Link } from "@tanstack/react-router";
import { api } from "@/lib/api";

// 首页 = 匿名页（第四步实现）。现在只是空白页，顺便显示接口和数据库是否正常。
export const Route = createFileRoute("/")({
  component: HomePage,
});

function HomePage() {
  const health = useQuery({
    queryKey: ["health"],
    queryFn: async () => {
      const res = await api.health.$get();
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
  });

  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-4 p-6">
      <h1 className="font-semibold text-3xl">senvir-mail</h1>
      <p className="text-neutral-500 text-sm">
        {health.isPending && "Checking…"}
        {health.isError && `API error: ${health.error.message}`}
        {health.data && `API ok · DB schema: ${health.data.migrations.join(", ") || "none"}`}
      </p>
      <Link to="/admin" className="text-sm underline">
        /admin
      </Link>
    </main>
  );
}
