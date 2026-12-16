import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";

import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { MEMO_MAX } from "../../../shared/rules";

/** 管理页各行里的地址名：点了去看它的信 */
export const addressLinkClass =
  "meta-text min-w-0 truncate rounded-sm font-medium text-sm underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50";

/** 管理页各行地址名后面的小标记（已暂停、几封未读、我/访客）；solid 是实心的醒目版 */
export function Chip({ children, solid = false, title }: { children: ReactNode; solid?: boolean; title?: string }) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex h-5 shrink-0 items-center rounded-sm border px-1.5 text-[11px] leading-none",
        solid ? "border-transparent bg-primary text-primary-foreground" : "text-foreground-2",
      )}
    >
      {children}
    </span>
  );
}

/**
 * 行里的备注：直接在这儿打字，点到别处或者按回车就保存了，没有单独的保存按钮。
 * onSave 存完（不管成没成）要调 done：等列表拉回来（里面已经是新备注）再放手，中间不会闪回旧的。
 */
export function MemoInput({
  address,
  memo,
  onSave,
}: {
  address: string;
  memo: string;
  onSave: (memo: string, done: () => void) => void;
}) {
  const { t } = useTranslation();
  // 正在改的时候才有值；没在改就显示服务器上的备注
  const [draft, setDraft] = useState<string | null>(null);

  const commit = () => {
    if (draft === null) return;
    const next = draft.trim();
    if (next === memo) return setDraft(null);
    onSave(next, () => setDraft(null));
  };

  return (
    <Input
      value={draft ?? memo}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
      maxLength={MEMO_MAX}
      placeholder={t("pool.memoPlaceholder")}
      aria-label={t("pool.memoLabel", { address })}
      // 窄屏单独占第二行、和行尾按钮并排；ml-5 让字和上面的地址对齐（勾选框 + 间距 - 输入框内边距）
      className="h-8 min-w-0 flex-1 basis-40 border-transparent bg-transparent px-2 shadow-none hover:border-input focus-visible:bg-card max-sm:ml-5 sm:w-52 sm:flex-none md:text-[13px] dark:bg-transparent"
    />
  );
}
