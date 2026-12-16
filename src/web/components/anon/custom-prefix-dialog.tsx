import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";

import type { GenerateResult } from "@/components/anon/use-generate";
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { AnonState } from "@/lib/anon";
import { LOCAL_PART } from "../../../shared/rules";

type AnonDomain = AnonState["domains"][number];

/**
 * 自己填前缀：前缀 + @ + 域名。被别人占着、以前用过、或者是留给域名管理者的前缀，都会说清楚是哪一种。
 * 生成的事交给外面（onGenerate）：要不要人机验证、次数够不够，都由那边管。
 * optional 时（后台侧栏的新建）前缀可以不填，不填就按设置里的格式随机生成。
 */
export function CustomPrefixDialog({
  open,
  onOpenChange,
  domains,
  domainId,
  onDomainChange,
  onGenerate,
  optional = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  domains: AnonDomain[];
  domainId: number;
  onDomainChange: (id: number) => void;
  /** 返回的结果里 done 表示生成好了（外面已经切到新地址），这里只管关掉弹窗 */
  onGenerate: (localPart?: string) => Promise<GenerateResult>;
  optional?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{optional ? t("nav.newAnon") : t("anon.custom")}</DialogTitle>
          <DialogDescription>{t("anon.customHint")}</DialogDescription>
        </DialogHeader>
        {/* 表单放在里面一层：每次打开都是一张新的空表 */}
        <PrefixForm
          domains={domains}
          domainId={domainId}
          onDomainChange={onDomainChange}
          onGenerate={onGenerate}
          onClose={() => onOpenChange(false)}
          optional={optional}
        />
      </DialogContent>
    </Dialog>
  );
}

function PrefixForm({
  domains,
  domainId,
  onDomainChange,
  onGenerate,
  onClose,
  optional,
}: {
  domains: AnonDomain[];
  domainId: number;
  onDomainChange: (id: number) => void;
  onGenerate: (localPart?: string) => Promise<GenerateResult>;
  onClose: () => void;
  optional: boolean;
}) {
  const { t } = useTranslation();
  const [prefix, setPrefix] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const domain = domains.find((item) => item.id === domainId) ?? domains[0];

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const localPart = prefix.trim().toLowerCase();
    if ((localPart || !optional) && !LOCAL_PART.test(localPart)) {
      setError(t("mailbox.invalidLocalPart"));
      return;
    }
    setError(null);
    setPending(true);
    const result = await onGenerate(localPart || undefined);
    setPending(false);
    if (result.status === "done") onClose();
    else if (result.status === "failed") setError(result.message);
  };

  return (
    <form onSubmit={(event) => void submit(event)} className="grid gap-4">
      <Field label={t("anon.prefix")}>
        {(id) => (
          <div className="flex min-w-0 items-center gap-2">
            <Input
              id={id}
              value={prefix}
              onChange={(event) => setPrefix(event.target.value)}
              autoFocus
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={64}
              placeholder={optional ? t("anon.randomPlaceholder") : undefined}
              aria-invalid={error ? true : undefined}
              className="meta-text min-w-0 flex-1 bg-card"
            />
            {domains.length > 1 ? (
              <>
                <span aria-hidden="true" className="meta-text text-muted-foreground">
                  @
                </span>
                <Select value={domain && String(domain.id)} onValueChange={(next) => onDomainChange(Number(next))}>
                  <SelectTrigger aria-label={t("anon.domainLabel")} className="meta-text w-auto max-w-[50%] shrink-0">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="meta-text">
                    {domains.map((item) => (
                      <SelectItem key={item.id} value={String(item.id)}>
                        {item.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </>
            ) : (
              <span className="meta-text min-w-0 shrink truncate text-foreground-2 text-sm">@{domain?.name}</span>
            )}
          </div>
        )}
      </Field>
      <ErrorText>{error}</ErrorText>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" disabled={pending || (!optional && !prefix.trim())}>
          {t("anon.generate")}
        </Button>
      </DialogFooter>
    </form>
  );
}
