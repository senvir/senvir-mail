import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * 一排互斥的切换按钮：选中的那个变成白底。邮件列表筛选、地址样式、单词格式快捷按钮、开放 API 接口切换共用这一份，
 * 样式和无障碍属性（role="group" + aria-pressed）只维护在这里。
 * mono：按钮文字用等宽字（显示地址示例的快捷格式用）。
 */
export function ToggleGroup<T extends string>({
  value,
  options,
  onChange,
  label,
  className,
  mono = false,
}: {
  value: T;
  options: readonly { value: T; label: ReactNode }[];
  onChange: (value: T) => void;
  label: string;
  className?: string;
  mono?: boolean;
}) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: 这是一排互斥的切换按钮，不是表单分组
    <div
      role="group"
      aria-label={label}
      className={cn("flex w-fit flex-wrap gap-0.5 rounded-md bg-muted p-0.5", className)}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            "h-7 rounded-sm px-2 text-[13px] text-foreground-2 outline-none transition-[color,background-color,box-shadow] duration-150 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-xs",
            mono && "meta-text",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
