import type { TFunction } from "i18next";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";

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
import { type SavedSearch, useCategories, useCreateSavedSearch, useUpdateSavedSearch } from "@/lib/queries";
import { defaultSavedName } from "@/lib/saved-searches";
import { termsToText } from "@/lib/search-query";
import type { SearchTerms } from "@/lib/search-terms";
import { SAVED_SEARCH_NAME_MAX } from "../../shared/rules";

/** 名字去掉首尾空白；空的就设好"请填一个名称"的提示，返回 null */
function requireName(name: string, t: TFunction, setError: (message: string) => void) {
  const trimmed = name.trim();
  if (!trimmed) setError(t("savedSearch.nameRequired"));
  return trimmed || null;
}

/** 名称输入框和两个弹窗共用的那一行：名字不能空 */
function NameField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation();
  return (
    <Field label={t("savedSearch.name")}>
      {(id) => (
        <Input
          id={id}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          maxLength={SAVED_SEARCH_NAME_MAX}
          autoComplete="off"
          autoFocus
          onFocus={(event) => event.currentTarget.select()}
          className="bg-card"
        />
      )}
    </Field>
  );
}

/**
 * 保存搜索：起个名字存下当前的条件。from 是它从哪个常用搜索打开的（条件已经改过）：
 * 这时名字框里是原来的名字，可以"更新"它，也可以"另存为"新的一项；不是从常用搜索打开的，就只有"保存"。
 * 存好后 onSaved 收到那一项，结果页据此把网址里的 saved 换成它。
 */
export function SaveSearchDialog({
  terms,
  from,
  onSaved,
  onClose,
}: {
  terms: SearchTerms;
  from: SavedSearch | null;
  onSaved: (saved: SavedSearch) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const categories = useCategories().data ?? [];
  const create = useCreateSavedSearch();
  const update = useUpdateSavedSearch();
  const [name, setName] = useState(() => from?.name ?? defaultSavedName(terms, categories, t("nav.inbox")));
  const [error, setError] = useState<string | null>(null);
  const pending = create.isPending || update.isPending;

  const save = (action: "update" | "create") => {
    setError(null);
    const trimmed = requireName(name, t, setError);
    if (!trimmed) return;
    const options = {
      onSuccess: (saved: SavedSearch) => {
        onSaved(saved);
        onClose();
      },
      onError: (cause: unknown) => setError(t(fallbackErrorKey(cause))),
    };
    if (action === "update" && from) update.mutate({ id: from.id, name: trimmed, terms }, options);
    else create.mutate({ name: trimmed, terms }, options);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    save(from ? "update" : "create");
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form onSubmit={submit} className="grid gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>{t("savedSearch.save")}</DialogTitle>
            <DialogDescription className="grid gap-1">
              <span className="meta-text break-words">
                {t("savedSearch.conditions", { value: termsToText(terms, categories, t("nav.inbox")) })}
              </span>
              {from ? <span>{t("savedSearch.changed", { name: from.name })}</span> : null}
            </DialogDescription>
          </DialogHeader>
          <NameField value={name} onChange={setName} />
          <ErrorText>{error}</ErrorText>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            {from ? (
              <>
                {/* 更新和另存为是并排的两个选择，样式一样；回车是更新，排在最右（手机上叠起来时在最上） */}
                <Button type="button" disabled={pending} onClick={() => save("create")}>
                  {t("savedSearch.saveAs")}
                </Button>
                <Button type="submit" disabled={pending}>
                  {t("savedSearch.update")}
                </Button>
              </>
            ) : (
              <Button type="submit" disabled={pending}>
                {t("common.save")}
              </Button>
            )}
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** 重命名常用搜索：只改名字，条件不动 */
export function RenameSavedSearchDialog({ saved, onClose }: { saved: SavedSearch; onClose: () => void }) {
  const { t } = useTranslation();
  const update = useUpdateSavedSearch();
  const [name, setName] = useState(saved.name);
  const [error, setError] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    const trimmed = requireName(name, t, setError);
    if (!trimmed) return;
    update.mutate(
      { id: saved.id, name: trimmed },
      { onSuccess: onClose, onError: (cause) => setError(t(fallbackErrorKey(cause))) },
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <form onSubmit={submit} className="grid gap-4" noValidate>
          <DialogHeader>
            <DialogTitle>{t("savedSearch.renameTitle")}</DialogTitle>
          </DialogHeader>
          <NameField value={name} onChange={setName} />
          <ErrorText>{error}</ErrorText>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit" disabled={update.isPending}>
              {t("common.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
