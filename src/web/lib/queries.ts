import {
  type InfiniteData,
  keepPreviousData,
  type Query,
  type QueryClient,
  type QueryKey,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import { api, call, errorCode } from "@/lib/api";
import { usePollInterval } from "@/lib/realtime";
import { type SearchTerms, searchApiQuery, searchKey } from "@/lib/search-terms";
import { ADDRESS_BATCH_MAX, type CleanupSwitches } from "../../shared/rules";

/**
 * 邮件列表看的是哪一处：某个分类、所有星标邮件、已归档和稍后提醒（都可以只看某一个邮箱的）、回收站、
 * 某一个邮箱，或者一次全局搜索的结果（字词加上各种条件）
 */
export type MailScope =
  | { kind: "category"; id: number }
  | { kind: "starred" }
  | { kind: "archived"; mailboxId?: number }
  | { kind: "snoozed"; mailboxId?: number }
  | { kind: "trash" }
  | { kind: "mailbox"; id: number }
  | { kind: "search"; terms: SearchTerms };
export type MailFilter = "all" | "unread";
export type MailAction =
  | "read"
  | "unread"
  | "star"
  | "unstar"
  | "archive"
  | "unarchive"
  | "snooze"
  | "unsnooze"
  | "trash"
  | "restore"
  | "delete";

export const scopeKey = (scope: MailScope) => {
  if (scope.kind === "category") return `category:${scope.id}`;
  if (scope.kind === "mailbox") return String(scope.id);
  if (scope.kind === "search") return `search:${searchKey(scope.terms)}`;
  if ((scope.kind === "archived" || scope.kind === "snoozed") && scope.mailboxId !== undefined) {
    return `${scope.kind}:${scope.mailboxId}`;
  }
  return scope.kind;
};

/** 这个操作会不会让邮件离开它现在所在的列表（进回收站、恢复、彻底删除） */
export const movesMail = (action: MailAction) => action === "trash" || action === "restore" || action === "delete";

/** 哪儿的邮件都列的"混合"列表：星标页和搜索结果。值是 scopeKey 冒号前的那段 */
const MIXED_KINDS: readonly string[] = ["starred", "search"];
export const isMixedScope = (scope: MailScope) => MIXED_KINDS.includes(scope.kind);

/**
 * 这个操作之后，邮件还在不在 scope 这个列表里：movesMail，加上归档（离开分类和邮箱）和取消归档（离开已归档页）。
 * 稍后提醒（设了提醒就离开分类、邮箱和已归档页）和取消提醒（离开稍后提醒页）同理。
 * 星标页和搜索结果例外：归档的、提醒中的邮件在那里照样列着，只多一个标记
 */
export const leavesScope = (scope: MailScope, action: MailAction) => {
  const listsAll = isMixedScope(scope);
  return (
    movesMail(action) ||
    (action === "archive" && !listsAll) ||
    (action === "unarchive" && scope.kind === "archived") ||
    (action === "snooze" && !listsAll && scope.kind !== "snoozed") ||
    (action === "unsnooze" && scope.kind === "snoozed")
  );
};

export const keys = {
  auth: ["auth"] as const,
  health: ["health"] as const,
  domains: ["domains"] as const,
  categories: ["categories"] as const,
  savedSearches: ["saved-searches"] as const,
  mailboxes: ["mailboxes"] as const,
  /** 邮箱管理里每个邮箱有几封信。挂在 mailboxes 下面，邮箱列表重拉时它也跟着重拉 */
  mailboxTotals: ["mailboxes", "totals"] as const,
  /** 侧栏和邮箱管理上的数字：未认领里几个地址有信、存储快满了没有 */
  counts: ["counts"] as const,
  settings: ["settings"] as const,
  /** 存储页：用量、附件存储接没接上、占用最多的邮箱 */
  storage: ["storage"] as const,
  lists: ["messages", "list"] as const,
  list: (scope: MailScope, filter: MailFilter, q: string) => ["messages", "list", scopeKey(scope), filter, q] as const,
  detail: (id: number) => ["messages", "detail", id] as const,
  unclaimed: ["unclaimed"] as const,
  unclaimedList: (q: string) => ["unclaimed", "list", q] as const,
  unclaimedMatches: (q: string) => ["unclaimed", "options", q] as const,
  /** 未认领页头部的封数合计。键不挂在 unclaimed 下面：来新邮件时未认领列表会跟着重拉，这个要把信都数一遍，不跟着刷新 */
  unclaimedTotal: ["unclaimed-total"] as const,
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
  /** 设置页的外部邮箱列表；侧栏按分类算未读、搜索结果显示所在分类也用它 */
  externalAccounts: ["external"] as const,
  /** 设置页外部邮箱每个号收进来几封信。键不挂在 external 下面：来新邮件时 external 列表会跟着重拉，这个要把信都数一遍，不跟着刷新 */
  externalTotals: ["external-totals"] as const,
  /** 设置页外部邮箱的"收信方式"：推送状态、检查间隔、上一轮检查 */
  externalReceiving: ["external", "receiving"] as const,
};

/** 搜索结果的列表查询：键的第三项是 scopeKey，搜索的是 "search:条件" */
const isSearchList = (query: Query) => String(query.queryKey[2]).startsWith("search:");

const fetchAuth = () => call(api.auth.state.$get());
const fetchHealth = () => call(api.health.$get());
const fetchDomains = async () => (await call(api.domains.$get())).domains;
const fetchCategories = async () => (await call(api.categories.$get())).categories;
const fetchSavedSearches = async () => (await call(api["saved-searches"].$get())).savedSearches;
const fetchMailboxes = async () => (await call(api.mailboxes.$get())).mailboxes;
const fetchMailboxTotals = async () =>
  new Map((await call(api.mailboxes.totals.$get())).totals.map((row) => [row.id, row.messages]));
const fetchCounts = () => call(api.mailboxes.counts.$get());
const fetchSettings = () => call(api.settings.$get());
const fetchStorage = () => call(api.storage.$get());
const fetchUnclaimed = (q: string) => call(api.unclaimed.$get({ query: q ? { q } : {} }));
const fetchUnclaimedMatches = async (q: string) => (await call(api.unclaimed.options.$get({ query: { q } }))).items;
const fetchUnclaimedTotal = async () => (await call(api.unclaimed.totals.$get())).messages;
const fetchUnclaimedAddress = async (id: number) =>
  (await call(api.unclaimed[":id"].$get({ param: { id: String(id) } }))).address;
const fetchList = (scope: MailScope, filter: MailFilter, q: string, before: string | null) =>
  scope.kind === "search"
    ? call(api.search.$get({ query: { ...searchApiQuery(scope.terms), ...(before ? { before } : {}) } }))
    : call(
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
const fetchExternalAccounts = async () => (await call(api.external.$get())).accounts;
const fetchExternalTotals = async () =>
  new Map((await call(api.external.totals.$get())).totals.map((row) => [row.id, row.messages]));
const fetchExternalReceiving = () => call(api.external.receiving.$get());

export type AuthState = Awaited<ReturnType<typeof fetchAuth>>;
export type CfZone = Awaited<ReturnType<typeof fetchCfZones>>[number];
export type ForwardTarget = Awaited<ReturnType<typeof fetchForwardTargets>>[number];
export type Domain = Awaited<ReturnType<typeof fetchDomains>>[number];
export type Category = Awaited<ReturnType<typeof fetchCategories>>[number];
export type SavedSearch = Awaited<ReturnType<typeof fetchSavedSearches>>[number];
export type Mailbox = Awaited<ReturnType<typeof fetchMailboxes>>[number];
export type UnknownPolicy = Domain["unknownPolicy"];
export type ServerSettings = Awaited<ReturnType<typeof fetchSettings>>;
export type NewMailboxSettings = ServerSettings["newMailbox"];
export type StorageInfo = Awaited<ReturnType<typeof fetchStorage>>;
export type MailPage = Awaited<ReturnType<typeof fetchList>>;
export type MailItem = MailPage["items"][number];
export type MailDetail = Awaited<ReturnType<typeof fetchDetail>>;
export type UnclaimedGroup = Awaited<ReturnType<typeof fetchUnclaimed>>["groups"][number];
export type UpdateInfo = Awaited<ReturnType<typeof fetchUpdate>>;
export type ApiKey = Awaited<ReturnType<typeof fetchApiKeys>>[number];
export type ExternalAccount = Awaited<ReturnType<typeof fetchExternalAccounts>>[number];
export type ExternalReceiving = Awaited<ReturnType<typeof fetchExternalReceiving>>;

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

export function useCategories() {
  return useQuery({ queryKey: keys.categories, queryFn: fetchCategories, refetchInterval: usePollInterval() });
}

/** 常用搜索：存在服务器上，只在管理员自己改的时候变（增删改都会重取），所以不定时刷新，五分钟内也不为开 ⌘K、换页再读一遍 */
export function useSavedSearches() {
  return useQuery({ queryKey: keys.savedSearches, queryFn: fetchSavedSearches, staleTime: 5 * 60_000 });
}

/*
 * 会因为"来了新邮件"而变的数据（分类和邮箱的未读数、邮件列表、未认领）都带一个 refetchInterval：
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
  const search = scope.kind === "search";
  return useInfiniteQuery({
    queryKey: keys.list(scope, filter, q),
    queryFn: ({ pageParam }) => fetchList(scope, filter, q, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextBefore,
    // 回收站不会自己多出邮件，不用刷
    refetchInterval: scope.kind === "trash" || search ? false : poll,
    // 搜索结果是查一次的快照：新邮件、切回窗口都不重拉（重拉要把翻过的每一段再扫一遍，读行数很贵）。
    // 想看新的就换个词，或者点刷新；星标、已读、删除仍然直接改在这份结果上
    // shortcut: 操作失败时这份结果不会回滚重拉（静态的不响应失效），下次刷新才对上；要改就让操作失败时只重拉搜索结果的第一页
    staleTime: search ? "static" : undefined,
  });
}

/** keep：搜索词变了、新结果还没回来时先接着给上一批（地址下拉里边打字边搜用，不闪"加载中"） */
export function useUnclaimedList(q: string, keep = false) {
  return useQuery({
    queryKey: keys.unclaimedList(q),
    queryFn: () => fetchUnclaimed(q),
    refetchInterval: usePollInterval(),
    placeholderData: keep ? keepPreviousData : undefined,
  });
}

/** 全局搜索里按地址找到的未认领地址（只有编号和地址，最多几个）。新结果回来前先留着上一批；q 为空不查 */
export function useUnclaimedMatches(q: string) {
  return useQuery({
    queryKey: keys.unclaimedMatches(q),
    queryFn: () => fetchUnclaimedMatches(q),
    refetchInterval: usePollInterval(),
    placeholderData: keepPreviousData,
    enabled: q !== "",
  });
}

/**
 * 未认领里一共几封信，只有未认领页头部的合计用。要把信都数一遍，所以不定时刷新、不跟着新邮件刷新：
 * 打开页面时拉一次，删除、建成邮箱之后再拉（refreshMailData）
 */
export function useUnclaimedTotal() {
  return useQuery({
    queryKey: keys.unclaimedTotal,
    queryFn: fetchUnclaimedTotal,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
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
 * 把分类、邮箱、邮件列表、未认领和各处的数字都重新拉一遍。两种时候用：
 * 实时连接断过又连上（断着时别的设备可能改过分类）；未认领里的地址变了（删除、建成邮箱）。
 * 等邮箱列表拉回来才算完：建成邮箱之后页面会跳到新邮箱，那时侧栏里得已经有它。
 */
export function refreshMailData(qc: QueryClient) {
  for (const queryKey of [keys.lists, keys.counts, keys.categories, keys.unclaimed, keys.unclaimedTotal]) {
    void qc.invalidateQueries({ queryKey });
  }
  // 外部邮箱列表的键是"收信方式"的前缀：不加 exact 会连带它一起重拉，每封新信都多叫一次 ExternalHub
  void qc.invalidateQueries({ queryKey: keys.externalAccounts, exact: true });
  return qc.invalidateQueries({ queryKey: keys.mailboxes });
}

/**
 * 实时连接推来了新邮件：重拉邮件列表、未认领、邮箱和各处的数字。新邮件改不了分类，所以不碰分类。
 * 页面在后台时只标成过期、不重拉，切回来时窗口焦点的重拉会补上
 */
export function refreshOnNewMail(qc: QueryClient) {
  const refetchType = document.visibilityState === "hidden" ? "none" : "active";
  for (const queryKey of [keys.lists, keys.counts, keys.unclaimed, keys.mailboxes]) {
    void qc.invalidateQueries({ queryKey, refetchType });
  }
  void qc.invalidateQueries({ queryKey: keys.externalAccounts, exact: true, refetchType });
}

/** 外部邮箱有号的状态变了：重新拉红点和页签上的数字（计数）、外部邮箱列表、推送状态。不动邮件列表 */
export function refreshExternalData(qc: QueryClient) {
  return Promise.all([
    qc.invalidateQueries({ queryKey: keys.counts }),
    qc.invalidateQueries({ queryKey: keys.externalAccounts }),
  ]);
}

/** 接入或导入了号：外部邮箱列表、每个号的封数、分类和红点上的数字都重拉 */
export function refreshAfterConnect(qc: QueryClient) {
  for (const queryKey of [keys.externalAccounts, keys.externalTotals, keys.categories, keys.counts]) {
    void qc.invalidateQueries({ queryKey });
  }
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

const FLAG_PATCH: Partial<
  Record<MailAction, Partial<Pick<MailItem, "isRead" | "isStarred" | "archived" | "snoozedUntil">>>
> = {
  read: { isRead: true },
  unread: { isRead: false },
  star: { isStarred: true },
  unstar: { isStarred: false },
  archive: { archived: true },
  unarchive: { archived: false },
  unsnooze: { snoozedUntil: null },
};

/**
 * 归档、取消归档、稍后提醒、取消提醒会让邮件换个地方：只有这里列的列表里它还留着（只改标记），别的列表里直接拿掉。
 * 值是 scopeKey 冒号前的那段：星标页和搜索结果里归档、提醒中的邮件照样列着；改提醒时间时邮件也还在稍后提醒页里
 */
const KEPT_IN: Partial<Record<MailAction, readonly string[]>> = {
  archive: MIXED_KINDS,
  unarchive: MIXED_KINDS,
  snooze: [...MIXED_KINDS, "snoozed"],
  unsnooze: MIXED_KINDS,
};

/**
 * 对一封或一批邮件做操作（已读、星标、删除、恢复、稍后提醒…）。
 * 先直接改页面上的数据，让操作立刻见效，再发请求；失败了重新拉一次，回到真实状态。
 * quiet：自动标已读时用，不重新拉列表（否则在"未读"筛选下，刚点开的邮件会从列表里消失）。
 * snoozedUntil：稍后提醒要在什么时候回来（毫秒时间戳），只有 snooze 用。
 */
export function useMailAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      ids,
      action,
      snoozedUntil,
    }: {
      ids: number[];
      action: MailAction;
      snoozedUntil?: number;
      quiet?: boolean;
    }) => call(api.messages.batch.$post({ json: { ids, action, snoozedUntil } })),
    onMutate: async ({ ids, action, snoozedUntil }) => {
      // 搜索结果不能取消：取消了这个静态查询就再也不会重查（isStatic() 在还没拿到数据时是 false，不能用它判断）
      await qc.cancelQueries({ queryKey: keys.lists, predicate: (query) => !isSearchList(query) });
      const hit = new Set(ids);
      const patch = action === "snooze" && snoozedUntil !== undefined ? { snoozedUntil } : FLAG_PATCH[action];
      const keptIn = KEPT_IN[action];
      const patchList = (queryKey: QueryKey) => {
        const patched = patch && (!keptIn || keptIn.includes(String(queryKey[2]).split(":")[0] ?? ""));
        qc.setQueryData<InfiniteData<MailPage>>(queryKey, (data) =>
          data
            ? {
                ...data,
                pages: data.pages.map((page) => ({
                  ...page,
                  items: patched
                    ? page.items.map((m) => (hit.has(m.id) ? { ...m, ...patch } : m))
                    : page.items.filter((m) => !hit.has(m.id)),
                })),
              }
            : data,
        );
      };
      for (const { queryKey } of qc.getQueryCache().findAll({ queryKey: keys.lists })) patchList(queryKey);
      // 还在查的搜索结果不等它，操作照常立刻生效；晚到的结果是按查询开始时的样子拼的，会盖掉刚改的已读、星标，
      // 所以它落地后再改一遍（改法重复做也不会变样）。刚打开结果页时，读信区自动标已读就会走到这里。
      // 操作要是已经失败了就别改：晚到的结果带的才是真实状态（onSettled 里记下失败）
      const outcome = { failed: false };
      const searching = qc.getQueryCache().findAll({
        queryKey: keys.lists,
        predicate: isSearchList,
        fetchStatus: "fetching",
      });
      for (const query of searching) {
        void query.promise
          ?.then(() => {
            if (!outcome.failed) patchList(query.queryKey);
          })
          .catch(() => undefined);
      }
      // 进回收站会清掉提醒，详情里的提醒时间也跟着清
      const trashed = action === "trash";
      for (const id of ids) {
        qc.setQueryData<MailDetail>(keys.detail(id), (m) =>
          m
            ? { ...m, ...patch, ...(patch ? {} : { inTrash: trashed, ...(trashed ? { snoozedUntil: null } : {}) }) }
            : m,
        );
      }
      return outcome;
    },
    onSettled: (_data, error, { ids, action, quiet }, outcome) => {
      if (error && outcome) outcome.failed = true;
      // 未读数（侧栏、邮箱下拉）要跟着变；星标不影响，就不用重新数。
      // 未认领和存储的数字只在邮件被删或恢复时变；分类里没有未读数，这里不用管
      if (action !== "star" && action !== "unstar") {
        void qc.invalidateQueries({ queryKey: keys.mailboxes });
        if (movesMail(action)) void qc.invalidateQueries({ queryKey: keys.counts });
      }
      // 取消星标的信要从星标列表里消失；进回收站、恢复、彻底删除、归档、取消归档、设置和取消提醒也让列表重新拉（已归档页、稍后提醒页和各分类都要变）
      const snoozing = action === "snooze" || action === "unsnooze";
      const leavesList =
        movesMail(action) || snoozing || action === "unstar" || action === "archive" || action === "unarchive";
      if (error || (leavesList && !quiet)) void qc.invalidateQueries({ queryKey: keys.lists });
      if (error) for (const id of ids) void qc.invalidateQueries({ queryKey: keys.detail(id) });
      // 提醒到点后邮件的收信时间会换成到点的时间：下次再打开它时重新取，别用缓存里提醒前的样子（现在不取，只标成过期）
      if (snoozing && !error) {
        for (const id of ids) void qc.invalidateQueries({ queryKey: keys.detail(id), refetchType: "none" });
      }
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

/** 建了、删了或换了分类的邮箱之后：列表、分类（邮箱数）和邮箱列表一起重拉 */
function refreshAfterMove(qc: QueryClient) {
  for (const queryKey of [keys.lists, keys.categories]) void qc.invalidateQueries({ queryKey });
  return qc.invalidateQueries({ queryKey: keys.mailboxes });
}

export function useCreateMailbox() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { localPart?: string; domainId?: number; memo: string; categoryId: number }) =>
      (await call(api.mailboxes.$post({ json: input }))).mailbox,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.categories });
      return qc.invalidateQueries({ queryKey: keys.mailboxes });
    },
  });
}

/** 改了一个或一批邮箱之后要重拉哪些数据：动了转发设置就重拉转发目标；换了分类就重拉列表和分类；邮箱列表总是重拉 */
function refreshAfterMailboxPatch(
  qc: QueryClient,
  patch: { forwardTargetId?: number | null; forwardKeep?: boolean; categoryId?: number },
) {
  if (patch.forwardTargetId !== undefined || patch.forwardKeep !== undefined) {
    void qc.invalidateQueries({ queryKey: keys.forwardTargets });
  }
  if (patch.categoryId !== undefined) return refreshAfterMove(qc);
  // 加 exact：键前缀下还挂着每个邮箱的封数，这些改动改不了它，不跟着重拉
  return qc.invalidateQueries({ queryKey: keys.mailboxes, exact: true });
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
      categoryId?: number;
    }) => call(api.mailboxes[":id"].$patch({ param: { id: String(id) }, json: patch })),
    onSuccess: (_data, patch) => refreshAfterMailboxPatch(qc, patch),
    // 一次改完再改下一次：连着改两回备注时，先发的不会后到、把后改的盖掉
    scope: { id: "mailbox-update" },
  });
}

export function useDeleteMailbox() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => call(api.mailboxes[":id"].$delete({ param: { id: String(id) } })),
    onSuccess: () => refreshAfterMove(qc),
  });
}

/** 邮箱管理里一次改一批邮箱：暂停/恢复，统一转发，或移到同一个分类 */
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
      categoryId?: number;
    }) => inBatches(ids, (chunk) => call(api.mailboxes.batch.$post({ json: { ids: chunk, ...patch } }))),
    onSettled: (_data, _error, patch) => {
      void refreshAfterMailboxPatch(qc, patch);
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

/** 分类新建、改名、设保留天数、调顺序都只改分类本身 */
export function useCreateCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { name: string; retentionDays: number | null }) =>
      (await call(api.categories.$post({ json: input }))).category,
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.categories }),
  });
}

export function useUpdateCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...patch }: { id: number; name?: string; retentionDays?: number | null }) =>
      (await call(api.categories[":id"].$patch({ param: { id: String(id) }, json: patch }))).category,
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.categories }),
  });
}

export function useDeleteCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => call(api.categories[":id"].$delete({ param: { id: String(id) } })),
    onSuccess: () => refreshAfterMove(qc),
  });
}

export function useMoveCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, direction }: { id: number; direction: "up" | "down" }) =>
      call(api.categories[":id"].move.$post({ param: { id: String(id) }, json: { direction } })),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.categories }),
  });
}

/** 常用搜索新建、改名、更新条件、调顺序、删除：都只动这一张列表 */
export function useCreateSavedSearch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { name: string; terms: SearchTerms }) =>
      (await call(api["saved-searches"].$post({ json: { name: input.name, terms: { ...input.terms } } }))).savedSearch,
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.savedSearches }),
  });
}

export function useUpdateSavedSearch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, name, terms }: { id: number; name?: string; terms?: SearchTerms }) =>
      (
        await call(
          api["saved-searches"][":id"].$patch({
            param: { id: String(id) },
            json: { name, terms: terms && { ...terms } },
          }),
        )
      ).savedSearch,
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.savedSearches }),
  });
}

export function useDeleteSavedSearch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => call(api["saved-searches"][":id"].$delete({ param: { id: String(id) } })),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.savedSearches }),
  });
}

export function useMoveSavedSearch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, direction }: { id: number; direction: "up" | "down" }) =>
      call(api["saved-searches"][":id"].move.$post({ param: { id: String(id) }, json: { direction } })),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.savedSearches }),
  });
}

/** 域名加了、删了、改了：域名列表重取 */
function refreshDomains(qc: QueryClient) {
  return qc.invalidateQueries({ queryKey: keys.domains });
}

export function useCreateDomain() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string }) => call(api.domains.$post({ json: input })),
    onSuccess: () => refreshDomains(qc),
  });
}

export function useUpdateDomain() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, unknownPolicy }: { id: number; unknownPolicy: UnknownPolicy }) =>
      call(api.domains[":id"].$patch({ param: { id: String(id) }, json: { unknownPolicy } })),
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

export function useExternalAccounts() {
  return useQuery({
    queryKey: keys.externalAccounts,
    queryFn: fetchExternalAccounts,
    refetchInterval: usePollInterval(),
  });
}

/**
 * 每个外部邮箱收进来几封信（按号的编号），只有设置页的列表行用。要把信都数一遍，所以不定时刷新、不跟着新邮件刷新：
 * 打开设置页时拉一次，点"立即检查"之后再拉
 */
export function useExternalTotals() {
  return useQuery({
    queryKey: keys.externalTotals,
    queryFn: fetchExternalTotals,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });
}

/** "收信方式"：推送刚建、还没结果时 3 秒问一次，平时半分钟一次（上一轮检查的结果会跟着变） */
export function useExternalReceiving() {
  return useQuery({
    queryKey: keys.externalReceiving,
    queryFn: fetchExternalReceiving,
    refetchInterval: (query) => (query.state.data?.push.state === "pending" ? 3_000 : 30_000),
  });
}

/** 输码登录第一步：向微软要一个码（会话和令牌都在后端，这里只拿页面要显示的东西） */
export const startExternalDevice = () => call(api.external.device.$post());

/** 输码登录第二步：问一次登录好没有；每次都把当前选的分类带上，登录好时就按它归类 */
export const pollExternalDevice = (sessionId: string, categoryId: number) =>
  call(api.external.device[":id"].poll.$post({ param: { id: sessionId }, json: { categoryId } }));

/** 立即检查一个号；查完新信可能已经收进来了，邮件列表和各处未读都重拉 */
export function useCheckExternalAccount() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => call(api.external[":id"].check.$post({ param: { id: String(id) } })),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: keys.externalTotals });
      return refreshMailData(qc);
    },
  });
}

/** 行内改外部邮箱的备注 */
export function useUpdateExternalMemo() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, memo }: { id: number; memo: string }) =>
      call(api.external[":id"].$patch({ param: { id: String(id) }, json: { memo } })),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.externalAccounts }),
    scope: { id: "external-memo" },
  });
}

/** 复制网址授权第一步：拿到授权网址 */
export const startExternalUrl = () => call(api.external.url.$post());

/** 复制网址授权第二步：把登录后跳到的整段网址交给后端换令牌、建号 */
export const finishExternalUrl = (sessionId: string, url: string, categoryId: number) =>
  call(api.external.url[":id"].finish.$post({ param: { id: sessionId }, json: { url, categoryId } }));

/** 删除前要告诉用户会一起删几封信 */
export const fetchExternalStats = (id: number) => call(api.external[":id"].stats.$get({ param: { id: String(id) } }));

/** 暂停、恢复、改分类、删除：都会动到邮件列表、各处未读和红点上的数字，改完全部重拉 */
export function useExternalAction() {
  const qc = useQueryClient();
  const refresh = () => refreshMailData(qc);
  return {
    pause: useMutation({
      mutationFn: (id: number) => call(api.external[":id"].pause.$post({ param: { id: String(id) } })),
      onSettled: refresh,
    }),
    resume: useMutation({
      mutationFn: (id: number) => call(api.external[":id"].resume.$post({ param: { id: String(id) } })),
      onSettled: refresh,
    }),
    move: useMutation({
      mutationFn: ({ id, categoryId }: { id: number; categoryId: number }) =>
        call(api.external[":id"].$patch({ param: { id: String(id) }, json: { categoryId } })),
      onSettled: refresh,
    }),
    remove: useMutation({
      mutationFn: (id: number) => call(api.external[":id"].$delete({ param: { id: String(id) } })),
      onSettled: () => afterAddressDelete(qc),
    }),
  };
}

/** 批量导入的一行：后端向微软换一次令牌来验证，换得动就建号（已经接过的更新令牌）。页面一行一行按顺序来 */
export const importExternalLine = (input: { address: string; clientId: string; token: string; categoryId: number }) =>
  call(api.external.import.$post({ json: input }));

type ExternalBatchInput =
  { action: "pause" | "resume" | "remove"; ids: number[] } | { action: "move"; ids: number[]; categoryId: number };

/**
 * 勾选多个号一起暂停、恢复、改分类、删除：后端一次改完状态，微软那边的善后在后台慢慢做，
 * 所以回来就是已经生效的。删除会动到邮件，和别的删除一样把邮件详情缓存也清掉
 */
export function useExternalBatch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: ExternalBatchInput) =>
      inBatches(input.ids, (chunk) => call(api.external.batch.$post({ json: { ...input, ids: chunk } }))),
    onSettled: (_data, _error, input) => (input.action === "remove" ? afterAddressDelete(qc) : refreshMailData(qc)),
  });
}

/** 批量删除前要告诉用户一共会删几封信（回收站里的也算） */
export async function fetchExternalStatsMany(ids: number[]) {
  let messages = 0;
  await inBatches(ids, async (chunk) => {
    messages += (await call(api.external.stats.$post({ json: { ids: chunk } }))).messages;
  });
  return { messages };
}

/** 改设置：只传要改的那几项，服务器返回改完后的全部设置 */
export function useUpdateSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: {
      blockRemoteImages?: boolean;
      newMailbox?: Partial<NewMailboxSettings>;
      cleanup?: Partial<CleanupSwitches>;
      trashDays?: number;
      filesLimitGb?: number;
      searchSegment?: number;
      api?: { perMinute?: number; newAddressesPerHour?: number };
      /** 稍后提醒里"早上""晚些时候"是几点：从零点起的分钟数 */
      snooze?: { morning?: number; evening?: number };
      /** 外部邮箱：兜底检查的间隔（分钟）、自己注册的微软应用编号（空字符串是改回用默认的） */
      external?: { interval?: number; clientId?: string };
    }) => call(api.settings.$patch({ json: patch })),
    // 点了就该立刻变的几项，先改页面上的，等服务器回来再对一遍。
    // 白名单：以后新加一组"点保存才生效"的设置（像新建邮箱那组）不会被顺手先改到页面上
    onMutate: ({ blockRemoteImages, trashDays, filesLimitGb, searchSegment, cleanup }) => {
      const simple: Partial<ServerSettings> = {};
      if (blockRemoteImages !== undefined) simple.blockRemoteImages = blockRemoteImages;
      if (trashDays !== undefined) simple.trashDays = trashDays;
      if (filesLimitGb !== undefined) simple.filesLimitGb = filesLimitGb;
      if (searchSegment !== undefined) simple.searchSegment = searchSegment;
      if (Object.keys(simple).length === 0 && !cleanup) return;
      const previous = qc.getQueryData<ServerSettings>(keys.settings);
      qc.setQueryData<ServerSettings>(keys.settings, (current) =>
        current ? { ...current, ...simple, cleanup: { ...current.cleanup, ...cleanup } } : current,
      );
      return { previous };
    },
    onSuccess: (saved, patch) => {
      qc.setQueryData<ServerSettings>(keys.settings, saved);
      // 附件存储的额度改了，用量那一栏要按新的数重算
      if (patch.filesLimitGb !== undefined) void qc.invalidateQueries({ queryKey: keys.storage });
      // 搜索结果是按旧的"往前查多少封"算的，而且搜索列表是 static、invalidate 刷不动，所以直接删掉，下次打开重新搜
      if (patch.searchSegment !== undefined) qc.removeQueries({ queryKey: keys.lists, predicate: isSearchList });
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
 */
function refreshIdentity(qc: QueryClient) {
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
    mutationFn: ({ zoneId, ...input }: { zoneId: string; overwrite?: boolean }) =>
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
