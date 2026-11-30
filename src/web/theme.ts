import { useSyncExternalStore } from "react";

/** 深浅色三种选择：跟随系统 / 浅色 / 深色。存在浏览器本地，默认跟随系统。 */
export type ThemeMode = "system" | "light" | "dark";

const STORAGE_KEY = "senvir-mail:theme";
const isMode = (value: string | null): value is ThemeMode =>
  value === "system" || value === "light" || value === "dark";

function readMode(): ThemeMode {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return isMode(stored) ? stored : "system";
  } catch {
    return "system";
  }
}

let mode: ThemeMode = readMode();
const listeners = new Set<() => void>();
const media = window.matchMedia("(prefers-color-scheme: dark)");

function apply() {
  const dark = mode === "dark" || (mode === "system" && media.matches);
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.style.colorScheme = dark ? "dark" : "light";
}

function emit() {
  for (const listener of listeners) listener();
}

export function getThemeMode(): ThemeMode {
  return mode;
}

export function setThemeMode(next: ThemeMode) {
  mode = next;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // 存不进就只在这次生效，不影响使用
  }
  apply();
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

media.addEventListener("change", () => {
  if (mode === "system") {
    apply();
    emit();
  }
});

apply();

export function useThemeMode(): ThemeMode {
  return useSyncExternalStore(subscribe, getThemeMode);
}
