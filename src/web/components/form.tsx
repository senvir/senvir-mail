/** 表单里的原生下拉框，和输入框配套的样子；高度、字号要不一样时由用的地方再加 */
export const selectClass =
  "h-9 w-full min-w-0 cursor-pointer rounded-md border border-input bg-card px-2 text-base text-foreground outline-none transition-shadow focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 md:text-sm dark:bg-input/30";

/** 表单的出错提示；没有错误时什么都不显示 */
export function ErrorText({ children }: { children: string | null }) {
  return children ? (
    <p role="alert" className="text-destructive text-sm">
      {children}
    </p>
  ) : null;
}
