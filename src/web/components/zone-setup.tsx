import { useQueryClient } from "@tanstack/react-query";
import { Check, Loader2, Minus, X } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { ManualRoutingSteps, PurposeSelect } from "@/components/domain-parts";
import { ErrorText, Field, linkClass } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ApiError, errorCode, fallbackErrorKey } from "@/lib/api";
import { keyErrorText } from "@/lib/errors";
import {
  type CfZone,
  type DomainPurpose,
  keys,
  needsKey,
  useAddForwardTarget,
  useCfZones,
  useConfigureZone,
  useCreateDomain,
  useDomains,
} from "@/lib/queries";
import { cn } from "@/lib/utils";

/** 要自动配置的一个域名 */
export interface ZoneJob {
  zoneId: string;
  name: string;
  purpose: DomainPurpose;
}

/**
 * "选域名"这张表的状态：密钥看得到哪些域名、勾了哪些、各自什么用途。
 * 只有一个能选的域名时默认勾上；有好几个时一个都不默认勾，免得顺手把不想动的域名也配了。
 */
export function useZonePicker(enabled: boolean) {
  const queryClient = useQueryClient();
  const zones = useCfZones(enabled);
  const domains = useDomains();
  const [picks, setPicks] = useState<Record<string, { on?: boolean; purpose?: DomainPurpose }>>({});

  // 密钥过期或被拒绝了：重新问一遍密钥的状态，页面会回到输密码 / 粘贴密钥
  useEffect(() => {
    if (needsKey(zones.error)) void queryClient.invalidateQueries({ queryKey: keys.cfKey });
  }, [zones.error, queryClient]);

  const list = zones.data ?? [];
  const fresh = list.filter((zone) => zone.active && !zone.added);
  const pickOf = (zone: CfZone) => ({
    on: zone.active && (picks[zone.id]?.on ?? (fresh.length === 1 && fresh[0]?.id === zone.id)),
    // 已经添加过的域名沿用它现在的用途，重新检查配置时不会顺手把用途改掉
    purpose: picks[zone.id]?.purpose ?? domains.data?.find((domain) => domain.name === zone.name)?.purpose ?? "both",
  });
  const patch = (id: string, change: { on?: boolean; purpose?: DomainPurpose }) =>
    setPicks((current) => ({ ...current, [id]: { ...current[id], ...change } }));

  return {
    zones,
    list,
    pickOf,
    toggle: (zone: CfZone, on: boolean) => patch(zone.id, { on }),
    setPurpose: (zone: CfZone, purpose: DomainPurpose) => patch(zone.id, { purpose }),
    jobs: list
      .filter((zone) => pickOf(zone).on)
      .map((zone): ZoneJob => ({ zoneId: zone.id, name: zone.name, purpose: pickOf(zone).purpose })),
  };
}

export type ZonePicker = ReturnType<typeof useZonePicker>;

/** 选域名：每行一个域名，勾选要用的并选好用途 */
export function ZoneTable({ picker }: { picker: ZonePicker }) {
  const { t } = useTranslation();
  const { zones, list } = picker;
  if (zones.isPending) return <p className="text-muted-foreground text-sm">{t("zones.loading")}</p>;
  if (zones.isError) return <ErrorText>{keyErrorText(t, zones.error)}</ErrorText>;
  if (list.length === 0) return <p className="text-sm">{t("zones.none")}</p>;
  return (
    <ul className="divide-y rounded-md border bg-card">
      {list.map((zone) => {
        const pick = picker.pickOf(zone);
        return (
          <li key={zone.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2">
            <label
              className={cn(
                "flex min-w-0 flex-1 basis-48 cursor-pointer items-center gap-2.5 text-sm",
                !zone.active && "cursor-not-allowed text-muted-foreground",
              )}
            >
              <input
                type="checkbox"
                checked={pick.on}
                disabled={!zone.active}
                onChange={(event) => picker.toggle(zone, event.target.checked)}
                aria-label={t("zones.use", { domain: zone.name })}
                className="size-3.5 shrink-0 cursor-pointer accent-primary disabled:cursor-not-allowed"
              />
              <span className="meta-text min-w-0 truncate">{zone.name}</span>
              {zone.added || !zone.active ? (
                <span className="shrink-0 text-muted-foreground text-xs">
                  {zone.active ? t("zones.added") : t("zones.inactive")}
                </span>
              ) : null}
            </label>
            <PurposeSelect
              value={pick.purpose}
              label={t("settings.purposeOf", { domain: zone.name })}
              onChange={(purpose) => picker.setPurpose(zone, purpose)}
              disabled={!pick.on}
              className="h-8 w-32 shrink-0 md:text-[13px]"
            />
          </li>
        );
      })}
    </ul>
  );
}

/** 选域名时配的两句解释：长期和匿名各是什么 */
export function PurposeExplain() {
  const { t } = useTranslation();
  return (
    <dl className="grid gap-x-3 gap-y-1 text-foreground-2 text-sm sm:grid-cols-[auto_1fr]">
      <dt className="font-medium text-foreground">{t("settings.purposeLong")}</dt>
      <dd>{t("zones.explainLong")}</dd>
      <dt className="font-medium text-foreground">{t("settings.purposeAnon")}</dt>
      <dd>{t("zones.explainAnon")}</dd>
    </dl>
  );
}

type Stage = "zone" | "routing" | "catch_all";

type JobState =
  | { kind: "waiting" | "running" | "skipped" | "key" }
  /** unchecked：没检查配置、直接添加的 */
  | { kind: "done"; unchecked: boolean }
  /** 这个域名的"任意前缀都收"现在指着别处，要用户点头才改 */
  | { kind: "in_use"; type: string; value: string }
  | { kind: "failed"; stage: Stage; reason: string; detail: string }
  | { kind: "error"; text: string };

const isSettled = (state: JobState) => state.kind === "done" || state.kind === "skipped";

/** 把配置接口的报错读成这一行该显示的状态 */
function readFailure(cause: unknown, fallback: string): JobState {
  if (needsKey(cause)) return { kind: "key" };
  if (cause instanceof ApiError && cause.code === "catch_all_in_use") {
    const current = (cause.data.current ?? {}) as { type?: string; value?: string };
    return { kind: "in_use", type: current.type ?? "", value: current.value ?? "" };
  }
  if (cause instanceof ApiError && cause.code === "config_failed") {
    return {
      kind: "failed",
      stage: cause.data.stage as Stage,
      reason: String(cause.data.reason),
      detail: String(cause.data.detail ?? ""),
    };
  }
  return { kind: "error", text: fallback };
}

/**
 * 自动配置：把选中的域名一个一个配好，每个域名都能看到三件事各自成没成。
 * 哪个域名卡住了就在它下面说原因、给出路（重试、照手动步骤做、直接添加、跳过），不耽误后面的域名。
 * footer 由外面给：settled 表示每个域名都有了结果（配好了或者跳过了）。
 */
export function ZoneRun({
  jobs,
  onNeedKey,
  footer,
}: {
  jobs: ZoneJob[];
  /** 密钥用不了了，要回去重新确认 */
  onNeedKey: () => void;
  footer: (settled: boolean) => ReactNode;
}) {
  const { t } = useTranslation();
  const configure = useConfigureZone();
  const create = useCreateDomain();
  const [states, setStates] = useState<JobState[]>(() => jobs.map(() => ({ kind: "waiting" })));
  /** 已经自动开始过的域名（防止开发模式下同一个域名被发两次请求） */
  const launched = useRef(new Set<number>());

  const set = (index: number, state: JobState) =>
    setStates((current) => current.map((item, at) => (at === index ? state : item)));

  const run = async (index: number, overwrite = false) => {
    const job = jobs[index];
    if (!job) return;
    set(index, { kind: "running" });
    try {
      await configure.mutateAsync({ zoneId: job.zoneId, purpose: job.purpose, overwrite });
      set(index, { kind: "done", unchecked: false });
    } catch (cause) {
      set(index, readFailure(cause, t(fallbackErrorKey(cause))));
    }
  };

  /** 不检查配置，直接把域名添加进来（用户说自己已经手动配好了） */
  const addAnyway = async (index: number) => {
    const job = jobs[index];
    if (!job) return;
    set(index, { kind: "running" });
    try {
      await create.mutateAsync({ name: job.name, purpose: job.purpose });
      set(index, { kind: "done", unchecked: true });
    } catch (cause) {
      // 已经添加过也算成了
      set(
        index,
        errorCode(cause) === "domain_exists"
          ? { kind: "done", unchecked: true }
          : { kind: "error", text: t(fallbackErrorKey(cause)) },
      );
    }
  };

  // 没有域名在跑、密钥也没出问题时，自动开始下一个排队的
  // biome-ignore lint/correctness/useExhaustiveDependencies: 只看各个域名的状态；run 每次渲染都是新的，不能放进依赖
  useEffect(() => {
    if (states.some((state) => state.kind === "running" || state.kind === "key")) return;
    const next = states.findIndex((state) => state.kind === "waiting");
    if (next === -1 || launched.current.has(next)) return;
    launched.current.add(next);
    void run(next);
  }, [states]);

  return (
    <div className="grid gap-5">
      {jobs.map((job, index) => {
        const state = states[index] ?? { kind: "waiting" };
        return (
          <section key={job.zoneId} className="grid gap-2">
            <h3 className="meta-text font-medium text-sm">{job.name}</h3>
            <Checklist state={state} />
            {state.kind === "in_use" ? (
              <Trouble>
                <p>
                  {t(
                    state.type === "forward"
                      ? "zones.inUseForward"
                      : state.type === "worker"
                        ? "zones.inUseWorker"
                        : "zones.inUseOther",
                    { domain: job.name, value: state.value },
                  )}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" onClick={() => void run(index, true)}>
                    {t("zones.overwrite")}
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => set(index, { kind: "skipped" })}>
                    {t("zones.skip")}
                  </Button>
                </div>
              </Trouble>
            ) : null}
            {state.kind === "failed" ? (
              <Trouble>
                <p>
                  {/* 标题单独占一行：中文的全角冒号后面不该再跟空格，英文的又得有，分两行两边都不用操心 */}
                  <strong className="block font-medium">{t("zones.failed", { domain: job.name })}</strong>
                  {failureText(t, state)}
                </p>
                {state.reason === "needs_address" ? (
                  <VerifyAddress onVerified={() => void run(index)} />
                ) : (
                  <>
                    {state.reason === "forbidden" ? (
                      <p>
                        <button type="button" onClick={onNeedKey} className={linkClass}>
                          {t("zones.changeKey")}
                        </button>
                        {t("zones.orManual")}
                      </p>
                    ) : state.reason === "zone_inactive" ? null : (
                      <p>{t("zones.tryManual")}</p>
                    )}
                    {state.reason === "zone_inactive" ? null : <ManualRoutingSteps open />}
                    <div className="flex flex-wrap gap-2">
                      <Button type="button" size="sm" onClick={() => void run(index)}>
                        {t("zones.recheck")}
                      </Button>
                      <Button type="button" size="sm" variant="outline" onClick={() => void addAnyway(index)}>
                        {t("zones.addAnyway")}
                      </Button>
                      <Button type="button" size="sm" variant="ghost" onClick={() => set(index, { kind: "skipped" })}>
                        {t("zones.skip")}
                      </Button>
                    </div>
                  </>
                )}
              </Trouble>
            ) : null}
            {state.kind === "key" ? (
              <Trouble>
                <p>{t("zones.keyGone")}</p>
                <div>
                  <Button type="button" size="sm" onClick={onNeedKey}>
                    {t("zones.reenterKey")}
                  </Button>
                </div>
              </Trouble>
            ) : null}
            {state.kind === "error" ? (
              <Trouble>
                <p>{state.text}</p>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" onClick={() => void run(index)}>
                    {t("common.retry")}
                  </Button>
                  <Button type="button" size="sm" variant="ghost" onClick={() => set(index, { kind: "skipped" })}>
                    {t("zones.skip")}
                  </Button>
                </div>
              </Trouble>
            ) : null}
          </section>
        );
      })}
      {footer(states.every(isSettled))}
    </div>
  );
}

/** 卡住时在域名下面出现的那一块：原因和出路 */
function Trouble({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className="grid gap-3 rounded-md border border-destructive/40 bg-card p-3 text-sm">
      {children}
    </div>
  );
}

/** 没成功的原因，用人话说 */
function failureText(
  t: ReturnType<typeof useTranslation>["t"],
  state: { stage: Stage; reason: string; detail: string },
) {
  switch (state.reason) {
    case "forbidden":
      return t(state.stage === "catch_all" ? "zones.reasonForbiddenRules" : "zones.reasonForbidden");
    case "mx_conflict":
      return t("zones.reasonMx");
    case "zone_inactive":
      return t("zones.reasonInactive");
    case "needs_address":
      return t("zones.reasonNeedsAddress");
    default:
      return t("zones.reasonOther", { detail: state.detail || "—" });
  }
}

type Mark = "ok" | "busy" | "bad" | "idle";

/** 一个域名的三件事各自到哪一步了 */
function Checklist({ state }: { state: JobState }) {
  const { t } = useTranslation();
  if (state.kind === "waiting" || state.kind === "key") {
    return <p className="text-muted-foreground text-sm">{t("zones.queued")}</p>;
  }
  if (state.kind === "skipped") return <p className="text-muted-foreground text-sm">{t("zones.skipped")}</p>;
  if (state.kind === "error") return null;
  if (state.kind === "done" && state.unchecked) {
    return <p className="text-foreground-2 text-sm">{t("zones.addedUnchecked")}</p>;
  }
  // 三件事按顺序做：卡在哪一步，它前面的算成了，它和它后面的还没成
  const failedAt = state.kind === "failed" ? (state.stage === "catch_all" ? 2 : 0) : state.kind === "in_use" ? 2 : null;
  const marks = [0, 1, 2].map((line): Mark => {
    if (state.kind === "running") return "busy";
    if (failedAt === null) return "ok";
    // 开通邮件路由和加 DNS 记录是 Cloudflare 的同一个动作，要成一起成
    if (failedAt === 0) return line === 2 ? "idle" : "bad";
    return line < failedAt ? "ok" : state.kind === "in_use" ? "idle" : "bad";
  });
  const lines = [t("zones.taskRouting"), t("zones.taskDns"), t("zones.taskCatchAll")];
  return (
    <ul className="grid gap-1 text-sm">
      {lines.map((line, index) => {
        const mark = marks[index] ?? "idle";
        return (
          <li key={line} className={cn("flex items-center gap-2", mark === "idle" && "text-muted-foreground")}>
            <span className="grid size-4 shrink-0 place-items-center" aria-hidden="true">
              {mark === "ok" ? (
                <Check className="size-4" />
              ) : mark === "busy" ? (
                <Loader2 className="size-3.5 animate-spin text-muted-foreground" />
              ) : mark === "bad" ? (
                <X className="size-4 text-destructive" />
              ) : (
                <Minus className="size-3" />
              )}
            </span>
            <span>{line}</span>
            <span className="sr-only">{t(`zones.mark.${mark}`)}</span>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Cloudflare 要求先验证一个常用邮箱才让继续时：填邮箱、发验证邮件、点完链接回来重试。
 * 这个邮箱同时会成为一个转发目标。
 */
function VerifyAddress({ onVerified }: { onVerified: () => void }) {
  const { t } = useTranslation();
  const add = useAddForwardTarget();
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = email.trim().toLowerCase();
    if (!value) return;
    setError(null);
    add.mutate(value, {
      onSuccess: () => setSentTo(value),
      onError: (cause) => {
        // 已经在转发目标里了：验证邮件以前发过，直接让用户去点链接
        if (errorCode(cause) === "target_exists") return setSentTo(value);
        setError(errorCode(cause) === "invalid_input" ? t("forward.invalidEmail") : keyErrorText(t, cause));
      },
    });
  };

  return (
    <form onSubmit={submit} className="grid gap-3">
      <Field label={t("zones.verifyEmail")} className="sm:max-w-sm">
        {(id) => (
          <Input
            id={id}
            type="email"
            autoComplete="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className="bg-card"
          />
        )}
      </Field>
      <ErrorText>{error}</ErrorText>
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          size="sm"
          variant={sentTo ? "outline" : "default"}
          disabled={add.isPending || !email.trim()}
        >
          {t("forward.send")}
        </Button>
        {sentTo ? (
          <Button type="button" size="sm" onClick={onVerified}>
            {t("zones.verifyDone")}
          </Button>
        ) : null}
      </div>
      {sentTo ? <p className="text-foreground-2">{t("zones.verifySent", { email: sentTo })}</p> : null}
    </form>
  );
}
