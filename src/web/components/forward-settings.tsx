import { Plus } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";

import { KeyFields, useKeyField } from "@/components/cf-key";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { ErrorText, Field } from "@/components/form";
import { EmptyRow, SettingsBlock, settingsTable } from "@/components/settings-parts";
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
import { keyErrorText } from "@/lib/errors";
import {
  type ForwardTarget,
  needsKey,
  useAddForwardTarget,
  useCfKey,
  useCheckForwardTarget,
  useForwardTargets,
  useRemoveForwardTarget,
} from "@/lib/queries";
import { cn } from "@/lib/utils";

/**
 * 设置里的"转发目标"一块：长期邮箱可以转发到的外部邮箱，一张表，右上角的按钮弹窗添加。
 * 新加的要先点 Cloudflare 发的验证邮件里的链接，验证过了才能在邮箱设置里选它。
 * 添加、刷新验证状态要用到 Cloudflare 密钥：记住了就输一次管理员密码，没记住就粘贴一把。
 */
export function ForwardTargetSettings() {
  const { t } = useTranslation();
  const targets = useForwardTargets();
  const key = useCfKey();
  const check = useCheckForwardTarget();
  const remove = useRemoveForwardTarget();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<ForwardTarget | null>(null);
  /** 刷新验证状态前要先确认密钥的那个目标；error 是上一次因为密钥被打回来的原因 */
  const [asking, setAsking] = useState<{ target: ForwardTarget; error: string | null } | null>(null);
  /** 表格下面的一句话：刚做的那件事的结果 */
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);

  const runCheck = (target: ForwardTarget) => {
    check.mutate(target.id, {
      onSuccess: ({ verified }) => {
        if (!verified) setMessage({ error: false, text: t("forward.stillPending") });
      },
      onError: (cause) => {
        const text = keyErrorText(t, cause);
        if (needsKey(cause)) setAsking({ target, error: text });
        else setMessage({ error: true, text });
      },
    });
  };

  /** 刷新验证状态要去问 Cloudflare：密钥没解开时先弹窗确认密钥 */
  const recheck = (target: ForwardTarget) => {
    setMessage(null);
    if (key.data?.unlocked) runCheck(target);
    else setAsking({ target, error: null });
  };

  return (
    <SettingsBlock
      id="forward"
      title={t("forward.title")}
      hint={t("forward.hint")}
      action={
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            setMessage(null);
            setAdding(true);
          }}
        >
          <Plus />
          {t("forward.add")}
        </Button>
      }
    >
      <div className="grid gap-3">
        {targets.isPending ? (
          <p className="text-muted-foreground text-sm">{t("common.loading")}</p>
        ) : targets.isError ? (
          <ErrorText>{t(fallbackErrorKey(targets.error))}</ErrorText>
        ) : (
          <div className={settingsTable.wrap}>
            <table className={settingsTable.table}>
              <thead className={settingsTable.head}>
                <tr className={settingsTable.headRow}>
                  <th scope="col" className={settingsTable.th}>
                    {t("forward.colEmail")}
                  </th>
                  <th scope="col" className={settingsTable.th}>
                    {t("forward.colStatus")}
                  </th>
                  <th scope="col" className={settingsTable.th}>
                    {t("forward.colUsedBy")}
                  </th>
                  <th scope="col" className={settingsTable.th}>
                    <span className="sr-only">{t("settings.colActions")}</span>
                  </th>
                </tr>
              </thead>
              <tbody className={settingsTable.body}>
                {targets.data.length === 0 ? <EmptyRow columns={4}>{t("forward.none")}</EmptyRow> : null}
                {targets.data.map((target) => (
                  <tr key={target.id} className={settingsTable.row}>
                    <td
                      title={target.email}
                      className={cn(
                        settingsTable.td,
                        "meta-text @max-lg:basis-full truncate text-sm @lg:w-full @lg:max-w-0",
                      )}
                    >
                      {target.email}
                    </td>
                    <td className={cn(settingsTable.td, "whitespace-nowrap text-xs")}>
                      <span className={target.verified ? "text-foreground-2" : "text-muted-foreground"}>
                        {target.verified ? t("forward.verified") : t("forward.pending")}
                      </span>
                    </td>
                    <td className={cn(settingsTable.td, "whitespace-nowrap text-muted-foreground text-xs")}>
                      {target.mailboxes > 0 ? t("forward.usedBy", { count: target.mailboxes }) : t("forward.unused")}
                    </td>
                    <td className={cn(settingsTable.td, "@max-lg:ml-auto whitespace-nowrap text-right")}>
                      {target.verified ? null : (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={check.isPending}
                          onClick={() => recheck(target)}
                        >
                          {t("forward.recheck")}
                        </Button>
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label={t("forward.removeLabel", { email: target.email })}
                        onClick={() => {
                          setMessage(null);
                          setRemoving(target);
                        }}
                        className="text-muted-foreground"
                      >
                        {t("forward.remove")}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {message ? (
          <p role={message.error ? "alert" : "status"} className={cn("text-sm", message.error && "text-destructive")}>
            {message.text}
          </p>
        ) : null}
      </div>

      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("forward.add")}</DialogTitle>
            <DialogDescription>{t("forward.addBody")}</DialogDescription>
          </DialogHeader>
          {/* 表单放在里面一层：每次打开都是一张新的空表 */}
          <AddTargetForm
            onClose={() => setAdding(false)}
            onAdded={(text) => {
              setAdding(false);
              setMessage({ error: false, text });
            }}
          />
        </DialogContent>
      </Dialog>

      <Dialog
        open={asking !== null}
        onOpenChange={(open) => {
          if (!open) setAsking(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("forward.confirmKeyTitle")}</DialogTitle>
            <DialogDescription>{t("forward.confirmKeyBody", { email: asking?.target.email ?? "" })}</DialogDescription>
          </DialogHeader>
          {asking ? (
            <ConfirmKeyForm
              reason={asking.error}
              onClose={() => setAsking(null)}
              onConfirmed={() => {
                setAsking(null);
                runCheck(asking.target);
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>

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
          remove.mutate(removing.id, {
            onSettled: () => setRemoving(null),
            onError: (cause) => setMessage({ error: true, text: t(fallbackErrorKey(cause)) }),
          });
        }}
      />
    </SettingsBlock>
  );
}

/** 刷新验证状态前确认密钥：记住了的输管理员密码，没记住的粘贴一把 */
function ConfirmKeyForm({
  reason,
  onClose,
  onConfirmed,
}: {
  /** 上一次因为密钥被打回来的原因，填新的之前先显示着 */
  reason: string | null;
  onClose: () => void;
  onConfirmed: () => void;
}) {
  const { t } = useTranslation();
  const field = useKeyField();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (await field.ensure()) onConfirmed();
  };

  return (
    <form onSubmit={(event) => void submit(event)} className="grid gap-4">
      {field.error ? null : <ErrorText>{reason}</ErrorText>}
      <KeyFields field={field} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" disabled={field.pending || field.mode === "loading"}>
          {t("forward.confirmAndRecheck")}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** 添加转发目标：填邮箱，确认密钥，Cloudflare 给那个邮箱发验证邮件。成了就关掉弹窗，结果写在表格下面 */
function AddTargetForm({ onClose, onAdded }: { onClose: () => void; onAdded: (note: string) => void }) {
  const { t } = useTranslation();
  const add = useAddForwardTarget();
  const field = useKeyField();
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const value = email.trim().toLowerCase();
    setError(null);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return setError(t("forward.invalidEmail"));
    if (!(await field.ensure())) return;
    add.mutate(value, {
      onSuccess: (target) =>
        onAdded(target.verified ? t("forward.alreadyVerified", { email: value }) : t("forward.sent", { email: value })),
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
    <form onSubmit={(event) => void submit(event)} className="grid gap-4">
      <Field label={t("forward.email")}>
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
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" disabled={add.isPending || field.pending || !email.trim()}>
          {t("forward.send")}
        </Button>
      </DialogFooter>
    </form>
  );
}
