import { useTranslation } from "react-i18next";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { categoryLabel } from "@/lib/categories";
import type { Category } from "@/lib/queries";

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
  const { t } = useTranslation();
  return (
    <Select value={String(value)} onValueChange={(next) => onChange(Number(next))}>
      <SelectTrigger id={id} aria-label={ariaLabel}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {categories.map((category) => (
          <SelectItem key={category.id} value={String(category.id)}>
            {categoryLabel(category, t("nav.inbox"))}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
