import { useNavigate } from "@tanstack/react-router";
import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { ErrorText } from "@/components/form";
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
  const memoId = useId();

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
      <div className="grid gap-1.5">
        <label htmlFor={memoId} className="font-medium text-sm">
          {t("mailbox.memoOptional")}
        </label>
        <Input
          id={memoId}
          value={memo}
          onChange={(event) => setMemo(event.target.value)}
          maxLength={MEMO_MAX}
          autoComplete="off"
          className="bg-card"
        />
      </div>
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

/** 删掉一个未认领地址的全部邮件前的确认 */
export function DeleteUnclaimedDialog({
  target,
  open,
  onOpenChange,
  onDeleted,
}: {
  target: UnclaimedTarget | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted?: () => void;
}) {
  const { t } = useTranslation();
  const remove = useDeleteUnclaimed();
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("unclaimed.deleteTitle", { address: target?.address ?? "" })}
      body={t("unclaimed.deleteBody", { count: target?.messages ?? 0 })}
      confirmLabel={t("unclaimed.deleteAll")}
      pending={remove.isPending}
      onConfirm={() => {
        if (target) remove.mutate(target.id, { onSuccess: onDeleted, onSettled: () => onOpenChange(false) });
      }}
    />
  );
}
