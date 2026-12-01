import { type LucideIcon, Search } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** 列表上方的搜索框（收件箱、匿名池、未认领共用）。label 是给读屏用的名字 */
export function SearchField({
  value,
  onChange,
  placeholder,
  label,
  title,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  label: string;
  title?: string;
  className?: string;
}) {
  return (
    <div className={cn("relative min-w-0 flex-1", className)}>
      <Search className="pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={label}
        title={title}
        className="h-8 bg-card pr-2 pl-8 shadow-none md:text-[13px]"
      />
    </div>
  );
}

/** 列表没拉下来时：一句话和一个"重试" */
export function LoadFailed({ text, onRetry }: { text: string; onRetry: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col items-center gap-3 p-6 text-center text-muted-foreground text-sm">
      <p>{text}</p>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        {t("common.retry")}
      </Button>
    </div>
  );
}

/** 后台各页的标题条：标题、一句说明，右侧可以放操作。 */
export function PageHeader({
  title,
  description,
  actions,
  className,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b px-4 py-4 md:px-6", className)}>
      <h1 className="font-medium text-base">{title}</h1>
      {actions ? <div className="ml-auto flex items-center gap-2">{actions}</div> : null}
      {description ? <p className="w-full text-muted-foreground text-sm">{description}</p> : null}
    </div>
  );
}

/** 空状态：一个图标、一句结论、一句接下来会怎样；下面可以放一个"下一步"的按钮。 */
export function EmptyState({
  icon: Icon,
  title,
  body,
  children,
}: {
  icon: LucideIcon;
  title: string;
  body: string;
  children?: ReactNode;
}) {
  return (
    <div className="mx-auto flex max-w-sm flex-col items-center gap-1.5 text-center">
      <div className="mb-2 flex size-10 items-center justify-center rounded-md border bg-card text-muted-foreground">
        <Icon className="size-5" />
      </div>
      <p className="font-medium text-sm">{title}</p>
      <p className="text-balance text-muted-foreground text-sm">{body}</p>
      {children ? <div className="mt-3">{children}</div> : null}
    </div>
  );
}

/** 只有标题和空状态的简单页面（未认领、匿名池、回收站、存储都用它）。 */
export function EmptyPage({
  icon,
  title,
  description,
  emptyTitle,
  emptyBody,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  emptyTitle: string;
  emptyBody: string;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader title={title} description={description} />
      <div className="flex flex-1 items-center justify-center overflow-y-auto p-6">
        <EmptyState icon={icon} title={emptyTitle} body={emptyBody} />
      </div>
    </div>
  );
}
