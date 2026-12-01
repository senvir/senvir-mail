import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";

import { ErrorText, Field } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { recoveredKeys, useUnlock } from "@/lib/anon";
import { fallbackErrorKey } from "@/lib/api";
import { passwordErrorText } from "@/lib/errors";
import { PASSPHRASE_MAX } from "../../../shared/rules";

/**
 * 匿名页的门：输口令。输对一次，这个浏览器 30 天内不用再输。
 * 输错会说还能试几次；试太多次被暂时挡住时，说要等多久（和后台登录是同一套规则）。
 * 口令是别人发给你的一串字，照着打就行，所以不用密码框，打的是什么看得见。
 */
export function AnonGate() {
  const { t } = useTranslation();
  const unlock = useUnlock();
  const [passphrase, setPassphrase] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = passphrase.trim();
    if (!value) return;
    setError(null);
    unlock.mutate(value, {
      onError: (cause) => {
        // 口令不对、或者被暂时挡住了：把输入框清空，方便重打；别的错（比如没连上）留着，不用再打一遍
        const text = passwordErrorText(t, cause);
        if (text) setPassphrase("");
        setError(text ?? t(fallbackErrorKey(cause)));
      },
    });
  };

  return (
    <main className="flex flex-1 items-start justify-center px-4 pt-[12vh] pb-10">
      <form onSubmit={submit} className="grid w-full max-w-sm gap-4">
        <div className="grid gap-1.5">
          <h1 className="font-medium text-xl leading-7">{t("anon.gateTitle")}</h1>
          <p className="text-muted-foreground text-sm">{t("anon.gateBody")}</p>
        </div>
        {recoveredKeys > 0 ? (
          <p role="status" className="rounded-md bg-muted px-3 py-2 text-[13px] text-foreground-2">
            {t("anon.gateRecovered")}
          </p>
        ) : null}
        <Field label={t("anon.passphrase")}>
          {(id) => (
            <Input
              id={id}
              value={passphrase}
              maxLength={PASSPHRASE_MAX}
              onChange={(event) => setPassphrase(event.target.value)}
              autoFocus
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              aria-invalid={error ? true : undefined}
              className="bg-card"
            />
          )}
        </Field>
        <ErrorText>{error}</ErrorText>
        <Button type="submit" disabled={unlock.isPending || !passphrase.trim()}>
          {t("anon.enter")}
        </Button>
      </form>
    </main>
  );
}
