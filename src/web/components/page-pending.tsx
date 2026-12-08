import { useTranslation } from "react-i18next";

/**
 * 切到一个还没准备好的页面时，先在那一页的位置上显示的"加载中"（路由的默认等待画面）。
 * 字晚 0.3 秒才淡出来：一眨眼就好的时候只是留白，不闪一行字。
 * 单独一个文件、只用翻译：启动时就要加载它，别把按钮、输入框这些一起拖进首屏的包里。
 */
export function PagePending() {
  const { t } = useTranslation();
  return (
    <div role="status" className="flex min-h-48 flex-1 items-center justify-center p-6 text-muted-foreground text-sm">
      <span className="fill-mode-backwards animate-in fade-in delay-300">{t("common.loading")}</span>
    </div>
  );
}
