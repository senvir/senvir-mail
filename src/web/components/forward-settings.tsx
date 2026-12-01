import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";

import { KeyFields, useKeyField } from "@/components/cf-key";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { Disclosure, ErrorText, Field } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { errorCode, fallbackErrorKey } from "@/lib/api";
import { keyErrorText } from "@/lib/errors";
import {
  type ForwardTarget,
  needsKey,
  useAddForwardTarget,
  useCheckForwardTarget,
  useForwardTargets,
  useRemoveForwardTarget,
} from "@/lib/queries";

/**
 * 设置里的"转发目标"分区：长期邮箱可以转发到的外部邮箱。
 * 新加的要先点 Cloudflare 发的验证邮件里的链接，验证过了才能在邮箱设置里选它。
 * 添加、刷新验证状态要用到 Cloudflare 密钥：记住了就输一次管理员密码，没记住就粘贴一把。
 */
export function ForwardTargetSettings() {
  const { t } = useTranslation();
  const targets = useForwardTargets();
  const remove = useRemoveForwardTarget();
  const [removing, setRemoving] = useState<ForwardTarget | null>(null);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="mt-4 grid gap-4">
      {targets.isPending ? (
        <p className="text-muted-foreground text-sm">{t("common.loading")}</p>
      ) : targets.isError ? (
        <ErrorText>{t(fallbackErrorKey(targets.error))}</ErrorText>
      ) : targets.data.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t("forward.none")}</p>
      ) : (
        <ul className="divide-y rounded-md border bg-card">
          {targets.data.map((target) => (
            <TargetRow key={target.id} target={target} onRemove={() => setRemoving(target)} />
          ))}
        </ul>
      )}
      <ErrorText>{error}</ErrorText>
      <AddTarget />
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
        title={t("forward.removeTitle", { email: removing?.email ?? "" })}
        body={
          removing && removing.mailboxes > 0
            ? t("forward.removeBodyInUse", { count: removing.mailboxes })
            : t("forward.removeBody")
        }
        confirmLabel={t("forward.remove")}
        pending={remove.isPending}
        onConfirm={() => {
          if (!removing) return;
          setError(null);
          remove.mutate(removing.id, {
            onSettled: () => setRemoving(null),
            onError: (cause) => setError(t(fallbackErrorKey(cause))),
          });
        }}
      />
    </div>
  );
}

/** 列表里的一个转发目标。还没验证的可以"刷新验证状态"：要去问 Cloudflare，所以密钥没解开时先在这一行下面确认密钥 */
function TargetRow({ target, onRemove }: { target: ForwardTarget; onRemove: () => void }) {
  const { t } = useTranslation();
  const check = useCheckForwardTarget();
  const field = useKeyField();
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = async () => {
    setNote(null);
    setError(null);
    if (field.mode !== "ready") {
      // 还没确认密钥：先把输入框亮出来；已经亮着就是用户填完点了"确认并刷新"
      if (!asking) return setAsking(true);
      if (!(await field.ensure())) return;
    }
    check.mutate(target.id, {
      onSuccess: ({ verified }) => {
        setAsking(false);
        if (!verified) setNote(t("forward.stillPending"));
      },
      onError: (cause) => {
        if (needsKey(cause)) setAsking(true);
        setError(keyErrorText(t, cause));
      },
    });
  };

  return (
    <li className="grid gap-3 px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="meta-text min-w-0 flex-1 basis-48 truncate text-sm">{target.email}</span>
        <span className="text-muted-foreground text-xs">
          {target.verified ? t("forward.verified") : t("forward.pending")}
          {target.mailboxes > 0 ? ` · ${t("forward.usedBy", { count: target.mailboxes })}` : ""}
        </span>
        <div className="flex items-center gap-1">
          {target.verified || asking ? null : (
            <Button type="button" variant="ghost" size="sm" disabled={check.isPending} onClick={() => void refresh()}>
              {t("forward.recheck")}
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label={t("forward.removeLabel", { email: target.email })}
            onClick={onRemove}
            className="text-muted-foreground"
          >
            {t("forward.remove")}
          </Button>
        </div>
      </div>
      {asking && !target.verified ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void refresh();
          }}
          className="grid gap-3 pb-1"
        >
          <KeyFields field={field} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="sm" disabled={field.pending || check.isPending}>
              {t("forward.confirmAndRecheck")}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => setAsking(false)}>
              {t("common.cancel")}
            </Button>
          </div>
        </form>
      ) : null}
      {note ? (
        <p role="status" className="text-foreground-2 text-xs">
          {note}
        </p>
      ) : null}
      <ErrorText>{error}</ErrorText>
    </li>
  );
}

/** 添加转发目标：填邮箱，确认密钥，Cloudflare 给那个邮箱发验证邮件 */
function AddTarget() {
  const { t } = useTranslation();
  const add = useAddForwardTarget();
  const field = useKeyField();
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const value = email.trim().toLowerCase();
    setError(null);
    setNote(null);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return setError(t("forward.invalidEmail"));
    if (!(await field.ensure())) return;
    add.mutate(value, {
      onSuccess: (target) => {
        setEmail("");
        setNote(target.verified ? t("forward.alreadyVerified", { email: value }) : t("forward.sent", { email: value }));
      },
      onError: (cause) => {
        const code = errorCode(cause);
        setError(
          code === "invalid_input"
            ? t("forward.invalidEmail")
            : code === "own_domain"
              ? t("forward.ownDomain")
              : code === "target_exists"
                ? t("forward.exists")
                : code === "no_account"
                  ? t("forward.noAccount")
                  : keyErrorText(t, cause),
        );
      },
    });
  };

  return (
    <Disclosure title={t("forward.add")}>
      <form onSubmit={(event) => void submit(event)} className="grid gap-3">
        <Field label={t("forward.email")} className="sm:max-w-sm">
          {(id) => (
            <Input
              id={id}
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              className="meta-text"
            />
          )}
        </Field>
        <KeyFields field={field} />
        <ErrorText>{error}</ErrorText>
        <div>
          <Button type="submit" disabled={add.isPending || field.pending || !email.trim()}>
            {t("forward.send")}
          </Button>
        </div>
        {note ? (
          <p role="status" className="text-foreground-2">
            {note}
          </p>
        ) : null}
      </form>
    </Disclosure>
  );
}
