import { Plus } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";

import { KeyFields, useKeyField } from "@/components/cf-key";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { ManualDomainForm, ManualRoutingSteps, PurposeSelect } from "@/components/domain-parts";
import { ErrorText, linkClass } from "@/components/form";
import { Loading } from "@/components/page-pending";
import { EmptyRow, SettingsBlock, settingsTable } from "@/components/settings-parts";
import { useSettingsSave } from "@/components/settings-save";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PurposeExplain, useZonePicker, type ZoneJob, ZoneRun, ZoneTable } from "@/components/zone-setup";
import { ApiError, fallbackErrorKey } from "@/lib/api";
import { type DomainPurpose, type UnknownPolicy, useDeleteDomain, useDomains, useUpdateDomain } from "@/lib/queries";
import { cn } from "@/lib/utils";

type DomainDraft = { purpose?: DomainPurpose; unknownPolicy?: UnknownPolicy };

/**
 * 设置里的"域名"一块：一张表列出已有域名（改用途、改没建过的地址怎么处理、移除），右上角的按钮弹窗添加。
 * 用途和没建过的地址怎么处理先暂存，点设置页右上角"保存"才生效；移除、添加在弹窗里确认，当场生效。
 */
export function DomainSettings() {
  const { t } = useTranslation();
  const domains = useDomains();
  const update = useUpdateDomain();
  const remove = useDeleteDomain();
  const [adding, setAdding] = useState(false);
  const [listError, setListError] = useState<string | null>(null);
  // 要移除的域名先确认一次。关窗时只把 open 改成 false：关窗动画里标题上的域名还要在
  const [removing, setRemoving] = useState<{ id: number; name: string; open: boolean } | null>(null);
  const [drafts, setDrafts] = useState<Record<number, DomainDraft>>({});

  const generic = (cause: unknown) => t(fallbackErrorKey(cause));
  const editDraft = (id: number, patch: DomainDraft) => {
    setListError(null);
    setDrafts((current) => ({ ...current, [id]: { ...current[id], ...patch } }));
  };

  // 跟存着的不一样的才算改动（改了又改回去就不算）
  const changes = (domains.data ?? []).flatMap((domain) => {
    const draft = drafts[domain.id];
    const patch: DomainDraft = {};
    if (draft?.purpose !== undefined && draft.purpose !== domain.purpose) patch.purpose = draft.purpose;
    if (draft?.unknownPolicy !== undefined && draft.unknownPolicy !== domain.unknownPolicy) {
      patch.unknownPolicy = draft.unknownPolicy;
    }
    return Object.keys(patch).length > 0 ? [{ id: domain.id, ...patch }] : [];
  });

  useSettingsSave(changes.length > 0, async () => {
    setListError(null);
    for (const change of changes) {
      try {
        await update.mutateAsync(change);
      } catch (cause) {
        setListError(generic(cause));
        return false;
      }
      setDrafts(({ [change.id]: _, ...rest }) => rest);
    }
    return true;
  });

  const confirmRemove = () => {
    if (!removing) return;
    const { id, name } = removing;
    setRemoving({ ...removing, open: false });
    setListError(null);
    remove.mutate(id, {
      onError: (cause) =>
        setListError(
          cause instanceof ApiError && cause.code === "domain_in_use"
            ? t("settings.domainInUse", { domain: name, count: Number(cause.data.addresses) || 0 })
            : generic(cause),
        ),
    });
  };

  return (
    <SettingsBlock
      id="domains"
      title={t("settings.domains")}
      hint={t("settings.domainsHint")}
      action={
        <Button type="button" size="sm" variant="outline" onClick={() => setAdding(true)}>
          <Plus />
          {t("settings.addDomain")}
        </Button>
      }
    >
      <div className="grid gap-3">
        {domains.isPending ? (
          <Loading />
        ) : domains.isError ? (
          <ErrorText>{generic(domains.error)}</ErrorText>
        ) : (
          <div className={settingsTable.wrap}>
            <table className={settingsTable.table}>
              <thead className={settingsTable.head}>
                <tr className={settingsTable.headRow}>
                  <th scope="col" className={settingsTable.th}>
                    {t("settings.domainName")}
                  </th>
                  <th scope="col" className={settingsTable.th}>
                    {t("settings.purpose")}
                  </th>
                  <th scope="col" className={settingsTable.th}>
                    {t("settings.unknown")}
                  </th>
                  <th scope="col" className={settingsTable.th}>
                    <span className="sr-only">{t("settings.colActions")}</span>
                  </th>
                </tr>
              </thead>
              <tbody className={settingsTable.body}>
                {domains.data.length === 0 ? <EmptyRow columns={4}>{t("settings.noDomains")}</EmptyRow> : null}
                {domains.data.map((saved) => {
                  const domain = { ...saved, ...drafts[saved.id] };
                  return (
                    <tr key={domain.id} className={settingsTable.row}>
                      {/* 表格里：这一列吃掉剩下的宽度，太长的域名在列里截断；窄排里：自己占一整行 */}
                      <td
                        title={domain.name}
                        className={cn(
                          settingsTable.td,
                          "meta-text @max-lg:basis-full truncate text-sm @lg:w-full @lg:max-w-0",
                        )}
                      >
                        {domain.name}
                      </td>
                      <td className={settingsTable.td}>
                        <PurposeSelect
                          value={domain.purpose}
                          label={t("settings.purposeOf", { domain: domain.name })}
                          onChange={(purpose) => editDraft(domain.id, { purpose })}
                          className="h-8 w-32 md:text-[13px]"
                        />
                      </td>
                      <td className={cn(settingsTable.td, "@max-lg:flex @max-lg:min-w-0 @max-lg:items-center gap-2")}>
                        <span className={cn(settingsTable.narrowOnly, "shrink-0 text-muted-foreground text-xs")}>
                          {t("settings.unknown")}
                        </span>
                        {domain.purpose === "anon" ? (
                          <span className="block text-muted-foreground text-xs @lg:w-36">
                            {t("settings.unknownAnonOnly")}
                          </span>
                        ) : (
                          <Select
                            value={domain.unknownPolicy}
                            onValueChange={(next) => editDraft(domain.id, { unknownPolicy: next as UnknownPolicy })}
                          >
                            <SelectTrigger
                              aria-label={t("settings.unknownOf", { domain: domain.name })}
                              title={t("settings.unknownOf", { domain: domain.name })}
                              className="h-8 w-36 md:text-[13px]"
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="reject">{t("settings.unknownReject")}</SelectItem>
                              <SelectItem value="unclaimed">{t("settings.unknownCollect")}</SelectItem>
                            </SelectContent>
                          </Select>
                        )}
                      </td>
                      <td className={cn(settingsTable.td, "@max-lg:ml-auto whitespace-nowrap text-right")}>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          aria-label={t("settings.removeDomainLabel", { domain: domain.name })}
                          disabled={remove.isPending}
                          onClick={() => setRemoving({ id: domain.id, name: domain.name, open: true })}
                          className="text-muted-foreground"
                        >
                          {t("settings.removeDomain")}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <ErrorText>{listError}</ErrorText>
      </div>

      <ConfirmDialog
        open={removing?.open ?? false}
        onOpenChange={(open) => setRemoving((current) => (current ? { ...current, open } : null))}
        title={t("settings.removeDomainConfirmTitle", { domain: removing?.name ?? "" })}
        body={t("settings.removeDomainConfirmBody")}
        confirmLabel={t("settings.removeDomain")}
        onConfirm={confirmRemove}
      />

      <Dialog open={adding} onOpenChange={setAdding}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>{t("settings.addDomain")}</DialogTitle>
          </DialogHeader>
          {/* 流程放在里面一层：每次打开都从头开始 */}
          <AddDomainFlow onClose={() => setAdding(false)} />
        </DialogContent>
      </Dialog>
    </SettingsBlock>
  );
}

/**
 * 添加域名。默认和首次引导一样自动配置：确认密钥 → 选域名 → 一个一个配好。
 * 不想用密钥、或者要加的是子域名，可以改为手动添加（只登记域名，收信照步骤自己去 Cloudflare 配）。
 */
function AddDomainFlow({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const [manual, setManual] = useState(false);
  /** 手动添加成功的那个域名（弹窗盖着后面的表格，得在这里说一声） */
  const [added, setAdded] = useState<string | null>(null);
  const [jobs, setJobs] = useState<ZoneJob[] | null>(null);
  /** 密钥确认过、进到了"选域名" */
  const [picking, setPicking] = useState(false);
  const field = useKeyField();
  // 密钥中途失效（过期、被拒绝）就退回到确认密钥
  const ready = field.mode === "ready";
  const picker = useZonePicker(!manual && picking && ready);

  const reset = () => {
    setJobs(null);
    setPicking(false);
  };

  const confirmKey = async (event: FormEvent) => {
    event.preventDefault();
    if (await field.ensure()) setPicking(true);
  };

  const toManual = (
    <button type="button" onClick={() => setManual(true)} className={cn(linkClass, "sm:mr-auto")}>
      {t("zones.toManual")}
    </button>
  );

  if (manual) {
    return (
      <div className="grid gap-4 text-sm">
        <p className="text-foreground-2">{t("zones.manualIntro")}</p>
        <ManualDomainForm onAdded={setAdded} />
        {added ? (
          <p role="status" className="text-foreground-2">
            {t("settings.domainAdded", { domain: added })}
          </p>
        ) : null}
        <ManualRoutingSteps open={added !== null || undefined} />
        <DialogFooter className="sm:items-center">
          <button
            type="button"
            onClick={() => {
              setManual(false);
              setAdded(null);
            }}
            className={cn(linkClass, "sm:mr-auto")}
          >
            {t("zones.backToAuto")}
          </button>
          <Button type="button" variant={added ? "default" : "outline"} onClick={onClose}>
            {added ? t("zones.finish") : t("common.cancel")}
          </Button>
        </DialogFooter>
      </div>
    );
  }

  if (jobs && ready) {
    return (
      <ZoneRun
        jobs={jobs}
        onNeedKey={reset}
        footer={(settled) => (
          <DialogFooter>
            <Button type="button" disabled={!settled} onClick={onClose}>
              {t("zones.finish")}
            </Button>
          </DialogFooter>
        )}
      />
    );
  }

  if (picking && ready) {
    return (
      <div className="grid gap-4 text-sm">
        <p className="text-foreground-2">{t("zones.pickIntro")}</p>
        <ZoneTable picker={picker} />
        <PurposeExplain />
        <p className="text-muted-foreground text-xs">{t("zones.existingMailWarning")}</p>
        <DialogFooter className="sm:items-center">
          {toManual}
          <Button type="button" variant="outline" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="button" disabled={picker.jobs.length === 0} onClick={() => setJobs(picker.jobs)}>
            {t("zones.configure")}
          </Button>
        </DialogFooter>
      </div>
    );
  }

  return (
    <form onSubmit={(event) => void confirmKey(event)} className="grid gap-4 text-sm">
      <p className="text-foreground-2">{t("zones.autoIntro")}</p>
      <KeyFields field={field} />
      <DialogFooter className="sm:items-center">
        {toManual}
        <Button type="button" variant="outline" onClick={onClose}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" disabled={field.pending || field.mode === "loading"}>
          {ready ? t("zones.choose") : t("zones.checkAndChoose")}
        </Button>
      </DialogFooter>
    </form>
  );
}
