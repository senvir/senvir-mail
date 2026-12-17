import type { LucideIcon } from "lucide-react";
import type { AnimationEventHandler } from "react";

import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/**
 * 只有图标的操作按钮：文字放在提示和无障碍标签里。
 * 不能用的时候用 aria-disabled 而不是 disabled，这样鼠标停上去、键盘走到它时仍然能看到提示，知道它是什么、为什么点不了。
 */
export function IconAction({
  icon: Icon,
  label,
  hint,
  disabled = false,
  pressed,
  onClick,
  onAnimationIteration,
  className,
}: {
  icon: LucideIcon;
  label: string;
  /** 提示里的第二行，比如现在为什么不能用 */
  hint?: string;
  disabled?: boolean;
  /** 开关型按钮（比如星标）才传 */
  pressed?: boolean;
  onClick?: () => void;
  onAnimationIteration?: AnimationEventHandler<HTMLButtonElement>;
  className?: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={label}
          aria-disabled={disabled || undefined}
          aria-pressed={pressed}
          onClick={disabled ? undefined : onClick}
          onAnimationIteration={onAnimationIteration}
          className={cn(
            "size-8 text-muted-foreground aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted-foreground aria-pressed:text-foreground aria-pressed:[&_svg]:fill-current",
            className,
          )}
        >
          <Icon />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={4}>
        <span className="block">{label}</span>
        {hint ? <span className="block opacity-75">{hint}</span> : null}
      </TooltipContent>
    </Tooltip>
  );
}
