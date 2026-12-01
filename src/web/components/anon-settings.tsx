import { type FormEvent, type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { ErrorText, selectClass } from "@/components/form";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { errorCode, fallbackErrorKey } from "@/lib/api";
import {
  type AnonSettings,
  type AnonSettingsPatch,
  type Domain,
  useDomains,
  useServerSettings,
  useUpdateSettings,
} from "@/lib/queries";
import { ANON_HOURLY_LIMIT, ANON_PREFIX_LENGTH, PASSPHRASE_MAX } from "../../shared/rules";

/** 设置里的"匿名页"分区：口令、默认域名、随机前缀长度、每小时上限、人机验证。改完要点保存才生效。 */
export function AnonSettingsSection() {
  const { t } = useTranslation();
  const settings = useServerSettings();
  const domains = useDomains();

  if (!settings.data || !domains.data) {
    const failed = settings.error ?? domains.error;
    return failed ? (
      <div className="mt-4">
        <ErrorText>{t(fallbackErrorKey(failed))}</ErrorText>
      </div>
    ) : (
      <p className="mt-4 text-muted-foreground text-sm">{t("common.loading")}</p>
    );
  }
  return (
    <AnonSettingsForm saved={settings.data.anon} domains={domains.data.filter((domain) => domain.purpose !== "long")} />
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="grid content-start gap-1.5">
      <label htmlFor={id} className="font-medium text-sm">
        {label}
      </label>
      {children(id)}
      {hint ? <p className="text-muted-foreground text-xs">{hint}</p> : null}
    </div>
  );
}

/** 把填的数字读成整数；不是范围内的整数就是 null */
function readNumber(text: string, range: { min: number; max: number }): number | null {
  const value = Number(text.trim());
  return /^\d+$/.test(text.trim()) && value >= range.min && value <= range.max ? value : null;
}

function AnonSettingsForm({ saved, domains }: { saved: AnonSettings; domains: Domain[] }) {
  const { t } = useTranslation();
  const update = useUpdateSettings();
  const [passphrase, setPassphrase] = useState(saved.passphrase);
  const [defaultDomainId, setDefaultDomainId] = useState(saved.defaultDomainId);
  const [prefixLength, setPrefixLength] = useState(String(saved.prefixLength));
  const [hourlyLimit, setHourlyLimit] = useState(String(saved.hourlyLimit));
  const [turnstileEnabled, setTurnstileEnabled] = useState(saved.turnstileEnabled);
  const [turnstileSiteKey, setTurnstileSiteKey] = useState(saved.turnstileSiteKey);
  // 私钥存下之后服务器不再给出来，所以这一格永远是空着开始的；不填就是不改
  const [turnstileSecret, setTurnstileSecret] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState(false);

  // 默认域名要是已经不能用于匿名了（用途被改掉了），就当成"自动"
  const usable = (id: number | null) => (domains.some((domain) => domain.id === id) ? id : null);

  /** 和已保存的比，只留下改过的那几项 */
  const changes = (): AnonSettingsPatch => {
    const patch: AnonSettingsPatch = {};
    if (passphrase.trim() !== saved.passphrase) patch.passphrase = passphrase.trim();
    if (usable(defaultDomainId) !== usable(saved.defaultDomainId)) patch.defaultDomainId = usable(defaultDomainId);
    const length = readNumber(prefixLength, ANON_PREFIX_LENGTH);
    if (length !== saved.prefixLength) patch.prefixLength = length ?? Number.NaN;
    const limit = readNumber(hourlyLimit, ANON_HOURLY_LIMIT);
    if (limit !== saved.hourlyLimit) patch.hourlyLimit = limit ?? Number.NaN;
    if (turnstileEnabled !== saved.turnstileEnabled) patch.turnstileEnabled = turnstileEnabled;
    if (turnstileSiteKey.trim() !== saved.turnstileSiteKey) patch.turnstileSiteKey = turnstileSiteKey.trim();
    if (turnstileSecret.trim() !== "") patch.turnstileSecret = turnstileSecret.trim();
    return patch;
  };
  const dirty = Object.keys(changes()).length > 0;
  const edit = () => {
    setSavedNote(false);
    setError(null);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const patch = changes();
    if (Number.isNaN(patch.prefixLength)) {
      return setError(t("settings.numberRange", { label: t("settings.prefixLength"), ...ANON_PREFIX_LENGTH }));
    }
    if (Number.isNaN(patch.hourlyLimit)) {
      return setError(t("settings.numberRange", { label: t("settings.hourlyLimit"), ...ANON_HOURLY_LIMIT }));
    }
    const hasSecret = turnstileSecret.trim() !== "" || saved.turnstileHasSecret;
    if (turnstileEnabled && (turnstileSiteKey.trim() === "" || !hasSecret)) {
      return setError(t("settings.turnstileKeysRequired"));
    }
    setError(null);
    update.mutate(
      { anon: patch },
      {
        onSuccess: ({ anon }) => {
          // 以服务器存下的为准（它会去掉首尾空格）
          setPassphrase(anon.passphrase);
          setDefaultDomainId(anon.defaultDomainId);
          setPrefixLength(String(anon.prefixLength));
          setHourlyLimit(String(anon.hourlyLimit));
          setTurnstileEnabled(anon.turnstileEnabled);
          setTurnstileSiteKey(anon.turnstileSiteKey);
          setTurnstileSecret("");
          setSavedNote(true);
        },
        onError: (cause) =>
          setError(
            errorCode(cause) === "turnstile_keys_required"
              ? t("settings.turnstileKeysRequired")
              : t(fallbackErrorKey(cause)),
          ),
      },
    );
  };

  return (
    // noValidate：数字填得不对时用我们自己的那句提示，不用浏览器弹的小气泡（两处说法会不一样）
    <form onSubmit={submit} onChange={edit} noValidate className="mt-4 grid gap-5">
      <Field label={t("settings.passphrase")} hint={t("settings.passphraseHint")}>
        {(id) => (
          <Input
            id={id}
            value={passphrase}
            onChange={(event) => setPassphrase(event.target.value)}
            maxLength={PASSPHRASE_MAX}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            className="bg-card sm:max-w-sm"
          />
        )}
      </Field>

      <Field
        label={t("settings.defaultDomain")}
        hint={domains.length > 0 ? t("settings.defaultDomainHint") : undefined}
      >
        {(id) =>
          domains.length > 0 ? (
            <select
              id={id}
              value={usable(defaultDomainId) ?? ""}
              onChange={(event) => setDefaultDomainId(event.target.value ? Number(event.target.value) : null)}
              className={`${selectClass} sm:max-w-sm`}
            >
              <option value="">{t("settings.defaultDomainAuto")}</option>
              {domains.map((domain) => (
                <option key={domain.id} value={domain.id}>
                  {domain.name}
                </option>
              ))}
            </select>
          ) : (
            <p id={id} className="text-muted-foreground text-sm">
              {t("settings.noAnonDomain")}
            </p>
          )
        }
      </Field>

      <div className="grid gap-5 sm:grid-cols-2">
        <Field label={t("settings.prefixLength")}>
          {(id) => (
            <Input
              id={id}
              type="number"
              inputMode="numeric"
              min={ANON_PREFIX_LENGTH.min}
              max={ANON_PREFIX_LENGTH.max}
              value={prefixLength}
              onChange={(event) => setPrefixLength(event.target.value)}
              className="meta-text w-28 bg-card"
            />
          )}
        </Field>
        <Field label={t("settings.hourlyLimit")} hint={t("settings.hourlyLimitHint")}>
          {(id) => (
            <Input
              id={id}
              type="number"
              inputMode="numeric"
              min={ANON_HOURLY_LIMIT.min}
              max={ANON_HOURLY_LIMIT.max}
              value={hourlyLimit}
              onChange={(event) => setHourlyLimit(event.target.value)}
              className="meta-text w-28 bg-card"
            />
          )}
        </Field>
      </div>

      <div className="grid gap-4 rounded-md border bg-card p-4">
        <div className="flex items-start gap-4">
          <div className="min-w-0 flex-1">
            <p className="font-medium text-sm">{t("settings.turnstile")}</p>
            <p className="mt-1 text-muted-foreground text-xs">{t("settings.turnstileHint")}</p>
          </div>
          <Switch
            label={t("settings.turnstile")}
            checked={turnstileEnabled}
            onCheckedChange={(next) => {
              setTurnstileEnabled(next);
              edit();
            }}
            className="mt-0.5"
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t("settings.turnstileSiteKey")}>
            {(id) => (
              <Input
                id={id}
                value={turnstileSiteKey}
                onChange={(event) => setTurnstileSiteKey(event.target.value)}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                className="meta-text"
              />
            )}
          </Field>
          <Field label={t("settings.turnstileSecret")}>
            {(id) => (
              <Input
                id={id}
                type="password"
                value={turnstileSecret}
                onChange={(event) => setTurnstileSecret(event.target.value)}
                placeholder={saved.turnstileHasSecret ? t("settings.turnstileSecretSaved") : undefined}
                autoComplete="new-password"
                className="meta-text"
              />
            )}
          </Field>
        </div>
        <details className="text-sm">
          <summary className="cursor-pointer rounded-sm font-medium outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
            {t("settings.turnstileHowTitle")}
          </summary>
          <ol className="grid list-decimal gap-1.5 pt-3 pb-1 pl-5 text-foreground-2">
            <li>{t("settings.turnstileHow1")}</li>
            <li>{t("settings.turnstileHow2", { host: window.location.hostname })}</li>
            <li>{t("settings.turnstileHow3")}</li>
          </ol>
        </details>
      </div>

      <ErrorText>{error}</ErrorText>
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={!dirty || update.isPending}>
          {t("common.save")}
        </Button>
        <span role="status" className="text-muted-foreground text-sm">
          {savedNote && !dirty ? t("settings.anonSaved") : ""}
        </span>
      </div>
    </form>
  );
}
