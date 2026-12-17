import type { InferResponseType } from "hono/client";
import { Ellipsis, Plus, RefreshCw, Trash2, X } from "lucide-react";
import { type FormEvent, useState } from "react";
import { useTranslation } from "react-i18next";

import { ConfirmDialog } from "@/components/confirm-dialog";
import { CopyButton, CopyIcon } from "@/components/copy";
import { ErrorText, Field, linkClass } from "@/components/form";
import { Loading } from "@/components/page-pending";
import { EmptyRow, NumberSetting, SettingsBlock, settingsTable } from "@/components/settings-parts";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { pickedAnonDomain } from "@/lib/anon";
import { type api, errorCode, fallbackErrorKey } from "@/lib/api";
import { passwordErrorText } from "@/lib/errors";
import { formatListTime } from "@/lib/format";
import { useDebounced } from "@/lib/hooks";
import {
  type ApiKey,
  useApiKeyAddressOptions,
  useApiKeys,
  useCreateApiKey,
  useDeleteApiKey,
  useDomains,
  useRegenerateApiKey,
  useServerSettings,
  useUpdateSettings,
} from "@/lib/queries";
import { cn } from "@/lib/utils";
import {
  API_KEY_ADDRESSES_MAX,
  API_KEY_NAME_MAX,
  API_KEY_PERMISSIONS,
  API_KEY_SCOPES,
  API_NEW_ADDRESSES_PER_HOUR,
  API_PER_MINUTE,
  type ApiKeyPermission,
  type ApiKeyScope,
} from "../../shared/rules";

/** 刚拿到的完整密钥：只在这个弹窗里出现一次 */
type Shown = { key: string; item: ApiKey; regenerated: boolean; open: boolean };

/** 设置里的「开放 API」页：密钥列表、怎么用、限制 */
export function OpenApiSettings() {
  return (
    <>
      <ApiKeyList />
      <HowToUse />
      <ApiLimits />
    </>
  );
}

function ApiKeyList() {
  const { t, i18n } = useTranslation();
  const list = useApiKeys();
  const remove = useDeleteApiKey();
  const [creating, setCreating] = useState(false);
  // 关窗时只把 open 改成 false：关窗动画里标题上的名字还要在
  const [regenerating, setRegenerating] = useState<{ item: ApiKey; open: boolean } | null>(null);
  const [removing, setRemoving] = useState<{ item: ApiKey; open: boolean } | null>(null);
  const [shown, setShown] = useState<Shown | null>(null);
  const [listError, setListError] = useState<string | null>(null);

  const scopeText = (item: ApiKey) =>
    item.scope === "selected"
      ? t("apiKeys.selectedCount", { count: item.addressCount })
      : t(`apiKeys.scopes.${item.scope}`);

  const confirmRemove = () => {
    if (!removing) return;
    setRemoving({ ...removing, open: false });
    setListError(null);
    remove.mutate(removing.item.id, { onError: (cause) => setListError(t(fallbackErrorKey(cause))) });
  };

  return (
    <SettingsBlock
      title={t("apiKeys.title")}
      hint={t("apiKeys.hint")}
      action={
        <Button type="button" size="sm" variant="outline" onClick={() => setCreating(true)}>
          <Plus />
          {t("apiKeys.create")}
        </Button>
      }
    >
      <div className="grid gap-3">
        {list.isPending ? (
          <Loading />
        ) : list.isError ? (
          <ErrorText>{t(fallbackErrorKey(list.error))}</ErrorText>
        ) : (
          <div className={settingsTable.wrap}>
            <table className={settingsTable.table}>
              <thead className={settingsTable.head}>
                <tr className={settingsTable.headRow}>
                  <th scope="col" className={settingsTable.th}>
                    {t("apiKeys.colName")}
                  </th>
                  <th scope="col" className={settingsTable.th}>
                    {t("apiKeys.colKey")}
                  </th>
                  <th scope="col" className={settingsTable.th}>
                    {t("apiKeys.colPermission")}
                  </th>
                  <th scope="col" className={settingsTable.th}>
                    {t("apiKeys.colScope")}
                  </th>
                  <th scope="col" className={settingsTable.th}>
                    {t("apiKeys.colLastUsed")}
                  </th>
                  <th scope="col" className={settingsTable.th}>
                    <span className="sr-only">{t("apiKeys.colActions")}</span>
                  </th>
                </tr>
              </thead>
              <tbody className={settingsTable.body}>
                {list.data.length === 0 ? <EmptyRow columns={6}>{t("apiKeys.empty")}</EmptyRow> : null}
                {list.data.map((item) => (
                  <tr key={item.id} className={settingsTable.row}>
                    <td
                      title={item.name}
                      className={cn(settingsTable.td, "@max-lg:basis-full truncate font-medium @lg:max-w-40")}
                    >
                      {item.name}
                    </td>
                    <td className={cn(settingsTable.td, "meta-text whitespace-nowrap text-foreground-2")}>
                      {item.prefix}…
                    </td>
                    <td className={cn(settingsTable.td, "whitespace-nowrap")}>
                      <span className="text-foreground-2">{t(`apiKeys.permissions.${item.permission}`)}</span>
                    </td>
                    <td className={cn(settingsTable.td, "text-foreground-2")}>{scopeText(item)}</td>
                    <td className={cn(settingsTable.td, "whitespace-nowrap text-muted-foreground")}>
                      <span className={cn(settingsTable.narrowOnly, "mr-1.5 text-xs")}>{t("apiKeys.colLastUsed")}</span>
                      {item.lastUsedAt
                        ? formatListTime(item.lastUsedAt, i18n.language, t("time.yesterday"))
                        : t("apiKeys.neverUsed")}
                    </td>
                    <td className={cn(settingsTable.td, "@max-lg:ml-auto text-right")}>
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            aria-label={t("apiKeys.more", { name: item.name })}
                            title={t("apiKeys.more", { name: item.name })}
                            className="size-8 text-muted-foreground"
                          >
                            <Ellipsis />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem onSelect={() => setRegenerating({ item, open: true })}>
                            <RefreshCw />
                            {t("apiKeys.regenerate")}
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => setRemoving({ item, open: true })}>
                            <Trash2 />
                            {t("apiKeys.delete")}
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <ErrorText>{listError}</ErrorText>
      </div>

      <Dialog open={creating} onOpenChange={setCreating}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{t("apiKeys.create")}</DialogTitle>
          </DialogHeader>
          {/* 表单放在里面一层：每次打开都是一张新的空表 */}
          <CreateKeyForm
            onCancel={() => setCreating(false)}
            onCreated={(key, item) => {
              setCreating(false);
              setShown({ key, item, regenerated: false, open: true });
            }}
          />
        </DialogContent>
      </Dialog>

      <Dialog
        open={regenerating?.open ?? false}
        onOpenChange={(open) => setRegenerating((current) => (current ? { ...current, open } : null))}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("apiKeys.regenerateTitle", { name: regenerating?.item.name ?? "" })}</DialogTitle>
            <DialogDescription>{t("apiKeys.regenerateBody")}</DialogDescription>
          </DialogHeader>
          {regenerating ? (
            <RegenerateForm
              id={regenerating.item.id}
              onCancel={() => setRegenerating({ ...regenerating, open: false })}
              onDone={(key, item) => {
                setRegenerating({ ...regenerating, open: false });
                setShown({ key, item, regenerated: true, open: true });
              }}
            />
          ) : null}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={removing?.open ?? false}
        onOpenChange={(open) => setRemoving((current) => (current ? { ...current, open } : null))}
        title={t("apiKeys.deleteTitle", { name: removing?.item.name ?? "" })}
        body={t("apiKeys.deleteBody")}
        confirmLabel={t("apiKeys.delete")}
        pending={remove.isPending}
        onConfirm={confirmRemove}
      />

      <Dialog
        open={shown?.open ?? false}
        onOpenChange={(open) => setShown((current) => (current ? { ...current, open } : null))}
      >
        {/* 点到窗外不关：一关完整密钥就再也看不到了，只能点"完成"或右上角关掉 */}
        <DialogContent className="max-w-lg" onInteractOutside={(event) => event.preventDefault()}>
          <DialogHeader>
            <DialogTitle>{shown?.regenerated ? t("apiKeys.regenerated") : t("apiKeys.created")}</DialogTitle>
            <DialogDescription>{t("apiKeys.onceOnly")}</DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-2 rounded-md border bg-muted/50 py-1.5 pr-1.5 pl-3">
            <code className="meta-text min-w-0 flex-1 break-all text-sm">{shown?.key}</code>
            <CopyButton text={shown?.key ?? ""} variant="outline" className="shrink-0" />
          </div>
          {shown ? (
            <p className="text-muted-foreground text-xs">
              {shown.item.name} · {t(`apiKeys.permissions.${shown.item.permission}`)} · {scopeText(shown.item)}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" onClick={() => setShown((current) => (current ? { ...current, open: false } : null))}>
              {t("apiKeys.done")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsBlock>
  );
}

/** 一组单选（权限、范围）：只写选项的名字 */
function RadioList<T extends string>({
  name,
  legend,
  options,
  value,
  label,
  onChange,
}: {
  name: string;
  legend: string;
  options: readonly T[];
  value: T;
  label: (option: T) => string;
  onChange: (option: T) => void;
}) {
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1.5 font-medium text-sm">{legend}</legend>
      {options.map((option) => (
        <label key={option} className="flex w-fit cursor-pointer items-center gap-2.5 text-sm">
          <input
            type="radio"
            name={name}
            value={option}
            checked={value === option}
            onChange={() => onChange(option)}
            className="size-3.5 shrink-0 cursor-pointer accent-primary"
          />
          {label(option)}
        </label>
      ))}
    </fieldset>
  );
}

/** 密码出错时的说法，和两步验证那里一样；密码错了、被锁了就把密码框清空 */
function usePasswordFailure(setPassword: (value: string) => void, setError: (value: string) => void) {
  const { t } = useTranslation();
  return (cause: unknown) => {
    if (["wrong_password", "locked"].includes(errorCode(cause))) setPassword("");
    setError(passwordErrorText(t, cause) ?? t(fallbackErrorKey(cause)));
  };
}

function PasswordField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation();
  return (
    <Field label={t("auth.password")} hint={t("apiKeys.passwordHint")}>
      {(id) => (
        <Input
          id={id}
          type="password"
          autoComplete="current-password"
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </Field>
  );
}

function CreateKeyForm({
  onCancel,
  onCreated,
}: {
  onCancel: () => void;
  onCreated: (key: string, item: ApiKey) => void;
}) {
  const { t } = useTranslation();
  const create = useCreateApiKey();
  const [name, setName] = useState("");
  const [permission, setPermission] = useState<ApiKeyPermission>("read");
  const [scope, setScope] = useState<ApiKeyScope>("all");
  const [picked, setPicked] = useState<{ id: number; address: string }[]>([]);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const fail = usePasswordFailure(setPassword, setError);
  // "只限它自己新建的"只有能新建地址的密钥才有
  const scopes = API_KEY_SCOPES.filter((option) => option !== "own" || permission === "write");

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!name.trim()) return setError(t("apiKeys.nameRequired"));
    if (scope === "selected" && picked.length === 0) return setError(t("apiKeys.pickRequired"));
    create.mutate(
      {
        name: name.trim(),
        permission,
        scope,
        addressIds: scope === "selected" ? picked.map((option) => option.id) : [],
        password,
      },
      { onSuccess: ({ key, item }) => onCreated(key, item), onError: fail },
    );
  };

  return (
    <form onSubmit={submit} noValidate className="grid gap-5">
      <Field label={t("apiKeys.name")}>
        {(id) => (
          <Input
            id={id}
            value={name}
            maxLength={API_KEY_NAME_MAX}
            placeholder={t("apiKeys.namePlaceholder")}
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>
      <RadioList
        name="permission"
        legend={t("apiKeys.permission")}
        options={API_KEY_PERMISSIONS}
        value={permission}
        label={(option) => t(`apiKeys.permissions.${option}`)}
        onChange={(next) => {
          setPermission(next);
          if (next === "read" && scope === "own") setScope("all");
        }}
      />
      <div className="grid gap-3">
        <RadioList
          name="scope"
          legend={t("apiKeys.scope")}
          options={scopes}
          value={scope}
          label={(option) => t(`apiKeys.scopes.${option}`)}
          onChange={setScope}
        />
        {scope === "selected" ? <AddressPicker picked={picked} onChange={setPicked} /> : null}
      </div>
      <PasswordField value={password} onChange={setPassword} />
      <ErrorText>{error}</ErrorText>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" disabled={create.isPending || !password}>
          {t("apiKeys.create")}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** "只限选定的地址"：打字搜地址或备注，点一下加进来；选中的显示成能删的小标签 */
function AddressPicker({
  picked,
  onChange,
}: {
  picked: { id: number; address: string }[];
  onChange: (next: { id: number; address: string }[]) => void;
}) {
  const { t } = useTranslation();
  const [q, setQ] = useState("");
  const search = useDebounced(q.trim(), 250);
  const options = useApiKeyAddressOptions(search, true);
  const full = picked.length >= API_KEY_ADDRESSES_MAX;
  const chosen = new Set(picked.map((option) => option.id));
  const rows = (options.data ?? []).filter((option) => !chosen.has(option.id));

  return (
    <div className="grid gap-2 border-l pl-4">
      {picked.length ? (
        <ul className="flex flex-wrap gap-1.5">
          {picked.map((option) => (
            <li
              key={option.id}
              className="meta-text flex items-center gap-0.5 rounded-md border bg-card py-0.5 pr-0.5 pl-2 text-xs"
            >
              {option.address}
              <button
                type="button"
                aria-label={t("apiKeys.remove", { address: option.address })}
                onClick={() => onChange(picked.filter((item) => item.id !== option.id))}
                className="grid size-5 place-items-center rounded-sm text-muted-foreground outline-none hover:bg-foreground/8 hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50"
              >
                <X className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <Input
        type="search"
        value={q}
        placeholder={t("apiKeys.search")}
        aria-label={t("apiKeys.searchLabel")}
        autoComplete="off"
        disabled={full}
        onChange={(event) => setQ(event.target.value)}
        className="h-8 md:text-[13px]"
      />
      <div className="max-h-44 overflow-y-auto rounded-md border bg-card">
        {rows.length === 0 ? (
          <p className="px-3 py-2 text-muted-foreground text-xs">
            {options.isPending ? t("common.loading") : t("apiKeys.noMatch")}
          </p>
        ) : (
          <ul className="divide-y">
            {rows.map((option) => (
              <li key={option.id}>
                <button
                  type="button"
                  disabled={full}
                  aria-label={t("apiKeys.add", { address: option.address })}
                  onClick={() => {
                    onChange([...picked, { id: option.id, address: option.address }]);
                    // 加完清空搜索，下面重新列出别的地址，接着挑
                    setQ("");
                  }}
                  className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:bg-accent disabled:pointer-events-none disabled:opacity-50"
                >
                  <span className="meta-text min-w-0 truncate">{option.address}</span>
                  {option.memo ? (
                    <span className="min-w-0 flex-1 truncate text-muted-foreground text-xs">{option.memo}</span>
                  ) : (
                    <span className="flex-1" />
                  )}
                  <span className="shrink-0 text-muted-foreground text-xs">{t(`apiKeys.kinds.${option.kind}`)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="text-muted-foreground text-xs">
        {t("apiKeys.picked", { count: picked.length, max: API_KEY_ADDRESSES_MAX })}
      </p>
    </div>
  );
}

function RegenerateForm({
  id,
  onCancel,
  onDone,
}: {
  id: number;
  onCancel: () => void;
  onDone: (key: string, item: ApiKey) => void;
}) {
  const { t } = useTranslation();
  const regenerate = useRegenerateApiKey();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const fail = usePasswordFailure(setPassword, setError);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    regenerate.mutate({ id, password }, { onSuccess: ({ key, item }) => onDone(key, item), onError: fail });
  };

  return (
    <form onSubmit={submit} className="grid gap-4">
      <PasswordField value={password} onChange={setPassword} />
      <ErrorText>{error}</ErrorText>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" disabled={regenerate.isPending || !password}>
          {t("apiKeys.regenerate")}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** 「怎么用」里能切换的几个接口 */
const ENDPOINTS = ["latest", "messages", "message", "create"] as const;
type Endpoint = (typeof ENDPOINTS)[number];

const SAMPLE_MAIL = {
  from: "no-reply@service.example",
  fromName: "Service",
  subject: "Your login code",
};
const SAMPLE_TIME = "2026-12-15T09:21:07.000Z";

/** 一个接口的请求示例（带本站地址）和返回的样子 */
function apiExample(endpoint: Endpoint, domain: string, anonDomain: string) {
  const curl = `curl -H "Authorization: Bearer smk_…"`;
  const url = (path: string) => `"${location.origin}/api/open${path}"`;
  const json = (value: unknown) => JSON.stringify(value, null, 2);
  // 示例按接口真实的返回类型检查（satisfies），接口改了字段这里编译不过，示例不会悄悄过时
  switch (endpoint) {
    case "latest":
      return {
        request: `${curl} \\\n  ${url(`/latest?address=hello@${domain}&minutes=10`)}`,
        response: json({
          found: true,
          code: "483920",
          link: null,
          from: SAMPLE_MAIL.from,
          subject: SAMPLE_MAIL.subject,
          receivedAt: SAMPLE_TIME,
        } satisfies InferResponseType<typeof api.open.latest.$get, 200>),
      };
    case "messages":
      return {
        request: `${curl} \\\n  ${url(`/messages?address=hello@${domain}`)}`,
        response: json({
          items: [
            {
              id: 128,
              ...SAMPLE_MAIL,
              preview: "Your code is 483920. It expires in 10 minutes.",
              code: "483920",
              link: null,
              attachmentCount: 0,
              receivedAt: SAMPLE_TIME,
            },
          ],
          nextBefore: null,
        } satisfies InferResponseType<typeof api.open.messages.$get, 200>),
      };
    case "message":
      return {
        request: `${curl} \\\n  ${url("/messages/128")}`,
        response: json({
          id: 128,
          to: `hello@${domain}`,
          ...SAMPLE_MAIL,
          receivedAt: SAMPLE_TIME,
          text: "Your code is 483920. It expires in 10 minutes.",
          truncated: false,
          code: "483920",
          link: null,
          attachments: [],
        } satisfies InferResponseType<(typeof api.open.messages)[":id"]["$get"], 200>),
      };
    case "create":
      return {
        request: `${curl} \\\n  -d '{"memo": "signup test"}' \\\n  ${url("/addresses")}`,
        response: json({
          id: 57,
          address: `sunny-maple@${anonDomain}`,
          memo: "signup test",
          createdAt: SAMPLE_TIME,
        } satisfies InferResponseType<typeof api.open.addresses.$post, 201>),
      };
  }
}

/** 「怎么用」：选一个接口，看能直接复制的请求示例和返回的样子 */
function HowToUse() {
  const { t, i18n } = useTranslation();
  const [endpoint, setEndpoint] = useState<Endpoint>("latest");
  const domainsQuery = useDomains();
  const settings = useServerSettings();
  const domains = domainsQuery.data ?? [];
  const domain = domains[0]?.name ?? "example.com";
  const anonIds = settings.data?.anon.domainIds ?? [];
  const anonDomain = pickedAnonDomain(
    domains.filter((item) => anonIds.includes(item.id)),
    null,
    settings.data?.anon.defaultDomainId ?? null,
  )?.name;
  const { request, response } = apiExample(endpoint, domain, anonDomain ?? domain);
  const docs = `https://github.com/${__UPSTREAM_REPO__}/blob/main/docs/guide/${i18n.language === "en" ? "api.en.md" : "api.md"}`;
  const block = "meta-text overflow-x-auto whitespace-pre rounded-md border bg-muted/50 px-3 py-2 text-[13px]";

  return (
    <SettingsBlock title={t("apiKeys.howTitle")} hint={t("apiKeys.howHint")}>
      {/* grid-cols-1（列宽从 0 起算）：不让一整行不换行的示例把列撑得比屏幕还宽，长的那行在框里横向滚动 */}
      <div className="grid grid-cols-1 gap-4">
        {/* biome-ignore lint/a11y/useSemanticElements: 一排切换示例的按钮，不是表单分组 */}
        <div
          role="group"
          aria-label={t("apiKeys.endpointsLabel")}
          className="flex w-fit flex-wrap gap-0.5 rounded-md bg-muted p-0.5"
        >
          {ENDPOINTS.map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={endpoint === item}
              onClick={() => setEndpoint(item)}
              className="h-7 rounded-sm px-2 text-[13px] text-foreground-2 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-xs"
            >
              {t(`apiKeys.endpoints.${item}`)}
            </button>
          ))}
        </div>
        {/* 放在示例前面，照抄下面的示例会失败，要先看到；域名列表拿到了才下结论（加载中、加载失败时 domains 也是空的） */}
        {endpoint === "create" && domainsQuery.isSuccess && !anonDomain && (
          <p className="text-muted-foreground text-xs">{t("apiKeys.noAnonDomain")}</p>
        )}
        <div className="grid grid-cols-1 gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <p className="font-medium text-sm">{t("apiKeys.requestLabel")}</p>
            <CopyIcon text={request} label={t("apiKeys.copyRequest")} />
          </div>
          <pre className={block}>{request}</pre>
        </div>
        <div className="grid grid-cols-1 gap-1.5">
          <p className="font-medium text-sm">{t("apiKeys.responseLabel")}</p>
          <pre className={block}>{response}</pre>
        </div>
        <p className="text-muted-foreground text-xs">{t(`apiKeys.notes.${endpoint}`)}</p>
        <p className="text-muted-foreground text-xs">{t("apiKeys.accessNote")}</p>
        <a href={docs} target="_blank" rel="noreferrer" className={cn(linkClass, "w-fit text-xs")}>
          {t("apiKeys.docsLink")}
        </a>
      </div>
    </SettingsBlock>
  );
}

function ApiLimits() {
  const { t } = useTranslation();
  const settings = useServerSettings();
  const update = useUpdateSettings();
  return (
    <SettingsBlock title={t("apiKeys.limitsTitle")}>
      <div className="grid gap-5">
        <NumberSetting
          label={t("apiKeys.perMinute")}
          hint={t("apiKeys.perMinuteHint")}
          unit={t("apiKeys.perMinuteUnit")}
          value={settings.data?.api.perMinute}
          range={API_PER_MINUTE}
          onSave={(perMinute) => update.mutateAsync({ api: { perMinute } })}
        />
        <NumberSetting
          label={t("apiKeys.newAddressesPerHour")}
          hint={t("apiKeys.newAddressesPerHourHint")}
          unit={t("apiKeys.newAddressesUnit")}
          value={settings.data?.api.newAddressesPerHour}
          range={API_NEW_ADDRESSES_PER_HOUR}
          onSave={(newAddressesPerHour) => update.mutateAsync({ api: { newAddressesPerHour } })}
        />
      </div>
    </SettingsBlock>
  );
}
