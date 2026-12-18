import { useTranslation } from "react-i18next";

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const MINUTES = Array.from({ length: 12 }, (_, step) => step * 5);
const pad = (n: number) => String(n).padStart(2, "0");

/**
 * 选一天里的几点几分：两个下拉框（时、分），用现有的下拉框而不是浏览器自带的时间输入。
 * value 和 onChange 都是"从零点起的分钟数"。notBefore：比它早的选项灰掉（选今天时不让选已经过去的时间）。
 */
export function TimeSelect({
  value,
  onChange,
  notBefore = 0,
}: {
  value: number;
  onChange: (minutes: number) => void;
  notBefore?: number;
}) {
  const { t } = useTranslation();
  const hour = Math.floor(value / 60);
  const minute = value % 60;
  // shortcut: 分钟只列 5 的倍数；通过接口设成别的分钟数时把它也列出来，免得下拉框显示成空白
  const minutes = MINUTES.includes(minute) ? MINUTES : [...MINUTES, minute].sort((a, b) => a - b);
  return (
    <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
      <Select value={String(hour)} onValueChange={(next) => onChange(Number(next) * 60 + minute)}>
        <SelectTrigger aria-label={t("snooze.hour")}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="max-h-60">
          {HOURS.map((h) => (
            <SelectItem key={h} value={String(h)} disabled={h * 60 + 59 < notBefore}>
              {pad(h)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <span className="text-muted-foreground">:</span>
      <Select value={String(minute)} onValueChange={(next) => onChange(hour * 60 + Number(next))}>
        <SelectTrigger aria-label={t("snooze.minute")}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="max-h-60">
          {minutes.map((m) => (
            <SelectItem key={m} value={String(m)} disabled={hour * 60 + m < notBefore}>
              {pad(m)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
