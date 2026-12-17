import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";

import { destructiveLinkClass, ErrorText, Field } from "@/components/form";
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
import { Switch } from "@/components/ui/switch";
import { errorCode, fallbackErrorKey } from "@/lib/api";
import { categoryLabel } from "@/lib/categories";
import { readNumber } from "@/lib/number";
import { type Category, useCreateCategory, useDeleteCategory, useUpdateCategory } from "@/lib/queries";
import { CATEGORY_NAME_MAX, CATEGORY_RETENTION } from "../../shared/rules";

/** 新建或编辑分类：名字、信保留多少天（也可以不删）；自建分类最下面能删除（里面的邮箱退回收件箱） */
export function CategoryDialog({ category, onClose }: { category: Category | null; onClose: () => void }) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent>
        <CategoryForm category={category} onDone={onClose} />
      </DialogContent>
    </Dialog>
  );
}

function CategoryForm({ category, onDone }: { category: Category | null; onDone: () => void }) {
  const { t } = useTranslation();
  const create = useCreateCategory();
  const update = useUpdateCategory();
  const remove = useDeleteCategory();
  const isInbox = category?.inbox === true;
  const [name, setName] = useState(category && !isInbox ? category.name : "");
  const [autoDelete, setAutoDelete] = useState((category?.retentionDays ?? null) !== null);
  const [days, setDays] = useState(String(category?.retentionDays ?? 30));
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pending = create.isPending || update.isPending || remove.isPending;

  const fail = (cause: unknown) => {
    const code = errorCode(cause);
    setError(
      code === "category_exists"
        ? t("category.exists")
        : code === "name_reserved"
          ? t("category.reservedName")
          : t(fallbackErrorKey(cause)),
    );
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const trimmed = name.trim();
    if (!isInbox && trimmed === "") {
      setError(t("category.nameRequired"));
      return;
    }
    const retentionDays = autoDelete ? readNumber(days, CATEGORY_RETENTION) : null;
    if (autoDelete && retentionDays === null) {
      setError(t("settings.numberRange", { label: t("category.retentionDays"), ...CATEGORY_RETENTION }));
      return;
    }
    const onSuccess = () => onDone();
    if (category === null) {
      create.mutate({ name: trimmed, retentionDays }, { onSuccess, onError: fail });
    } else {
      update.mutate(
        { id: category.id, ...(isInbox ? {} : { name: trimmed }), retentionDays },
        { onSuccess, onError: fail },
      );
    }
  };

  if (category !== null && deleting) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>{t("category.deleteTitle", { name: categoryLabel(category, t("nav.inbox")) })}</DialogTitle>
          <DialogDescription>
            {category.mailboxes > 0
              ? t("category.deleteBodyMoves", { count: category.mailboxes })
              : t("category.deleteBodyEmpty")}
          </DialogDescription>
        </DialogHeader>
        <ErrorText>{error}</ErrorText>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setDeleting(false)}>
            {t("common.cancel")}
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={remove.isPending}
            onClick={() =>
              remove.mutate(category.id, {
                onSuccess: () => onDone(),
                onError: fail,
              })
            }
          >
            {t("category.deleteAction")}
          </Button>
        </DialogFooter>
      </>
    );
  }

  return (
    <form onSubmit={submit} className="grid gap-4" noValidate>
      <DialogHeader>
        <DialogTitle>
          {category === null
            ? t("category.newTitle")
            : t("category.editTitle", { name: categoryLabel(category, t("nav.inbox")) })}
        </DialogTitle>
      </DialogHeader>
      {isInbox ? null : (
        <Field label={t("category.name")}>
          {(id) => (
            <Input
              id={id}
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={CATEGORY_NAME_MAX}
              autoComplete="off"
              autoFocus={category === null}
              className="bg-card"
            />
          )}
        </Field>
      )}
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-medium text-sm">{t("category.autoDelete")}</p>
          <p className="mt-0.5 text-muted-foreground text-xs">{t("category.autoDeleteHint")}</p>
        </div>
        <Switch
          checked={autoDelete}
          onCheckedChange={setAutoDelete}
          label={t("category.autoDelete")}
          className="mt-0.5"
        />
      </div>
      {autoDelete ? (
        <Field label={t("category.retentionDays")}>
          {(id) => (
            <div className="flex items-center gap-2">
              <Input
                id={id}
                type="number"
                inputMode="numeric"
                min={CATEGORY_RETENTION.min}
                max={CATEGORY_RETENTION.max}
                value={days}
                onChange={(event) => setDays(event.target.value)}
                className="meta-text w-28 bg-card"
              />
              <span className="text-foreground-2 text-sm">{t("category.daysUnit")}</span>
            </div>
          )}
        </Field>
      ) : null}
      <ErrorText>{error}</ErrorText>
      <DialogFooter className="sm:items-center">
        {category !== null && !isInbox ? (
          <button
            type="button"
            onClick={() => {
              setError(null);
              setDeleting(true);
            }}
            className={destructiveLinkClass}
          >
            {t("category.delete")}
          </button>
        ) : null}
        <Button type="button" variant="outline" onClick={onDone}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" disabled={pending}>
          {t("common.save")}
        </Button>
      </DialogFooter>
    </form>
  );
}
