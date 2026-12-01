import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { ErrorText } from "@/components/form";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * 人机验证（Cloudflare Turnstile）。管理员在设置里打开后，访客每次生成地址前要先过一次。
 * 验证用的脚本只在真的要验证时才从 Cloudflare 加载，没开这个功能的站点不会请求它。
 */

const SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

interface TurnstileApi {
  render(
    container: HTMLElement,
    options: {
      sitekey: string;
      callback: (token: string) => void;
      "error-callback"?: () => void;
      theme?: "light" | "dark";
      language?: string;
    },
  ): string;
  remove(widgetId: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let loading: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => (window.turnstile ? resolve(window.turnstile) : reject(new Error("turnstile unavailable")));
    script.onerror = () => {
      // 没加载成功（多半是网络问题）：下次再要验证时重新加载
      loading = null;
      script.remove();
      reject(new Error("turnstile failed to load"));
    };
    document.head.appendChild(script);
  });
  return loading;
}

function TurnstileWidget({ siteKey, onToken }: { siteKey: string; onToken: (token: string) => void }) {
  const { t, i18n } = useTranslation();
  const box = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  const latest = useRef(onToken);
  latest.current = onToken;
  const language = i18n.language.startsWith("zh") ? "zh-cn" : "en";

  useEffect(() => {
    let widgetId: string | undefined;
    let gone = false;
    loadTurnstile().then(
      (turnstile) => {
        if (gone || !box.current) return;
        widgetId = turnstile.render(box.current, {
          sitekey: siteKey,
          language,
          theme: document.documentElement.classList.contains("dark") ? "dark" : "light",
          callback: (token) => latest.current(token),
          "error-callback": () => setFailed(true),
        });
      },
      () => {
        if (!gone) setFailed(true);
      },
    );
    return () => {
      gone = true;
      if (widgetId !== undefined) window.turnstile?.remove(widgetId);
    };
  }, [siteKey, language]);

  return (
    <>
      {/* 验证框本身高 65px：先把位置留出来，加载出来时弹窗不会跳一下 */}
      <div ref={box} className="min-h-[65px]" />
      <ErrorText>{failed ? t("anon.turnstileLoadFailed") : null}</ErrorText>
    </>
  );
}

/**
 * 弹出人机验证。通过后把凭据交给 onToken（由外面接着去生成地址）；用户关掉弹窗就是 onCancel。
 * round：第几次验证。每次都换一个全新的验证框：凭据只能用一次，上一次留下的框（哪怕弹窗的关闭动画还没放完）不能接着用。
 */
export function TurnstileDialog({
  siteKey,
  round,
  open,
  onToken,
  onCancel,
}: {
  siteKey: string;
  round: number;
  open: boolean;
  onToken: (token: string) => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
    >
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{t("anon.turnstileTitle")}</DialogTitle>
          <DialogDescription>{t("anon.turnstileBody")}</DialogDescription>
        </DialogHeader>
        <TurnstileWidget key={round} siteKey={siteKey} onToken={onToken} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel}>
            {t("common.cancel")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
