import { Link } from "@tanstack/react-router";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { Brand } from "@/components/brand";
import { Disclosure, ErrorText, Field } from "@/components/form";
import { LanguageSelect, ThemeSelect } from "@/components/prefs";
import { CodeInput, ResetSteps } from "@/components/totp";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { errorCode, fallbackErrorKey } from "@/lib/api";
import { passwordErrorText } from "@/lib/errors";
import { useLogin, useResetAdmin, useSetupPassword } from "@/lib/queries";
import { PASSWORD_MIN } from "../../shared/rules";

/** 登录前那几个页面共用的顶栏：logo，右边是语言和外观；中间可以放一句"现在在做什么" */
export function AuthHeader({ children }: { children?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b bg-sidebar px-4 md:px-6">
      <Brand />
      {children}
      <div className="ml-auto flex items-center gap-1">
        <LanguageSelect label={t("prefs.language")} variant="ghost" collapse />
        <ThemeSelect label={t("prefs.appearance")} variant="ghost" collapse />
      </div>
    </header>
  );
}

/** 登录前的页面外壳：顶栏只有 logo 和语言、外观，中间一张表单。 */
export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <AuthHeader />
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

/**
 * 站点没有管理员密码时（用数据库命令手动清掉之后）：设一个。设好就直接进后台，不用再登录一次。
 * 平常很少走到这里：全新部署第一次设密码是首次引导的第 1 步；忘记密码走登录页里的重置表单（ResetForm）。
 */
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

/**
 * 忘记密码时的重置表单。只在 Cloudflare 后台已经设了 RESET_ADMIN、而且这个值还没用过时才显示：
 * 填对它的值，就换成新密码并直接登录。那串字猜错和密码输错共用一套次数限制。
 */
function ResetForm() {
  const { t } = useTranslation();
  const reset = useResetAdmin();
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (password.length < PASSWORD_MIN) return setError(t("auth.passwordTooShort"));
    if (password !== again) return setError(t("auth.passwordMismatch"));
    setError(null);
    reset.mutate(
      { code, password },
      {
        onError: (cause) =>
          setError(
            errorCode(cause) === "no_reset"
              ? t("auth.noReset")
              : (passwordErrorText(t, cause) ?? t(fallbackErrorKey(cause))),
          ),
      },
    );
  };

  return (
    <form onSubmit={submit} className="grid gap-3">
      <p className="text-foreground-2">{t("auth.resetReady")}</p>
      <Field label={t("auth.resetCode")} hint={t("auth.resetCodeHint")}>
        {(id) => (
          <Input
            id={id}
            // 这串字只能用一次，用完就作废；明着显示，方便和后台填的那串对一遍
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
        )}
      </Field>
      <Field label={t("auth.resetPassword")} hint={t("auth.passwordTooShort")}>
        {(id) => (
          <Input
            id={id}
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        )}
      </Field>
      <Field label={t("auth.passwordAgain")}>
        {(id) => (
          <Input
            id={id}
            type="password"
            autoComplete="new-password"
            value={again}
            onChange={(event) => setAgain(event.target.value)}
          />
        )}
      </Field>
      <ErrorText>{error}</ErrorText>
      <Button type="submit" variant="outline" disabled={reset.isPending || !code.trim() || !password || !again}>
        {t("auth.resetSubmit")}
      </Button>
    </form>
  );
}

/**
 * 登录。密码错了会说还能试几次；试太多次被暂时限制时，说要等多久。
 * totp：开了两步验证，多一格验证码。
 * reset：有一次重置在等着（Cloudflare 后台设了 RESET_ADMIN），"忘记密码"里直接给重置表单，并且默认展开。
 */
export function LoginScreen({ totp, reset }: { totp: boolean; reset: boolean }) {
  const { t } = useTranslation();
  const login = useLogin();
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(reset);
  const passwordId = useId();
  const codeId = useId();

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!password) return;
    setError(null);
    login.mutate(
      { password, ...(totp ? { code } : {}) },
      {
        onError: (cause) => {
          const reason = errorCode(cause);
          // 验证码每 30 秒换一个，错了一定要重输；密码只在它自己错了或被限制时才清掉
          if (reason === "wrong_code" || reason === "locked") setCode("");
          if (reason === "wrong_password" || reason === "locked") setPassword("");
          setError(passwordErrorText(t, cause) ?? t(fallbackErrorKey(cause)));
        },
      },
    );
  };

  return (
    <AuthShell>
      <div className="grid gap-4">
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
          {totp ? (
            <div className="grid gap-1.5">
              <label htmlFor={codeId} className="font-medium text-sm">
                {t("auth.code")}
              </label>
              <CodeInput id={codeId} value={code} onChange={setCode} invalid={error !== null} />
              <p className="text-muted-foreground text-xs">{t("auth.codeHint")}</p>
            </div>
          ) : null}
          <ErrorText>{error}</ErrorText>
          <Button type="submit" disabled={login.isPending || !password || (totp && code.length < 6)}>
            {t("auth.loginSubmit")}
          </Button>
        </form>
        {/* 重置表单是另一张表单，不能套在登录表单里面，所以放在它外面 */}
        <Disclosure title={totp ? t("auth.forgotWithCode") : t("auth.forgot")} open={helpOpen} onToggle={setHelpOpen}>
          {reset ? <ResetForm /> : <ResetSteps />}
        </Disclosure>
        <Link
          to="/"
          className="justify-self-start rounded-sm text-muted-foreground text-sm underline decoration-input underline-offset-4 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          {t("auth.goAnon")}
        </Link>
      </div>
    </AuthShell>
  );
}
