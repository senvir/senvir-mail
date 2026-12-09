import { Globe, type LucideIcon, Moon, Sun, SunMoon } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { IconAction } from "@/components/icon-action";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { type LanguagePref, setLanguagePref, useLanguagePref } from "@/i18n";
import { cn } from "@/lib/utils";
import { setThemeMode, type ThemeMode, useIsDark, useThemeMode } from "@/theme";

/** field：表单里带边框的选择框；ghost：顶栏里不带边框、前面有图标的紧凑样子。 */
type PrefVariant = "field" | "ghost";

const ghostClass =
  "h-8 w-auto gap-1.5 border-transparent bg-transparent px-2 text-[13px] text-foreground/70 shadow-none hover:bg-foreground/6 hover:text-foreground md:text-[13px] dark:bg-transparent";

/** 窄屏上收成只有图标的方块（顶栏用）：选中的字只留给读屏软件，右边的箭头藏起来，点图标照样弹出选项。 */
const collapseClass =
  "max-sm:size-8 max-sm:justify-center max-sm:px-0 max-sm:*:data-[slot=select-value]:sr-only max-sm:[&>svg:last-child]:hidden";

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
  const ghost = variant === "ghost";
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger
        aria-label={label}
        title={ghost ? label : undefined}
        className={cn(ghost && ghostClass, ghost && collapse && collapseClass, className)}
      >
        {ghost ? <Icon aria-hidden="true" /> : null}
        <SelectValue />
      </SelectTrigger>
      <SelectContent>{children}</SelectContent>
    </Select>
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
      <SelectItem value="system">{t("prefs.auto")}</SelectItem>
      <SelectItem value="zh">{t("prefs.zhLabel")}</SelectItem>
      <SelectItem value="en">{t("prefs.enLabel")}</SelectItem>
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
      <SelectItem value="system">{t("prefs.followSystem")}</SelectItem>
      <SelectItem value="light">{t("prefs.light")}</SelectItem>
      <SelectItem value="dark">{t("prefs.dark")}</SelectItem>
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
