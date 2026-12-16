import { Check, Copy } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** 把文字放进剪贴板。浏览器不让用新接口时（比如不是 https），退回老办法。 */
async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }
}

/** 复制并在 1.6 秒内显示"已复制" */
export function useCopy() {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const copy = useCallback(async (text: string) => {
    if (!(await writeClipboard(text))) return;
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1600);
  }, []);
  return { copied, copy };
}

/** 复制 ↔ 对勾的图标切换：叠在同一格里淡入淡出加微缩放，不跳位 */
export function CopyGlyph({
  copied,
  className,
  copyClassName,
}: {
  copied: boolean;
  className?: string;
  copyClassName?: string;
}) {
  const motion =
    "col-start-1 row-start-1 transition-[opacity,transform,color] duration-150 motion-reduce:transition-none";
  return (
    <span aria-hidden="true" className="inline-grid shrink-0 place-items-center">
      <Copy className={cn(motion, className, copyClassName, copied ? "scale-75 opacity-0" : "scale-100 opacity-100")} />
      <Check className={cn(motion, className, copied ? "scale-100 opacity-100" : "scale-75 opacity-0")} />
    </span>
  );
}

/** 只有图标的小复制钮（列表里的验证码、地址旁边用）。复制成功后图标变成对勾，读屏软件会念"已复制"。 */
export function CopyIcon({ text, label, className }: { text: string; label: string; className?: string }) {
  const { t } = useTranslation();
  const { copied, copy } = useCopy();
  return (
    <button
      type="button"
      title={copied ? t("common.copied") : label}
      aria-label={label}
      onClick={(event) => {
        event.stopPropagation();
        void copy(text);
      }}
      className={cn(
        "relative grid size-6 shrink-0 place-items-center rounded-sm text-muted-foreground outline-none transition-colors hover:bg-foreground/8 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50",
        copied && "text-foreground",
        className,
      )}
    >
      <CopyGlyph copied={copied} className="size-3.5" />
      <span aria-live="polite" className="sr-only">
        {copied ? t("common.copied") : ""}
      </span>
    </button>
  );
}

/** 带文字的复制按钮（验证码那排键帽、验证链接旁边用） */
export function CopyButton({
  text,
  label,
  variant,
  className,
}: {
  text: string;
  label?: string;
  variant?: "outline";
  className?: string;
}) {
  const { t } = useTranslation();
  const { copied, copy } = useCopy();
  const textLabel = label ?? t("common.copy");
  return (
    <Button type="button" variant={variant} onClick={() => void copy(text)} className={cn("min-w-20 px-3", className)}>
      <CopyGlyph copied={copied} />
      {/* 两段文字叠在同一格里：淡入淡出切换，按钮宽度也不会跟着抖动 */}
      <span className="inline-grid place-items-center">
        <span
          className={cn(
            "col-start-1 row-start-1 transition-opacity duration-150 motion-reduce:transition-none",
            copied ? "opacity-0" : "opacity-100",
          )}
        >
          {textLabel}
        </span>
        <span
          aria-hidden="true"
          className={cn(
            "col-start-1 row-start-1 transition-opacity duration-150 motion-reduce:transition-none",
            copied ? "opacity-100" : "opacity-0",
          )}
        >
          {t("common.copied")}
        </span>
      </span>
      <span aria-live="polite" className="sr-only">
        {copied ? t("common.copied") : ""}
      </span>
    </Button>
  );
}
