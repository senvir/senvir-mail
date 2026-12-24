import { X } from "lucide-react";
import { type FormEvent, lazy, type ReactNode, Suspense, useId, useState } from "react";
import type { DateRange } from "react-day-picker";
import { useTranslation } from "react-i18next";

import { ToggleGroup } from "@/components/toggle-group";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { categoryLabel } from "@/lib/categories";
import { formatDay, formatSize } from "@/lib/format";
import { useCategories } from "@/lib/queries";
import {
  type Condition,
  conditionsOf,
  dayKey,
  isEmptyTerms,
  parseDay,
  type QuickRange,
  quickSince,
  type SearchTerms,
  type SizeField,
  termsFromSearch,
  toBytes,
  toField,
  withoutCondition,
} from "@/lib/search-terms";
import { SEARCH_WORDS_MAX } from "../../shared/rules";
import { DAY_YEARS } from "../../shared/search-terms";
import { splitSearchWords } from "../../shared/search-words";

// 日历连同它依赖的日期库有几十 KB，只有选"自选"日期时才用得到，到那时再加载
const Calendar = lazy(() => import("@/components/ui/calendar").then((m) => ({ default: m.Calendar })));

/** 每个条件写成一句什么话：结果上面的标签和面板里的日期读数共用 */
function useLabels() {
  const { t, i18n } = useTranslation();
  const { data: categories } = useCategories();
  const day = (value: string) => formatDay(parseDay(value)?.getTime() ?? 0, i18n.language);
  const date = (since?: string, until?: string) => {
    if (since && until) return since === until ? day(since) : `${day(since)} – ${day(until)}`;
    return since ? t("search.chipSince", { date: day(since) }) : t("search.chipUntil", { date: day(until ?? "") });
  };
  const place = (value: string) => {
    if (value === "archived") return t("inbox.archivedTag");
    if (value === "snoozed") return t("inbox.snoozedTag");
    if (value === "unclaimed") return t("search.unclaimed");
    if (!categories) return "…";
    const category = categories.find((item) => `category:${item.id}` === value);
    return category ? categoryLabel(category, t("nav.inbox")) : t("search.categoryGone");
  };
  const condition = (terms: SearchTerms, name: Condition) => {
    switch (name) {
      case "from":
        return t("search.chipFrom", { value: terms.from });
      case "to":
        return t("search.chipTo", { value: terms.to });
      case "subject":
        return t("search.chipSubject", { value: terms.subject });
      case "date":
        return date(terms.since, terms.until);
      case "larger":
        return t("search.chipLarger", { size: formatSize(terms.larger ?? 0) });
      case "smaller":
        return t("search.chipSmaller", { size: formatSize(terms.smaller ?? 0) });
      case "attachment":
        return t("search.fieldAttachment");
      case "unread":
        return t("search.fieldUnread");
      case "starred":
        return t("search.fieldStarred");
      case "place":
        return t("search.chipPlace", { place: place(terms.place ?? "") });
    }
  };
  return { date, condition };
}

/** 结果列表上面的一排标签：用了哪些条件一目了然，每个标签的 × 只去掉它自己 */
export function SearchConditionChips({
  terms,
  onChange,
}: {
  terms: SearchTerms;
  onChange: (terms: SearchTerms) => void;
}) {
  const { t } = useTranslation();
  const labels = useLabels();
  const names = conditionsOf(terms);
  if (names.length === 0) return null;
  return (
    <ul aria-label={t("search.conditionsTitle")} className="flex shrink-0 flex-wrap gap-1.5 border-b px-3 py-2">
      {names.map((name) => {
        const label = labels.condition(terms, name);
        return (
          <li key={name} className="flex max-w-full">
            <Badge variant="secondary" className="max-w-full gap-0.5 pr-0.5 text-[13px]">
              <span className="truncate">{label}</span>
              <button
                type="button"
                aria-label={t("search.removeChip", { name: label })}
                onClick={() => onChange(withoutCondition(terms, name))}
                className="grid size-4 shrink-0 place-items-center rounded-sm text-muted-foreground outline-none hover:bg-background/60 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                <X className="size-3" />
              </button>
            </Badge>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * 搜索条件面板：先在里面改，点"应用"才生效（取消、点外面都不算）。手机上占满整个屏幕。
 * 填了的条件要同时满足，不填的不参与。
 */
export function SearchConditionsDialog({
  open,
  onOpenChange,
  terms,
  onApply,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  terms: SearchTerms;
  onApply: (terms: SearchTerms) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* 标题和按钮固定，中间的条件滚动；手机上占满整个屏幕 */}
      <DialogContent className="grid-rows-[auto_minmax(0,1fr)_auto] max-md:top-0 max-md:left-0 max-md:h-dvh max-md:max-h-none max-md:w-screen max-md:max-w-none max-md:translate-x-0 max-md:translate-y-0 max-md:rounded-none max-md:border-0">
        <ConditionsBody
          terms={terms}
          onCancel={() => onOpenChange(false)}
          onApply={(next) => {
            onOpenChange(false);
            onApply(next);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

const UNIT_OPTIONS = [
  { value: "KB", label: "KB" },
  { value: "MB", label: "MB" },
] as const;

type DateMode = "any" | QuickRange | "custom";
const QUICK_RANGES: readonly QuickRange[] = ["week", "month", "year"];

/** 日期现在是哪一档：没有终点、起点正好是"最近 N 天"算出来的那天，就算那一档，否则是自选 */
function dateModeOf({ since, until }: SearchTerms): DateMode {
  if (!since && !until) return "any";
  if (until) return "custom";
  return QUICK_RANGES.find((range) => quickSince(range) === since) ?? "custom";
}

// 放在弹窗内容里：弹窗一关就卸载，下次打开又从页面上现在的条件开始
function ConditionsBody({
  terms,
  onApply,
  onCancel,
}: {
  terms: SearchTerms;
  onApply: (terms: SearchTerms) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  const labels = useLabels();
  const { data: categories } = useCategories();
  const placeId = useId();
  // 文字照打的存着（空格也在），点"应用"时才整理
  const [draft, setDraft] = useState<SearchTerms>(terms);
  const [mode, setMode] = useState(() => dateModeOf(terms));
  const [larger, setLarger] = useState(() => toField(terms.larger));
  const [smaller, setSmaller] = useState(() => toField(terms.smaller));
  const patch = (change: SearchTerms) => setDraft((current) => ({ ...current, ...change }));

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  // 条件里的日期只认 DAY_YEARS 里的年份，更早的日子选了也会被丢掉，日历上就不让选
  const firstDay = new Date(DAY_YEARS.min, 0, 1);
  const from = draft.since ? parseDay(draft.since) : null;
  const to = draft.until ? parseDay(draft.until) : null;
  const pickMode = (next: DateMode) => {
    setMode(next);
    if (next !== "custom") patch({ since: next === "any" ? undefined : quickSince(next), until: undefined });
  };
  const pickRange = (range: DateRange | undefined) =>
    patch({ since: range?.from ? dayKey(range.from) : undefined, until: range?.to ? dayKey(range.to) : undefined });

  const tooMany = splitSearchWords(draft.q ?? "").length > SEARCH_WORDS_MAX;
  const next = termsFromSearch({ ...draft, larger: toBytes(larger), smaller: toBytes(smaller) });
  const empty = isEmptyTerms(next);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!empty) onApply(next);
  };
  const clear = () => {
    setDraft({});
    setMode("any");
    setLarger(toField(undefined));
    setSmaller(toField(undefined));
  };

  return (
    <form onSubmit={submit} className="contents">
      <DialogHeader>
        <DialogTitle>{t("search.conditionsTitle")}</DialogTitle>
        <DialogDescription>{t("search.conditionsHint")}</DialogDescription>
      </DialogHeader>
      {/* 两边留一点：输入框获得焦点的光圈不会被滚动区域切掉 */}
      <div className="-mx-1 grid min-h-0 content-start gap-4 overflow-y-auto px-1 py-1">
        <TextField
          label={t("search.fieldTerm")}
          hint={t("search.syntaxTerm")}
          note={tooMany ? t("search.issueTooMany") : undefined}
          value={draft.q}
          onChange={(q) => patch({ q })}
        />
        <TextField
          label={t("search.fieldFrom")}
          hint="from:github"
          value={draft.from}
          onChange={(from) => patch({ from })}
        />
        <TextField label={t("search.fieldTo")} hint="to:work@" value={draft.to} onChange={(to) => patch({ to })} />
        <TextField
          label={t("search.fieldSubject")}
          hint="subject:invoice"
          value={draft.subject}
          onChange={(subject) => patch({ subject })}
        />

        <Field label={t("search.fieldDate")} hint="after:2026-12-01 before:2027-01-01">
          <ToggleGroup
            label={t("search.fieldDate")}
            value={mode}
            options={[
              { value: "any", label: t("search.dateAny") },
              { value: "week", label: t("search.dateWeek") },
              { value: "month", label: t("search.dateMonth") },
              { value: "year", label: t("search.dateYear") },
              { value: "custom", label: t("search.dateCustom") },
            ]}
            onChange={pickMode}
          />
          {mode === "custom" ? (
            <>
              <Suspense fallback={<div className="h-72" />}>
                <Calendar
                  mode="range"
                  selected={from ? { from, to: to ?? undefined } : undefined}
                  onSelect={pickRange}
                  disabled={[{ before: firstDay }, { after: today }]}
                  startMonth={firstDay}
                  endMonth={today}
                  defaultMonth={from ?? today}
                />
              </Suspense>
              <p className="text-muted-foreground text-sm">
                {draft.since ? labels.date(draft.since, draft.until) : t("search.datePick")}
              </p>
            </>
          ) : null}
        </Field>

        <Field label={t("search.fieldSize")} hint="larger:5M smaller:500K">
          <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2">
            <SizeRow label={t("search.larger")} field={larger} onChange={setLarger} />
            <SizeRow label={t("search.smaller")} field={smaller} onChange={setSmaller} />
          </div>
        </Field>

        <Field label={t("search.fieldPlace")} hint={t("search.syntaxPlace")} htmlFor={placeId}>
          <Select
            value={draft.place ?? "any"}
            onValueChange={(place) => patch({ place: place === "any" ? undefined : place })}
          >
            <SelectTrigger id={placeId}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="any">{t("search.placeAny")}</SelectItem>
              {categories?.map((category) => (
                <SelectItem key={category.id} value={`category:${category.id}`}>
                  {categoryLabel(category, t("nav.inbox"))}
                </SelectItem>
              ))}
              <SelectItem value="archived">{t("inbox.archivedTag")}</SelectItem>
              <SelectItem value="snoozed">{t("inbox.snoozedTag")}</SelectItem>
              <SelectItem value="unclaimed">{t("search.unclaimed")}</SelectItem>
            </SelectContent>
          </Select>
        </Field>

        <div className="grid gap-3">
          <SwitchRow
            label={t("search.fieldAttachment")}
            hint="has:attachment"
            checked={draft.attachment === true}
            onChange={(on) => patch({ attachment: on || undefined })}
          />
          <SwitchRow
            label={t("search.fieldUnread")}
            hint="is:unread"
            checked={draft.unread === true}
            onChange={(on) => patch({ unread: on || undefined })}
          />
          <SwitchRow
            label={t("search.fieldStarred")}
            hint="is:starred"
            checked={draft.starred === true}
            onChange={(on) => patch({ starred: on || undefined })}
          />
        </div>
      </div>
      <DialogFooter>
        <Button type="button" variant="ghost" className="sm:mr-auto" onClick={clear}>
          {t("search.clearAll")}
        </Button>
        <Button type="button" variant="outline" onClick={onCancel}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" disabled={empty}>
          {t("search.apply")}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** 这一项对应的搜索写法：灰色小字，放在名称同一行的右边，窄了就换到下一行 */
function Hint({ children }: { children: string }) {
  return <span className="min-w-0 font-mono text-muted-foreground text-xs">{children}</span>;
}

function Field({
  label,
  hint,
  htmlFor,
  children,
}: {
  label: string;
  hint: string;
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        {htmlFor ? (
          <label htmlFor={htmlFor} className="font-medium text-sm">
            {label}
          </label>
        ) : (
          <span className="font-medium text-sm">{label}</span>
        )}
        <Hint>{hint}</Hint>
      </div>
      {children}
    </div>
  );
}

function TextField({
  label,
  hint,
  note,
  value,
  onChange,
}: {
  label: string;
  hint: string;
  /** 输入框下面的一句提示 */
  note?: string;
  value: string | undefined;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <Field label={label} hint={hint} htmlFor={id}>
      <Input id={id} value={value ?? ""} onChange={(event) => onChange(event.target.value)} />
      {note ? <p className="text-muted-foreground text-xs">{note}</p> : null}
    </Field>
  );
}

/** 大小的一行（写在外面那个三列的网格里）：大于/小于、数字、单位 */
function SizeRow({
  label,
  field,
  onChange,
}: {
  label: string;
  field: SizeField;
  onChange: (field: SizeField) => void;
}) {
  return (
    <>
      <span className="text-muted-foreground text-sm">{label}</span>
      <Input
        inputMode="decimal"
        aria-label={label}
        value={field.value}
        onChange={(event) => onChange({ ...field, value: event.target.value })}
      />
      <ToggleGroup
        label={label}
        value={field.unit}
        options={UNIT_OPTIONS}
        onChange={(unit) => onChange({ ...field, unit })}
      />
    </>
  );
}

function SwitchRow({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-3">
        <span className="text-sm">{label}</span>
        <Hint>{hint}</Hint>
      </span>
      <Switch checked={checked} onCheckedChange={onChange} label={label} />
    </div>
  );
}
