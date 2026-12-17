import { createFileRoute } from "@tanstack/react-router";

import { CategoryPage } from "@/components/category-page";
import { mailSearch, validateMailSearch } from "@/lib/mail-search";
import { INBOX_CATEGORY_ID } from "../../shared/rules";

export const Route = createFileRoute("/admin/")({
  validateSearch: validateMailSearch,
  component: InboxPage,
});

/** 收件箱：内置的默认分类（id 固定为 1） */
function InboxPage() {
  const { mail } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <CategoryPage
      categoryId={INBOX_CATEGORY_ID}
      mailId={mail ?? null}
      onSelect={(id, { replace }) => void navigate({ search: mailSearch(id), replace })}
    />
  );
}
