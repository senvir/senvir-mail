import { useTranslation } from "react-i18next";

import { CopyButton, CopyIcon } from "@/components/copy";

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

/** 列表里的验证码小标签：等宽字加一个复制钮，不用点开邮件就能拿走验证码。 */
export function CodeChip({ code }: { code: string }) {
  const { t } = useTranslation();
  return (
    <span className="meta-text relative z-10 inline-flex h-6 max-w-full items-center gap-0.5 rounded-sm border border-(--keycap-border) bg-(image:--keycap-bg) pr-0.5 pl-2 font-medium text-[13px] tracking-[0.06em] shadow-[0_1px_0_var(--input)]">
      <span className="truncate">{code}</span>
      <CopyIcon text={code} label={t("inbox.copyCode")} className="size-5" />
    </span>
  );
}
