import { Link } from "@tanstack/react-router";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { Brand } from "@/components/brand";
import { ErrorText } from "@/components/form";
import { LanguageSelect, ThemeSelect } from "@/components/prefs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ApiError, errorCode, fallbackErrorKey } from "@/lib/api";
import { useLogin, useSetupPassword } from "@/lib/queries";
import { PASSWORD_MIN } from "../../shared/rules";

/** 登录前的页面外壳：顶栏只有 logo 和语言、外观，中间一张表单。 */
export function AuthShell({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b bg-sidebar px-4 md:px-6">
        <Brand />
        <div className="ml-auto flex items-center gap-1">
          <LanguageSelect label={t("prefs.language")} variant="ghost" collapse />
          <ThemeSelect label={t("prefs.appearance")} variant="ghost" collapse />
        </div>
      </header>
      <main className="flex flex-1 items-start justify-center px-4 pt-[12vh] pb-10">
        <div className="w-full max-w-sm">{children}</div>
      </main>
    </div>
  );
}

/** 没连上服务器、或者还在问登录状态时的一句话 */
export function AuthNotice({ text, onRetry }: { text: string; onRetry?: () => void }) {
  const { t } = useTranslation();
  return (
    <AuthShell>
      <div className="grid justify-items-start gap-3 text-muted-foreground text-sm">
        <p>{text}</p>
        {onRetry ? (
          <Button type="button" variant="outline" size="sm" onClick={onRetry}>
            {t("common.retry")}
          </Button>
        ) : null}
      </div>
    </AuthShell>
  );
}

/** 第一次打开后台：设置管理员密码。设好就直接进后台，不用再登录一次。 */
export function SetupScreen() {
  const { t } = useTranslation();
  const setup = useSetupPassword();
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const passwordId = useId();
  const againId = useId();
  const hintId = useId();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (password.length < PASSWORD_MIN) return setError(t("auth.passwordTooShort"));
    if (password !== again) return setError(t("auth.passwordMismatch"));
    setError(null);
    setup.mutate(password, {
      onError: (cause) =>
        setError(errorCode(cause) === "already_set_up" ? t("auth.alreadySetUp") : t(fallbackErrorKey(cause))),
    });
  };

  return (
    <AuthShell>
      <form onSubmit={submit} className="grid gap-4">
        <div className="grid gap-1.5">
          <h1 className="font-medium text-xl leading-7">{t("auth.setupTitle")}</h1>
          <p className="text-muted-foreground text-sm">{t("auth.setupBody")}</p>
        </div>
        <div className="grid gap-1.5">
          <label htmlFor={passwordId} className="font-medium text-sm">
            {t("auth.password")}
          </label>
          <Input
            id={passwordId}
            type="password"
            autoComplete="new-password"
            autoFocus
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            aria-describedby={hintId}
            className="bg-card"
          />
          <p id={hintId} className="text-muted-foreground text-xs">
            {t("auth.passwordHint")}
          </p>
        </div>
        <div className="grid gap-1.5">
          <label htmlFor={againId} className="font-medium text-sm">
            {t("auth.passwordAgain")}
          </label>
          <Input
            id={againId}
            type="password"
            autoComplete="new-password"
            value={again}
            onChange={(event) => setAgain(event.target.value)}
            className="bg-card"
          />
        </div>
        <ErrorText>{error}</ErrorText>
        <Button type="submit" disabled={setup.isPending}>
          {t("auth.setupSubmit")}
        </Button>
      </form>
    </AuthShell>
  );
}

/** 登录。密码错了会说还能试几次；试太多次被暂时限制时，说要等多久。 */
export function LoginScreen() {
  const { t } = useTranslation();
  const login = useLogin();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const passwordId = useId();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!password) return;
    setError(null);
    login.mutate(password, {
      onError: (cause) => {
        if (cause instanceof ApiError && cause.code === "wrong_password") {
          setPassword("");
          return setError(t("auth.wrongPassword", { count: Number(cause.data.remaining) || 0 }));
        }
        if (cause instanceof ApiError && cause.code === "locked") {
          setPassword("");
          const minutes = Math.max(1, Math.ceil((Number(cause.data.retryAfter) || 0) / 60));
          return setError(t("auth.locked", { minutes }));
        }
        setError(t(fallbackErrorKey(cause)));
      },
    });
  };

  return (
    <AuthShell>
      <form onSubmit={submit} className="grid gap-4">
        <h1 className="font-medium text-xl leading-7">{t("auth.loginTitle")}</h1>
        <div className="grid gap-1.5">
          <label htmlFor={passwordId} className="font-medium text-sm">
            {t("auth.password")}
          </label>
          <Input
            id={passwordId}
            type="password"
            autoComplete="current-password"
            autoFocus
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            aria-invalid={error ? true : undefined}
            className="bg-card"
          />
        </div>
        <ErrorText>{error}</ErrorText>
        <Button type="submit" disabled={login.isPending || !password}>
          {t("auth.loginSubmit")}
        </Button>
        <Link
          to="/"
          className="justify-self-start rounded-sm text-muted-foreground text-sm underline decoration-input underline-offset-4 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          {t("auth.goAnon")}
        </Link>
      </form>
    </AuthShell>
  );
}
