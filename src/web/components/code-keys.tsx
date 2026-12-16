import { ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";

import { CopyButton, CopyGlyph, useCopy } from "@/components/copy";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/**
 * 读信时的验证码：每一位是一个键帽，旁边是复制按钮。这是键帽主题里唯一"出彩"的地方。
 * 超过 8 位的摆不下，退回一行等宽字。读屏软件念的是整串验证码，不是一个个键。
 */
export function CodeKeys({ code, from }: { code: string; from: string }) {
  const { t } = useTranslation();
  const chars = [...code];
  return (
    <div className="my-6 flex flex-wrap items-center gap-x-5 gap-y-3">
      <div className="flex w-full gap-2 text-muted-foreground text-xs leading-4">
        <span>{t("read.codeLabel")}</span>
        <span className="min-w-0 truncate font-medium text-foreground-2">{from}</span>
      </div>
      {chars.length <= 8 ? (
        <div role="img" aria-label={`${t("read.codeLabel")} ${code}`} className="flex gap-1 md:gap-2">
          {chars.map((char, index) => (
            <span
              // biome-ignore lint/suspicious/noArrayIndexKey: 验证码的每一位就是按位置排的，不会重排
              key={index}
              aria-hidden="true"
              className="keycap keycap-lg h-11 w-9 rounded-md text-[20px] md:h-13 md:w-11 md:text-2xl"
            >
              {char}
            </span>
          ))}
        </div>
      ) : (
        <span className="meta-text select-all break-all font-medium text-xl tracking-wider">{code}</span>
      )}
      <CopyButton text={code} />
    </div>
  );
}

/** 链接指向的网站：显示出来，免得误点钓鱼链接。不用 URL.parse：iOS 17 的 Safari 还没有它 */
function hostOf(link: string): string {
  try {
    return new URL(link).hostname;
  } catch {
    return link;
  }
}

/**
 * 读信时的验证链接（"点击验证邮箱 / 登录"那种）：打开、复制，旁边写明指向哪个网站。
 * 和验证码放在同一个位置，两个都有时上下排着。
 */
export function VerifyLink({ link, from }: { link: string; from: string }) {
  const { t } = useTranslation();
  return (
    <div className="my-6 flex flex-wrap items-center gap-x-3 gap-y-3">
      <div className="flex w-full gap-2 text-muted-foreground text-xs leading-4">
        <span>{t("read.linkLabel")}</span>
        <span className="min-w-0 truncate font-medium text-foreground-2">{from}</span>
      </div>
      <Button asChild>
        <a href={link} target="_blank" rel="noopener noreferrer">
          <ExternalLink />
          {t("read.openLink")}
        </a>
      </Button>
      <CopyButton text={link} label={t("read.copyLink")} variant="outline" />
      <span className="meta-text min-w-0 break-all text-muted-foreground text-xs">
        {t("read.linkHost", { host: hostOf(link) })}
      </span>
    </div>
  );
}

/**
 * 列表里的验证链接小标签：写着指向的网站，点一下在新标签页打开，不用先点开邮件。
 * compact：同一封信还有验证码时只留图标，网站名在鼠标提示和读屏文字里。
 */
export function LinkChip({ link, compact = false }: { link: string; compact?: boolean }) {
  const { t } = useTranslation();
  const host = hostOf(link);
  const open = t("inbox.openLink", { host });
  return (
    <a
      href={link}
      target="_blank"
      rel="noopener noreferrer"
      title={open}
      aria-label={open}
      className={cn(
        "meta-text relative z-10 inline-flex h-6 items-center gap-1.5 rounded-sm border bg-background text-[13px] text-foreground-2 shadow-xs outline-none transition-colors duration-150 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30",
        compact ? "w-6 shrink-0 justify-center" : "min-w-0 max-w-40 px-2",
      )}
    >
      <ExternalLink className="size-3.5 shrink-0" />
      {/* 放不下时省掉开头、留住结尾：结尾那段才说明是哪个网站（比如 paypal.com.evil.example 要露出 evil.example） */}
      {compact ? null : (
        <span dir="rtl" className="truncate">
          <bdi>{host}</bdi>
        </span>
      )}
    </a>
  );
}

/** 列表里的验证码小标签：整块是一个按钮，点一下就复制，不用点开邮件。复制后图标变成对勾，读屏软件念"已复制"。 */
export function CodeChip({ code }: { code: string }) {
  const { t } = useTranslation();
  const { copied, copy } = useCopy();
  return (
    <button
      type="button"
      title={copied ? t("common.copied") : t("inbox.copyCode")}
      aria-label={`${t("inbox.copyCode")} ${code}`}
      onClick={() => void copy(code)}
      className="meta-text relative z-10 inline-flex h-6 max-w-full shrink-0 items-center gap-1.5 rounded-sm border border-(--keycap-border) bg-(image:--keycap-bg) pr-1.5 pl-2 font-medium text-[13px] tracking-[0.06em] shadow-[0_1px_0_var(--input)] outline-none transition-colors duration-150 hover:[&_svg]:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      <span className="truncate">{code}</span>
      <CopyGlyph copied={copied} className="size-3.5" copyClassName="text-muted-foreground" />
      <span aria-live="polite" className="sr-only">
        {copied ? t("common.copied") : ""}
      </span>
    </button>
  );
}
