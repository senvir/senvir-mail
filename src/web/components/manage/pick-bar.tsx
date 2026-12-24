import { X } from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { IconAction } from "@/components/icon-action";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * 列表里的勾选。只认还在列表里的（地址被删掉或搜索词变了之后，它的勾选自然作废）。
 * onChange：勾选一变就调，比如清掉上一次批量操作没成功的提示
 */
export function usePicked<T extends { id: number }>(items: T[], onChange?: () => void) {
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
  const pickedItems = useMemo(() => items.filter((item) => picked.has(item.id)), [items, picked]);
  const all = pickedItems.length > 0 && pickedItems.length === items.length;
  const change = (next: (current: ReadonlySet<number>) => ReadonlySet<number>) => {
    onChange?.();
    setPicked(next);
  };
  return {
    pickedItems,
    has: (id: number) => picked.has(id),
    toggle: (id: number) =>
      change((current) => {
        const copy = new Set(current);
        if (!copy.delete(id)) copy.add(id);
        return copy;
      }),
    toggleAll: () => change(() => (all ? new Set() : new Set(items.map((item) => item.id)))),
    clear: () => change(() => new Set()),
    all,
  };
}

/**
 * 邮箱管理各栏顶上那一条：最左边是全选。没勾的时候放搜索框（children）；
 * 勾了以后换成"已选 N 个"和批量操作（actions），右边一个叉取消选择。
 * 批量操作没成功时，"已选 N 个"那里换成红字提示（error）
 */
export function PickBar({
  picks,
  total,
  actions,
  error,
  className,
  children,
}: {
  picks: ReturnType<typeof usePicked>;
  total: number;
  actions: ReactNode;
  error?: string | null;
  /** 里面那一排的样式：不在整页宽的管理页里用（比如放进设置页的框里）时改边距和宽度 */
  className?: string;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const count = picks.pickedItems.length;
  return (
    <div className="flex h-12 shrink-0 items-center border-b">
      <div className={cn("mx-auto flex w-full max-w-3xl items-center gap-3 pr-2 pl-4 md:pr-4 md:pl-6", className)}>
        <input
          type="checkbox"
          aria-label={t("manage.selectAll")}
          disabled={total === 0}
          checked={picks.all}
          ref={(el) => {
            if (el) el.indeterminate = count > 0 && !picks.all;
          }}
          onChange={picks.toggleAll}
          className="size-3.5 shrink-0 cursor-pointer accent-primary disabled:cursor-default"
        />
        {count > 0 ? (
          <>
            {error ? (
              <span role="alert" className="min-w-0 flex-1 truncate text-[13px] text-destructive">
                {error}
              </span>
            ) : (
              <span className="min-w-0 flex-1 truncate text-[13px] text-foreground-2">
                {t("manage.selected", { count })}
              </span>
            )}
            {actions}
            <IconAction icon={X} label={t("inbox.clearSelection")} onClick={picks.clear} />
          </>
        ) : (
          children
        )}
      </div>
    </div>
  );
}

/** 行首的勾选框 */
export function PickBox({ checked, onChange, label }: { checked: boolean; onChange: () => void; label: string }) {
  return (
    <input
      type="checkbox"
      checked={checked}
      onChange={onChange}
      aria-label={label}
      className="size-3.5 shrink-0 cursor-pointer accent-primary"
    />
  );
}

/** 批量操作的按钮：手机上只剩图标，把位置让给"已选 N 个" */
export function BatchButton({ icon, label, onClick }: { icon: ReactNode; label: string; onClick: () => void }) {
  return (
    <Button type="button" variant="outline" size="sm" onClick={onClick} title={label} className="max-sm:px-2">
      {icon}
      <span className="max-sm:sr-only">{label}</span>
    </Button>
  );
}
