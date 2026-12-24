import { Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { cn } from "@/lib/utils";

/**
 * 局部的"加载中"：页面里某一块还在等数据时放在那一块的位置上。一个转圈，那句话只给读屏软件。
 * 转圈晚 0.2 秒才淡出来：一眨眼就好的时候只是留白，不闪一下。
 * 和 PagePending 放在同一个文件、只用翻译和图标：启动时就要加载它，别把按钮、输入框这些一起拖进首屏的包里。
 */
export function Loading({ className }: { className?: string }) {
  const { t } = useTranslation();
  return (
    <div role="status" className={cn("flex items-center justify-center p-6 text-muted-foreground", className)}>
      {/* 淡入和转圈各占一层：两个动画写在同一个元素上会互相顶掉 */}
      <span className="fill-mode-backwards animate-in fade-in delay-200">
        <Loader2 aria-hidden="true" className="size-5 animate-spin motion-reduce:animate-none" />
      </span>
      <span className="sr-only">{t("common.loading")}</span>
    </div>
  );
}

/** 按钮、一行字旁边的小转圈：只是装饰，读屏软件念旁边的文字 */
export function Spinner() {
  return <Loader2 aria-hidden="true" className="size-4 shrink-0 animate-spin motion-reduce:animate-none" />;
}

/** 切到一个还没下载好的页面时，先在那一页的位置上转圈（路由的默认等待画面） */
export function PagePending() {
  return <Loading className="min-h-48 flex-1" />;
}
