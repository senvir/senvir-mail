import { Plus } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { CheckRow, ErrorText, Field, linkClass, textareaClass } from "@/components/form";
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
import { CREATE_TOKEN_URL } from "@/lib/cloudflare";
import { keyErrorText } from "@/lib/errors";
import { formatDay } from "@/lib/format";
import { useCfKey, useDeleteCfKey, useSubmitCfKey, useUnlockCfKey } from "@/lib/queries";
import { CF_TOKEN } from "../../shared/rules";

/** "去 Cloudflare 创建密钥"的链接：在新标签页打开，权限已经预填好 */
export function CreateKeyLink() {
  const { t } = useTranslation();
  return (
    <p className="text-sm">
      <a href={CREATE_TOKEN_URL} target="_blank" rel="noreferrer" className={linkClass}>
        {t("cfkey.create")}
      </a>
      <span className="ml-2 text-muted-foreground text-xs">{t("cfkey.newTab")}</span>
    </p>
  );
}

/**
 * 要用到 Cloudflare 密钥的表单里的那几格，以及"把密钥准备好"这个动作。四种情况：
 * - ready：密钥解开着，什么都不用填；
 * - password：有保存的密钥，输一次管理员密码解开；
 * - paste：没有保存的（或者保存的那把失效了、或者 replace 要换一把），粘贴一把；
 * - loading：还在问服务器。
 * 表单提交时先 `await ensure()`，返回 true 再做自己的事。
 */
export function useKeyField({
  knownPassword,
  replace = false,
  alwaysRemember = false,
}: {
  /** 页面已经知道管理员密码时（引导里刚设完）就不用再问 */
  knownPassword?: string;
  /** 不管现在有没有可用的密钥，都要粘贴一把新的 */
  replace?: boolean;
  /** 不给"记住"的选择，一定保存（设置里"Cloudflare 密钥"一栏用） */
  alwaysRemember?: boolean;
} = {}) {
  const { t } = useTranslation();
  const key = useCfKey();
  const submit = useSubmitCfKey();
  const unlock = useUnlockCfKey();
  const [token, setToken] = useState("");
  const [rememberChoice, setRemember] = useState(true);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);

  const saved = key.data?.saved ?? null;
  const remember = alwaysRemember || rememberChoice;
  const mode = !key.data
    ? ("loading" as const)
    : replace
      ? ("paste" as const)
      : key.data.unlocked
        ? ("ready" as const)
        : saved && !saved.invalid
          ? ("password" as const)
          : ("paste" as const);

  const ensure = async (): Promise<boolean> => {
    setError(null);
    if (mode === "loading") return false;
    if (mode === "ready") return true;
    try {
      if (mode === "password") {
        if (!password) {
          setError(t("cfkey.passwordMissing"));
          return false;
        }
        await unlock.mutateAsync(password);
      } else {
        const value = token.trim();
        if (!CF_TOKEN.test(value)) {
          setError(t("cfkey.notAToken"));
          return false;
        }
        const lock = knownPassword || password;
        if (remember && !lock) {
          setError(t("cfkey.passwordForRemember"));
          return false;
        }
        await submit.mutateAsync({ token: value, remember, ...(remember ? { password: lock } : {}) });
        setToken("");
      }
      setPassword("");
      return true;
    } catch (cause) {
      if (["wrong_password", "locked"].includes(errorCode(cause))) setPassword("");
      setError(keyErrorText(t, cause));
      return false;
    }
  };

  return {
    mode,
    saved,
    loadError: key.error,
    token,
    setToken,
    remember,
    setRemember,
    alwaysRemember,
    password,
    setPassword,
    /** 粘贴密钥时要不要顺带问管理员密码 */
    asksPassword: remember && !knownPassword,
    error,
    setError,
    ensure,
    pending: submit.isPending || unlock.isPending,
  };
}

export type KeyField = ReturnType<typeof useKeyField>;

/** 粘贴密钥的那一格 */
export function TokenInput({ field, id }: { field: KeyField; id: string }) {
  const { t } = useTranslation();
  return (
    <textarea
      id={id}
      rows={2}
      value={field.token}
      onChange={(event) => {
        field.setToken(event.target.value);
        field.setError(null);
      }}
      placeholder={t("cfkey.pastePlaceholder")}
      autoComplete="off"
      autoCapitalize="none"
      spellCheck={false}
      aria-invalid={field.error ? true : undefined}
      className={textareaClass}
    />
  );
}

/** 管理员密码的那一格。hint 说明这次为什么要输 */
export function KeyPasswordInput({ field, hint }: { field: KeyField; hint: string }) {
  const { t } = useTranslation();
  return (
    <Field label={t("auth.password")} hint={hint} className="sm:max-w-sm">
      {(id) => (
        <Input
          id={id}
          type="password"
          autoComplete="current-password"
          value={field.password}
          onChange={(event) => {
            field.setPassword(event.target.value);
            field.setError(null);
          }}
          className="bg-card"
        />
      )}
    </Field>
  );
}

/** useKeyField 对应的那几格输入框，放在用到密钥的表单里 */
export function KeyFields({ field }: { field: KeyField }) {
  const { t } = useTranslation();
  if (field.mode === "loading") {
    return field.loadError ? (
      <ErrorText>{t(fallbackErrorKey(field.loadError))}</ErrorText>
    ) : (
      <p className="text-muted-foreground text-sm">{t("common.loading")}</p>
    );
  }
  if (field.mode === "ready") return <ErrorText>{field.error}</ErrorText>;
  if (field.mode === "password") {
    return (
      <>
        <p className="text-foreground-2 text-sm">{t("cfkey.useSaved")}</p>
        <KeyPasswordInput field={field} hint={t("cfkey.unlockHint")} />
        <ErrorText>{field.error}</ErrorText>
      </>
    );
  }
  return (
    <>
      {field.saved?.invalid ? <p className="text-destructive text-sm">{t("cfkey.savedInvalid")}</p> : null}
      <CreateKeyLink />
      <Field label={t("cfkey.token")}>{(id) => <TokenInput field={field} id={id} />}</Field>
      {field.alwaysRemember ? null : (
        <CheckRow
          checked={field.remember}
          onChange={field.setRemember}
          label={t("cfkey.remember")}
          hint={t("cfkey.rememberShort")}
        />
      )}
      {field.asksPassword ? (
        <KeyPasswordInput
          field={field}
          hint={field.alwaysRemember ? t("cfkey.lockHint") : t("cfkey.lockHintOptional")}
        />
      ) : null}
      <ErrorText>{field.error}</ErrorText>
    </>
  );
}

/**
 * 设置里的"Cloudflare 密钥"一块：看有没有保存（只显示结尾 4 位），能存、换、删。
 * 存和换都在弹窗里填；没保存时这里是一块空状态加一个按钮。
 */
export function CloudflareKeySettings() {
  const { t, i18n } = useTranslation();
  const key = useCfKey();
  const remove = useDeleteCfKey();
  /** 弹窗开着没有、开的时候是"存一把"还是"换一把"：都在打开那一刻定下来，存成功后状态变了、弹窗还在淡出时标题也不跟着跳 */
  const [editor, setEditor] = useState({ open: false, replace: false });
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const saved = key.data?.saved ?? null;
  const closeEditor = () => setEditor((current) => ({ ...current, open: false }));
  const openSave = () => {
    setError(null);
    setEditor({ open: true, replace: saved !== null });
  };

  return (
    <SettingsBlock
      id="cloudflare"
      title={t("cfkey.title")}
      action={
        key.data ? (
          <Button type="button" size="sm" variant="outline" onClick={openSave}>
            {saved ? null : <Plus />}
            {saved ? t("cfkey.replace") : t("cfkey.add")}
          </Button>
        ) : null
      }
    >
      {!key.data ? (
        key.isError ? (
          <ErrorText>{t(fallbackErrorKey(key.error))}</ErrorText>
        ) : (
          <p className="text-muted-foreground text-sm">{t("common.loading")}</p>
        )
      ) : saved ? (
        <div className="grid gap-3 text-sm">
          <p>
            {t("cfkey.savedLine", { last4: saved.last4, date: formatDay(saved.savedAt, i18n.language) })}
            {saved.invalid ? null : t("common.gap") + t("cfkey.savedUse")}
          </p>
          {saved.invalid ? <p className="text-destructive">{t("cfkey.savedInvalid")}</p> : null}
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setError(null);
                setConfirming(true);
              }}
              className="text-destructive hover:text-destructive"
            >
              {t("cfkey.delete")}
            </Button>
          </div>
          <ErrorText>{error}</ErrorText>
          <p className="text-muted-foreground text-xs">{t("cfkey.savedNote")}</p>
        </div>
      ) : (
        <div className="grid gap-3">
          <p className="rounded-md border bg-card px-3 py-6 text-center text-muted-foreground text-sm">
            {t("cfkey.noneIntro")}
          </p>
          <p className="text-muted-foreground text-xs">{t("cfkey.noneNote")}</p>
        </div>
      )}

      <Dialog open={editor.open} onOpenChange={(open) => setEditor((current) => ({ ...current, open }))}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editor.replace ? t("cfkey.replaceTitle") : t("cfkey.saveTitle")}</DialogTitle>
            <DialogDescription>{editor.replace ? t("cfkey.replaceIntro") : t("cfkey.saveIntro")}</DialogDescription>
          </DialogHeader>
          {/* 表单放在里面一层：每次打开都是一张新的空表 */}
          <SaveKeyForm onClose={closeEditor} />
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={t("cfkey.deleteTitle")}
        body={t("cfkey.deleteBody")}
        confirmLabel={t("cfkey.delete")}
        pending={remove.isPending}
        onConfirm={() =>
          remove.mutate(undefined, {
            onSuccess: () => setConfirming(false),
            onError: (cause) => {
              setConfirming(false);
              setError(t(fallbackErrorKey(cause)));
            },
          })
        }
      />
    </SettingsBlock>
  );
}

/** 存一把密钥（或者把保存的那把换掉）：粘贴密钥 + 管理员密码，检查通过才保存 */
function SaveKeyForm({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const field = useKeyField({ replace: true, alwaysRemember: true });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (await field.ensure()) onClose();
  };

  return (
    <form onSubmit={(event) => void submit(event)} className="grid gap-4">
      <KeyFields field={field} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" disabled={field.pending || !field.token.trim()}>
          {t("cfkey.save")}
        </Button>
      </DialogFooter>
    </form>
  );
}
