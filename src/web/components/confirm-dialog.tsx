import { useState } from "react";
import { useTranslation } from "react-i18next";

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
import { fallbackErrorKey } from "@/lib/api";

/**
 * 做不可恢复的事之前的二次确认。确认按钮上写的是具体会发生什么，不是"确定"。
 * onConfirm 返回 Promise 时由这里收尾：成了就关，没成就留着框、在按钮上方提示，可以直接再点一次
 */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  body,
  confirmLabel,
  pending = false,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  body: string;
  confirmLabel: string;
  pending?: boolean;
  onConfirm: () => unknown;
}) {
  const { t } = useTranslation();
  const [error, setError] = useState<unknown>(null);
  const changeOpen = (next: boolean) => {
    setError(null);
    onOpenChange(next);
  };
  const confirm = () => {
    setError(null);
    const result = onConfirm();
    if (result instanceof Promise) {
      result.then(
        () => changeOpen(false),
        (cause: unknown) => setError(cause ?? true),
      );
    }
  };
  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogContent hideClose>
        <DialogHeader className="pr-0">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{body}</DialogDescription>
        </DialogHeader>
        <ErrorText>{error ? t(fallbackErrorKey(error)) : null}</ErrorText>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => changeOpen(false)}>
            {t("common.cancel")}
          </Button>
          <Button type="button" disabled={pending} onClick={confirm}>
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
