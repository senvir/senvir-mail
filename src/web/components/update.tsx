import { Loader2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { Disclosure, ErrorText, Field, linkClass } from "@/components/form";
import { LoadFailed } from "@/components/page";
import { Loading } from "@/components/page-pending";
import { SettingsBlock } from "@/components/settings-parts";
import { useSettingsSave } from "@/components/settings-save";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { WORKER_SETTINGS_URL } from "@/lib/cloudflare";
import { updateErrorText } from "@/lib/errors";
import { formatFullTime } from "@/lib/format";
import {
  useCancelUpdate,
  useCheckUpdate,
  useRemoveHook,
  useSaveHook,
  useStartUpdate,
  useUpdateInfo,
} from "@/lib/queries";

/** 有没有新版本。侧栏和设置页签上的"新版本"角标看它 */
export function useHasNewVersion(): boolean {
  return useUpdateInfo().data?.newer === true;
}

/** 小角标：是提示不是警告，所以不用红色。text-foreground 不能省：放进没选中的导航链接里时，文字默认是灰的 */
function Chip({ children }: { children: ReactNode }) {
  return (
    <span className="shrink-0 rounded-sm bg-foreground/10 px-1 font-medium text-[11px] text-foreground leading-4">
      {children}
    </span>
  );
}

/** "新版本"小角标，侧栏和设置页签上用 */
export function NewVersionChip() {
  const { t } = useTranslation();
  return <Chip>{t("nav.newVersion")}</Chip>;
}

/** 站点已经在后台换成了新版本，而这个页面还是旧的：顶上一条提示，点一下刷新 */
export function RefreshBanner() {
  const { t } = useTranslation();
  const current = useUpdateInfo().data?.current;
  if (!current || current === __APP_VERSION__) return null;
  return (
    <div
      role="status"
      className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b bg-muted px-4 py-2 text-sm md:px-6"
    >
      <p className="min-w-0 flex-1">{t("update.refreshBanner", { version: current })}</p>
      <Button type="button" size="sm" onClick={() => window.location.reload()}>
        {t("common.refresh")}
      </Button>
    </div>
  );
}

/**
 * 设置 → 通用里的"更新"：有没有新版本、一键更新、升级方式。
 * 点"更新"后页面每 10 秒问一次进度；站点换成新版本后，顶上会出现"刷新页面"的提示。
 */
export function UpdateBlock() {
  const { t, i18n } = useTranslation();
  const query = useUpdateInfo();
  const check = useCheckUpdate();
  const start = useStartUpdate();
  const cancel = useCancelUpdate();
  const [error, setError] = useState<string | null>(null);
  const [confirmStart, setConfirmStart] = useState(false);
  // 没人点过"升级方式"时，有新版本又还没设置钩子就自动展开；点过就听用户的
  const [toggled, setToggled] = useState<boolean>();

  if (__DEMO__) return null;
  const info = query.data;
  if (!info) {
    return (
      <SettingsBlock id="update" title={t("update.title")}>
        {query.isError ? <LoadFailed text={t("common.failed")} onRetry={() => void query.refetch()} /> : <Loading />}
      </SettingsBlock>
    );
  }

  const run = {
    onSuccess: () => setError(null),
    onError: (cause: unknown) => setError(updateErrorText(t, cause)),
  };

  return (
    <SettingsBlock
      id="update"
      title={t("update.title")}
      action={
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={check.isPending}
          onClick={() => check.mutate(undefined, run)}
        >
          {check.isPending ? t("update.checking") : t("update.check")}
        </Button>
      }
    >
      <div className="grid gap-3">
        <div className="grid gap-1">
          <p className="text-sm">
            {info.newer
              ? t("update.available", { latest: info.latest, current: info.current })
              : info.latest
                ? t("update.upToDate", { version: info.current })
                : t("update.neverChecked")}
            {info.newer ? (
              <>
                {t("common.gap")}
                <a
                  href={`https://github.com/${info.upstream}/releases/tag/v${info.latest}`}
                  target="_blank"
                  rel="noreferrer"
                  className={linkClass}
                >
                  {t("update.notes")}
                </a>
              </>
            ) : null}
          </p>
          {info.checkedAt ? (
            <p className="text-muted-foreground text-xs">
              {t("update.checkedAt", { time: formatFullTime(info.checkedAt, i18n.language) })}
            </p>
          ) : null}
        </div>

        {info.status === "updating" ? (
          <p role="status" className="flex items-center gap-2 text-foreground-2 text-sm">
            <Loader2 aria-hidden="true" className="size-4 shrink-0 animate-spin motion-reduce:animate-none" />
            {t("update.updating", { version: info.target })}
          </p>
        ) : info.status === "stalled" ? (
          <div className="grid gap-2">
            <p role="alert" className="text-sm">
              {t("update.stalled")}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" disabled={start.isPending} onClick={() => start.mutate(undefined, run)}>
                {t("update.retry")}
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={cancel.isPending}
                onClick={() => cancel.mutate(undefined, run)}
              >
                {t("update.cancel")}
              </Button>
            </div>
          </div>
        ) : info.newer && info.hookTail ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Button type="button" onClick={() => setConfirmStart(true)}>
              {t("update.start", { version: info.latest })}
            </Button>
            <p className="min-w-0 flex-1 text-muted-foreground text-xs">{t("update.startHint")}</p>
          </div>
        ) : null}

        <ErrorText>{error}</ErrorText>

        <ConfirmDialog
          open={confirmStart}
          onOpenChange={setConfirmStart}
          title={t("update.confirmTitle", { version: info.latest })}
          body={t("update.confirmBody", { version: info.latest })}
          confirmLabel={t("update.confirmStart")}
          pending={start.isPending}
          onConfirm={() => start.mutate(undefined, { ...run, onSettled: () => setConfirmStart(false) })}
        />

        <Disclosure title={t("update.methods")} open={toggled ?? (info.newer && !info.hookTail)} onToggle={setToggled}>
          <UpgradeMethods />
        </Disclosure>
      </div>
    </SettingsBlock>
  );
}

/** 两种升级方式：各一张卡，说清怎么做、有什么不同。设置页和首次引导共用 */
export function UpgradeMethods() {
  const { t } = useTranslation();
  return (
    <div className="grid gap-3">
      <Method title={t("update.hookTitle")} tag={t("update.recommended")}>
        <HookMethod />
      </Method>
      <Method title={t("update.actionTitle")}>
        <ActionMethod />
      </Method>
    </div>
  );
}

function Method({ title, tag, children }: { title: string; tag?: string; children: ReactNode }) {
  return (
    <section className="grid gap-2 rounded-md border bg-card p-3 text-sm">
      <h3 className="flex items-center gap-2 font-medium">
        {title}
        {tag ? <Chip>{tag}</Chip> : null}
      </h3>
      {children}
    </section>
  );
}

/** 站内一键更新：在 Cloudflare 里建一个部署钩子，把网址贴进来；之后在后台点"更新"。设好后只显示网址的最后几位 */
function HookMethod() {
  const { t } = useTranslation();
  const tail = useUpdateInfo().data?.hookTail ?? null;
  const save = useSaveHook();
  const remove = useRemoveHook();
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const fail = (cause: unknown) => setError(updateErrorText(t, cause));

  const saveHook = async () => {
    try {
      await save.mutateAsync(url.trim());
    } catch (cause) {
      fail(cause);
      return false;
    }
    setUrl("");
    setError(null);
    return true;
  };
  // 设置页里由右上角的"保存"一起存；首次引导里没有那个按钮（saveAll 为 null），这里自己带一个保存
  const saveAll = useSettingsSave(url.trim() !== "", saveHook);

  return (
    <>
      <p className="text-foreground-2">{t("update.hookBody")}</p>
      {tail ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <p role="status" className="min-w-0 flex-1 text-foreground-2">
            {t("update.hookSaved", { tail })}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={() => setConfirmRemove(true)}>
            {t("update.hookRemove")}
          </Button>
          <ConfirmDialog
            open={confirmRemove}
            onOpenChange={setConfirmRemove}
            title={t("update.hookRemoveTitle")}
            body={t("update.hookRemoveBody")}
            confirmLabel={t("update.hookRemoveConfirm")}
            pending={remove.isPending}
            onConfirm={() =>
              remove.mutate(undefined, {
                onSuccess: () => setError(null),
                onError: fail,
                onSettled: () => setConfirmRemove(false),
              })
            }
          />
        </div>
      ) : (
        <>
          <ol className="grid list-decimal gap-1.5 pl-5 text-foreground-2">
            <li>
              <a href={WORKER_SETTINGS_URL} target="_blank" rel="noreferrer" className={linkClass}>
                {t("update.hookStep1Link")}
              </a>
              {t("update.hookStep1")}
            </li>
            <li>{t("update.hookStep2")}</li>
            <li>{t("update.hookStep3")}</li>
          </ol>
          <form
            className="grid gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void (saveAll ? saveAll() : saveHook());
            }}
          >
            <Field label={t("update.hookUrl")}>
              {(id) => (
                <Input
                  id={id}
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                  placeholder="https://api.cloudflare.com/client/v4/workers/builds/deploy_hooks/…"
                  autoComplete="off"
                  spellCheck={false}
                  className="meta-text"
                />
              )}
            </Field>
            {saveAll ? null : (
              <div>
                <Button type="submit" size="sm" disabled={!url.trim() || save.isPending}>
                  {t("common.save")}
                </Button>
              </div>
            )}
          </form>
          <p className="text-muted-foreground text-xs">{t("update.hookNote")}</p>
        </>
      )}
      <ErrorText>{error}</ErrorText>
    </>
  );
}

/** GitHub Action：仓库里自带一个"升级 SenvirMail"工作流。能认出仓库地址时直接链过去 */
function ActionMethod() {
  const { t } = useTranslation();
  const repoUrl = useUpdateInfo().data?.repoUrl;
  return (
    <>
      <p className="text-foreground-2">{t("update.actionBody")}</p>
      <p className="text-muted-foreground text-xs">{t("update.actionNote")}</p>
      {repoUrl ? (
        <p>
          <a href={`${repoUrl}/actions/workflows/upgrade.yml`} target="_blank" rel="noreferrer" className={linkClass}>
            {t("update.actionOpen")}
          </a>
        </p>
      ) : (
        <p className="text-foreground-2">{t("update.actionFind")}</p>
      )}
    </>
  );
}
