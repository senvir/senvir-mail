import {
  type InfiniteData,
  keepPreviousData,
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import { anonKeys } from "@/lib/anon";
import { api, call, errorCode } from "@/lib/api";
import { usePollInterval } from "@/lib/realtime";
import { ADDRESS_BATCH_MAX, type CleanupSwitches } from "../../shared/rules";

/** 邮件列表看的是哪一处：全部长期邮箱、所有匿名信、回收站，或者某一个地址 */
export type MailScope = { kind: "all" } | { kind: "anon" } | { kind: "trash" } | { kind: "mailbox"; id: number };
export type MailFilter = "all" | "unread" | "starred";
export type MailAction = "read" | "unread" | "star" | "unstar" | "trash" | "restore" | "delete";

export const scopeKey = (scope: MailScope) => (scope.kind === "mailbox" ? String(scope.id) : scope.kind);

/** 这个操作会不会让邮件离开它现在所在的列表（进回收站、恢复、彻底删除） */
export const movesMail = (action: MailAction) => action === "trash" || action === "restore" || action === "delete";

export const keys = {
  auth: ["auth"] as const,
  health: ["health"] as const,
  domains: ["domains"] as const,
  mailboxes: ["mailboxes"] as const,
  /** 邮箱管理里每个邮箱有几封信。挂在 mailboxes 下面，邮箱列表重拉时它也跟着重拉 */
  mailboxTotals: ["mailboxes", "totals"] as const,
  /** 侧栏上"未认领""匿名池"旁边的数字 */
  counts: ["counts"] as const,
  settings: ["settings"] as const,
  /** 存储页：用量、附件存储接没接上、占用最多的邮箱 */
  storage: ["storage"] as const,
  lists: ["messages", "list"] as const,
  list: (scope: MailScope, filter: MailFilter, q: string) => ["messages", "list", scopeKey(scope), filter, q] as const,
  detail: (id: number) => ["messages", "detail", id] as const,
  pool: ["pool"] as const,
  poolList: (q: string) => ["pool", "list", q] as const,
  poolAddress: (id: number) => ["pool", "address", id] as const,
  unclaimed: ["unclaimed"] as const,
  unclaimedList: (q: string) => ["unclaimed", "list", q] as const,
  unclaimedAddress: (id: number) => ["unclaimed", "address", id] as const,
  /** 首次引导走到第几步、测试邮件到了没有 */
  setup: ["setup"] as const,
  cloudflare: ["cloudflare"] as const,
  cfKey: ["cloudflare", "key"] as const,
  cfZones: ["cloudflare", "zones"] as const,
  forwardTargets: ["forward-targets"] as const,
  /** 有没有新版本、部署钩子存没存、一键更新进行到哪了 */
  update: ["update"] as const,
  apiKeys: ["api-keys"] as const,
  apiKeyOptions: (q: string) => ["api-keys", "address-options", q] as const,
};

const fetchAuth = () => call(api.auth.state.$get());
const fetchHealth = () => call(api.health.$get());
const fetchDomains = async () => (await call(api.domains.$get())).domains;
const fetchMailboxes = async () => (await call(api.mailboxes.$get())).mailboxes;
const fetchMailboxTotals = async () =>
  new Map((await call(api.mailboxes.totals.$get())).totals.map((row) => [row.id, row.messages]));
const fetchCounts = () => call(api.mailboxes.counts.$get());
const fetchSettings = () => call(api.settings.$get());
const fetchStorage = () => call(api.storage.$get());
const fetchPool = (q: string, before: number | null) =>
  call(api.pool.$get({ query: { ...(q ? { q } : {}), ...(before ? { before: String(before) } : {}) } }));
const fetchPoolAddress = async (id: number) =>
  (await call(api.pool[":id"].$get({ param: { id: String(id) } }))).address;
const fetchUnclaimed = (q: string) => call(api.unclaimed.$get({ query: q ? { q } : {} }));
const fetchUnclaimedAddress = async (id: number) =>
  (await call(api.unclaimed[":id"].$get({ param: { id: String(id) } }))).address;
const fetchList = (scope: MailScope, filter: MailFilter, q: string, before: string | null) =>
  call(
    api.messages.$get({
      query: { scope: scopeKey(scope), filter, ...(q ? { q } : {}), ...(before ? { before } : {}) },
    }),
  );
const fetchDetail = async (id: number) => (await call(api.messages[":id"].$get({ param: { id: String(id) } }))).message;
const fetchSetup = () => call(api.setup.$get());
const fetchCfKey = () => call(api.cloudflare.key.$get());
const fetchCfZones = async () => (await call(api.cloudflare.zones.$get())).zones;
const fetchForwardTargets = async () => (await call(api["forward-targets"].$get())).targets;
const fetchUpdate = () => call(api.update.$get());
const fetchApiKeys = async () => (await call(api["api-keys"].$get())).items;
const fetchApiKeyOptions = async (q: string) =>
  (await call(api["api-keys"]["address-options"].$get({ query: q ? { q } : {} }))).items;

export type AuthState = Awaited<ReturnType<typeof fetchAuth>>;
export type CfKeyState = Awaited<ReturnType<typeof fetchCfKey>>;
export type CfZone = Awaited<ReturnType<typeof fetchCfZones>>[number];
export type ForwardTarget = Awaited<ReturnType<typeof fetchForwardTargets>>[number];
export type Domain = Awaited<ReturnType<typeof fetchDomains>>[number];
export type DomainPurpose = Domain["purpose"];
export type Mailbox = Awaited<ReturnType<typeof fetchMailboxes>>[number];
export type UnknownPolicy = Domain["unknownPolicy"];
export type ServerSettings = Awaited<ReturnType<typeof fetchSettings>>;
export type AnonSettings = ServerSettings["anon"];
export type StorageInfo = Awaited<ReturnType<typeof fetchStorage>>;
export type MailPage = Awaited<ReturnType<typeof fetchList>>;
export type MailItem = MailPage["items"][number];
export type MailDetail = Awaited<ReturnType<typeof fetchDetail>>;
export type PoolPage = Awaited<ReturnType<typeof fetchPool>>;
export type PoolItem = PoolPage["items"][number];
export type UnclaimedGroup = Awaited<ReturnType<typeof fetchUnclaimed>>["groups"][number];
export type UpdateInfo = Awaited<ReturnType<typeof fetchUpdate>>;
export type ApiKey = Awaited<ReturnType<typeof fetchApiKeys>>[number];
export type ApiKeyAddressOption = Awaited<ReturnType<typeof fetchApiKeyOptions>>[number];

export function useAuthState() {
  return useQuery({ queryKey: keys.auth, queryFn: fetchAuth, staleTime: 60_000 });
}

/** 服务状态（设置页最下面那一行）：程序在不在、数据库升到了哪一版 */
export function useHealth() {
  return useQuery({ queryKey: keys.health, queryFn: fetchHealth });
}

export function useDomains() {
  return useQuery({ queryKey: keys.domains, queryFn: fetchDomains });
}

/*
 * 会因为"来了新邮件"而变的数据（邮箱的未读数、邮件列表、未认领、匿名池）都带一个 refetchInterval：
 * 实时连接通着时不定时刷新，新邮件由推送来触发；连接断了才每 30 秒自己刷新一次。
 */

export function useMailboxes() {
  return useQuery({ queryKey: keys.mailboxes, queryFn: fetchMailboxes, refetchInterval: usePollInterval() });
}

/**
 * 每个长期邮箱有几封信（按邮箱编号查），只有邮箱管理用。要把每封信都数一遍，所以不定时刷新：
 * 键挂在 mailboxes 下面，来了新邮件、实时连接重新连上、邮箱有改动时跟着邮箱列表一起重拉
 */
export function useMailboxTotals() {
  return useQuery({ queryKey: keys.mailboxTotals, queryFn: fetchMailboxTotals });
}

export function useCounts() {
  return useQuery({ queryKey: keys.counts, queryFn: fetchCounts, refetchInterval: usePollInterval() });
}

export function useServerSettings() {
  return useQuery({ queryKey: keys.settings, queryFn: fetchSettings, staleTime: 5 * 60_000 });
}

export function useStorage() {
  // 用量要按邮件总数扫一遍索引，页签切来切去时别每次都重新算
  return useQuery({ queryKey: keys.storage, queryFn: fetchStorage, staleTime: 30_000 });
}

/** 立即跑一轮自动清理（只在开发和验收时有这个入口）。删掉的邮件可能在任何列表里，所以跑完全部重新拉 */
export function useRunCleanup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => (await call(api.storage.cleanup.$post())).removed,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.storage });
      return refreshMailData(qc);
    },
  });
}

export function useMailList(scope: MailScope, filter: MailFilter, q: string) {
  const poll = usePollInterval();
  return useInfiniteQuery({
    queryKey: keys.list(scope, filter, q),
    queryFn: ({ pageParam }) => fetchList(scope, filter, q, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextBefore,
    // 回收站不会自己多出邮件，不用刷
    refetchInterval: scope.kind === "trash" ? false : poll,
  });
}

/** keep：搜索词变了、新结果还没回来时先接着给上一批（地址下拉里边打字边搜用，不闪"加载中"） */
export function usePoolList(q: string, keep = false) {
  return useInfiniteQuery({
    queryKey: keys.poolList(q),
    queryFn: ({ pageParam }) => fetchPool(q, pageParam),
    initialPageParam: null as number | null,
    getNextPageParam: (last) => last.nextBefore,
    refetchInterval: usePollInterval(),
    placeholderData: keep ? keepPreviousData : undefined,
  });
}

// 在地址之间来回切换时，新地址读回来前先留着上一个，整页不会闪成"加载中"
export function usePoolAddress(id: number) {
  return useQuery({
    queryKey: keys.poolAddress(id),
    queryFn: () => fetchPoolAddress(id),
    placeholderData: keepPreviousData,
  });
}

export function useUnclaimedList(q: string, keep = false) {
  return useQuery({
    queryKey: keys.unclaimedList(q),
    queryFn: () => fetchUnclaimed(q),
    refetchInterval: usePollInterval(),
    placeholderData: keep ? keepPreviousData : undefined,
  });
}

export function useUnclaimedAddress(id: number) {
  return useQuery({
    queryKey: keys.unclaimedAddress(id),
    queryFn: () => fetchUnclaimedAddress(id),
    placeholderData: keepPreviousData,
  });
}

/**
 * 把邮箱、邮件列表、匿名池、未认领和各处的数字都重新拉一遍。两种时候用：
 * 来了新邮件（或者实时连接断过又连上）；匿名池、未认领里的地址变了（删除、转正、认领）。
 * 等邮箱列表拉回来才算完：转正、认领之后页面会跳到新邮箱，那时侧栏里得已经有它。
 */
export function refreshMailData(qc: QueryClient) {
  for (const queryKey of [keys.lists, keys.counts, keys.pool, keys.unclaimed]) {
    void qc.invalidateQueries({ queryKey });
  }
  return qc.invalidateQueries({ queryKey: keys.mailboxes });
}

export function useUpdatePoolMemo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, memo }: { id: number; memo: string }) =>
      call(api.pool[":id"].$patch({ param: { id: String(id) }, json: { memo } })),
    onSettled: () => qc.invalidateQueries({ queryKey: keys.pool }),
    // 一次存完再存下一次：连着改两回时，先发的不会后到、把后改的盖掉
    scope: { id: "pool-memo" },
  });
}

/** 匿名地址转成长期邮箱 */
export function usePromoteAddress() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => call(api.pool[":id"].promote.$post({ param: { id: String(id) } })),
    onSuccess: () => refreshMailData(qc),
  });
}

/**
 * 服务端一次最多收 ADDRESS_BATCH_MAX 个地址，选得更多就分几次发。
 * 每一次在服务端都是要么全成、要么全不动；中途哪次失败就停下，前面成了的已经生效，调用方在 onSettled 里重拉列表
 */
async function inBatches(ids: number[], send: (chunk: number[]) => Promise<unknown>) {
  for (let i = 0; i < ids.length; i += ADDRESS_BATCH_MAX) await send(ids.slice(i, i + ADDRESS_BATCH_MAX));
}

/** 删掉一批地址后：列表、数字都重拉，删掉的邮件详情也不留在缓存里 */
function afterAddressDelete(qc: QueryClient) {
  qc.removeQueries({ queryKey: ["messages", "detail"] });
  return refreshMailData(qc);
}

export function useDeletePoolAddresses() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ids: number[]) => inBatches(ids, (chunk) => call(api.pool.delete.$post({ json: { ids: chunk } }))),
    onSettled: () => afterAddressDelete(qc),
  });
}

/** 未认领的地址建成正式邮箱 */
export function useClaimAddress() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, memo }: { id: number; memo: string }) =>
      call(api.unclaimed[":id"].claim.$post({ param: { id: String(id) }, json: { memo } })),
    onSuccess: () => refreshMailData(qc),
  });
}

export function useDeleteUnclaimed() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ids: number[]) =>
      inBatches(ids, (chunk) => call(api.unclaimed.delete.$post({ json: { ids: chunk } }))),
    onSettled: () => afterAddressDelete(qc),
  });
}

export function useMailDetail(id: number | null) {
  return useQuery({
    queryKey: keys.detail(id ?? 0),
    queryFn: () => fetchDetail(id ?? 0),
    enabled: id !== null,
    // 邮件内容收到后不会变；已读、星标这些由下面的操作直接改缓存
    staleTime: 5 * 60_000,
  });
}

const FLAG_PATCH: Partial<Record<MailAction, Partial<Pick<MailItem, "isRead" | "isStarred">>>> = {
  read: { isRead: true },
  unread: { isRead: false },
  star: { isStarred: true },
  unstar: { isStarred: false },
};

/**
 * 对一封或一批邮件做操作（已读、星标、删除、恢复…）。
 * 先直接改页面上的数据，让操作立刻见效，再发请求；失败了重新拉一次，回到真实状态。
 * quiet：自动标已读时用，不重新拉列表（否则在"未读"筛选下，刚点开的邮件会从列表里消失）。
 */
export function useMailAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ ids, action }: { ids: number[]; action: MailAction; quiet?: boolean }) =>
      call(api.messages.batch.$post({ json: { ids, action } })),
    onMutate: async ({ ids, action }) => {
      await qc.cancelQueries({ queryKey: keys.lists });
      const hit = new Set(ids);
      const patch = FLAG_PATCH[action];
      qc.setQueriesData<InfiniteData<MailPage>>({ queryKey: keys.lists }, (data) =>
        data
          ? {
              ...data,
              pages: data.pages.map((page) => ({
                ...page,
                items: patch
                  ? page.items.map((m) => (hit.has(m.id) ? { ...m, ...patch } : m))
                  : page.items.filter((m) => !hit.has(m.id)),
              })),
            }
          : data,
      );
      for (const id of ids) {
        qc.setQueryData<MailDetail>(keys.detail(id), (m) =>
          m ? { ...m, ...patch, ...(patch ? {} : { inTrash: action === "trash" }) } : m,
        );
      }
    },
    onSettled: (_data, error, { ids, action, quiet }) => {
      // 未读数（侧栏、邮箱下拉、每个匿名地址）和未认领的数字要跟着变；星标不影响这些，就不用重新数
      if (action !== "star" && action !== "unstar") {
        for (const queryKey of [keys.mailboxes, keys.counts, keys.pool]) void qc.invalidateQueries({ queryKey });
      }
      if (error || (movesMail(action) && !quiet)) void qc.invalidateQueries({ queryKey: keys.lists });
      if (error) for (const id of ids) void qc.invalidateQueries({ queryKey: keys.detail(id) });
      if (action === "delete" && !error) for (const id of ids) qc.removeQueries({ queryKey: keys.detail(id) });
    },
  });
}

export function useEmptyTrash() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => call(api.messages["empty-trash"].$post()),
    onSettled: () => qc.invalidateQueries({ queryKey: keys.lists }),
  });
}

export function useCreateMailbox() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { localPart: string; domainId: number; memo: string }) =>
      (await call(api.mailboxes.$post({ json: input }))).mailbox,
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.mailboxes }),
  });
}

export function useUpdateMailbox() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      ...patch
    }: {
      id: number;
      memo?: string;
      paused?: boolean;
      /** 转发到哪个转发目标；null 是不转发 */
      forwardTargetId?: number | null;
      /** 转发后站内还留不留一份 */
      forwardKeep?: boolean;
    }) => call(api.mailboxes[":id"].$patch({ param: { id: String(id) }, json: patch })),
    onSuccess: () => {
      // 转发目标上"有几个邮箱在用"的数字也跟着变
      void qc.invalidateQueries({ queryKey: keys.forwardTargets });
      return qc.invalidateQueries({ queryKey: keys.mailboxes });
    },
    // 一次改完再改下一次：连着改两回备注时，先发的不会后到、把后改的盖掉
    scope: { id: "mailbox-update" },
  });
}

export function useDeleteMailbox() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => call(api.mailboxes[":id"].$delete({ param: { id: String(id) } })),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.mailboxes });
      void qc.invalidateQueries({ queryKey: keys.lists });
    },
  });
}

/** 邮箱管理里一次改一批长期邮箱：暂停/恢复，或统一转发 */
export function useBatchMailboxes() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      ids,
      ...patch
    }: {
      ids: number[];
      paused?: boolean;
      forwardTargetId?: number | null;
      forwardKeep?: boolean;
    }) => inBatches(ids, (chunk) => call(api.mailboxes.batch.$post({ json: { ids: chunk, ...patch } }))),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: keys.forwardTargets });
      return qc.invalidateQueries({ queryKey: keys.mailboxes });
    },
  });
}

export function useDeleteMailboxes() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ids: number[]) =>
      inBatches(ids, (chunk) => call(api.mailboxes.delete.$post({ json: { ids: chunk } }))),
    onSettled: () => afterAddressDelete(qc),
  });
}

export const fetchMailboxStats = (id: number) => call(api.mailboxes[":id"].stats.$get({ param: { id: String(id) } }));

/** 域名加了、删了、改了用途：域名列表重取，匿名地址能用哪些域名也跟着变 */
function refreshDomains(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: anonKeys.state });
  return qc.invalidateQueries({ queryKey: keys.domains });
}

export function useCreateDomain() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; purpose: DomainPurpose }) => call(api.domains.$post({ json: input })),
    onSuccess: () => refreshDomains(qc),
  });
}

export function useUpdateDomain() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...patch }: { id: number; purpose?: DomainPurpose; unknownPolicy?: UnknownPolicy }) =>
      call(api.domains[":id"].$patch({ param: { id: String(id) }, json: patch })),
    onSettled: () => refreshDomains(qc),
  });
}

export function useDeleteDomain() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => call(api.domains[":id"].$delete({ param: { id: String(id) } })),
    onSuccess: () => refreshDomains(qc),
  });
}

/** 开放 API 的密钥列表（只有开头几位，完整密钥只在创建、重新生成的那一下拿得到） */
export function useApiKeys() {
  return useQuery({ queryKey: keys.apiKeys, queryFn: fetchApiKeys });
}

/** 给密钥挑地址时的候选：边打字边搜，新结果回来前先留着上一批 */
export function useApiKeyAddressOptions(q: string, enabled: boolean) {
  return useQuery({
    queryKey: keys.apiKeyOptions(q),
    queryFn: () => fetchApiKeyOptions(q),
    enabled,
    placeholderData: keepPreviousData,
  });
}

/** 创建密钥：返回完整密钥（只这一次）和列表里的那一项 */
export function useCreateApiKey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: {
      name: string;
      permission: ApiKey["permission"];
      scope: ApiKey["scope"];
      addressIds: number[];
      password: string;
    }) => call(api["api-keys"].$post({ json: body })),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.apiKeys }),
  });
}

/** 换一把新密钥，旧的立刻作废 */
export function useRegenerateApiKey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, password }: { id: number; password: string }) =>
      call(api["api-keys"][":id"].regenerate.$post({ param: { id: String(id) }, json: { password } })),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.apiKeys }),
  });
}

export function useDeleteApiKey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => call(api["api-keys"][":id"].$delete({ param: { id: String(id) } })),
    onSettled: () => qc.invalidateQueries({ queryKey: keys.apiKeys }),
  });
}

/** 匿名页设置里能改的项。人机验证的私钥只能写、不能读，所以单独有一项 turnstileSecret */
export type AnonSettingsPatch = Partial<Omit<AnonSettings, "turnstileHasSecret">> & { turnstileSecret?: string };

/** 改设置：只传要改的那几项，服务器返回改完后的全部设置 */
export function useUpdateSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: {
      blockRemoteImages?: boolean;
      anon?: AnonSettingsPatch;
      cleanup?: Partial<CleanupSwitches>;
      trashDays?: number;
      filesLimitGb?: number;
      api?: { perMinute?: number; newAddressesPerHour?: number };
    }) => call(api.settings.$patch({ json: patch })),
    // 点了就该立刻变的几项，先改页面上的，等服务器回来再对一遍。
    // 白名单：以后新加一组"点保存才生效"的设置（像匿名页那样）不会被顺手先改到页面上
    onMutate: ({ blockRemoteImages, trashDays, filesLimitGb, cleanup }) => {
      const simple: Partial<ServerSettings> = {};
      if (blockRemoteImages !== undefined) simple.blockRemoteImages = blockRemoteImages;
      if (trashDays !== undefined) simple.trashDays = trashDays;
      if (filesLimitGb !== undefined) simple.filesLimitGb = filesLimitGb;
      if (Object.keys(simple).length === 0 && !cleanup) return;
      const previous = qc.getQueryData<ServerSettings>(keys.settings);
      qc.setQueryData<ServerSettings>(keys.settings, (current) =>
        current ? { ...current, ...simple, cleanup: { ...current.cleanup, ...cleanup } } : current,
      );
      return { previous };
    },
    onSuccess: (saved, patch) => {
      qc.setQueryData<ServerSettings>(keys.settings, saved);
      // 匿名页的口令、域名、人机验证可能变了
      void qc.invalidateQueries({ queryKey: anonKeys.all });
      // 附件存储的额度改了，用量那一栏要按新的数重算
      if (patch.filesLimitGb !== undefined) void qc.invalidateQueries({ queryKey: keys.storage });
    },
    onError: (_error, _patch, context) => {
      // 先退回改之前的样子：再取一遍也失败（比如断网）时，页面不会停在没存上的值上，设置页也还认得出"有改动没存"。
      // 重新取不用等：断网时它要重试好几秒，等它的话"没存上"要过一会儿才显示
      if (context?.previous) qc.setQueryData(keys.settings, context.previous);
      void qc.invalidateQueries({ queryKey: keys.settings });
    },
  });
}

/**
 * 设密码和登录：成功后重新问一遍登录状态，页面就从登录页换成后台。
 * 匿名页那边"我现在算谁"也跟着变了（登录后不用口令），一起作废。
 */
function refreshIdentity(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: anonKeys.all });
  return qc.invalidateQueries({ queryKey: keys.auth });
}

export function useSetupPassword() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (password: string) => call(api.auth.setup.$post({ json: { password } })),
    onSuccess: () => refreshIdentity(qc),
  });
}

/** 登录。开了两步验证时要带上验证器 App 里的 6 位验证码 */
export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { password: string; code?: string }) => call(api.auth.login.$post({ json: input })),
    onSuccess: () => refreshIdentity(qc),
  });
}

/**
 * 忘记密码时的重置：填对在 Cloudflare 后台设的那串字（RESET_ADMIN 的值），换成新密码并直接登录。
 * 这台设备上以前登录时缓存的东西（比如"密钥已保存"）重置后都不作数了，一起清掉。
 */
export function useResetAdmin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { code: string; password: string }) => call(api.auth.reset.$post({ json: input })),
    onSuccess: () => {
      qc.removeQueries({ predicate: (query) => query.queryKey[0] !== "auth" });
      return refreshIdentity(qc);
    },
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => call(api.auth.logout.$post()),
    onSuccess: () => {
      qc.setQueryData<AuthState>(keys.auth, (state) => ({
        hasPassword: true,
        authed: false,
        totp: state?.totp ?? false,
        onboarding: null,
        reset: state?.reset ?? false,
      }));
      // 退出后把缓存里的邮件、邮箱都清掉，不留在这台设备的内存里
      qc.removeQueries({ predicate: (query) => query.queryKey[0] !== "auth" });
    },
  });
}

/*
 * 两步验证。开启分两步：先要一串新密钥（页面把它画成二维码给验证器 App 扫），
 * 再把这串密钥、App 里显示的验证码和管理员密码一起交回去，才真的开启。
 */

export const fetchTotpSecret = () => call(api.auth.totp.start.$post());

export function useEnableTotp() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { password: string; secret: string; code: string }) =>
      call(api.auth.totp.enable.$post({ json: input })),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.auth }),
  });
}

export function useDisableTotp() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (password: string) => call(api.auth.totp.disable.$post({ json: { password } })),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.auth }),
  });
}

/* 首次引导 */

/** 引导的进度和测试邮件到了没有。poll：第 6 步等测试邮件时每 3 秒问一次，收到了就不再问 */
export function useSetupState(poll = false) {
  return useQuery({
    queryKey: keys.setup,
    queryFn: fetchSetup,
    refetchInterval: (query) => (poll && !query.state.data?.testMail ? 3000 : false),
  });
}

/** 记下引导走到第几步，刷新页面后从这一步接着走 */
export function useSaveSetupStep() {
  return useMutation({ mutationFn: (step: number) => call(api.setup.$patch({ json: { step } })) });
}

/** 引导走完：进后台。没勾"记住"的那把密钥到这里就丢掉了 */
export function useFinishSetup() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => call(api.setup.finish.$post()),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.cloudflare });
      return refreshIdentity(qc);
    },
  });
}

/*
 * Cloudflare 密钥。用到它的操作（看域名、自动配置、加转发目标）前，密钥得是"解开着"的：
 * 要么刚粘贴过一把，要么用管理员密码解开了保存的那把（10 分钟内有效）。
 */

/**
 * 这个报错是不是在说"密钥得重新来一遍"（过期了、没有、或者 Cloudflare 不认了）。
 * 哪个接口报了它，都会重新问一遍密钥的状态（在 main.tsx 里统一做），页面上就会再出现输密码或粘贴密钥的地方。
 */
export const needsKey = (cause: unknown) => ["key_required", "bad_token"].includes(errorCode(cause));

/** 设置里"Cloudflare 密钥"一栏：有没有保存、结尾 4 位、现在是不是解开着。原文永远拿不到 */
export function useCfKey() {
  return useQuery({ queryKey: keys.cfKey, queryFn: fetchCfKey });
}

/** 粘贴一把密钥。remember 时要带管理员密码（用它给密钥加锁保存） */
export function useSubmitCfKey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { token: string; remember: boolean; password?: string }) =>
      call(api.cloudflare.key.$post({ json: input })),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.cloudflare }),
  });
}

/** 用管理员密码解开保存的那把密钥 */
export function useUnlockCfKey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (password: string) => call(api.cloudflare.key.unlock.$post({ json: { password } })),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.cloudflare }),
  });
}

export function useDeleteCfKey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => call(api.cloudflare.key.$delete()),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.cloudflare }),
  });
}

/** 这把密钥看得到的域名。只在密钥解开着时去问 */
export function useCfZones(enabled: boolean) {
  return useQuery({ queryKey: keys.cfZones, queryFn: fetchCfZones, enabled, retry: false, staleTime: 0 });
}

/** 给一个域名自动配好收信，并把它添加进来。一次一个域名 */
export function useConfigureZone() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ zoneId, ...input }: { zoneId: string; purpose: DomainPurpose; overwrite?: boolean }) =>
      call(api.cloudflare.zones[":zoneId"].configure.$post({ param: { zoneId }, json: input })),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.cfZones });
      return refreshDomains(qc);
    },
  });
}

/* 转发目标：长期邮箱可以转发到的外部邮箱，要先通过 Cloudflare 的验证邮件 */

export function useForwardTargets() {
  return useQuery({ queryKey: keys.forwardTargets, queryFn: fetchForwardTargets });
}

export function useAddForwardTarget() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (email: string) => (await call(api["forward-targets"].$post({ json: { email } }))).target,
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.forwardTargets }),
  });
}

/** 去 Cloudflare 问一下这个目标验证了没有 */
export function useCheckForwardTarget() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => call(api["forward-targets"][":id"].check.$post({ param: { id: String(id) } })),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.forwardTargets }),
  });
}

export function useRemoveForwardTarget() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => call(api["forward-targets"][":id"].$delete({ param: { id: String(id) } })),
    onSuccess: () => {
      // 正转发到它的邮箱变回了"不转发"
      void qc.invalidateQueries({ queryKey: keys.mailboxes });
      return qc.invalidateQueries({ queryKey: keys.forwardTargets });
    },
  });
}

/* 版本更新：有没有新版本、部署钩子、一键更新。每个操作都回最新的状态，直接写进缓存 */

export function useUpdateInfo() {
  return useQuery({
    queryKey: keys.update,
    queryFn: fetchUpdate,
    staleTime: 60 * 60_000,
    // 点了"更新"之后每 10 秒看一眼，新版本一上线页面就知道
    refetchInterval: (query) => (query.state.data?.status === "updating" ? 10_000 : false),
  });
}

function useUpdateMutation<V = void>(mutationFn: (variables: V) => Promise<UpdateInfo>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: (info) => qc.setQueryData(keys.update, info),
    // 失败时服务器那边的状态可能已经变了（比如在别处刚点过更新），重新问一次
    onError: () => qc.invalidateQueries({ queryKey: keys.update }),
  });
}

/** 现在就去问一次上游有没有新版本 */
export const useCheckUpdate = () => useUpdateMutation(() => call(api.update.check.$post()));

/** 存下 Cloudflare 的部署钩子网址 */
export const useSaveHook = () => useUpdateMutation((url: string) => call(api.update.hook.$patch({ json: { url } })));

export const useRemoveHook = () => useUpdateMutation(() => call(api.update.hook.$delete()));

/** 点"更新"：叫 Cloudflare 按最新版本重新构建一次 */
export const useStartUpdate = () => useUpdateMutation(() => call(api.update.$post()));

/** 放弃一次没成功的更新 */
export const useCancelUpdate = () => useUpdateMutation(() => call(api.update.cancel.$post()));
