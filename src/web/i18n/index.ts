import i18n from "i18next";
import { useSyncExternalStore } from "react";
import { initReactI18next } from "react-i18next";

import { en } from "./en";
import { type Messages, zh } from "./zh";

/** 语言偏好：跟随浏览器 / 中文 / 英文。存在浏览器本地，默认跟随浏览器。 */
export type LanguagePref = "system" | "zh" | "en";
export type Language = "zh" | "en";

const STORAGE_KEY = "senvir-mail:lang";

declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "translation";
    resources: { translation: Messages };
  }
}

export function resolveLanguage(pref: LanguagePref): Language {
  if (pref !== "system") return pref;
  const languages = navigator.languages.length > 0 ? navigator.languages : [navigator.language];
  // 按浏览器的偏好顺序，取第一个我们支持的语言；都不支持就用英文。
  // （index.html 里首屏前的那段脚本用的是同一条规则，改这里要一起改。）
  for (const lang of languages) {
    const lower = lang.toLowerCase();
    if (lower.startsWith("zh")) return "zh";
    if (lower.startsWith("en")) return "en";
  }
  return "en";
}

function readPref(): LanguagePref {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === "zh" || stored === "en" || stored === "system" ? stored : "system";
  } catch {
    return "system";
  }
}

let pref: LanguagePref = readPref();
const listeners = new Set<() => void>();

i18n.on("languageChanged", (language) => {
  document.documentElement.lang = language === "zh" ? "zh-CN" : "en";
});

void i18n.use(initReactI18next).init({
  resources: { zh: { translation: zh }, en: { translation: en } },
  lng: resolveLanguage(pref),
  fallbackLng: "en",
  // 中文里有一条词条故意是空的（common.gap）。不加这个，空词条会被当成"没翻译"，换成英文的那一条
  returnEmptyString: true,
  interpolation: { escapeValue: false },
  react: { useSuspense: false },
});

export function getLanguagePref(): LanguagePref {
  return pref;
}

export function setLanguagePref(next: LanguagePref) {
  pref = next;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // 存不进就只在这次生效，不影响使用
  }
  void i18n.changeLanguage(resolveLanguage(next));
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useLanguagePref(): LanguagePref {
  return useSyncExternalStore(subscribe, getLanguagePref);
}

export default i18n;
