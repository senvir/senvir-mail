import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";

import { ErrorText, selectClass } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ApiError, errorCode, fallbackErrorKey } from "@/lib/api";
import {
  type DomainPurpose,
  type UnknownPolicy,
  useCreateDomain,
  useDeleteDomain,
  useDomains,
  useUpdateDomain,
} from "@/lib/queries";
import { cn } from "@/lib/utils";
import { DOMAIN_NAME } from "../../shared/rules";

const PURPOSES = ["long", "anon", "both"] as const;
const PURPOSE_LABEL = {
  long: "settings.purposeLong",
  anon: "settings.purposeAnon",
  both: "settings.purposeBoth",
} as const;

/** 域名列表里"没建过的地址怎么处理"那一格的宽度 */
const UNKNOWN_WIDTH = "min-w-0 flex-1 basis-52 md:w-52 md:flex-none";

function PurposeSelect({
  value,
  label,
  onChange,
  className,
}: {
  value: DomainPurpose;
  label: string;
  onChange: (value: DomainPurpose) => void;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <select
      aria-label={label}
      value={value}
      onChange={(event) => onChange(event.target.value as DomainPurpose)}
      className={cn(selectClass, className)}
    >
      {PURPOSES.map((purpose) => (
        <option key={purpose} value={purpose}>
          {t(PURPOSE_LABEL[purpose])}
        </option>
      ))}
    </select>
  );
}

/**
 * 把域名的来信接到这个程序上的手动步骤。
 * 引导页（第五步）自动配置失败时，也用这一段当后备。
 */
export function ManualRoutingSteps() {
  const { t } = useTranslation();
  return (
    <details className="group rounded-md border bg-card px-3 py-2 text-sm">
      <summary className="cursor-pointer rounded-sm font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
        {t("settings.manualTitle")}
      </summary>
      <div className="grid gap-2 pt-3 pb-1 text-foreground-2">
        <p>{t("settings.manualIntro")}</p>
        <ol className="grid list-decimal gap-1.5 pl-5">
          <li>{t("settings.manualStep1")}</li>
          <li>{t("settings.manualStep2")}</li>
          <li>{t("settings.manualStep3")}</li>
        </ol>
        <p className="text-muted-foreground text-xs">{t("settings.manualWarning")}</p>
      </div>
    </details>
  );
}

/** 设置里的"域名"分区：列出已有域名（改用途、移除），下面是添加域名的表单和手动接入步骤。 */
export function DomainSettings() {
  const { t } = useTranslation();
  const domains = useDomains();
  const create = useCreateDomain();
  const update = useUpdateDomain();
  const remove = useDeleteDomain();
  const [name, setName] = useState("");
  const [purpose, setPurpose] = useState<DomainPurpose>("long");
  const [addError, setAddError] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);

  const generic = (cause: unknown) => t(fallbackErrorKey(cause));

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = name.trim().toLowerCase().replace(/^@/, "");
    if (!DOMAIN_NAME.test(value)) return setAddError(t("settings.domainInvalid"));
    setAddError(null);
    create.mutate(
      { name: value, purpose },
      {
        onSuccess: () => setName(""),
        onError: (cause) => {
          const code = errorCode(cause);
          setAddError(
            code === "domain_exists"
              ? t("settings.domainExists")
              : code === "invalid_input"
                ? t("settings.domainInvalid")
                : generic(cause),
          );
        },
      },
    );
  };

  return (
    <div className="mt-4 grid gap-4">
      {domains.isPending ? (
        <p className="text-muted-foreground text-sm">{t("common.loading")}</p>
      ) : domains.isError ? (
        <ErrorText>{generic(domains.error)}</ErrorText>
      ) : domains.data.length === 0 ? (
        <p className="text-muted-foreground text-sm">{t("settings.noDomains")}</p>
      ) : (
        <ul className="divide-y rounded-md border bg-card">
          {domains.data.map((domain) => (
            <li key={domain.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
              <span className="meta-text min-w-0 flex-1 basis-32 truncate text-sm">{domain.name}</span>
              <PurposeSelect
                value={domain.purpose}
                label={t("settings.purposeOf", { domain: domain.name })}
                onChange={(next) => {
                  setListError(null);
                  update.mutate({ id: domain.id, purpose: next }, { onError: (cause) => setListError(generic(cause)) });
                }}
                className="h-8 w-32 shrink-0 md:text-[13px]"
              />
              {/* 手机上这一项单独占一行、能多宽就多宽（字号大，定宽会把选项的字截掉）；宽屏上定宽，各行对齐 */}
              {domain.purpose === "anon" ? (
                <span className={cn(UNKNOWN_WIDTH, "text-muted-foreground text-xs")}>
                  {t("settings.unknownAnonOnly")}
                </span>
              ) : (
                <select
                  aria-label={t("settings.unknownOf", { domain: domain.name })}
                  title={t("settings.unknownOf", { domain: domain.name })}
                  value={domain.unknownPolicy}
                  onChange={(event) => {
                    setListError(null);
                    update.mutate(
                      { id: domain.id, unknownPolicy: event.target.value as UnknownPolicy },
                      { onError: (cause) => setListError(generic(cause)) },
                    );
                  }}
                  className={cn(selectClass, UNKNOWN_WIDTH, "h-8 md:text-[13px]")}
                >
                  <option value="reject">{t("settings.unknownReject")}</option>
                  <option value="unclaimed">{t("settings.unknownCollect")}</option>
                </select>
              )}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={t("settings.removeDomainLabel", { domain: domain.name })}
                disabled={remove.isPending}
                onClick={() => {
                  setListError(null);
                  remove.mutate(domain.id, {
                    onError: (cause) =>
                      setListError(
                        cause instanceof ApiError && cause.code === "domain_in_use"
                          ? t("settings.domainInUse", {
                              domain: domain.name,
                              count: Number(cause.data.addresses) || 0,
                            })
                          : generic(cause),
                      ),
                  });
                }}
                className="text-muted-foreground"
              >
                {t("settings.removeDomain")}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <ErrorText>{listError}</ErrorText>

      <form onSubmit={submit} className="grid gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={t("settings.domainPlaceholder")}
            aria-label={t("settings.domainName")}
            aria-invalid={addError ? true : undefined}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            className="meta-text min-w-0 flex-1 basis-48 bg-card"
          />
          <PurposeSelect
            value={purpose}
            label={t("settings.purpose")}
            onChange={setPurpose}
            className="w-36 shrink-0"
          />
          <Button type="submit" disabled={create.isPending || !name.trim()}>
            {t("settings.addDomain")}
          </Button>
        </div>
        <ErrorText>{addError}</ErrorText>
      </form>

      <ManualRoutingSteps />
    </div>
  );
}
