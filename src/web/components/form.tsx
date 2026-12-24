import { ChevronRight, Info } from "lucide-react";
import { type ComponentProps, type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/** 多行输入框（粘贴 Cloudflare 密钥用），和单行输入框一个样子 */
export const textareaClass =
  "meta-text block w-full min-w-0 resize-y rounded-md border border-input bg-card px-3 py-2 text-base shadow-xs outline-none transition-[color,box-shadow] placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-invalid:border-destructive aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30";

/** 正文里的文字链接、长得像链接的按钮 */
export const linkClass =
  "rounded-sm text-left text-foreground underline decoration-input underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50";

/** 在新标签页打开的文字链接，样式同 linkClass；className 里可以再加别的样式 */
export function NewTabLink({ className, ...props }: ComponentProps<"a">) {
  return <a {...props} target="_blank" rel="noreferrer" className={cn(linkClass, className)} />;
}

/** 弹窗底部的删除这类危险操作：长得像链接的按钮，红色下划线 */
export const destructiveLinkClass =
  "rounded-sm py-2 text-destructive text-sm underline decoration-destructive/30 underline-offset-4 outline-none hover:decoration-destructive focus-visible:ring-[3px] focus-visible:ring-ring/50 sm:mr-auto sm:py-0";

/** 表单的出错提示；没有错误时什么都不显示。data-form-error 让设置页保存失败时能找到它、滚过去 */
export function ErrorText({ children }: { children: string | null }) {
  return children ? (
    <p role="alert" data-form-error="" className="text-destructive text-sm">
      {children}
    </p>
  ) : null;
}

/**
 * 名字旁边的 ⓘ：说明平时收着，鼠标移上去、键盘停上去或者手指点一下才出来，页面上不再一行行铺满小字。
 * 手机没有悬停，所以点一下也要能打开（Radix 默认点一下是关）；点别处收起。
 */
export function InfoTip({ text }: { text: string }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger
        type="button"
        aria-label={t("common.moreInfo")}
        onClick={(event) => {
          event.preventDefault();
          setOpen(true);
        }}
        className="inline-flex size-5 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <Info className="size-3.5" aria-hidden="true" />
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4} className="max-w-72 text-pretty">
        {text}
      </TooltipContent>
    </Tooltip>
  );
}

/** 名字加旁边的 ⓘ：表单项、开关、设置块标题共用这一行的排版。children 是名字本身（label、标题等） */
export function FieldLabel({ tip, className, children }: { tip?: string; className?: string; children: ReactNode }) {
  return (
    <div className={cn("flex items-center gap-1", className)}>
      {children}
      {tip ? <InfoTip text={tip} /> : null}
    </div>
  );
}

/** 全站同款的折叠箭头，展开时转向下。open 不给时看它所在的 <details> 开没开（只看自己那一层，套在别的折叠块里也不会跟着转） */
export function DisclosureChevron({ open }: { open?: boolean }) {
  return (
    <ChevronRight
      aria-hidden="true"
      className={cn(
        "size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none",
        open === undefined ? "[details[open]>summary>&]:rotate-90" : open && "rotate-90",
      )}
    />
  );
}

/**
 * 展开收起的一块内容：高度和透明度一起过渡，收起时 inert 让里面的控件不能聚焦。
 * id 给触发它的按钮用（aria-controls）；open 由外面管
 */
export function Collapse({ id, open, children }: { id: string; open: boolean; children: ReactNode }) {
  return (
    <div
      id={id}
      inert={!open}
      aria-hidden={!open}
      className={cn(
        "grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none",
        open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0",
      )}
    >
      {/* 四周多留一点裁剪边距，里面控件的焦点光环不会被裁掉 */}
      <div className="-mx-1 min-h-0 overflow-hidden px-1">{children}</div>
    </div>
  );
}

/**
 * 一行开关：左边是名字（说明收在旁边的 ⓘ 里），右边是开关。sub 是排在总开关下面的子项，名字不加粗。
 * heading 用来换掉左边的名字文字（SwitchGroup 放它的展开按钮）；开关读屏时念的仍是 label
 */
export function SwitchRow({
  label,
  heading,
  hint,
  checked,
  disabled,
  sub = false,
  onCheckedChange,
}: {
  label: string;
  heading?: ReactNode;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  sub?: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex items-center gap-4">
      <FieldLabel tip={hint} className="min-w-0 flex-1">
        {heading ?? <p className={cn("text-sm", !sub && "font-medium")}>{label}</p>}
      </FieldLabel>
      <Switch label={label} checked={checked} disabled={disabled} onCheckedChange={onCheckedChange} />
    </div>
  );
}

/**
 * 带子项的开关（自动清理、人机验证）：右边是总开关，名字前面的箭头点开才看到下面的子项，平时收着。
 * open 给了就由外面控制展开（比如出错时自动展开让人看到）。
 */
export function SwitchGroup({
  label,
  hint,
  checked,
  disabled,
  onCheckedChange,
  open,
  onOpenChange,
  children,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [ownOpen, setOwnOpen] = useState(false);
  const expanded = open ?? ownOpen;
  const setExpanded = onOpenChange ?? setOwnOpen;
  return (
    <div>
      <SwitchRow
        label={label}
        hint={hint}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
        heading={
          <button
            type="button"
            aria-expanded={expanded}
            aria-controls={id}
            title={expanded ? t("common.collapse") : t("common.expand")}
            onClick={() => setExpanded(!expanded)}
            className="-ml-1 flex min-w-0 items-center gap-1 rounded-sm pr-1 pl-0.5 text-left font-medium text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          >
            <DisclosureChevron open={expanded} />
            {label}
          </button>
        }
      />
      <Collapse id={id} open={expanded}>
        <div className="pt-4 pb-1">
          <div className="ml-1.5 grid gap-4 border-l pl-4">{children}</div>
        </div>
      </Collapse>
    </div>
  );
}

/** 一个表单项：上面是名字（tip 是名字旁边 ⓘ 里的说明），中间是输入框（children 拿到要挂在输入框上的 id），下面可以有一行随输入变化的提示 */
export function Field({
  label,
  tip,
  hint,
  className,
  children,
}: {
  label: string;
  tip?: string;
  hint?: ReactNode;
  className?: string;
  children: (id: string) => ReactNode;
}) {
  const id = useId();
  return (
    <div className={cn("grid content-start gap-1.5", className)}>
      <FieldLabel tip={tip}>
        <label htmlFor={id} className="font-medium text-sm">
          {label}
        </label>
      </FieldLabel>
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

/** 折叠块（<details>）的标题行：不用浏览器自带的实心小三角，换成全站同款的线条箭头 */
export function Summary({ children }: { children: ReactNode }) {
  return (
    <summary className="flex cursor-pointer list-none items-center gap-1.5 rounded-sm font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
      <DisclosureChevron />
      {children}
    </summary>
  );
}
