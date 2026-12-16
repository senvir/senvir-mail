import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { useDeletePoolAddresses, usePromoteAddress } from "@/lib/queries";

/** 要操作的匿名地址：只用得着编号和地址本身 */
export interface PoolTarget {
  id: number;
  address: string;
}

/** 匿名地址转成长期邮箱前的确认。转好后直接进到那个邮箱（这时左侧的长期邮箱里已经有它了）。 */
export function PromoteDialog({
  target,
  open,
  onOpenChange,
}: {
  target: PoolTarget | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const promote = usePromoteAddress();
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("pool.promoteTitle", { address: target?.address ?? "" })}
      body={t("pool.promoteBody")}
      confirmLabel={t("pool.promote")}
      pending={promote.isPending}
      onConfirm={() => {
        if (!target) return;
        promote.mutate(target.id, {
          onSuccess: () => void navigate({ to: "/admin/mailbox/$mailboxId", params: { mailboxId: String(target.id) } }),
          onSettled: () => onOpenChange(false),
        });
      }}
    />
  );
}

/** 删除一个或一批匿名地址前的确认 */
export function DeletePoolDialog({
  targets,
  open,
  onOpenChange,
  onDeleted,
}: {
  targets: PoolTarget[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted?: () => void;
}) {
  const { t } = useTranslation();
  const remove = useDeletePoolAddresses();
  const count = targets.length;
  const many = count > 1;
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        remove.reset();
        onOpenChange(next);
      }}
      title={
        many ? t("pool.deleteManyTitle", { count }) : t("pool.deleteTitle", { address: targets[0]?.address ?? "" })
      }
      body={many ? t("pool.deleteManyBody") : t("pool.deleteBody")}
      confirmLabel={many ? t("pool.deleteManyAction", { count }) : t("pool.delete")}
      pending={remove.isPending}
      error={remove.error}
      onConfirm={() => {
        if (count === 0) return;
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
