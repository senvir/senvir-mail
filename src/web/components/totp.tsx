import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { encode } from "uqr";

import { Disclosure, ErrorText, Field } from "@/components/form";
import { SettingsBlock } from "@/components/settings-parts";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { errorCode, fallbackErrorKey } from "@/lib/api";
import { passwordErrorText } from "@/lib/errors";
import { fetchTotpSecret, useAuthState, useDisableTotp, useEnableTotp, useLogout } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { TOTP_CODE } from "../../shared/rules";

/** 二维码。不管页面是深色还是浅色，它都是白底黑块（验证器 App 才扫得出来） */
function QrCode({ value, label }: { value: string; label: string }) {
  const { size, path } = useMemo(() => {
    const code = encode(value, { border: 2 });
    return {
      size: code.size,
      path: code.data.map((row, y) => row.map((on, x) => (on ? `M${x} ${y}h1v1h-1z` : "")).join("")).join(""),
    };
  }, [value]);
  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label={label}
      shapeRendering="crispEdges"
      className="size-40 shrink-0 rounded-md bg-white"
    >
      <path d={path} fill="#000" />
    </svg>
  );
}

/**
 * 要一串新的两步验证密钥（active 时才去要）。在这个组件还显示着的期间一直是同一串——
 * 换了的话用户刚扫的码就作废了；组件关掉再打开会换一串新的。
 */
export function useTotpSecret(active: boolean) {
  const instance = useId();
  return useQuery({
    queryKey: ["totp-secret", instance],
    queryFn: fetchTotpSecret,
    enabled: active,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
  });
}

/** 6 位验证码的输入框 */
export function CodeInput({
  id,
  value,
  onChange,
  autoFocus,
  invalid,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  autoFocus?: boolean;
  invalid?: boolean;
}) {
  return (
    <Input
      id={id}
      value={value}
      onChange={(event) => onChange(event.target.value.replace(/\D/g, "").slice(0, 6))}
      inputMode="numeric"
      autoComplete="one-time-code"
      placeholder="000000"
      autoFocus={autoFocus}
      aria-invalid={invalid ? true : undefined}
      className="meta-text w-32 bg-card tracking-[0.2em]"
    />
  );
}

/** 开启两步验证时的那一块：二维码（扫不了可以手动输那串字符），加上验证码输入框 */
export function TotpEnrollFields({
  secret,
  code,
  onCode,
}: {
  secret: ReturnType<typeof useTotpSecret>;
  code: string;
  onCode: (code: string) => void;
}) {
  const { t } = useTranslation();
  if (!secret.data) {
    return secret.isError ? (
      <div className="grid justify-items-start gap-2">
        <ErrorText>{t(fallbackErrorKey(secret.error))}</ErrorText>
        <Button type="button" variant="outline" size="sm" onClick={() => void secret.refetch()}>
          {t("common.retry")}
        </Button>
      </div>
    ) : (
      <p className="text-muted-foreground text-sm">{t("common.loading")}</p>
    );
  }
  return (
    <div className="flex flex-wrap items-start gap-4">
      <QrCode value={secret.data.uri} label={t("security.qrLabel")} />
      <div className="grid min-w-0 flex-1 basis-52 gap-3">
        <p className="text-foreground-2 text-sm">{t("security.scanHint")}</p>
        <p className="text-muted-foreground text-xs">
          {t("security.manualSecret")}
          <span className="meta-text mt-1 block select-all break-all text-foreground">{secret.data.secret}</span>
        </p>
        <Field label={t("security.code")}>{(id) => <CodeInput id={id} value={code} onChange={onCode} />}</Field>
      </div>
    </div>
  );
}

/** 忘记密码、丢了验证器时的重置步骤。登录页和设置页都用 */
export function ResetSteps() {
  const { t } = useTranslation();
  return (
    <div className="grid gap-2 text-foreground-2">
      <p>{t("security.resetIntro")}</p>
      <ol className="grid list-decimal gap-1.5 pl-5">
        <li>{t("security.resetStep1")}</li>
        <li>{t("security.resetStep2")}</li>
        <li>{t("security.resetStep3")}</li>
      </ol>
      <p className="text-muted-foreground text-xs">{t("security.resetNote")}</p>
    </div>
  );
}

/** 设置里的"账号与安全"：两步验证（开和关都在弹窗里）、重置办法、退出登录 */
export function SecuritySettings() {
  const { t } = useTranslation();
  const auth = useAuthState();
  const logout = useLogout();
  /** 弹窗开着没有、开的时候是哪种（开还是关）：都在打开那一刻定下来，做成之后状态变了、弹窗还在淡出时内容也不跟着跳 */
  const [editor, setEditor] = useState({ open: false, on: false });
  const on = auth.data?.totp ?? false;
  const closeEditor = () => setEditor((current) => ({ ...current, open: false }));

  return (
    <>
      <SettingsBlock
        title={t("security.totp")}
        hint={t("security.totpHint")}
        action={
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!auth.data}
            onClick={() => setEditor({ open: true, on })}
          >
            {on ? t("security.turnOff") : t("security.turnOn")}
          </Button>
        }
      >
        <div className="grid gap-4">
          <p className={cn("text-sm", on ? "text-foreground" : "text-muted-foreground")}>
            {on ? t("security.on") : t("security.off")}
          </p>
          <Disclosure title={t("security.resetTitle")}>
            <ResetSteps />
          </Disclosure>
        </div>
      </SettingsBlock>

      <SettingsBlock title={t("settings.session")} hint={t("settings.accountHint")}>
        <Button type="button" variant="outline" size="sm" disabled={logout.isPending} onClick={() => logout.mutate()}>
          {t("auth.logout")}
        </Button>
      </SettingsBlock>

      <Dialog open={editor.open} onOpenChange={(open) => setEditor((current) => ({ ...current, open }))}>
        {/* 开启时二维码旁边还要放一串手动输入的字符，窗口宽一点才不挤 */}
        <DialogContent className={editor.on ? undefined : "max-w-lg"}>
          <DialogHeader>
            <DialogTitle>{editor.on ? t("security.confirmOff") : t("security.confirmOn")}</DialogTitle>
            {editor.on ? <DialogDescription>{t("security.offBody")}</DialogDescription> : null}
          </DialogHeader>
          {/* 表单放在里面一层：每次打开都换一串新的密钥、一张新的空表 */}
          <TotpForm on={editor.on} onDone={closeEditor} />
        </DialogContent>
      </Dialog>
    </>
  );
}

/** 开启（扫码 + 验证码 + 管理员密码）或关闭（管理员密码）两步验证 */
function TotpForm({ on, onDone }: { on: boolean; onDone: () => void }) {
  const { t } = useTranslation();
  const secret = useTotpSecret(!on);
  const enable = useEnableTotp();
  const disable = useDisableTotp();
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const pending = enable.isPending || disable.isPending;

  const fail = (cause: unknown) => {
    if (["wrong_password", "locked"].includes(errorCode(cause))) setPassword("");
    // 别的地方已经开过了：状态刷新后这里自己会变成"已开启"
    if (errorCode(cause) === "totp_already_on") return onDone();
    setError(passwordErrorText(t, cause) ?? t(fallbackErrorKey(cause)));
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (on) return disable.mutate(password, { onSuccess: onDone, onError: fail });
    if (!secret.data) return;
    if (!TOTP_CODE.test(code)) return setError(t("security.codeFormat"));
    enable.mutate({ password, secret: secret.data.secret, code }, { onSuccess: onDone, onError: fail });
  };

  return (
    <form onSubmit={submit} className="grid gap-4">
      {on ? null : <TotpEnrollFields secret={secret} code={code} onCode={setCode} />}
      <Field label={t("auth.password")} hint={t("security.passwordHint")}>
        {(id) => (
          <Input
            id={id}
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        )}
      </Field>
      <ErrorText>{error}</ErrorText>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" disabled={pending || !password || (!on && (!secret.data || code.length < 6))}>
          {on ? t("security.confirmOff") : t("security.confirmOn")}
        </Button>
      </DialogFooter>
    </form>
  );
}
