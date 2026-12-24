import { useTranslation } from "react-i18next";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { categoryLabel } from "@/lib/categories";
import type { Category } from "@/lib/queries";
import { cn } from "@/lib/utils";

/** 两个分类下拉共用的选项：每个分类一项，收件箱按界面语言显示 */
function CategoryOptions({ categories }: { categories: readonly Category[] }) {
  const { t } = useTranslation();
  return categories.map((category) => (
    <SelectItem key={category.id} value={String(category.id)}>
      {categoryLabel(category, t("nav.inbox"))}
    </SelectItem>
  ));
}

/** 选一个分类的下拉框：收件箱排在最前、按界面语言显示，其余用自建的名字 */
export function CategorySelect({
  id,
  value,
  onChange,
  categories,
  ariaLabel,
}: {
  id?: string;
  value: number;
  onChange: (id: number) => void;
  categories: readonly Category[];
  ariaLabel?: string;
}) {
  return (
    <Select value={String(value)} onValueChange={(next) => onChange(Number(next))}>
      <SelectTrigger id={id} aria-label={ariaLabel}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <CategoryOptions categories={categories} />
      </SelectContent>
    </Select>
  );
}

/** 列表上方按分类筛选的下拉框：第一项是全部分类（value 为 null），其余是各个分类 */
export function CategoryFilter({
  value,
  onChange,
  categories,
  className,
}: {
  value: number | null;
  onChange: (id: number | null) => void;
  categories: readonly Category[];
  /** 触发按钮的宽度 */
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <Select
      value={value === null ? "all" : String(value)}
      onValueChange={(next) => onChange(next === "all" ? null : Number(next))}
    >
      <SelectTrigger aria-label={t("manage.filterCategory")} className={cn("h-8 shrink-0 text-[13px]", className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">{t("manage.allCategories")}</SelectItem>
        <CategoryOptions categories={categories} />
      </SelectContent>
    </Select>
  );
}
