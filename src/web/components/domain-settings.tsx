import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";

import { KeyFields, useKeyField } from "@/components/cf-key";
import { ManualDomainForm, ManualRoutingSteps, PurposeSelect } from "@/components/domain-parts";
import { Disclosure, ErrorText, linkClass, selectClass } from "@/components/form";
import { Button } from "@/components/ui/button";
import { PurposeExplain, useZonePicker, type ZoneJob, ZoneRun, ZoneTable } from "@/components/zone-setup";
import { ApiError, fallbackErrorKey } from "@/lib/api";
import { type UnknownPolicy, useDeleteDomain, useDomains, useUpdateDomain } from "@/lib/queries";
import { cn } from "@/lib/utils";

/** 域名列表里"没建过的地址怎么处理"那一格的宽度 */
const UNKNOWN_WIDTH = "min-w-0 flex-1 basis-52 md:w-52 md:flex-none";

/** 设置里的"域名"分区：列出已有域名（改用途、移除），下面是添加域名（自动配置，或者改为手动）。 */
export function DomainSettings() {
  const { t } = useTranslation();
  const domains = useDomains();
  const update = useUpdateDomain();
  const remove = useDeleteDomain();
  const [listError, setListError] = useState<string | null>(null);

  const generic = (cause: unknown) => t(fallbackErrorKey(cause));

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

      <AddDomain />
    </div>
  );
}

/**
 * 添加域名。默认和首次引导一样自动配置：确认密钥 → 选域名 → 一个一个配好。
 * 不想用密钥、或者要加的是子域名，可以改为手动添加（只登记域名，收信照步骤自己去 Cloudflare 配）。
 */
function AddDomain() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [manual, setManual] = useState(false);
  const [jobs, setJobs] = useState<ZoneJob[] | null>(null);
  /** 密钥确认过、进到了"选域名" */
  const [picking, setPicking] = useState(false);
  const field = useKeyField();
  // 密钥中途失效（过期、被拒绝）就退回到确认密钥
  const ready = field.mode === "ready";
  const picker = useZonePicker(open && !manual && picking && ready);

  const reset = () => {
    setJobs(null);
    setPicking(false);
  };

  const confirmKey = async (event: FormEvent) => {
    event.preventDefault();
    if (await field.ensure()) setPicking(true);
  };

  return (
    <Disclosure
      title={t("settings.addDomain")}
      open={open}
      onToggle={(next) => {
        setOpen(next);
        if (!next) reset();
      }}
    >
      {manual ? (
        <>
          <p className="text-foreground-2">{t("zones.manualIntro")}</p>
          <ManualDomainForm />
          <ManualRoutingSteps />
          <button type="button" onClick={() => setManual(false)} className={cn(linkClass, "justify-self-start")}>
            {t("zones.backToAuto")}
          </button>
        </>
      ) : jobs && ready ? (
        <ZoneRun
          jobs={jobs}
          onNeedKey={reset}
          footer={(settled) => (
            <div>
              <Button type="button" disabled={!settled} onClick={() => reset()}>
                {t("zones.finish")}
              </Button>
            </div>
          )}
        />
      ) : picking && ready ? (
        <>
          <p className="text-foreground-2">{t("zones.pickIntro")}</p>
          <ZoneTable picker={picker} />
          <PurposeExplain />
          <p className="text-muted-foreground text-xs">{t("zones.existingMailWarning")}</p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button type="button" disabled={picker.jobs.length === 0} onClick={() => setJobs(picker.jobs)}>
              {t("zones.configure")}
            </Button>
            <button type="button" onClick={() => setManual(true)} className={linkClass}>
              {t("zones.toManual")}
            </button>
          </div>
        </>
      ) : (
        <form onSubmit={(event) => void confirmKey(event)} className="grid gap-3">
          <p className="text-foreground-2">{t("zones.autoIntro")}</p>
          <KeyFields field={field} />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button type="submit" disabled={field.pending || field.mode === "loading"}>
              {ready ? t("zones.choose") : t("zones.checkAndChoose")}
            </Button>
            <button type="button" onClick={() => setManual(true)} className={linkClass}>
              {t("zones.toManual")}
            </button>
          </div>
        </form>
      )}
    </Disclosure>
  );
}
