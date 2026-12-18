import { CalendarDays } from "lucide-react";
import { lazy, Suspense, useReducer, useState } from "react";
import { useTranslation } from "react-i18next";

import { TimeSelect } from "@/components/time-select";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { formatSnoozeTime } from "@/lib/format";
import { useServerSettings } from "@/lib/queries";
import { SNOOZE_TIMES } from "../../../shared/rules";

// 日历连同它依赖的日期库有几十 KB，只有点"自选日期和时间"才用得到，到那时再加载
const Calendar = lazy(() => import("@/components/ui/calendar").then((m) => ({ default: m.Calendar })));

/** base 那天往后数 daysAhead 天的几点几分（minutes 是从零点起的分钟数），返回毫秒 */
const at = (base: Date, daysAhead: number, minutes: number) =>
  new Date(
    base.getFullYear(),
    base.getMonth(),
    base.getDate() + daysAhead,
    Math.floor(minutes / 60),
    minutes % 60,
  ).getTime();

/**
 * 选"什么时候再提醒我"：先给三个现成的时间，也可以自己选日期和时间。
 * "早上"和"晚些时候"是几点，取自设置里的两个时间。current 是这封邮件现在的提醒时间（修改时才有）。
 */
export function SnoozeDialog({
  open,
  onOpenChange,
  onPick,
  current,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onPick: (snoozedUntil: number) => void;
  current?: number | null;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <SnoozeBody
          current={current}
          onPick={(snoozedUntil) => {
            onOpenChange(false);
            onPick(snoozedUntil);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

// 放在弹窗内容里：弹窗一关就卸载，下次打开又从三个现成时间开始
function SnoozeBody({ current, onPick }: { current?: number | null; onPick: (snoozedUntil: number) => void }) {
  const { t, i18n } = useTranslation();
  const { data } = useServerSettings();
  const morning = data?.snooze.morning ?? SNOOZE_TIMES.fallback.morning;
  const evening = data?.snooze.evening ?? SNOOZE_TIMES.fallback.evening;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  const [custom, setCustom] = useState(false);
  const [date, setDate] = useState(() => new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1));
  // 用户没动过时间，就一直跟着设置里的"早上"走：设置可能在弹窗打开之后才加载回来
  const [pickedTime, setTime] = useState<number | null>(null);
  const time = pickedTime ?? morning;
  // 弹窗可能开了好一会儿，"现在"早已往前走：点下去时再核对一次。过期就重新排一遍（过期的现成时间消失，
  // 自选时间提示"已过"），不关弹窗；否则会被服务端退回，界面悄悄回滚、看上去没反应
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  const pick = (when: number) => (when > Date.now() ? onPick(when) : refresh());

  const header = (
    <DialogHeader>
      <DialogTitle>{custom ? t("snooze.custom") : t("snooze.title")}</DialogTitle>
      <DialogDescription>
        {current ? t("snooze.current", { time: formatSnoozeTime(current, i18n.language, now) }) : t("snooze.hint")}
      </DialogDescription>
    </DialogHeader>
  );

  if (!custom) {
    const presets = (
      [
        { key: "later", when: at(now, 0, evening) },
        { key: "tomorrow", when: at(now, 1, morning) },
        // 星期天算出来就是明天，和"明天早上"重合，按字面保留
        { key: "nextWeek", when: at(now, (8 - now.getDay()) % 7 || 7, morning) },
      ] as const
    ).filter((preset) => preset.when > now.getTime());
    return (
      <>
        {header}
        <div className="grid gap-2">
          {presets.map((preset) => (
            <Button key={preset.key} variant="outline" className="justify-between" onClick={() => pick(preset.when)}>
              <span>{t(`snooze.${preset.key}`)}</span>
              <span className="font-normal text-muted-foreground">
                {formatSnoozeTime(preset.when, i18n.language, now)}
              </span>
            </Button>
          ))}
          <Button variant="outline" className="justify-start" onClick={() => setCustom(true)}>
            <CalendarDays />
            {t("snooze.custom")}
          </Button>
        </div>
      </>
    );
  }

  const isToday = date.getTime() === today.getTime();
  const past = at(date, 0, time) <= now.getTime();
  return (
    <>
      {header}
      <Suspense fallback={<div className="h-72" />}>
        <Calendar
          mode="single"
          required
          selected={date}
          onSelect={setDate}
          disabled={{ before: today }}
          startMonth={today}
        />
      </Suspense>
      <TimeSelect
        value={time}
        onChange={setTime}
        notBefore={isToday ? now.getHours() * 60 + now.getMinutes() + 1 : 0}
      />
      {past ? <p className="text-destructive text-sm">{t("snooze.past")}</p> : null}
      <DialogFooter>
        <Button variant="outline" onClick={() => setCustom(false)}>
          {t("snooze.back")}
        </Button>
        <Button disabled={past} onClick={() => pick(at(date, 0, time))}>
          {t("snooze.confirm")}
        </Button>
      </DialogFooter>
    </>
  );
}
