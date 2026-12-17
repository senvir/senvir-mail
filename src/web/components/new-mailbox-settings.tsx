import { Shuffle, TriangleAlert } from "lucide-react";
import { type FormEvent, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

import { ErrorText, Field } from "@/components/form";
import { IconAction } from "@/components/icon-action";
import { Loading } from "@/components/page-pending";
import { SettingsBlock } from "@/components/settings-parts";
import { useSettingsSave } from "@/components/settings-save";
import { ToggleGroup } from "@/components/toggle-group";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { fallbackErrorKey } from "@/lib/api";
import { pickDomain } from "@/lib/domains";
import { readNumber } from "@/lib/number";
import {
  type NewMailboxSettings as MailboxDefaults,
  useDomains,
  useServerSettings,
  useUpdateSettings,
} from "@/lib/queries";
import { formatCombinations, formatProblem, generateFromFormat, normalizeFormat } from "../../shared/address-format";
import { randomLocalPart } from "../../shared/random";
import {
  ADDRESS_PREFIX_LENGTH,
  ADDRESS_STYLES,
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

/** 两种样式各拼两个示例，和新建邮箱时真正生成地址用的是同一套代码。单词格式写得不对就没有单词示例 */
function makeSamples(wordFormat: string, prefixLength: string) {
  const format = normalizeFormat(wordFormat);
  const length = readNumber(prefixLength, ADDRESS_PREFIX_LENGTH) ?? ADDRESS_PREFIX_LENGTH.fallback;
  // 去重：格式组合很少时两个示例可能一样，那就只显示一个
  const two = (make: () => string) => [...new Set([make(), make()])];
  return {
    random: two(() => randomLocalPart(length)),
    words: formatProblem(format) === null ? two(() => generateFromFormat(format)) : [],
  };
}

/** 设置里「域名与转发」页的「新建邮箱」一块：默认域名、地址样式。改完点设置页右上角的"保存"才生效。 */
export function NewMailboxSettings() {
  const { t } = useTranslation();
  const settings = useServerSettings();
  const domains = useDomains();

  if (!settings.data || !domains.data) {
    const failed = settings.error ?? domains.error;
    return failed ? <ErrorText>{t(fallbackErrorKey(failed))}</ErrorText> : <Loading />;
  }
  return (
    <SettingsBlock id="newMailbox" title={t("settings.newMailbox")} hint={t("settings.newMailboxHint")}>
      <NewMailboxSettingsForm saved={settings.data.newMailbox} domains={domains.data} />
    </SettingsBlock>
  );
}

function NewMailboxSettingsForm({
  saved,
  domains,
}: {
  saved: MailboxDefaults;
  domains: { id: number; name: string }[];
}) {
  const { t, i18n } = useTranslation();
  const update = useUpdateSettings();
  const [defaultDomainId, setDefaultDomainId] = useState(saved.defaultDomainId);
  const [style, setStyle] = useState(saved.style);
  const [wordFormat, setWordFormat] = useState(saved.wordFormat);
  const [prefixLength, setPrefixLength] = useState(String(saved.prefixLength));
  const [samples, setSamples] = useState(() => makeSamples(saved.wordFormat, String(saved.prefixLength)));
  const [error, setError] = useState<string | null>(null);

  // 默认域名不在域名列表里（或者那个域名已经删了），就当成"自动"
  const usableDefault = domains.some((domain) => domain.id === defaultDomainId) ? defaultDomainId : null;
  // 示例带上默认域名，就是会拿到的完整地址
  const sampleDomain = pickDomain(domains, usableDefault, null)?.name;
  const format = normalizeFormat(wordFormat);
  const problem = formatProblem(format);
  const combinations = formatCombinations(format);
  // 每按一次键都会重新渲染，数字格式化器只在换语言时重建
  const compactNumber = useMemo(
    () => new Intl.NumberFormat(i18n.language, { notation: "compact", maximumFractionDigits: 1 }),
    [i18n.language],
  );

  /** 和已保存的比，只留下改过的那几项 */
  const changes = (): Partial<MailboxDefaults> => {
    const patch: Partial<MailboxDefaults> = {};
    const savedDefault = domains.some((domain) => domain.id === saved.defaultDomainId) ? saved.defaultDomainId : null;
    if (usableDefault !== savedDefault) patch.defaultDomainId = usableDefault;
    if (style !== saved.style) patch.style = style;
    // 只交当前样式那一项：另一项藏起来了，改了一半也不该拦着保存
    if (style === "random") {
      const length = readNumber(prefixLength, ADDRESS_PREFIX_LENGTH);
      if (length !== saved.prefixLength) patch.prefixLength = length ?? Number.NaN;
    } else if (format !== saved.wordFormat) {
      patch.wordFormat = format;
    }
    return patch;
  };
  const dirty = Object.keys(changes()).length > 0;
  const edit = () => setError(null);
  /** 换单词格式（点内置格式或在框里改），示例跟着重新拼 */
  const pickFormat = (next: string) => {
    setWordFormat(next);
    setSamples(makeSamples(next, prefixLength));
    edit();
  };

  /** 设置页右上角"保存"时调：先在这里查一遍填得对不对，再交给服务器 */
  const save = async () => {
    const patch = changes();
    if (Number.isNaN(patch.prefixLength)) {
      setError(t("settings.numberRange", { label: t("settings.prefixLength"), ...ADDRESS_PREFIX_LENGTH }));
      return false;
    }
    if (patch.wordFormat !== undefined && problem) {
      setError(t(`settings.wordFormatProblem.${problem}`));
      return false;
    }
    setError(null);
    try {
      const { newMailbox } = await update.mutateAsync({ newMailbox: patch });
      setDefaultDomainId(newMailbox.defaultDomainId);
      setStyle(newMailbox.style);
      setWordFormat(newMailbox.wordFormat);
      setPrefixLength(String(newMailbox.prefixLength));
      setSamples(makeSamples(newMailbox.wordFormat, String(newMailbox.prefixLength)));
      return true;
    } catch (cause) {
      setError(t(fallbackErrorKey(cause)));
      return false;
    }
  };
  const saveAll = useSettingsSave(dirty, save);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void saveAll?.();
  };

  return (
    // noValidate：数字填得不对时用我们自己的那句提示，不用浏览器弹的小气泡（两处说法会不一样）
    <form onSubmit={submit} onChange={edit} noValidate className="grid gap-5">
      <Field label={t("settings.defaultDomain")} tip={t("settings.defaultDomainHint")}>
        {(id) =>
          domains.length > 0 ? (
            // 选项的值不能是空字符串，"自动"用 auto 代替
            <Select
              value={String(usableDefault ?? "auto")}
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
              {t("settings.noDomains")}
            </p>
          )
        }
      </Field>

      <fieldset className="grid gap-2">
        <legend className="mb-1.5 font-medium text-sm">{t("settings.addressStyle")}</legend>
        <ToggleGroup
          label={t("settings.addressStyle")}
          value={style}
          options={ADDRESS_STYLES.map((option) => ({ value: option, label: t(`settings.style.${option}`) }))}
          onChange={setStyle}
        />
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
        <Field label={t("settings.wordFormat")} tip={t("settings.wordFormatHint")}>
          {(id) => (
            <div className="grid gap-2">
              <ToggleGroup
                mono
                label={t("settings.wordPresets")}
                value={WORD_FORMATS.includes(format as (typeof WORD_FORMATS)[number]) ? format : ""}
                options={WORD_FORMATS.map((preset) => ({ value: preset, label: PRESET_EXAMPLES[preset] }))}
                onChange={pickFormat}
              />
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
              <p className="text-foreground-2 text-xs">
                {problem
                  ? t(`settings.wordFormatProblem.${problem}`)
                  : t("settings.wordCombinations", { total: compactNumber.format(combinations) })}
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

      {style === "random" ? (
        <Field label={t("settings.prefixLength")}>
          {(id) => (
            <Input
              id={id}
              type="number"
              inputMode="numeric"
              min={ADDRESS_PREFIX_LENGTH.min}
              max={ADDRESS_PREFIX_LENGTH.max}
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

      <ErrorText>{error}</ErrorText>
    </form>
  );
}
