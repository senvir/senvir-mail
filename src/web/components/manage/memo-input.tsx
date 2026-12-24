import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";

import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { MEMO_MAX } from "../../../shared/rules";

/** 管理页各行里的地址名：点了去看它的信 */
export const addressLinkClass =
  "meta-text min-w-0 truncate rounded-sm font-medium text-sm underline-offset-4 outline-none hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50";

/** 管理页各行地址名后面的小标记（已暂停、几封未读、我/访客）；solid 是实心的醒目版 */
export function Chip({
  children,
  solid = false,
  title,
  className,
}: {
  children: ReactNode;
  solid?: boolean;
  title?: string;
  className?: string;
}) {
  return (
    <span
      title={title}
      className={cn(
        "inline-flex h-5 shrink-0 items-center rounded-sm border px-1.5 text-[11px] leading-none",
        solid ? "border-transparent bg-primary text-primary-foreground" : "text-foreground-2",
        className,
      )}
    >
      {children}
    </span>
  );
}

/**
 * 行里的备注：直接在这儿打字，点到别处或者按回车就保存了，没有单独的保存按钮。
 * onSave 的 Promise 要等列表拉回来（里面已经是新备注）再完成，这样放手时不会闪回旧的；
 * 没存成就留着刚打的字、框标红，再点到别处会再存一次
 */
export function MemoInput({
  address,
  memo,
  onSave,
  className,
}: {
  address: string;
  memo: string;
  onSave: (memo: string) => Promise<unknown>;
  className?: string;
}) {
  const { t } = useTranslation();
  // 正在改的时候才有值；没在改就显示服务器上的备注。"没存成"跟着这份字走，一改字就不算了
  const [edit, setEdit] = useState<{ text: string; failed: boolean } | null>(null);
  const draft = edit?.text ?? null;
  const failed = edit?.failed ?? false;

  const commit = () => {
    if (draft === null) return;
    const sent = draft;
    const next = sent.trim();
    if (next === memo) return setEdit(null);
    // 重试时先收起红框：再没存成会重新提示一次
    setEdit({ text: sent, failed: false });
    // 回来时框里已经换成新打的字了，就不去动它：旧的这次成没成都不清掉、不标红新内容
    const settle = (after: typeof edit) => setEdit((current) => (current?.text === sent ? after : current));
    onSave(next).then(
      () => settle(null),
      () => settle({ text: sent, failed: true }),
    );
  };

  return (
    <>
      {/* 存的时候人已经离开了输入框：读屏软件靠这一句才知道没存成（看得见的人看红框） */}
      {failed ? (
        <span role="alert" className="sr-only">
          {t("common.failed")}
        </span>
      ) : null}
      <Input
        value={draft ?? memo}
        onChange={(event) => setEdit({ text: event.target.value, failed: false })}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") event.currentTarget.blur();
        }}
        maxLength={MEMO_MAX}
        placeholder={t("pool.memoPlaceholder")}
        aria-label={t("pool.memoLabel", { address })}
        aria-invalid={failed || undefined}
        title={failed ? t("common.failed") : undefined}
        // 窄屏单独占第二行、和行尾按钮并排；ml-5 让字和上面的地址对齐（勾选框 + 间距 - 输入框内边距）
        className={cn(
          "h-8 min-w-0 flex-1 basis-40 border-transparent bg-transparent px-2 shadow-none hover:border-input focus-visible:bg-card max-sm:ml-5 sm:w-52 sm:flex-none md:text-[13px] dark:bg-transparent",
          className,
        )}
      />
    </>
  );
}
