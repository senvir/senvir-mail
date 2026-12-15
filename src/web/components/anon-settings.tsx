import { Shuffle, TriangleAlert } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";

import { ErrorText, Field, linkClass, Summary } from "@/components/form";
import { IconAction } from "@/components/icon-action";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { errorCode, fallbackErrorKey } from "@/lib/api";
import { TURNSTILE_URL } from "@/lib/cloudflare";
import { readNumber } from "@/lib/number";
import {
  type AnonSettings,
  type AnonSettingsPatch,
  type Domain,
  useDomains,
  useServerSettings,
  useUpdateSettings,
} from "@/lib/queries";
import { formatCombinations, formatProblem, generateFromFormat } from "../../shared/address-format";
import { randomLocalPart } from "../../shared/random";
import {
  ANON_HOURLY_LIMIT,
  ANON_PREFIX_LENGTH,
  ANON_STYLES,
  PASSPHRASE_MAX,
  WORD_COMBINATIONS_WARN,
  WORD_FORMAT_MAX,
  WORD_FORMATS,
} from "../../shared/rules";

/** 内置格式的按钮上显示的样子 */
const PRESET_EXAMPLES: Record<(typeof WORD_FORMATS)[number], string> = {
  "{word}-{word}-{num}{num}": "amber-falcon-07",
  "{word}{word}{num}{num}": "amberfalcon07",
  "{word}.{word}": "amber.falcon",
  "{word}-{num}{num}{num}{num}": "amber-0731",
};

/** 两种样式各拼两个示例，和匿名页真正生成地址用的是同一套代码。单词格式写得不对就没有单词示例 */
function makeSamples(wordFormat: string, prefixLength: string) {
  const format = wordFormat.trim().toLowerCase();
  const length = readNumber(prefixLength, ANON_PREFIX_LENGTH) ?? ANON_PREFIX_LENGTH.fallback;
  // 去重：格式组合很少时两个示例可能一样，那就只显示一个
  const two = (make: () => string) => [...new Set([make(), make()])];
  return {
    random: two(() => randomLocalPart(length)),
    words: formatProblem(format) === null ? two(() => generateFromFormat(format)) : [],
  };
}

/** 设置里的"匿名页"分区：口令、默认域名、地址样式（随机字符或易记单词）、每小时上限、人机验证。改完要点保存才生效。 */
export function AnonSettingsSection() {
  const { t } = useTranslation();
  const settings = useServerSettings();
  const domains = useDomains();

  if (!settings.data || !domains.data) {
    const failed = settings.error ?? domains.error;
    return failed ? (
      <ErrorText>{t(fallbackErrorKey(failed))}</ErrorText>
    ) : (
      <p className="text-muted-foreground text-sm">{t("common.loading")}</p>
    );
  }
  return (
    <AnonSettingsForm saved={settings.data.anon} domains={domains.data.filter((domain) => domain.purpose !== "long")} />
  );
}

function AnonSettingsForm({ saved, domains }: { saved: AnonSettings; domains: Domain[] }) {
  const { t, i18n } = useTranslation();
  const update = useUpdateSettings();
  const [passphrase, setPassphrase] = useState(saved.passphrase);
  const [defaultDomainId, setDefaultDomainId] = useState(saved.defaultDomainId);
  const [style, setStyle] = useState(saved.style);
  const [wordFormat, setWordFormat] = useState(saved.wordFormat);
  const [prefixLength, setPrefixLength] = useState(String(saved.prefixLength));
  const [samples, setSamples] = useState(() => makeSamples(saved.wordFormat, String(saved.prefixLength)));
  const [hourlyLimit, setHourlyLimit] = useState(String(saved.hourlyLimit));
  const [turnstileEnabled, setTurnstileEnabled] = useState(saved.turnstileEnabled);
  const [turnstileSiteKey, setTurnstileSiteKey] = useState(saved.turnstileSiteKey);
  // 私钥存下之后服务器不再给出来，所以这一格永远是空着开始的；不填就是不改
  const [turnstileSecret, setTurnstileSecret] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState(false);

  // 默认域名要是已经不能用于匿名了（用途被改掉了），就当成"自动"
  const usable = (id: number | null) => (domains.some((domain) => domain.id === id) ? id : null);
  // 示例带上默认域名，就是访客会拿到的完整地址
  const sampleDomain = (domains.find((domain) => domain.id === usable(defaultDomainId)) ?? domains[0])?.name;
  const format = wordFormat.trim().toLowerCase();
  const problem = formatProblem(format);
  const combinations = formatCombinations(format);

  /** 和已保存的比，只留下改过的那几项 */
  const changes = (): AnonSettingsPatch => {
    const patch: AnonSettingsPatch = {};
    if (passphrase.trim() !== saved.passphrase) patch.passphrase = passphrase.trim();
    if (usable(defaultDomainId) !== usable(saved.defaultDomainId)) patch.defaultDomainId = usable(defaultDomainId);
    if (style !== saved.style) patch.style = style;
    // 只交当前样式那一项：另一项藏起来了，改了一半也不该拦着保存
    if (style === "random") {
      const length = readNumber(prefixLength, ANON_PREFIX_LENGTH);
      if (length !== saved.prefixLength) patch.prefixLength = length ?? Number.NaN;
    } else if (format !== saved.wordFormat) {
      patch.wordFormat = format;
    }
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
  /** 换单词格式（点内置格式或在框里改），示例跟着重新拼 */
  const pickFormat = (next: string) => {
    setWordFormat(next);
    setSamples(makeSamples(next, prefixLength));
    edit();
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const patch = changes();
    if (Number.isNaN(patch.prefixLength)) {
      return setError(t("settings.numberRange", { label: t("settings.prefixLength"), ...ANON_PREFIX_LENGTH }));
    }
    if (patch.wordFormat !== undefined && problem) {
      return setError(t(`settings.wordFormatProblem.${problem}`));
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
          setStyle(anon.style);
          setWordFormat(anon.wordFormat);
          setPrefixLength(String(anon.prefixLength));
          setSamples(makeSamples(anon.wordFormat, String(anon.prefixLength)));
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
    <form onSubmit={submit} onChange={edit} noValidate className="grid gap-5">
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
            // 选项的值不能是空字符串，"自动"用 auto 代替
            <Select
              value={String(usable(defaultDomainId) ?? "auto")}
              onValueChange={(next) => setDefaultDomainId(next === "auto" ? null : Number(next))}
            >
              <SelectTrigger id={id} className="sm:max-w-sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="auto">{t("settings.defaultDomainAuto")}</SelectItem>
                {domains.map((domain) => (
                  <SelectItem key={domain.id} value={String(domain.id)}>
                    {domain.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <p id={id} className="text-muted-foreground text-sm">
              {t("settings.noAnonDomain")}
            </p>
          )
        }
      </Field>

      <fieldset className="grid gap-2">
        <legend className="mb-1.5 font-medium text-sm">{t("settings.addressStyle")}</legend>
        <div className="flex w-fit gap-0.5 rounded-md bg-muted p-0.5">
          {ANON_STYLES.map((option) => (
            <label key={option} className="cursor-pointer">
              <input
                type="radio"
                name="anon-style"
                checked={style === option}
                onChange={() => setStyle(option)}
                className="peer sr-only"
              />
              <span className="flex h-7 items-center rounded-sm px-2.5 text-[13px] text-foreground-2 peer-checked:bg-card peer-checked:text-foreground peer-checked:shadow-xs peer-focus-visible:ring-[3px] peer-focus-visible:ring-ring/50">
                {t(`settings.style.${option}`)}
              </span>
            </label>
          ))}
        </div>
        {/* 示例只有这一处，跟着选中的样式变 */}
        <div className="flex items-center gap-3 rounded-md border bg-card py-1 pr-1 pl-3 sm:max-w-sm">
          <span className="shrink-0 self-start pt-1 text-muted-foreground text-xs leading-5">
            {t("settings.samples")}
          </span>
          <span className="meta-text grid min-w-0 flex-1 wrap-break-word py-1 text-[13px] text-foreground-2 leading-5">
            {samples[style].length > 0
              ? samples[style].map((sample) => (
                  // 放不下时从 @ 前面换行，不把单词拦腰截断
                  <span key={sample}>
                    {sample}
                    <wbr />
                    {sampleDomain ? `@${sampleDomain}` : null}
                  </span>
                ))
              : "—"}
          </span>
          <IconAction
            icon={Shuffle}
            label={t("settings.shuffleSamples")}
            onClick={() => setSamples(makeSamples(wordFormat, prefixLength))}
          />
        </div>
      </fieldset>

      {style === "words" ? (
        <Field label={t("settings.wordFormat")}>
          {(id) => (
            <div className="grid gap-2">
              {/* biome-ignore lint/a11y/useSemanticElements: 这是一排快捷按钮，点一下把格式填进下面的框，不是表单分组 */}
              <div
                role="group"
                aria-label={t("settings.wordPresets")}
                className="flex w-fit flex-wrap gap-0.5 rounded-md bg-muted p-0.5"
              >
                {WORD_FORMATS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    aria-pressed={format === preset}
                    onClick={() => pickFormat(preset)}
                    className="meta-text h-7 rounded-sm px-2 text-[13px] text-foreground-2 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-xs"
                  >
                    {PRESET_EXAMPLES[preset]}
                  </button>
                ))}
              </div>
              <Input
                id={id}
                value={wordFormat}
                onChange={(event) => pickFormat(event.target.value)}
                maxLength={WORD_FORMAT_MAX}
                autoComplete="off"
                autoCapitalize="none"
                spellCheck={false}
                className="meta-text bg-card sm:max-w-sm"
              />
              <p className="text-muted-foreground text-xs">{t("settings.wordFormatHint")}</p>
              <p className="text-foreground-2 text-xs">
                {problem
                  ? t(`settings.wordFormatProblem.${problem}`)
                  : t("settings.wordCombinations", {
                      total: new Intl.NumberFormat(i18n.language, {
                        notation: "compact",
                        maximumFractionDigits: 1,
                      }).format(combinations),
                    })}
              </p>
              {!problem && combinations < WORD_COMBINATIONS_WARN ? (
                <p className="flex items-start gap-1.5 text-foreground-2 text-xs">
                  <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                  {t("settings.wordFewCombinations")}
                </p>
              ) : null}
            </div>
          )}
        </Field>
      ) : null}

      <div className="grid gap-5 sm:grid-cols-2">
        {style === "random" ? (
          <Field label={t("settings.prefixLength")}>
            {(id) => (
              <Input
                id={id}
                type="number"
                inputMode="numeric"
                min={ANON_PREFIX_LENGTH.min}
                max={ANON_PREFIX_LENGTH.max}
                value={prefixLength}
                onChange={(event) => {
                  setPrefixLength(event.target.value);
                  setSamples(makeSamples(wordFormat, event.target.value));
                }}
                className="meta-text w-28 bg-card"
              />
            )}
          </Field>
        ) : null}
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
          <Summary>{t("settings.turnstileHowTitle")}</Summary>
          <ol className="grid list-decimal gap-1.5 pt-3 pb-1 pl-5 text-foreground-2">
            <li>
              <a href={TURNSTILE_URL} target="_blank" rel="noreferrer" className={linkClass}>
                {t("settings.turnstileHow1Link")}
              </a>
              {t("settings.turnstileHow1")}
            </li>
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
