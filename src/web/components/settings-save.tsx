import { useBlocker } from "@tanstack/react-router";
import { createContext, type ReactNode, useContext, useEffect, useId, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { Button } from "@/components/ui/button";
import { SETTINGS_TABS } from "@/lib/settings-tabs";
import { cn } from "@/lib/utils";

/** 一块设置的保存：把这一块的改动存上，成功给 true；失败时那一块自己在旁边显示原因 */
type SettingsSaver = () => Promise<boolean>;
type SaveStatus = "idle" | "saving" | "saved" | "failed";

interface SaveRegistry {
  set(id: string, entry: { dirty: boolean; save: SettingsSaver } | null): void;
  saveAll(): Promise<void>;
}

const SaveContext = createContext<SaveRegistry | null>(null);

/**
 * 设置页的统一保存：页面里每一块把"有没有改动"和"怎么保存"登记上来，标题栏右边一个"保存"按钮一起存。
 * 返回给页面用的状态和 Provider。
 */
export function useSettingsSaveRoot() {
  const entries = useRef(new Map<string, { dirty: boolean; save: SettingsSaver }>());
  const [dirty, setDirty] = useState(false);
  const [status, setStatus] = useState<SaveStatus>("idle");

  const registry = useMemo<SaveRegistry>(() => {
    let saving = false;
    let savedTimer: number | undefined;
    const refresh = () => {
      const anyDirty = [...entries.current.values()].some((entry) => entry.dirty);
      setDirty(anyDirty);
      // 又改了东西，上一次的"已保存"就不算数了
      if (anyDirty) setStatus((current) => (current === "saved" ? "idle" : current));
    };
    return {
      set(id, entry) {
        if (entry) entries.current.set(id, entry);
        else entries.current.delete(id);
        refresh();
      },
      async saveAll() {
        // 输入框里按回车也会走到这里：正在存、或者没改什么，就不再存一遍
        const pending = [...entries.current.values()].filter((entry) => entry.dirty);
        if (saving || pending.length === 0) return;
        saving = true;
        setStatus("saving");
        // 一块一块按顺序存：几块改的是同一份设置，同时发出去后到的会把先到的盖掉
        let ok = true;
        for (const entry of pending) {
          if (!(await entry.save().catch(() => false))) ok = false;
        }
        saving = false;
        setStatus(ok ? "saved" : "failed");
        // "已保存"亮一会儿就灭。计时放在这里而不是按钮里：改了又改回去、页面重新显示，都不会让它再亮
        window.clearTimeout(savedTimer);
        if (ok) savedTimer = window.setTimeout(() => setStatus((s) => (s === "saved" ? "idle" : s)), 2500);
        // 保存按钮在最上面，出错的那一项可能在下面看不到的地方：等错误显示出来，把它滚到眼前
        if (!ok) {
          requestAnimationFrame(() =>
            document.querySelector("[data-form-error]")?.scrollIntoView({ block: "center", behavior: "smooth" }),
          );
        }
      },
    };
  }, []);

  return { registry, dirty, status };
}

export function SettingsSaveProvider({ registry, children }: { registry: SaveRegistry; children: ReactNode }) {
  return <SaveContext.Provider value={registry}>{children}</SaveContext.Provider>;
}

/**
 * 一块设置登记到页面的统一保存上。dirty 是这一块有没有没存的改动，save 是存的办法（总用最新的那个）。
 * 返回 saveAll（表单里按回车时调它，一起存）。不在设置页里（比如首次引导，没有右上角的保存）就不登记、返回 null，由这一块自己存
 */
export function useSettingsSave(dirty: boolean, save: SettingsSaver) {
  const registry = useContext(SaveContext);
  const id = useId();
  const latest = useRef(save);
  useEffect(() => {
    latest.current = save;
  });
  useEffect(() => {
    registry?.set(id, { dirty, save: () => latest.current() });
  }, [registry, id, dirty]);
  useEffect(() => () => registry?.set(id, null), [registry, id]);
  return registry?.saveAll ?? null;
}

const ZERO_WIDTH_SPACE = String.fromCharCode(0x200b);
const FIRST_TAB_PATH = `/admin/settings/${SETTINGS_TABS[0]}`;

/** 标题栏右边的保存按钮：有改动才能点，旁边显示"未保存"；存完短暂显示"已保存"，没存成功的那一块自己会显示原因 */
export function SettingsSaveButton({
  registry,
  dirty,
  status,
}: {
  registry: SaveRegistry;
  dirty: boolean;
  status: SaveStatus;
}) {
  const { t } = useTranslation();
  // 一盏小灯加一句话：没存上（红）、有改动未保存（琥珀）、刚存好（绿，过一会儿消失）
  const state =
    status === "failed" && dirty
      ? { light: "bg-destructive", text: "text-destructive", label: t("settings.saveFailed") }
      : dirty
        ? { light: "bg-unsaved", text: "text-muted-foreground", label: t("settings.unsaved") }
        : status === "saved"
          ? { light: "bg-live", text: "text-muted-foreground", label: t("settings.saved") }
          : null;

  // 淡出时把最后一条字留到动画播完，文字才不会凭空闪没；播完再清掉，长错误提示不一直占着窄屏宽度
  const [shown, setShown] = useState(state);
  if (state && (state.label !== shown?.label || state.light !== shown?.light)) {
    setShown(state);
  }
  useEffect(() => {
    if (state || !shown) return;
    const timer = window.setTimeout(() => setShown(null), 320);
    return () => window.clearTimeout(timer);
  }, [state, shown]);

  return (
    <>
      <span role="status" className="sr-only">
        {state?.label ?? ""}
      </span>
      {/* 没有字时也垫一个零宽字符：标题栏按文字基线对齐，这里空了标题栏会被按钮撑高一点，出字时又缩回去 */}
      <span
        aria-hidden="true"
        className={cn(
          "inline-flex items-baseline gap-1.5 text-xs transition-[opacity,color] motion-reduce:transition-none",
          shown?.text,
          state ? "opacity-100 duration-200" : "pointer-events-none select-none opacity-0 duration-300",
        )}
      >
        {shown ? (
          <>
            {/* 按文字基线对齐、灯自己居中：要是拿灯的底边当基线，这一行会变高，按钮跟着上下跳 */}
            <span
              className={cn(
                "size-2 shrink-0 self-center rounded-full transition-colors duration-200 motion-reduce:transition-none",
                shown.light,
              )}
            />
            {shown.label}
          </>
        ) : (
          ZERO_WIDTH_SPACE
        )}
      </span>
      {/* 比标题高一点，上下各收回一点，标题栏不会因为它变高 */}
      <Button
        type="button"
        size="sm"
        className="-my-1.5"
        disabled={!dirty || status === "saving"}
        onClick={() => void registry.saveAll()}
      >
        {t("common.save")}
      </Button>
    </>
  );
}

/** 有没存的改动时，离开这一页（或换到别的页签、关掉浏览器标签）先问一句 */
export function UnsavedChangesGuard({ dirty }: { dirty: boolean }) {
  const { t } = useTranslation();
  const blocker = useBlocker({
    // 只是 # 定位变了（同一页里跳到某一块）不算离开。
    // 侧边栏的"设置"指向 /admin/settings，会被转到第一个页签：已经在第一个页签上，点它也不算离开
    shouldBlockFn: ({ current, next }) =>
      current.pathname !== (next.routeId === "/admin/settings/" ? FIRST_TAB_PATH : next.pathname),
    enableBeforeUnload: dirty,
    disabled: !dirty,
    withResolver: true,
  });
  return (
    <ConfirmDialog
      open={blocker.status === "blocked"}
      onOpenChange={(open) => {
        if (!open) blocker.reset?.();
      }}
      title={t("settings.unsavedTitle")}
      body={t("settings.unsavedBody")}
      confirmLabel={t("settings.unsavedDiscard")}
      onConfirm={() => blocker.proceed?.()}
    />
  );
}
