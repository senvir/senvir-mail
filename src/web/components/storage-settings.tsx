import { Link } from "@tanstack/react-router";
import { TriangleAlert } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Disclosure, ErrorText, linkClass, SwitchGroup, SwitchRow } from "@/components/form";
import { LoadFailed } from "@/components/page";
import { Loading } from "@/components/page-pending";
import { EmptyRow, NumberSetting, SettingsBlock, settingsTable } from "@/components/settings-parts";
import { useSettingsSave } from "@/components/settings-save";
import { Button } from "@/components/ui/button";
import { fallbackErrorKey } from "@/lib/api";
import { R2_URL } from "@/lib/cloudflare";
import { formatSize } from "@/lib/format";
import { type StorageInfo, useRunCleanup, useServerSettings, useStorage, useUpdateSettings } from "@/lib/queries";
import { cn } from "@/lib/utils";
import {
  CLEANUP_DAYS,
  CLEANUP_RULES,
  type CleanupRule,
  FILES_LIMIT_GB,
  STORAGE_WARN_RATIO,
  TRASH_DAYS,
} from "../../shared/rules";

/** 用量条。只是个示意，具体数字写在它下面那行字里，所以读屏软件不用念它 */
function Meter({ percent, alert = false }: { percent: number; alert?: boolean }) {
  return (
    <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-input">
      <div
        className={cn(
          "h-full rounded-full transition-[width,background-color] duration-300 ease-out motion-reduce:transition-none",
          alert ? "bg-destructive" : "bg-primary",
        )}
        // 用了一点点也要看得见一小截
        style={{ width: `${percent === 0 ? 0 : Math.max(percent, 1)}%` }}
      />
    </div>
  );
}

/**
 * 设置里的"存储与清理"：数据库和附件存储各用了多少、哪些邮箱占得最多、自动清理开着哪几条。
 * 数据库用到八成时最上面出现提醒，带两个最快能腾出空间的办法；写满时提醒变成红的（这时新邮件已经在被拒收）。
 * 自动清理不依赖用量，用量没拉下来它也照样能改。
 */
export function StorageSettings() {
  const { t } = useTranslation();
  const storage = useStorage();
  return (
    <>
      {storage.data ? (
        <StorageUsage info={storage.data} />
      ) : (
        <SettingsBlock title={t("storage.db")}>
          {storage.isError ? (
            <LoadFailed text={t("storage.loadFailed")} onRetry={() => void storage.refetch()} />
          ) : (
            <Loading />
          )}
        </SettingsBlock>
      )}
      <SettingsBlock id="cleanup" title={t("settings.cleanup")} hint={t("settings.cleanupNote")}>
        <CleanupSettings />
        {storage.data?.devTools ? <RunCleanupNow /> : null}
      </SettingsBlock>
    </>
  );
}

function StorageUsage({ info }: { info: StorageInfo }) {
  const { t } = useTranslation();
  const settings = useServerSettings();
  const updateSettings = useUpdateSettings();
  const cleanup = settings.data?.cleanup;
  const { db } = info;
  const dbPercent = db.percent;

  return (
    <>
      {db.level !== "ok" ? (
        <div
          role="alert"
          className={cn(
            "mb-8 rounded-lg border p-4",
            db.level === "full" ? "border-destructive/60 bg-destructive/5" : "bg-muted",
          )}
        >
          <p className="flex items-start gap-2 font-medium text-sm">
            <TriangleAlert
              className={cn("mt-0.5 size-4 shrink-0", db.level === "full" && "text-destructive")}
              aria-hidden="true"
            />
            {db.level === "full" ? t("storage.bannerFull") : t("storage.bannerWarn", { percent: dbPercent })}
          </p>
          <div className="mt-3 flex flex-wrap gap-2 pl-6">
            {cleanup && !cleanup.longRead ? (
              <Button
                type="button"
                size="sm"
                disabled={updateSettings.isPending}
                onClick={() => updateSettings.mutate({ cleanup: { longRead: true } })}
              >
                {t("storage.enableLongRead")}
              </Button>
            ) : null}
            <Button asChild variant="outline" size="sm">
              <Link to="/admin/manage/$tab" params={{ tab: "trash" }}>
                {t("storage.goTrash")}
              </Link>
            </Button>
          </div>
        </div>
      ) : null}

      <SettingsBlock title={t("storage.db")} hint={t("storage.dbHint")}>
        <Meter percent={dbPercent} alert={db.level !== "ok"} />
        <p className="meta-text mt-2 text-foreground-2 text-xs">
          {t("storage.usage", { used: formatSize(db.used), limit: formatSize(db.limit), percent: dbPercent })}
        </p>
      </SettingsBlock>

      <FileStorage files={info.files} />

      <SettingsBlock title={t("storage.top")} hint={t("storage.topHint")}>
        <TopMailboxes rows={info.top} />
      </SettingsBlock>
    </>
  );
}

/**
 * 附件存储：接上了就显示用了多少、额度多少（额度自己定，超过只提醒）；
 * 没接上就说明差别和怎么开启（它是部署时接的，页面上开不了）。
 */
function FileStorage({ files }: { files: StorageInfo["files"] }) {
  const { t } = useTranslation();
  const settings = useServerSettings();
  const update = useUpdateSettings();

  if (!files.enabled) {
    return (
      <SettingsBlock id="files" title={t("storage.files")}>
        <div className="grid gap-3">
          <p className={cn("text-sm", files.lost ? "text-destructive" : "text-foreground-2")}>
            {files.lost ? t("settings.storageLost") : t("settings.storageOff")}
          </p>
          <StorageGuide defaultOpen={files.lost} />
        </div>
      </SettingsBlock>
    );
  }

  const percent = files.percent;
  const over = files.used > files.limit;
  return (
    <SettingsBlock id="files" title={t("storage.files")} hint={t("settings.storageOn")}>
      <Meter percent={percent} alert={percent >= STORAGE_WARN_RATIO * 100} />
      <p className="mt-2 text-foreground-2 text-sm">
        {t("storage.filesUsage", { used: formatSize(files.used), limit: formatSize(files.limit), percent })}
      </p>
      {over ? <p className="mt-1 text-destructive text-sm">{t("storage.filesOver")}</p> : null}
      <div className="mt-5">
        <NumberSetting
          label={t("storage.filesLimit")}
          hint={t("storage.filesLimitHint")}
          unit={t("storage.filesLimitUnit")}
          value={settings.data?.filesLimitGb}
          range={FILES_LIMIT_GB}
          onSave={(filesLimitGb) => update.mutateAsync({ filesLimitGb })}
        />
      </div>
    </SettingsBlock>
  );
}

function TopMailboxes({ rows }: { rows: StorageInfo["top"] }) {
  const { t } = useTranslation();
  return (
    <div className={settingsTable.wrap}>
      <table className={settingsTable.table}>
        <thead className={settingsTable.head}>
          <tr className={settingsTable.headRow}>
            <th scope="col" className={settingsTable.th}>
              {t("storage.colMailbox")}
            </th>
            <th scope="col" className={cn(settingsTable.th, "text-right")}>
              {t("storage.colCount")}
            </th>
            <th scope="col" className={cn(settingsTable.th, "text-right")}>
              {t("storage.colSize")}
            </th>
            <th scope="col" className={settingsTable.th}>
              <span className="sr-only">{t("storage.view")}</span>
            </th>
          </tr>
        </thead>
        <tbody className={settingsTable.body}>
          {rows.length === 0 ? <EmptyRow columns={4}>{t("storage.topEmpty")}</EmptyRow> : null}
          {rows.map((row) => {
            const name =
              row.kind === "long"
                ? (row.address ?? "")
                : row.kind === "anon"
                  ? t("storage.allAnon")
                  : t("storage.allUnclaimed");
            const label = t("storage.viewOf", { name });
            return (
              <tr key={`${row.kind}-${row.id ?? "all"}`} className={settingsTable.row}>
                {/* 表格里：这一列吃掉剩下的宽度，太长的地址在列里截断；窄排里：自己占一整行 */}
                <td
                  title={name}
                  className={cn(
                    settingsTable.td,
                    "@max-lg:basis-full truncate",
                    row.kind === "long" ? "meta-text text-[13px] @lg:w-full @lg:max-w-0" : "@lg:w-full @lg:max-w-0",
                  )}
                >
                  {name}
                </td>
                <td className={cn(settingsTable.td, "meta-text whitespace-nowrap text-right text-xs")}>
                  <span className={cn(settingsTable.narrowOnly, "mr-1 font-sans text-muted-foreground")}>
                    {t("storage.colCount")}
                  </span>
                  {row.count}
                </td>
                <td className={cn(settingsTable.td, "meta-text whitespace-nowrap text-right text-xs")}>
                  <span className={cn(settingsTable.narrowOnly, "mr-1 font-sans text-muted-foreground")}>
                    {t("storage.colSize")}
                  </span>
                  {formatSize(row.bytes)}
                </td>
                <td className={cn(settingsTable.td, "@max-lg:ml-auto whitespace-nowrap text-right")}>
                  {row.kind === "long" && row.id !== null ? (
                    <Link
                      to="/admin/mailbox/$mailboxId"
                      params={{ mailboxId: String(row.id) }}
                      aria-label={label}
                      className={linkClass}
                    >
                      {t("storage.view")}
                    </Link>
                  ) : (
                    <Link
                      to="/admin/manage/$tab"
                      params={{ tab: row.kind === "anon" ? "anon" : "unclaimed" }}
                      aria-label={label}
                      className={linkClass}
                    >
                      {t("storage.view")}
                    </Link>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** 四条规则各用哪句文案。按 Record 写，加一条规则漏了这里会编译报错 */
const RULE_ROWS = {
  trash: { label: "settings.cleanupTrash", hint: null },
  anon: { label: "settings.cleanupAnon", hint: "settings.cleanupAnonHint" },
  unclaimed: { label: "settings.cleanupUnclaimed", hint: "settings.cleanupUnclaimedHint" },
  longRead: { label: "settings.cleanupLongRead", hint: "settings.cleanupLongReadHint" },
} as const satisfies Record<CleanupRule, { label: string; hint: string | null }>;

/**
 * 自动清理：一个总开关带四个子开关，子开关平时收着，点名字前面的箭头展开。
 * 总开关不单独存：只要有一项开着它就显示"开"；打开它 = 四项全开，关掉它 = 四项全关。单独拨一项不影响其他三项。
 * 回收站那一项的天数可以改，另外三项的天数是定死的。拨开关只是暂存，点右上角"保存"才生效。
 */
function CleanupSettings() {
  const { t } = useTranslation();
  const settings = useServerSettings();
  const update = useUpdateSettings();
  const saved = settings.data?.cleanup;
  const trashDays = settings.data?.trashDays;
  const [draft, setDraft] = useState<Partial<Record<CleanupRule, boolean>>>({});
  const [error, setError] = useState<string | null>(null);
  const cleanup = saved ? { ...saved, ...draft } : undefined;
  const changed = saved ? CLEANUP_RULES.filter((rule) => draft[rule] !== undefined && draft[rule] !== saved[rule]) : [];
  const anyOn = cleanup ? CLEANUP_RULES.some((rule) => cleanup[rule]) : false;

  useSettingsSave(changed.length > 0, async () => {
    try {
      await update.mutateAsync({ cleanup: Object.fromEntries(changed.map((rule) => [rule, draft[rule]])) });
    } catch (cause) {
      setError(t(fallbackErrorKey(cause)));
      return false;
    }
    setError(null);
    setDraft({});
    return true;
  });

  return (
    <div className="grid gap-3">
      <SwitchGroup
        label={t("settings.cleanupMain")}
        hint={t("settings.cleanupMainHint")}
        checked={anyOn}
        disabled={!cleanup}
        onCheckedChange={(on) => setDraft({ trash: on, anon: on, unclaimed: on, longRead: on })}
      >
        {CLEANUP_RULES.map((rule) => (
          <div key={rule} className="grid gap-3">
            <SwitchRow
              sub
              // 天数跟着规则常量走：以后调整固定天数，这里的说法自己就对了
              label={t(RULE_ROWS[rule].label, {
                days: rule === "trash" ? (trashDays ?? TRASH_DAYS.fallback) : CLEANUP_DAYS[rule],
              })}
              hint={RULE_ROWS[rule].hint ? t(RULE_ROWS[rule].hint) : undefined}
              checked={cleanup?.[rule] ?? false}
              disabled={!cleanup}
              onCheckedChange={(on) => setDraft((current) => ({ ...current, [rule]: on }))}
            />
            {rule === "trash" ? (
              <NumberSetting
                sub
                label={t("settings.trashDays")}
                hint={t("settings.trashDaysHint")}
                unit={t("settings.trashDaysUnit")}
                value={trashDays}
                range={TRASH_DAYS}
                onSave={(days) => update.mutateAsync({ trashDays: days })}
              />
            ) : null}
          </div>
        ))}
      </SwitchGroup>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}

/** "立即清理一次"：不等每小时一次的定时任务。只在开发和验收时出现（服务器上开了开发开关才有） */
function RunCleanupNow() {
  const { t } = useTranslation();
  const run = useRunCleanup();
  const removed = run.data ?? null;
  return (
    <div className="mt-4 rounded-md border border-dashed p-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button type="button" variant="outline" size="sm" disabled={run.isPending} onClick={() => run.mutate()}>
          {t("storage.runNow")}
        </Button>
        <p className="min-w-0 flex-1 text-muted-foreground text-xs">{t("storage.runNowHint")}</p>
      </div>
      {removed ? (
        <p role="status" className="mt-2 text-foreground-2 text-sm">
          {t("storage.runResult", removed)}
        </p>
      ) : run.isError ? (
        <p role="alert" className="mt-2 text-destructive text-sm">
          {t("common.failed")}
        </p>
      ) : null}
    </div>
  );
}

/**
 * "怎么开启附件存储"：三步，最后一步是回来点"重新检查"，所以按钮就放在步骤下面。设置页和首次引导都用它。
 * 附件存储是部署时接上的，页面上开不了，这里只能教人去开通、重新部署，再帮着确认接上了没有。
 */
export function StorageGuide({ defaultOpen = false }: { defaultOpen?: boolean }) {
  const { t } = useTranslation();
  const storage = useStorage();
  const [open, setOpen] = useState(defaultOpen);
  const [result, setResult] = useState<"off" | "failed" | null>(null);

  const recheck = async () => {
    setResult(null);
    const fresh = await storage.refetch();
    if (fresh.isError) setResult("failed");
    // 接上了的话这一块会整个换成"已开启"，不用在这里说
    else if (!fresh.data?.files.enabled) setResult("off");
  };

  return (
    <Disclosure title={t("settings.storageHow")} open={open} onToggle={setOpen}>
      <ol className="grid list-decimal gap-1.5 pl-5 text-foreground-2">
        <li>
          <a href={R2_URL} target="_blank" rel="noreferrer" className={linkClass}>
            {t("settings.storageHow1Link")}
          </a>
          {t("settings.storageHow1")}
        </li>
        <li>{t("settings.storageHow2")}</li>
        <li>{t("settings.storageHow3")}</li>
      </ol>
      <p className="text-muted-foreground text-xs">{t("settings.storageHowNote")}</p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Button type="button" variant="outline" size="sm" disabled={storage.isFetching} onClick={() => void recheck()}>
          {storage.isFetching ? t("settings.storageChecking") : t("settings.storageRecheck")}
        </Button>
        {result ? (
          <p role="status" className="min-w-0 flex-1 text-foreground-2 text-sm">
            {result === "failed" ? t("settings.storageCheckFailed") : t("settings.storageStillOff")}
          </p>
        ) : null}
      </div>
    </Disclosure>
  );
}
