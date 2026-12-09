import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";

import { Disclosure, ErrorText } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { errorCode, fallbackErrorKey } from "@/lib/api";
import { type DomainPurpose, useCreateDomain } from "@/lib/queries";
import { DOMAIN_NAME } from "../../shared/rules";

const PURPOSES = ["long", "anon", "both"] as const;
const PURPOSE_LABEL = {
  long: "settings.purposeLong",
  anon: "settings.purposeAnon",
  both: "settings.purposeBoth",
} as const;

/** 域名用途的下拉框：长期邮箱 / 匿名邮箱 / 两者都用 */
export function PurposeSelect({
  value,
  label,
  onChange,
  disabled,
  className,
}: {
  value: DomainPurpose;
  label: string;
  onChange: (value: DomainPurpose) => void;
  disabled?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <Select value={value} disabled={disabled} onValueChange={(next) => onChange(next as DomainPurpose)}>
      <SelectTrigger aria-label={label} className={className}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {PURPOSES.map((purpose) => (
          <SelectItem key={purpose} value={purpose}>
            {t(PURPOSE_LABEL[purpose])}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/**
 * 把域名的来信接到这个程序上的手动步骤。
 * 自动配置失败时也用这一段当后备（那时直接展开）。
 */
export function ManualRoutingSteps({ open }: { open?: boolean }) {
  const { t } = useTranslation();
  return (
    <Disclosure title={t("settings.manualTitle")} open={open}>
      <div className="grid gap-2 text-foreground-2">
        <p>{t("settings.manualIntro")}</p>
        <ol className="grid list-decimal gap-1.5 pl-5">
          <li>{t("settings.manualStep1")}</li>
          <li>{t("settings.manualStep2")}</li>
          <li>{t("settings.manualStep3")}</li>
        </ol>
        <p className="text-muted-foreground text-xs">{t("settings.manualWarning")}</p>
      </div>
    </Disclosure>
  );
}

/**
 * 手动添加域名：填域名、选用途。只是把域名登记进来，收信要照 ManualRoutingSteps 自己去 Cloudflare 配。
 * onAdded：加成功了告诉外面一声（弹窗里用，那里看不到后面的域名表）
 */
export function ManualDomainForm({ onAdded }: { onAdded?: (name: string) => void }) {
  const { t } = useTranslation();
  const create = useCreateDomain();
  const [name, setName] = useState("");
  const [purpose, setPurpose] = useState<DomainPurpose>("long");
  const [error, setError] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = name.trim().toLowerCase().replace(/^@/, "");
    if (!DOMAIN_NAME.test(value)) return setError(t("settings.domainInvalid"));
    setError(null);
    create.mutate(
      { name: value, purpose },
      {
        onSuccess: () => {
          setName("");
          onAdded?.(value);
        },
        onError: (cause) => {
          const code = errorCode(cause);
          setError(
            code === "domain_exists"
              ? t("settings.domainExists")
              : code === "invalid_input"
                ? t("settings.domainInvalid")
                : t(fallbackErrorKey(cause)),
          );
        },
      },
    );
  };

  return (
    <form onSubmit={submit} className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder={t("settings.domainPlaceholder")}
          aria-label={t("settings.domainName")}
          aria-invalid={error ? true : undefined}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          className="meta-text min-w-0 flex-1 basis-48 bg-card"
        />
        <PurposeSelect value={purpose} label={t("settings.purpose")} onChange={setPurpose} className="w-36 shrink-0" />
        <Button type="submit" disabled={create.isPending || !name.trim()}>
          {t("settings.addDomain")}
        </Button>
      </div>
      <ErrorText>{error}</ErrorText>
    </form>
  );
}
