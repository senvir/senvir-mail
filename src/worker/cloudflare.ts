/**
 * 调 Cloudflare 接口的薄封装，只包了"自动配置收信"和"转发目标"要用到的那几个。
 * 密钥每次由调用方传进来：这里不存、不打日志，出错信息里也不带它。
 */

const API = "https://api.cloudflare.com/client/v4";

/** 一次最多翻几页（每页 50 个）。域名、转发目标都远到不了这个数，只是防止没完没了地翻 */
const MAX_PAGES = 4;

export class CloudflareError extends Error {
  constructor(
    /** HTTP 状态码；0 = 没连上 Cloudflare */
    readonly status: number,
    /** Cloudflare 给的错误码（第一条），没有就是 0 */
    readonly code: number,
    /** Cloudflare 给的原话（英文） */
    readonly detail: string,
  ) {
    super(`cloudflare ${status}/${code}: ${detail}`);
    this.name = "CloudflareError";
  }

  /**
   * 密钥本身不能用：格式不对、过期了、被撤销了。实测（2026-12）：
   * 格式不对回 400 / 6003；格式对但不存在回 403 / 9109 "Invalid access token"。
   * 注意 9109 还有另一个意思——"Unauthorized to access requested resource"，那是密钥没问题、只是权限不够，
   * 所以 9109 要再看一眼原话才能分清。
   */
  get badToken(): boolean {
    return (
      this.status === 401 ||
      [1000, 6003, 6111, 10001].includes(this.code) ||
      (this.code === 9109 && /invalid access token/i.test(this.detail))
    );
  }

  /** 密钥是好的，但没有做这件事的权限 */
  get forbidden(): boolean {
    return this.status === 403 && !this.badToken;
  }

  /** 域名上已经有别家邮箱服务的收信记录（MX），Cloudflare 不肯接管 */
  get mxConflict(): boolean {
    return this.code === 2008;
  }
}

interface Envelope<T> {
  success?: boolean;
  result?: T;
  errors?: { code?: number; message?: string }[];
  result_info?: { total_pages?: number };
}

async function request<T>(token: string, path: string, init: RequestInit = {}): Promise<Envelope<T>> {
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${token}`, ...(init.body ? { "content-type": "application/json" } : {}) },
    });
  } catch {
    throw new CloudflareError(0, 0, "network error");
  }
  const body = (await res.json().catch(() => null)) as Envelope<T> | null;
  if (!res.ok || !body?.success) {
    const first = body?.errors?.[0];
    throw new CloudflareError(res.status, first?.code ?? 0, first?.message ?? `HTTP ${res.status}`);
  }
  return body;
}

async function call<T>(token: string, path: string, init?: RequestInit): Promise<T> {
  return (await request<T>(token, path, init)).result as T;
}

/** 把一个分页的列表接口翻完 */
async function listAll<T>(token: string, path: string): Promise<T[]> {
  const items: T[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const body = await request<T[]>(token, `${path}${path.includes("?") ? "&" : "?"}per_page=50&page=${page}`);
    items.push(...(body.result ?? []));
    if (page >= (body.result_info?.total_pages ?? 1)) break;
  }
  return items;
}

export interface CfZone {
  id: string;
  name: string;
  /** active 才能配收信；pending 是域名还没在 Cloudflare 生效 */
  status: string;
  account: { id: string; name: string };
}

/** 这把密钥看得到的域名 */
export function listZones(token: string): Promise<CfZone[]> {
  return listAll<CfZone>(token, "/zones");
}

/**
 * 检查一把密钥能不能用：拿它去读一下域名列表（只要 1 条），读不了就抛 CloudflareError。
 * 不用 Cloudflare 那个专门的"验证密钥"接口：它分"个人密钥"和"账号密钥"两个地址，问错了地方好密钥也会被说成无效。
 */
export async function checkToken(token: string): Promise<void> {
  await request<CfZone[]>(token, "/zones?per_page=1");
}

export function getZone(token: string, zoneId: string): Promise<CfZone> {
  return call<CfZone>(token, `/zones/${zoneId}`);
}

export interface CfRouting {
  enabled: boolean;
  /** ready = 收信需要的 DNS 记录都在；别的值都算还没配好 */
  status: string;
}

export function getRouting(token: string, zoneId: string): Promise<CfRouting> {
  return call<CfRouting>(token, `/zones/${zoneId}/email/routing`);
}

/**
 * 给域名开通邮件路由，并加上收信需要的 DNS 记录（MX、SPF、DKIM）。
 * 主域名要发空的请求体：带上域名反而会报"必须是子域名"（第一步实测）。
 */
export function enableRouting(token: string, zoneId: string): Promise<CfRouting> {
  return call<CfRouting>(token, `/zones/${zoneId}/email/routing/dns`, { method: "POST" });
}

export interface CfRuleAction {
  /** worker = 交给一个 Worker；forward = 转发到邮箱；drop = 丢弃 */
  type: string;
  value?: string[];
}

export interface CfCatchAll {
  enabled: boolean;
  actions: CfRuleAction[];
}

/** 域名的"任意前缀都收"规则（没匹配上别的规则的信都走它） */
export function getCatchAll(token: string, zoneId: string): Promise<CfCatchAll> {
  return call<CfCatchAll>(token, `/zones/${zoneId}/email/routing/rules/catch_all`);
}

/** 把"任意前缀都收"指到一个 Worker 上 */
export function setCatchAllToWorker(token: string, zoneId: string, worker: string): Promise<CfCatchAll> {
  return call<CfCatchAll>(token, `/zones/${zoneId}/email/routing/rules/catch_all`, {
    method: "PUT",
    body: JSON.stringify({
      name: `catch-all to ${worker}`,
      enabled: true,
      matchers: [{ type: "all" }],
      actions: [{ type: "worker", value: [worker] }],
    }),
  });
}

export interface CfAddress {
  id: string;
  email: string;
  /** 通过验证的时间；还没点验证邮件里的链接时是 null */
  verified: string | null;
}

/** 账号里的转发目标地址（一个账号最多 200 个） */
export function listAddresses(token: string, accountId: string): Promise<CfAddress[]> {
  return listAll<CfAddress>(token, `/accounts/${accountId}/email/routing/addresses`);
}

/** 加一个转发目标地址。Cloudflare 会给它发一封验证邮件，点了里面的链接才算数 */
export function createAddress(token: string, accountId: string, email: string): Promise<CfAddress> {
  return call<CfAddress>(token, `/accounts/${accountId}/email/routing/addresses`, {
    method: "POST",
    body: JSON.stringify({ email }),
  });
}
