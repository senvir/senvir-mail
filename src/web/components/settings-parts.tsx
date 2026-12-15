import { type FormEvent, type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { ErrorText, InfoTip } from "@/components/form";
import { useSettingsSave } from "@/components/settings-save";
import { Input } from "@/components/ui/input";
import { fallbackErrorKey } from "@/lib/api";
import { readNumber } from "@/lib/number";

/**
 * 设置页里的一块：标题（说明收在旁边的 ⓘ 里），右边可以放一个按钮（"添加…"），下面是内容。
 * id 是网址里 # 后面的那一段，别处可以带着它直接跳到这一块。
 */
export function SettingsBlock({
  id,
  title,
  hint,
  action,
  children,
}: {
  id?: string;
  title: string;
  hint?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section id={id} className="scroll-mt-6 [&+&]:mt-10">
      <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-2 border-b pb-2">
        <div className="flex min-w-0 flex-1 items-center gap-1">
          <h2 className="font-medium text-base">{title}</h2>
          {hint ? <InfoTip text={hint} /> : null}
        </div>
        {action}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

/*
 * 设置里的表格（域名、转发目标）。看的是表格自己有多宽，不是屏幕多宽（旁边的页签栏会占掉一截）：
 * 够宽时是带表头的表格；放不下几列时表头收起来，每一行改成自己换行的一排。
 * 所以每一格里的东西都要不靠表头也看得懂：控件自带名字，光秃秃的值前面用 narrowOnly 补一个小标签。
 */
export const settingsTable = {
  wrap: "@container overflow-hidden rounded-md border bg-card",
  table: "w-full text-sm @max-lg:block",
  head: "@max-lg:hidden",
  headRow: "border-b text-left text-muted-foreground text-xs",
  th: "whitespace-nowrap px-3 py-2 font-normal",
  body: "divide-y @max-lg:block",
  row: "@max-lg:flex @max-lg:flex-wrap @max-lg:items-center @max-lg:gap-x-3 @max-lg:gap-y-2 @max-lg:px-3 @max-lg:py-2.5",
  td: "@max-lg:block @lg:px-3 @lg:py-2",
  /** 只在没有表头的窄排里出现的小标签 */
  narrowOnly: "@lg:hidden",
} as const;

/** 表格里一行都没有时的那一行：表头还在，下面一句"还没有……" */
export function EmptyRow({ columns, children }: { columns: number; children: ReactNode }) {
  return (
    <tr className="@max-lg:block">
      <td colSpan={columns} className="@max-lg:block px-3 py-6 text-center text-muted-foreground text-sm">
        {children}
      </td>
    </tr>
  );
}

/**
 * 一个要填整数的设置（回收站放几天、附件存储给多少 GB）：数字框后面跟着单位，改了由设置页右上角的"保存"一起存。
 * 填得不在范围里时用我们自己的那句提示，不用浏览器弹的小气泡。
 */
export function NumberSetting({
  label,
  hint,
  unit,
  value,
  range,
  sub = false,
  onSave,
}: {
  label: string;
  hint?: string;
  unit: string;
  /** 排在某个开关下面的附属项：名字不加粗 */
  sub?: boolean;
  /** 现在存着的值；还没拉到时是 undefined */
  value: number | undefined;
  range: { min: number; max: number };
  onSave: (value: number) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const id = useId();
  // 没在改的时候跟着存着的值走（别处改了、或者保存成功后，这里显示最新的）
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const text = draft ?? (value === undefined ? "" : String(value));
  const dirty = draft !== null && draft.trim() !== String(value);

  const saveAll = useSettingsSave(dirty, async () => {
    const next = readNumber(text, range);
    if (next === null) {
      setError(t("settings.numberRange", { label, ...range }));
      return false;
    }
    try {
      await onSave(next);
    } catch (cause) {
      setError(t(fallbackErrorKey(cause)));
      return false;
    }
    setError(null);
    setDraft(null);
    return true;
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void saveAll();
  };

  return (
    <form onSubmit={submit} noValidate className="grid gap-1.5">
      <div className="flex items-center gap-1">
        <label htmlFor={id} className={sub ? "text-foreground-2 text-sm" : "font-medium text-sm"}>
          {label}
        </label>
        {hint ? <InfoTip text={hint} /> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id={id}
          type="number"
          inputMode="numeric"
          min={range.min}
          max={range.max}
          value={text}
          disabled={value === undefined}
          aria-invalid={error ? true : undefined}
          onChange={(event) => {
            setDraft(event.target.value);
            setError(null);
          }}
          className="meta-text w-24 bg-card"
        />
        <span className="text-foreground-2 text-sm">{unit}</span>
      </div>
      <ErrorText>{error}</ErrorText>
    </form>
  );
}
