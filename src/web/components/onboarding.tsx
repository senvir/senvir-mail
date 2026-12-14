import { Check } from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";

import { AuthHeader } from "@/components/auth-screens";
import { CreateKeyLink, KeyPasswordInput, TokenInput, useKeyField } from "@/components/cf-key";
import { CopyButton } from "@/components/copy";
import { ManualDomainForm, ManualRoutingSteps } from "@/components/domain-parts";
import { CheckRow, Disclosure, ErrorText, Field, linkClass } from "@/components/form";
import { StorageGuide } from "@/components/storage-settings";
import { TotpEnrollFields, useTotpSecret } from "@/components/totp";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { UpgradeMethods } from "@/components/update";
import { PurposeExplain, useZonePicker, type ZoneJob, ZoneRun, ZoneTable } from "@/components/zone-setup";
import { errorCode, fallbackErrorKey } from "@/lib/api";
import { newPasswordProblem, passwordErrorText } from "@/lib/errors";
import {
  useAuthState,
  useCfKey,
  useDomains,
  useEnableTotp,
  useFinishSetup,
  useSaveSetupStep,
  useServerSettings,
  useSetupPassword,
  useSetupState,
  useStorage,
  useUpdateSettings,
} from "@/lib/queries";
import { cn } from "@/lib/utils";
import { PASSPHRASE_MAX, SETUP_CHECK_LOCAL, TOTP_CODE } from "../../shared/rules";

const STEPS = [
  "onboarding.steps.password",
  "onboarding.steps.key",
  "onboarding.steps.domains",
  "onboarding.steps.configure",
  "onboarding.steps.passphrase",
  "onboarding.steps.test",
  "onboarding.steps.storage",
  "onboarding.steps.upgrade",
] as const;

/**
 * 首次引导：全新部署后带着用户走 8 步，把收信配好。
 * 走到第几步记在服务器上，中途刷新页面能接着走；第 1 步设的密码只留在这个页面的内存里（第 2 步给密钥加锁要用）。
 */
export function Onboarding({ initialStep }: { initialStep: number }) {
  const { t } = useTranslation();
  const saveStep = useSaveSetupStep();
  // 第 4 步要有"刚才选了哪些域名"，刷新后就没了，所以从第 3 步接着走
  const [step, setStep] = useState(initialStep === 4 ? 3 : initialStep);
  const [password, setPassword] = useState("");
  const [jobs, setJobs] = useState<ZoneJob[]>([]);

  const go = (next: number) => {
    setStep(next);
    if (next >= 2) saveStep.mutate(next);
    window.scrollTo({ top: 0 });
  };

  return (
    <div className="flex min-h-dvh flex-col bg-background text-foreground">
      <AuthHeader>
        <span className="text-[13px] text-muted-foreground">{t("onboarding.badge")}</span>
      </AuthHeader>
      <div className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-6 px-4 py-6 md:flex-row md:gap-12 md:px-6 md:py-12">
        <nav aria-label={t("onboarding.progress")} className="shrink-0 md:w-48">
          <p className="mb-2 text-muted-foreground text-xs md:hidden">
            {t("onboarding.count", { step, total: STEPS.length })}
          </p>
          <ol className="flex gap-1.5 md:grid md:gap-0.5">
            {STEPS.map((key, index) => {
              const n = index + 1;
              const state = n < step ? "done" : n === step ? "current" : "todo";
              return (
                <li
                  key={key}
                  aria-current={state === "current" ? "step" : undefined}
                  className="flex-1 md:flex md:items-center md:gap-2.5 md:py-1.5"
                >
                  {/* 手机上是一排短横条，电脑上是带数字的竖排清单 */}
                  <span
                    aria-hidden="true"
                    className={cn("block h-1 rounded-full md:hidden", state === "todo" ? "bg-input" : "bg-foreground")}
                  />
                  <span
                    aria-hidden="true"
                    className={cn(
                      "hidden size-6 shrink-0 place-items-center rounded-full border text-xs md:grid",
                      state === "done" && "border-transparent bg-foreground text-background",
                      state === "current" && "border-foreground font-medium",
                      state === "todo" && "text-muted-foreground",
                    )}
                  >
                    {state === "done" ? <Check className="size-3.5" /> : n}
                  </span>
                  <span
                    className={cn(
                      "sr-only md:not-sr-only md:text-sm",
                      state === "current" && "md:font-medium",
                      state === "todo" && "md:text-muted-foreground",
                    )}
                  >
                    {t(key)}
                  </span>
                </li>
              );
            })}
          </ol>
        </nav>

        <main className="min-w-0 flex-1 md:max-w-xl">
          {step === 1 ? (
            <PasswordStep
              onDone={(value) => {
                setPassword(value);
                setStep(2);
              }}
            />
          ) : step === 2 ? (
            <KeyStep password={password} onNext={() => go(3)} />
          ) : step === 3 ? (
            <DomainsStep
              onBack={() => go(2)}
              onConfigure={(picked) => {
                setJobs(picked);
                go(4);
              }}
              onNext={() => go(5)}
            />
          ) : step === 4 ? (
            <StepCard title={t("onboarding.configureTitle")} intro={t("onboarding.configureIntro")}>
              <ZoneRun
                jobs={jobs}
                onNeedKey={() => go(2)}
                footer={(settled) => (
                  <StepActions onBack={() => go(3)}>
                    <Button type="button" disabled={!settled} onClick={() => go(5)}>
                      {t("onboarding.next")}
                    </Button>
                  </StepActions>
                )}
              />
            </StepCard>
          ) : step === 5 ? (
            <PassphraseStep onBack={() => go(3)} onNext={() => go(6)} />
          ) : step === 6 ? (
            <TestMailStep onBack={() => go(5)} onRecheck={() => go(3)} onNext={() => go(7)} />
          ) : step === 7 ? (
            <StorageStep onBack={() => go(6)} onNext={() => go(8)} />
          ) : (
            <UpgradeStep onBack={() => go(7)} />
          )}
        </main>
      </div>
    </div>
  );
}

/** 一步的版面：标题、一句说明，下面是内容 */
function StepCard({ title, intro, children }: { title: string; intro?: string; children: ReactNode }) {
  return (
    <div className="grid gap-5">
      <div className="grid gap-1.5">
        <h1 className="font-medium text-xl leading-7">{title}</h1>
        {intro ? <p className="text-foreground-2 text-sm">{intro}</p> : null}
      </div>
      {children}
    </div>
  );
}

/** 一步最下面的那排按钮：左边"上一步"，右边是跳过和下一步 */
function StepActions({ onBack, children }: { onBack?: () => void; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
      {onBack ? (
        <Button type="button" variant="outline" onClick={onBack} className="mr-auto">
          {t("onboarding.back")}
        </Button>
      ) : null}
      {children}
    </div>
  );
}

/** 第 1 步：设管理员密码，可以顺手开两步验证 */
function PasswordStep({ onDone }: { onDone: (password: string) => void }) {
  const { t } = useTranslation();
  const auth = useAuthState();
  const setup = useSetupPassword();
  const enable = useEnableTotp();
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [totpOpen, setTotpOpen] = useState(false);
  const [code, setCode] = useState("");
  /** 密码已经存到服务器了（两步验证没开成时会停在这一步，这时不能再改密码） */
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const secret = useTotpSecret(totpOpen);
  const pending = setup.isPending || enable.isPending;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const problem = saved ? null : newPasswordProblem(t, password, again);
    if (problem) return setError(problem);
    // 展开了两步验证就当作要开：验证码没填好先别存密码，免得密码存了、两步验证却没开成
    if (totpOpen && !(secret.data && TOTP_CODE.test(code))) return setError(t("onboarding.totpCodeMissing"));
    setError(null);
    try {
      if (!saved) {
        await setup.mutateAsync(password);
        setSaved(true);
      }
      if (totpOpen && secret.data) await enable.mutateAsync({ password, secret: secret.data.secret, code });
      onDone(password);
    } catch (cause) {
      if (errorCode(cause) === "already_set_up") {
        // 别人（或者另一个标签页）先设了密码：重新问状态，页面会换成登录页
        void auth.refetch();
        return setError(t("auth.alreadySetUp"));
      }
      setError(passwordErrorText(t, cause) ?? t(fallbackErrorKey(cause)));
    }
  };

  return (
    <StepCard title={t("onboarding.passwordTitle")} intro={t("onboarding.passwordIntro")}>
      <form onSubmit={(event) => void submit(event)} className="grid gap-5">
        {saved ? (
          <p role="status" className="text-foreground-2 text-sm">
            {t("onboarding.passwordSaved")}
          </p>
        ) : (
          <div className="grid gap-4 sm:max-w-sm">
            <Field label={t("auth.password")} hint={t("auth.passwordHint")}>
              {(id) => (
                <Input
                  id={id}
                  type="password"
                  autoComplete="new-password"
                  autoFocus
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  className="bg-card"
                />
              )}
            </Field>
            <Field label={t("auth.passwordAgain")}>
              {(id) => (
                <Input
                  id={id}
                  type="password"
                  autoComplete="new-password"
                  value={again}
                  onChange={(event) => setAgain(event.target.value)}
                  className="bg-card"
                />
              )}
            </Field>
          </div>
        )}
        <Disclosure title={t("onboarding.totpTitle")} open={totpOpen} onToggle={setTotpOpen}>
          <TotpEnrollFields secret={secret} code={code} onCode={setCode} />
        </Disclosure>
        <ErrorText>{error}</ErrorText>
        <StepActions>
          {saved ? (
            <Button type="button" variant="ghost" disabled={pending} onClick={() => onDone(password)}>
              {t("onboarding.totpLater")}
            </Button>
          ) : null}
          <Button type="submit" disabled={pending}>
            {t("onboarding.next")}
          </Button>
        </StepActions>
      </form>
    </StepCard>
  );
}

/** 第 2 步：粘贴 Cloudflare 密钥。检查通过才往下走；也可以跳过，后面改为手动配置 */
function KeyStep({ password, onNext }: { password: string; onNext: () => void }) {
  const { t } = useTranslation();
  const key = useCfKey();
  const [replacing, setReplacing] = useState(false);
  const field = useKeyField({ knownPassword: password || undefined, replace: true });
  /** 已经有一把检查通过的密钥（比如从后面的步骤退回来） */
  const connected = (key.data?.unlocked ?? false) && !replacing;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (connected) return onNext();
    if (await field.ensure()) {
      setReplacing(false);
      onNext();
    }
  };

  return (
    <StepCard title={t("onboarding.keyTitle")} intro={t("onboarding.keyIntro")}>
      <form onSubmit={(event) => void submit(event)} className="grid gap-5">
        {connected ? (
          <div className="grid justify-items-start gap-2 text-sm">
            <p role="status" className="flex items-center gap-2">
              <Check className="size-4 shrink-0" aria-hidden="true" />
              {t("onboarding.keyConnected")}
            </p>
            <button type="button" onClick={() => setReplacing(true)} className={linkClass}>
              {t("onboarding.keyReplace")}
            </button>
          </div>
        ) : (
          <>
            <ol className="grid list-decimal gap-3 pl-5 text-sm marker:text-muted-foreground">
              <li>
                <CreateKeyLink />
              </li>
              <li>{t("onboarding.keyStep2")}</li>
              <li>
                <label htmlFor="onboarding-token">{t("onboarding.keyStep3")}</label>
                <div className="mt-2">
                  <TokenInput field={field} id="onboarding-token" />
                </div>
              </li>
            </ol>
            <CheckRow
              checked={field.remember}
              onChange={field.setRemember}
              label={t("cfkey.remember")}
              hint={t("cfkey.rememberHint")}
            />
            {field.asksPassword ? <KeyPasswordInput field={field} hint={t("onboarding.keyPasswordAgain")} /> : null}
            <ErrorText>{field.error}</ErrorText>
          </>
        )}
        <Disclosure title={t("onboarding.keyAboutTitle")}>
          <div className="grid gap-3 text-foreground-2">
            <ul className="grid list-disc gap-1 pl-5">
              <li>{t("onboarding.keyCan1")}</li>
              <li>{t("onboarding.keyCan2")}</li>
              <li>{t("onboarding.keyCan3")}</li>
            </ul>
            <p>
              <strong className="font-medium text-foreground">{t("onboarding.keyRememberOn")}</strong>
              {t("onboarding.keyRememberOnBody")}
            </p>
            <p>
              <strong className="font-medium text-foreground">{t("onboarding.keyRememberOff")}</strong>
              {t("onboarding.keyRememberOffBody")}
            </p>
            <p>{t("onboarding.keyPermsIntro")}</p>
            <ul className="grid list-disc gap-1 pl-5">
              <li>{t("onboarding.keyPerm1")}</li>
              <li>{t("onboarding.keyPerm2")}</li>
              <li>{t("onboarding.keyPerm3")}</li>
              <li>{t("onboarding.keyPerm4")}</li>
            </ul>
          </div>
        </Disclosure>
        <StepActions>
          {connected ? null : (
            <Button type="button" variant="ghost" onClick={onNext}>
              {t("onboarding.keySkip")}
            </Button>
          )}
          <Button type="submit" disabled={field.pending || (!connected && !field.token.trim())}>
            {connected ? t("onboarding.next") : t("onboarding.keySubmit")}
          </Button>
        </StepActions>
      </form>
    </StepCard>
  );
}

/**
 * 第 3 步：选域名和用途。有检查通过的密钥就列出它看得到的域名、下一步自动配置；
 * 没有密钥（上一步跳过了），或者要加的域名不在列表里，就手动添加。
 */
function DomainsStep({
  onBack,
  onConfigure,
  onNext,
}: {
  onBack: () => void;
  onConfigure: (jobs: ZoneJob[]) => void;
  onNext: () => void;
}) {
  const { t } = useTranslation();
  const key = useCfKey();
  const domains = useDomains();
  const unlocked = key.data?.unlocked ?? false;
  const [manualChoice, setManual] = useState(false);
  const manual = manualChoice || (key.data !== undefined && !unlocked);
  const picker = useZonePicker(unlocked && !manual);
  const added = domains.data ?? [];

  return (
    <StepCard
      title={t("onboarding.domainsTitle")}
      intro={manual ? t("onboarding.domainsManualIntro") : t("onboarding.domainsIntro")}
    >
      {manual ? (
        <>
          {added.length > 0 ? (
            <ul className="divide-y rounded-md border bg-card text-sm">
              {added.map((domain) => (
                <li key={domain.id} className="flex items-center gap-2 px-3 py-2">
                  <Check className="size-4 shrink-0" aria-hidden="true" />
                  <span className="meta-text min-w-0 truncate">{domain.name}</span>
                  <span className="ml-auto shrink-0 text-muted-foreground text-xs">{t("zones.added")}</span>
                </li>
              ))}
            </ul>
          ) : null}
          <ManualDomainForm />
          <ManualRoutingSteps open />
          {unlocked ? (
            <button
              type="button"
              onClick={() => setManual(false)}
              className={cn(linkClass, "justify-self-start text-sm")}
            >
              {t("zones.backToAuto")}
            </button>
          ) : null}
        </>
      ) : (
        <>
          <ZoneTable picker={picker} />
          <PurposeExplain />
          <p className="text-muted-foreground text-xs">{t("zones.existingMailWarning")}</p>
          <button type="button" onClick={() => setManual(true)} className={cn(linkClass, "justify-self-start text-sm")}>
            {t("onboarding.domainsToManual")}
          </button>
        </>
      )}
      <StepActions onBack={onBack}>
        {added.length === 0 ? (
          <Button type="button" variant="ghost" onClick={onNext}>
            {t("onboarding.domainsLater")}
          </Button>
        ) : null}
        {!manual && picker.jobs.length > 0 ? (
          <Button type="button" onClick={() => onConfigure(picker.jobs)}>
            {t("zones.configure")}
          </Button>
        ) : (
          <Button type="button" disabled={added.length === 0} onClick={onNext}>
            {t("onboarding.next")}
          </Button>
        )}
      </StepActions>
    </StepCard>
  );
}

/** 第 5 步：给匿名页设一个访问口令。跳过的话匿名页只有登录后的管理员能用 */
function PassphraseStep({ onBack, onNext }: { onBack: () => void; onNext: () => void }) {
  const { t } = useTranslation();
  const settings = useServerSettings();
  const update = useUpdateSettings();
  const [typed, setTyped] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const saved = settings.data?.anon.passphrase ?? "";
  const passphrase = typed ?? saved;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const value = passphrase.trim();
    if (value === saved) return onNext();
    setError(null);
    update.mutate(
      { anon: { passphrase: value } },
      { onSuccess: onNext, onError: (cause) => setError(t(fallbackErrorKey(cause))) },
    );
  };

  return (
    <StepCard title={t("onboarding.passphraseTitle")} intro={t("onboarding.passphraseIntro")}>
      <form onSubmit={submit} className="grid gap-5">
        <Field label={t("settings.passphrase")} hint={t("onboarding.passphraseHint")} className="sm:max-w-sm">
          {(id) => (
            <Input
              id={id}
              value={passphrase}
              onChange={(event) => setTyped(event.target.value)}
              maxLength={PASSPHRASE_MAX}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              autoFocus
              className="bg-card"
            />
          )}
        </Field>
        <ErrorText>{error}</ErrorText>
        <StepActions onBack={onBack}>
          {saved === "" ? (
            <Button type="button" variant="ghost" onClick={onNext}>
              {t("onboarding.passphraseSkip")}
            </Button>
          ) : null}
          <Button type="submit" disabled={update.isPending || passphrase.trim() === ""}>
            {t("onboarding.next")}
          </Button>
        </StepActions>
      </form>
    </StepCard>
  );
}

/** 第 6 步：让用户往专用的测试地址发一封信，页面每隔几秒看一眼到了没有 */
function TestMailStep({
  onBack,
  onRecheck,
  onNext,
}: {
  onBack: () => void;
  onRecheck: () => void;
  onNext: () => void;
}) {
  const { t } = useTranslation();
  const domains = useDomains();
  const key = useCfKey();
  const setup = useSetupState(true);
  const [picked, setPicked] = useState<string | null>(null);
  const names = (domains.data ?? []).map((domain) => domain.name);
  const domain = picked && names.includes(picked) ? picked : names[0];
  const got = setup.data?.testMail ?? null;

  if (domains.data && !domain) {
    return (
      <StepCard title={t("onboarding.testTitle")} intro={t("onboarding.testNoDomain")}>
        <StepActions onBack={onBack}>
          <Button type="button" onClick={onNext}>
            {t("onboarding.next")}
          </Button>
        </StepActions>
      </StepCard>
    );
  }

  const address = `${SETUP_CHECK_LOCAL}@${domain ?? ""}`;
  return (
    <StepCard title={t("onboarding.testTitle")} intro={t("onboarding.testIntro")}>
      {names.length > 1 ? (
        <Field label={t("onboarding.testDomain")} className="sm:max-w-sm">
          {(id) => (
            <Select value={domain} onValueChange={setPicked}>
              <SelectTrigger id={id}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {names.map((name) => (
                  <SelectItem key={name} value={name}>
                    {name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </Field>
      ) : null}
      {domain ? (
        <div className="flex flex-wrap items-center gap-2">
          <code className="meta-text min-w-0 break-all rounded-md border bg-card px-3 py-2 text-sm">{address}</code>
          <CopyButton text={address} />
        </div>
      ) : null}
      {got ? (
        <p role="status" className="flex items-start gap-2 rounded-md border bg-card p-3 text-sm">
          <Check className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>
            <strong className="font-medium">{t("onboarding.testGot")}</strong> {t("onboarding.testGotFrom", got)}
            {t("common.gap")}
            {key.data?.saved
              ? t("onboarding.testKeySaved")
              : key.data?.unlocked
                ? t("onboarding.testKeyDropped")
                : null}
          </span>
        </p>
      ) : (
        <>
          <p role="status" className="text-foreground-2 text-sm">
            {t("onboarding.testWaiting")}
          </p>
          <Disclosure title={t("onboarding.testHelpTitle")}>
            <ol className="grid list-decimal gap-1.5 pl-5 text-foreground-2">
              <li>{t("onboarding.testHelp1")}</li>
              <li>{t("onboarding.testHelp2")}</li>
              <li>
                <button type="button" onClick={onRecheck} className={linkClass}>
                  {t("onboarding.testHelp3")}
                </button>
              </li>
            </ol>
            <button
              type="button"
              onClick={onNext}
              className={cn(linkClass, "justify-self-start text-muted-foreground")}
            >
              {t("onboarding.testSkip")}
            </button>
          </Disclosure>
        </>
      )}
      <StepActions onBack={onBack}>
        <Button type="button" disabled={!got} onClick={onNext}>
          {t("onboarding.next")}
        </Button>
      </StepActions>
    </StepCard>
  );
}

/** 第 7 步：附件存储。已经接上就说一声；没接上就说明开不开的区别和怎么开启（以后在设置里也能看到） */
function StorageStep({ onBack, onNext }: { onBack: () => void; onNext: () => void }) {
  const { t } = useTranslation();
  // 账号里开通了 R2 的话，部署时就已经接上了，这一步只用告诉人一声
  const ready = useStorage().data?.files.enabled ?? false;
  return (
    <StepCard title={t("onboarding.storageTitle")} intro={t("onboarding.storageIntro")}>
      {ready ? (
        <p className="rounded-md border bg-card px-3 py-2.5 text-sm">{t("onboarding.storageReady")}</p>
      ) : (
        <>
          <dl className="divide-y rounded-md border bg-card text-sm">
            <div className="grid gap-1 px-3 py-2.5 sm:grid-cols-[5rem_1fr] sm:gap-3">
              <dt className="font-medium">{t("onboarding.storageOff")}</dt>
              <dd className="text-foreground-2">{t("onboarding.storageOffBody")}</dd>
            </div>
            <div className="grid gap-1 px-3 py-2.5 sm:grid-cols-[5rem_1fr] sm:gap-3">
              <dt className="font-medium">{t("onboarding.storageOn")}</dt>
              <dd className="text-foreground-2">{t("onboarding.storageOnBody")}</dd>
            </div>
          </dl>
          <p className="text-foreground-2 text-sm">{t("onboarding.storageLater")}</p>
          <StorageGuide />
        </>
      )}
      <StepActions onBack={onBack}>
        <Button type="button" onClick={onNext}>
          {t("onboarding.next")}
        </Button>
      </StepActions>
    </StepCard>
  );
}

/** 第 8 步：以后新版本怎么更新（两种办法，可以现在不设）。点完成就进后台 */
function UpgradeStep({ onBack }: { onBack: () => void }) {
  const { t } = useTranslation();
  const finish = useFinishSetup();
  const [error, setError] = useState<string | null>(null);
  return (
    <StepCard title={t("onboarding.upgradeTitle")} intro={t("onboarding.upgradeIntro")}>
      <UpgradeMethods />
      <p className="text-foreground-2 text-sm">{t("onboarding.upgradeLater")}</p>
      <ErrorText>{error}</ErrorText>
      <StepActions onBack={onBack}>
        <Button
          type="button"
          disabled={finish.isPending}
          onClick={() => {
            setError(null);
            finish.mutate(undefined, { onError: (cause) => setError(t(fallbackErrorKey(cause))) });
          }}
        >
          {t("onboarding.finish")}
        </Button>
      </StepActions>
    </StepCard>
  );
}
