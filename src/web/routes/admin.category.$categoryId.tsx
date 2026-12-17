import { createFileRoute, redirect } from "@tanstack/react-router";

import { CategoryPage } from "@/components/category-page";
import { mailSearch, validateMailSearch } from "@/lib/mail-search";

export const Route = createFileRoute("/admin/category/$categoryId")({
  validateSearch: validateMailSearch,
  beforeLoad: ({ params }) => {
    if (!/^[1-9]\d{0,15}$/.test(params.categoryId)) throw redirect({ to: "/admin", replace: true });
  },
  component: CategoryRoutePage,
});

/** 一个分类（收件箱之外的自建分类）的邮件列表 */
function CategoryRoutePage() {
  const { categoryId } = Route.useParams();
  const { mail } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <CategoryPage
      categoryId={Number(categoryId)}
      mailId={mail ?? null}
      onSelect={(id, { replace }) => void navigate({ search: mailSearch(id), replace })}
    />
  );
}
