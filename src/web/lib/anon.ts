import { type InfiniteData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api, call } from "@/lib/api";
import { fetchFile, type MailFiles } from "@/lib/mail-files";
import { usePollInterval } from "@/lib/realtime";

/**
 * 临时邮箱页的数据层。必须登录；地址列表就是所有临时地址。
 */

const CURRENT_STORAGE = "senvir-mail:anon-current";

/** 上次在看哪个地址：记在本地，下次打开接着看 */
export function readCurrentAddress(): number | null {
  try {
    const id = Number(localStorage.getItem(CURRENT_STORAGE));
    return Number.isInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

export function rememberCurrentAddress(id: number) {
  try {
    localStorage.setItem(CURRENT_STORAGE, String(id));
  } catch {
    // 记不住也不影响使用
  }
}

/** 新地址用哪个域名：这次挑过的优先，否则用设置里的默认域名，再否则用第一个 */
export function pickedAnonDomain<T extends { id: number }>(
  domains: readonly T[],
  chosenId: number | null,
  defaultDomainId: number | null,
): T | undefined {
  return (
    domains.find((item) => item.id === chosenId) ?? domains.find((item) => item.id === defaultDomainId) ?? domains[0]
  );
}

export const anonKeys = {
  all: ["anon"] as const,
  state: ["anon", "state"] as const,
  addresses: ["anon", "addresses"] as const,
  messages: ["anon", "messages"] as const,
  messagesOf: (addressId: number) => ["anon", "messages", addressId] as const,
  message: (id: number) => ["anon", "message", id] as const,
};

const fetchState = () => call(api.anon.state.$get());
const fetchAddresses = async () => (await call(api.anon.addresses.$get())).addresses;
const fetchMessages = (addressId: number, before: string | null) =>
  call(
    api.anon.addresses[":id"].messages.$get({
      param: { id: String(addressId) },
      query: before ? { before } : {},
    }),
  );
const fetchMessage = async (id: number) =>
  (await call(api.anon.messages[":id"].$get({ param: { id: String(id) } }))).message;

/** 临时邮箱页取原文和附件 */
export const anonFiles: MailFiles = {
  raw: (id, view) =>
    fetchFile(api.anon.messages[":id"].raw.$get({ param: { id: String(id) }, query: view ? { view: "1" } : {} })),
  attachment: (id, index) =>
    fetchFile(api.anon.messages[":id"].attachments[":index"].$get({ param: { id: String(id), index: String(index) } })),
};

export type AnonState = Awaited<ReturnType<typeof fetchState>>;
export type AnonAddress = Awaited<ReturnType<typeof fetchAddresses>>[number];
type AnonMailPage = Awaited<ReturnType<typeof fetchMessages>>;

export function useAnonState(enabled = true) {
  return useQuery({ queryKey: anonKeys.state, queryFn: fetchState, staleTime: 60_000, enabled });
}

export function useAnonAddresses(enabled: boolean) {
  return useQuery({
    queryKey: anonKeys.addresses,
    queryFn: fetchAddresses,
    enabled,
    refetchInterval: usePollInterval(),
  });
}

export function useAnonMessages(addressId: number | null) {
  return useInfiniteQuery({
    queryKey: anonKeys.messagesOf(addressId ?? 0),
    queryFn: ({ pageParam }) => fetchMessages(addressId ?? 0, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextBefore,
    enabled: addressId !== null,
    refetchInterval: usePollInterval(),
  });
}

export function useAnonMessage(id: number | null) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: anonKeys.message(id ?? 0),
    queryFn: async () => {
      const message = await fetchMessage(id ?? 0);
      // 服务器在取信的同时把它标成了已读：页面上的列表跟着改，地址旁边的"N 封新邮件"重新数
      qc.setQueriesData<InfiniteData<AnonMailPage>>({ queryKey: anonKeys.messages }, (data) =>
        data
          ? {
              ...data,
              pages: data.pages.map((page) => ({
                ...page,
                items: page.items.map((mail) => (mail.id === message.id ? { ...mail, isRead: true } : mail)),
              })),
            }
          : data,
      );
      void qc.invalidateQueries({ queryKey: anonKeys.addresses });
      return message;
    },
    enabled: id !== null,
    staleTime: 5 * 60_000,
  });
}

export function useGenerateAddress() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { domainId?: number; localPart?: string }) =>
      (await call(api.anon.addresses.$post({ json: input }))).address,
    onSuccess: (address) => {
      // 新地址先直接放到列表最前面，页面马上就能切过去；再重新拉一遍对一下
      qc.setQueriesData<AnonAddress[]>({ queryKey: anonKeys.addresses }, (list) => [
        address,
        ...(list ?? []).filter((item) => item.id !== address.id),
      ]);
      void qc.invalidateQueries({ queryKey: anonKeys.addresses });
    },
  });
}

export function useDeleteAnonAddress() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => call(api.anon.addresses[":id"].$delete({ param: { id: String(id) } })),
    onSuccess: (_data, id) => {
      qc.removeQueries({ queryKey: anonKeys.messagesOf(id) });
      return qc.invalidateQueries({ queryKey: anonKeys.addresses });
    },
  });
}
