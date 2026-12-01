import {
  type InfiniteData,
  type QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import { api, call } from "@/lib/api";
import { usePollInterval } from "@/lib/realtime";
import { POOL_DELETE_MAX } from "../../shared/rules";

/** 邮件列表看的是哪一处：全部长期邮箱、回收站，或者某一个邮箱 */
export type MailScope = { kind: "all" } | { kind: "trash" } | { kind: "mailbox"; id: number };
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
  /** 侧栏上"未认领""匿名池"旁边的数字 */
  counts: ["counts"] as const,
  settings: ["settings"] as const,
  lists: ["messages", "list"] as const,
  list: (scope: MailScope, filter: MailFilter, q: string) => ["messages", "list", scopeKey(scope), filter, q] as const,
  detail: (id: number) => ["messages", "detail", id] as const,
  pool: ["pool"] as const,
  poolList: (q: string) => ["pool", "list", q] as const,
  poolAddress: (id: number) => ["pool", "address", id] as const,
  unclaimed: ["unclaimed"] as const,
  unclaimedList: (q: string) => ["unclaimed", "list", q] as const,
  unclaimedAddress: (id: number) => ["unclaimed", "address", id] as const,
};

const fetchAuth = () => call(api.auth.state.$get());
const fetchHealth = () => call(api.health.$get());
const fetchDomains = async () => (await call(api.domains.$get())).domains;
const fetchMailboxes = async () => (await call(api.mailboxes.$get())).mailboxes;
const fetchCounts = () => call(api.mailboxes.counts.$get());
const fetchSettings = () => call(api.settings.$get());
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

export type AuthState = Awaited<ReturnType<typeof fetchAuth>>;
export type Domain = Awaited<ReturnType<typeof fetchDomains>>[number];
export type DomainPurpose = Domain["purpose"];
export type Mailbox = Awaited<ReturnType<typeof fetchMailboxes>>[number];
export type UnknownPolicy = Domain["unknownPolicy"];
export type ServerSettings = Awaited<ReturnType<typeof fetchSettings>>;
export type AnonSettings = ServerSettings["anon"];
export type MailPage = Awaited<ReturnType<typeof fetchList>>;
export type MailItem = MailPage["items"][number];
export type MailDetail = Awaited<ReturnType<typeof fetchDetail>>;
export type PoolPage = Awaited<ReturnType<typeof fetchPool>>;
export type PoolItem = PoolPage["items"][number];
export type UnclaimedGroup = Awaited<ReturnType<typeof fetchUnclaimed>>["groups"][number];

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

export function useCounts() {
  return useQuery({ queryKey: keys.counts, queryFn: fetchCounts, refetchInterval: usePollInterval() });
}

export function useServerSettings() {
  return useQuery({ queryKey: keys.settings, queryFn: fetchSettings, staleTime: 5 * 60_000 });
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

export function usePoolList(q: string) {
  return useInfiniteQuery({
    queryKey: keys.poolList(q),
    queryFn: ({ pageParam }) => fetchPool(q, pageParam),
    initialPageParam: null as number | null,
    getNextPageParam: (last) => last.nextBefore,
    refetchInterval: usePollInterval(),
  });
}

export function usePoolAddress(id: number) {
  return useQuery({ queryKey: keys.poolAddress(id), queryFn: () => fetchPoolAddress(id) });
}

export function useUnclaimedList(q: string) {
  return useQuery({
    queryKey: keys.unclaimedList(q),
    queryFn: () => fetchUnclaimed(q),
    refetchInterval: usePollInterval(),
  });
}

export function useUnclaimedAddress(id: number) {
  return useQuery({ queryKey: keys.unclaimedAddress(id), queryFn: () => fetchUnclaimedAddress(id) });
}

/** 来了新邮件（或者实时连接断过又连上）之后，后台要重新拉的那几样 */
export function refreshAfterMail(qc: QueryClient) {
  for (const queryKey of [keys.lists, keys.mailboxes, keys.counts, keys.pool, keys.unclaimed]) {
    void qc.invalidateQueries({ queryKey });
  }
}

/**
 * 匿名池、未认领里的地址变了（删除、转正、认领）之后要重新拉的。
 * 等邮箱列表拉回来才算完：转正、认领之后页面会跳到新邮箱，那时侧栏里得已经有它。
 */
function refreshAddresses(qc: QueryClient) {
  for (const queryKey of [keys.pool, keys.unclaimed, keys.counts, keys.lists]) {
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
  });
}

/** 匿名地址转成长期邮箱 */
export function usePromoteAddress() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => call(api.pool[":id"].promote.$post({ param: { id: String(id) } })),
    onSuccess: () => refreshAddresses(qc),
  });
}

export function useDeletePoolAddresses() {
  const qc = useQueryClient();
  return useMutation({
    // 服务端一次最多收 POOL_DELETE_MAX 个，选得更多就分几次发
    mutationFn: async (ids: number[]) => {
      for (let i = 0; i < ids.length; i += POOL_DELETE_MAX) {
        await call(api.pool.delete.$post({ json: { ids: ids.slice(i, i + POOL_DELETE_MAX) } }));
      }
    },
    onSettled: () => refreshAddresses(qc),
  });
}

/** 未认领的地址建成正式邮箱 */
export function useClaimAddress() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, memo }: { id: number; memo: string }) =>
      call(api.unclaimed[":id"].claim.$post({ param: { id: String(id) }, json: { memo } })),
    onSuccess: () => refreshAddresses(qc),
  });
}

export function useDeleteUnclaimed() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => call(api.unclaimed[":id"].$delete({ param: { id: String(id) } })),
    onSuccess: () => refreshAddresses(qc),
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
      // 侧边栏的未读数要跟着变；星标不影响未读数，就不用重新数
      if (action !== "star" && action !== "unstar") void qc.invalidateQueries({ queryKey: keys.mailboxes });
      if (error || (movesMail(action) && !quiet)) void qc.invalidateQueries({ queryKey: keys.lists });
      // 未认领旁边的邮件数：邮件进出回收站时会变
      if (movesMail(action)) void qc.invalidateQueries({ queryKey: keys.counts });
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
    mutationFn: ({ id, ...patch }: { id: number; memo?: string; paused?: boolean }) =>
      call(api.mailboxes[":id"].$patch({ param: { id: String(id) }, json: patch })),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.mailboxes }),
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

export const fetchMailboxStats = (id: number) => call(api.mailboxes[":id"].stats.$get({ param: { id: String(id) } }));

export function useCreateDomain() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; purpose: DomainPurpose }) => call(api.domains.$post({ json: input })),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.domains }),
  });
}

export function useUpdateDomain() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...patch }: { id: number; purpose?: DomainPurpose; unknownPolicy?: UnknownPolicy }) =>
      call(api.domains[":id"].$patch({ param: { id: String(id) }, json: patch })),
    onSettled: () => qc.invalidateQueries({ queryKey: keys.domains }),
  });
}

export function useDeleteDomain() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => call(api.domains[":id"].$delete({ param: { id: String(id) } })),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.domains }),
  });
}

/** 匿名页设置里能改的项。人机验证的私钥只能写、不能读，所以单独有一项 turnstileSecret */
export type AnonSettingsPatch = Partial<Omit<AnonSettings, "turnstileHasSecret">> & { turnstileSecret?: string };

/** 改设置：只传要改的那几项，服务器返回改完后的全部设置 */
export function useUpdateSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: { blockRemoteImages?: boolean; anon?: AnonSettingsPatch }) =>
      call(api.settings.$patch({ json: patch })),
    // 开关类的设置点了就该立刻变，先改页面上的，等服务器回来再对一遍
    onMutate: ({ blockRemoteImages }) => {
      if (blockRemoteImages === undefined) return;
      qc.setQueryData<ServerSettings>(keys.settings, (current) =>
        current ? { ...current, blockRemoteImages } : current,
      );
    },
    onSuccess: (saved) => {
      qc.setQueryData<ServerSettings>(keys.settings, saved);
      // 匿名页的口令、域名、人机验证可能变了
      void qc.invalidateQueries({ queryKey: ["anon"] });
    },
    onError: () => qc.invalidateQueries({ queryKey: keys.settings }),
  });
}

/**
 * 设密码和登录：成功后重新问一遍登录状态，页面就从登录页换成后台。
 * 匿名页那边"我现在算谁"也跟着变了（登录后不用口令），一起作废。
 */
function refreshIdentity(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: ["anon"] });
  return qc.invalidateQueries({ queryKey: keys.auth });
}

export function useSetupPassword() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (password: string) => call(api.auth.setup.$post({ json: { password } })),
    onSuccess: () => refreshIdentity(qc),
  });
}

export function useLogin() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (password: string) => call(api.auth.login.$post({ json: { password } })),
    onSuccess: () => refreshIdentity(qc),
  });
}

export function useLogout() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => call(api.auth.logout.$post()),
    onSuccess: () => {
      qc.setQueryData<AuthState>(keys.auth, { setupDone: true, authed: false });
      // 退出后把缓存里的邮件、邮箱都清掉，不留在这台设备的内存里
      qc.removeQueries({ predicate: (query) => query.queryKey[0] !== "auth" });
    },
  });
}
