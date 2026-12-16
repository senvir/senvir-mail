import { useNavigate } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { ErrorText, Field } from "@/components/form";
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
import { fallbackErrorKey } from "@/lib/api";
import { useClaimAddress, useDeleteUnclaimed } from "@/lib/queries";
import { MEMO_MAX } from "../../shared/rules";

/** 要操作的未认领地址 */
export interface UnclaimedTarget {
  id: number;
  address: string;
  messages: number;
}

/** 把未认领的地址建成正式邮箱：可以顺手写个备注。建好后直接进到这个邮箱，已有的邮件都在里面。 */
export function ClaimDialog({
  target,
  open,
  onOpenChange,
}: {
  target: UnclaimedTarget | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="break-words">
            {t("unclaimed.claimTitle", { address: target?.address ?? "" })}
          </DialogTitle>
          <DialogDescription>{t("unclaimed.claimBody", { count: target?.messages ?? 0 })}</DialogDescription>
        </DialogHeader>
        {/* 表单放在里面一层：每次打开都是一张新的空表 */}
        {target ? <ClaimForm target={target} onClose={() => onOpenChange(false)} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function ClaimForm({ target, onClose }: { target: UnclaimedTarget; onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const claim = useClaimAddress();
  const [memo, setMemo] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    claim.mutate(
      { id: target.id, memo: memo.trim() },
      {
        onSuccess: () => {
          onClose();
          void navigate({ to: "/admin/mailbox/$mailboxId", params: { mailboxId: String(target.id) } });
        },
        onError: (cause) => setError(t(fallbackErrorKey(cause))),
      },
    );
  };

  return (
    <form onSubmit={submit} className="grid gap-4">
      <Field label={t("mailbox.memoOptional")}>
        {(id) => (
          <Input
            id={id}
            value={memo}
            onChange={(event) => setMemo(event.target.value)}
            maxLength={MEMO_MAX}
            autoComplete="off"
            className="bg-card"
          />
        )}
      </Field>
      <ErrorText>{error}</ErrorText>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" disabled={claim.isPending}>
          {t("unclaimed.claim")}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** 删掉一个或一批未认领地址（连同全部邮件）前的确认 */
export function DeleteUnclaimedDialog({
  targets,
  open,
  onOpenChange,
  onDeleted,
}: {
  targets: UnclaimedTarget[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted?: () => void;
}) {
  const { t } = useTranslation();
  const remove = useDeleteUnclaimed();
  const many = targets.length > 1;
  const messages = targets.reduce((sum, target) => sum + target.messages, 0);
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        remove.reset();
        onOpenChange(next);
      }}
      title={
        many
          ? t("unclaimed.deleteManyTitle", { count: targets.length })
          : t("unclaimed.deleteTitle", { address: targets[0]?.address ?? "" })
      }
      body={many ? t("unclaimed.deleteManyBody", { count: messages }) : t("unclaimed.deleteBody", { count: messages })}
      confirmLabel={many ? t("unclaimed.deleteManyAction", { count: targets.length }) : t("unclaimed.deleteAll")}
      pending={remove.isPending}
      error={remove.error}
      onConfirm={() => {
        if (targets.length === 0) return;
        remove.mutate(
          targets.map((target) => target.id),
          {
            onSuccess: () => {
              onDeleted?.();
              onOpenChange(false);
            },
          },
        );
      }}
    />
  );
}
