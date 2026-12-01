import { ChevronDown, Globe, type LucideIcon, Moon, Sun, SunMoon } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { IconAction } from "@/components/icon-action";
import { type LanguagePref, setLanguagePref, useLanguagePref } from "@/i18n";
import { cn } from "@/lib/utils";
import { setThemeMode, type ThemeMode, useIsDark, useThemeMode } from "@/theme";

/** field：表单里带边框的选择框；ghost：顶栏里不带边框、前面有图标的紧凑样子。 */
type PrefVariant = "field" | "ghost";

const fieldClass =
  "h-8 w-full min-w-0 cursor-pointer rounded-md border border-input bg-card px-2 text-xs text-foreground outline-none transition-shadow focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30";

const ghostClass =
  "h-8 w-full min-w-0 cursor-pointer appearance-none truncate rounded-md bg-transparent pr-7 pl-8 text-[13px] text-foreground/70 outline-none transition-colors hover:bg-foreground/6 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50";

/** 窄屏上收成只有图标的方块（顶栏用）：选择框还在，只是把字藏起来，点图标照样弹出选项。 */
const collapseClass =
  "max-sm:w-8 max-sm:px-0 max-sm:text-transparent max-sm:hover:text-transparent [&>option]:text-foreground";

function PrefSelect({
  icon: Icon,
  label,
  value,
  onChange,
  variant,
  collapse = false,
  className,
  children,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  onChange: (value: string) => void;
  variant: PrefVariant;
  collapse?: boolean;
  className?: string;
  children: ReactNode;
}) {
  if (variant === "field") {
    return (
      <select
        className={cn(fieldClass, className)}
        value={value}
        aria-label={label}
        onChange={(event) => onChange(event.target.value)}
      >
        {children}
      </select>
    );
  }
  return (
    <div className={cn("relative", className)}>
      <Icon
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2 text-muted-foreground"
      />
      <select
        className={cn(ghostClass, collapse && collapseClass)}
        value={value}
        aria-label={label}
        title={label}
        onChange={(event) => onChange(event.target.value)}
      >
        {children}
      </select>
      <ChevronDown
        aria-hidden="true"
        className={cn(
          "pointer-events-none absolute top-1/2 right-2 size-3 -translate-y-1/2 text-muted-foreground",
          collapse && "max-sm:hidden",
        )}
      />
    </div>
  );
}

/** 语言选择：自动（跟随浏览器） / 中文 / English。`label` 同时用作读屏软件念出的名字。 */
export function LanguageSelect({
  label,
  variant = "field",
  collapse,
  className,
}: {
  label: string;
  variant?: PrefVariant;
  collapse?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const pref = useLanguagePref();
  return (
    <PrefSelect
      icon={Globe}
      label={label}
      value={pref}
      variant={variant}
      collapse={collapse}
      className={className}
      onChange={(value) => setLanguagePref(value as LanguagePref)}
    >
      <option value="system">{t("prefs.auto")}</option>
      <option value="zh">{t("prefs.zhLabel")}</option>
      <option value="en">{t("prefs.enLabel")}</option>
    </PrefSelect>
  );
}

const themeIcons: Record<ThemeMode, LucideIcon> = { system: SunMoon, light: Sun, dark: Moon };

/** 外观选择：跟随系统 / 浅色 / 深色。 */
export function ThemeSelect({
  label,
  variant = "field",
  collapse,
  className,
}: {
  label: string;
  variant?: PrefVariant;
  collapse?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  const mode = useThemeMode();
  return (
    <PrefSelect
      icon={themeIcons[mode]}
      label={label}
      value={mode}
      variant={variant}
      collapse={collapse}
      className={className}
      onChange={(value) => setThemeMode(value as ThemeMode)}
    >
      <option value="system">{t("prefs.followSystem")}</option>
      <option value="light">{t("prefs.light")}</option>
      <option value="dark">{t("prefs.dark")}</option>
    </PrefSelect>
  );
}

/**
 * 后台侧边栏顶上的那个图标：点一下在浅色和深色之间切换。
 * 画的是现在的样子（浅色画太阳、深色画月亮），提示里写的是点了会变成哪边。
 * 点过之后就不再跟随系统了；想改回跟随系统，去"设置 → 通用"。
 */
export function ThemeToggle({ className }: { className?: string }) {
  const { t } = useTranslation();
  const dark = useIsDark();
  return (
    <IconAction
      icon={dark ? Moon : Sun}
      label={dark ? t("prefs.toLight") : t("prefs.toDark")}
      onClick={() => setThemeMode(dark ? "light" : "dark")}
      className={className}
    />
  );
}
