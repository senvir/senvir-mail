import { type InfiniteData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";

import { api, call } from "@/lib/api";
import { fetchFile, type MailFiles } from "@/lib/mail-files";
import { usePollInterval } from "@/lib/realtime";
import { randomToken } from "../../shared/random";
import { cleanAnonKeys } from "../../shared/rules";

/**
 * 匿名页的数据层。
 *
 * 访客没有账号，靠"设备钥匙"认人：浏览器第一次用时自己生成一串随机字符存在本地，
 * 每次请求带上它，服务器只记它的摘要，新生成的地址就归这把钥匙。
 * "找回链接"就是把钥匙放在网址 # 后面（# 后面的内容不会发给服务器，也不会进别的网站的来源记录）；
 * 另一台设备打开链接后把这些钥匙也存下来，就能看到同一批邮箱。服务器上不做任何合并。
 */

const KEYS_STORAGE = "senvir-mail:anon-keys";
const CURRENT_STORAGE = "senvir-mail:anon-current";
/** 找回链接里钥匙的写法：#k=钥匙1.钥匙2 */
const HASH_PREFIX = "#k=";

/** 设备钥匙是 16 字节的随机串（格式见 rules.ts 的 ANON_KEY） */
const newKey = () => randomToken(16);

function readKeys(): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEYS_STORAGE) ?? "[]");
    return Array.isArray(stored) ? cleanAnonKeys(stored) : [];
  } catch {
    return [];
  }
}

/** 这台设备的钥匙。第一把是它自己的（新地址记在它下面），后面是从找回链接里拿到的 */
let deviceKeys: string[] = readKeys();
const keyListeners = new Set<() => void>();

function saveKeys(next: string[]) {
  deviceKeys = next;
  try {
    localStorage.setItem(KEYS_STORAGE, JSON.stringify(next));
  } catch {
    // 存不进（比如浏览器禁用了本地存储）就只在这次打开期间有效
  }
  for (const listener of keyListeners) listener();
}

/** 确保这台设备有自己的钥匙（没有就生成一把）。先看一眼本地存储：另一个标签页可能刚生成过 */
export function ensureDeviceKey() {
  if (deviceKeys.length > 0) return;
  const stored = readKeys();
  saveKeys(stored.length > 0 ? stored : [newKey()]);
}

// 另一个标签页改了钥匙（生成了第一把，或者打开了找回链接）时跟上：
// 不然两个标签页各用各的钥匙，后存的盖掉先存的，先那个标签页里生成的地址关掉以后就找不回来了
window.addEventListener("storage", (event) => {
  if (event.key !== KEYS_STORAGE) return;
  deviceKeys = readKeys();
  for (const listener of keyListeners) listener();
});

/**
 * 把找回链接里的钥匙加到这台设备上，返回新加了几把。
 * 自己的钥匙永远排第一；总数有上限，超了就丢掉最早加进来的那些。
 */
function importKeys(hash: string): number {
  const incoming = cleanAnonKeys(hash.slice(HASH_PREFIX.length).split(".")).filter((key) => !deviceKeys.includes(key));
  if (incoming.length === 0) return 0;
  const [own = newKey(), ...others] = deviceKeys;
  saveKeys(cleanAnonKeys([own, ...incoming, ...others]));
  return incoming.length;
}

/**
 * 打开的是找回链接的话：把里面的钥匙收下，再把地址栏里的钥匙抹掉（免得它留在那儿被截图、被转发出去）。
 * 页面一加载就做，只做这一次；值是这次新加了几把钥匙，0 表示打开的不是找回链接，或者这些钥匙本来就有。
 */
export const recoveredKeys: number = (() => {
  const hash = window.location.hash;
  if (!hash.startsWith(HASH_PREFIX)) return 0;
  const added = importKeys(hash);
  try {
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  } catch {
    // 改不了地址栏也不影响使用
  }
  return added;
})();

/** 找回链接：在另一台设备上打开，就能看到这台设备上的邮箱（同样要先输口令） */
export const recoveryLink = () => `${window.location.origin}/${HASH_PREFIX}${deviceKeys.join(".")}`;

export function useDeviceKeys(): readonly string[] {
  return useSyncExternalStore(
    (listener) => {
      keyListeners.add(listener);
      return () => keyListeners.delete(listener);
    },
    () => deviceKeys,
  );
}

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

/** 每个匿名接口的请求都带上钥匙 */
const withKeys = () => (deviceKeys.length > 0 ? { headers: { Authorization: `Keys ${deviceKeys.join(".")}` } } : {});

export const anonKeys = {
  all: ["anon"] as const,
  state: ["anon", "state"] as const,
  addresses: ["anon", "addresses"] as const,
  messages: ["anon", "messages"] as const,
  messagesOf: (addressId: number) => ["anon", "messages", addressId] as const,
  message: (id: number) => ["anon", "message", id] as const,
};

const fetchState = () => call(api.anon.state.$get());
const fetchAddresses = async () => (await call(api.anon.addresses.$get(undefined, withKeys()))).addresses;
const fetchMessages = (addressId: number, before: string | null) =>
  call(
    api.anon.addresses[":id"].messages.$get(
      { param: { id: String(addressId) }, query: before ? { before } : {} },
      withKeys(),
    ),
  );
const fetchMessage = async (id: number) =>
  (await call(api.anon.messages[":id"].$get({ param: { id: String(id) } }, withKeys()))).message;

/** 匿名页取原文和附件：和别的匿名接口一样带着钥匙 */
export const anonFiles: MailFiles = {
  raw: (id, view) =>
    fetchFile(
      api.anon.messages[":id"].raw.$get({ param: { id: String(id) }, query: view ? { view: "1" } : {} }, withKeys()),
    ),
  attachment: (id, index) =>
    fetchFile(
      api.anon.messages[":id"].attachments[":index"].$get(
        { param: { id: String(id), index: String(index) } },
        withKeys(),
      ),
    ),
};

export type AnonState = Awaited<ReturnType<typeof fetchState>>;
export type AnonAddress = Awaited<ReturnType<typeof fetchAddresses>>[number];
type AnonMailPage = Awaited<ReturnType<typeof fetchMessages>>;

export function useAnonState(enabled = true) {
  return useQuery({ queryKey: anonKeys.state, queryFn: fetchState, staleTime: 60_000, enabled });
}

export function useAnonAddresses(enabled: boolean) {
  const keys = useDeviceKeys();
  return useQuery({
    // 钥匙变了（打开了找回链接）就是另一批地址
    queryKey: [...anonKeys.addresses, keys.join(".")],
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

export function useUnlock() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (passphrase: string) => call(api.anon.unlock.$post({ json: { passphrase } })),
    onSuccess: () => qc.invalidateQueries({ queryKey: anonKeys.state }),
  });
}

export function useGenerateAddress() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { domainId?: number; localPart?: string; turnstileToken?: string }) =>
      (await call(api.anon.addresses.$post({ json: input }, withKeys()))).address,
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
    mutationFn: (id: number) => call(api.anon.addresses[":id"].$delete({ param: { id: String(id) } }, withKeys())),
    onSuccess: (_data, id) => {
      qc.removeQueries({ queryKey: anonKeys.messagesOf(id) });
      return qc.invalidateQueries({ queryKey: anonKeys.addresses });
    },
  });
}
