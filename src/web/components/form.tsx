import { ChevronRight } from "lucide-react";
import { type ReactNode, useId } from "react";

import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

/** 表单里的原生下拉框，和输入框配套的样子；高度、字号要不一样时由用的地方再加 */
export const selectClass =
  "h-9 w-full min-w-0 cursor-pointer rounded-md border border-input bg-card px-2 text-base text-foreground outline-none transition-shadow focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm dark:bg-input/30";

/** 多行输入框（粘贴 Cloudflare 密钥用），和单行输入框一个样子 */
export const textareaClass =
  "meta-text block w-full min-w-0 resize-y rounded-md border border-input bg-card px-3 py-2 text-base shadow-xs outline-none transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30";

/** 正文里的文字链接、长得像链接的按钮 */
export const linkClass =
  "rounded-sm text-left text-foreground underline decoration-input underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50";

/** 表单的出错提示；没有错误时什么都不显示 */
export function ErrorText({ children }: { children: string | null }) {
  return children ? (
    <p role="alert" className="text-destructive text-sm">
      {children}
    </p>
  ) : null;
}

/** 一行开关：左边是名字和一句说明，右边是开关。sub 是排在总开关下面的子项，名字不加粗 */
export function SwitchRow({
  label,
  hint,
  checked,
  disabled,
  sub = false,
  onCheckedChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  sub?: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-start gap-4">
      <div className="min-w-0 flex-1">
        <p className={cn("text-sm", !sub && "font-medium")}>{label}</p>
        {hint ? <p className="mt-1 text-muted-foreground text-xs">{hint}</p> : null}
      </div>
      <Switch
        label={label}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
        className="mt-0.5"
      />
    </div>
  );
}

/** 一个表单项：上面是名字，中间是输入框（children 拿到要挂在输入框上的 id），下面可以有一行说明 */
export function Field({
  label,
  hint,
  className,
  children,
}: {
  label: string;
  hint?: ReactNode;
  className?: string;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className={cn("grid content-start gap-1.5", className)}>
      <label htmlFor={id} className="font-medium text-sm">
        {label}
      </label>
      {children(id)}
      {hint ? <p className="text-muted-foreground text-xs">{hint}</p> : null}
    </div>
  );
}

/** 带说明的勾选框：整行都能点 */
export function CheckRow({
  checked,
  onChange,
  disabled,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  label: string;
  hint?: string;
}) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 text-sm has-disabled:cursor-not-allowed has-disabled:opacity-60">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-[3px] size-3.5 shrink-0 cursor-pointer accent-primary"
      />
      <span className="min-w-0">
        <span className="font-medium">{label}</span>
        {hint ? <span className="block text-muted-foreground text-xs">{hint}</span> : null}
      </span>
    </label>
  );
}

/** 默认收起的一段补充内容：点标题展开 */
export function Disclosure({
  title,
  open,
  onToggle,
  className,
  children,
}: {
  title: string;
  /** 给了就由外面控制开合（比如做完之后自动收起） */
  open?: boolean;
  onToggle?: (open: boolean) => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <details
      open={open}
      onToggle={onToggle ? (event) => onToggle(event.currentTarget.open) : undefined}
      className={cn("rounded-md border bg-card px-3 py-2 text-sm", className)}
    >
      <Summary>{title}</Summary>
      <div className="grid gap-3 pt-3 pb-1">{children}</div>
    </details>
  );
}

/**
 * 折叠块（<details>）的标题行：不用浏览器自带的实心小三角，换成全站同款的线条箭头，展开时转向下。
 * 箭头只看自己所在的那个 <details> 开没开，外层不用加 group，套在别的折叠块里也不会跟着转。
 */
export function Summary({ children }: { children: ReactNode }) {
  return (
    <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-sm font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
      <ChevronRight
        aria-hidden="true"
        className="size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none [details[open]>summary>&]:rotate-90"
      />
      {children}
    </summary>
  );
}
