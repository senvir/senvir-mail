import type {
  DeviceLoginCode,
  DevicePollResult,
  ExternalAdapter,
  ExternalChanges,
  ExternalMailRef,
  ExternalSyncState,
  ExternalTokens,
} from "../types";
import { ExternalError } from "../types";

/**
 * Outlook（微软个人账号）适配器，直接发请求给微软 Graph，不装官方 SDK。
 * 借 Thunderbird 公开的应用编号走输码登录（用户不用自己去微软注册应用）；以后可以换成自己的编号。
 */

/** Thunderbird 在微软登记的应用编号（只登记了 localhost 这类跳回地址，所以只能输码登录） */
export const OUTLOOK_CLIENT_ID = "9e5f94bc-e8a4-4e73-b8be-63364c29d753";

const AUTHORITY = "https://login.microsoftonline.com/consumers/oauth2/v2.0";
const GRAPH = "https://graph.microsoft.com/v1.0";
/** 只读邮件；openid、email 用来从 id_token 里拿到这个号的地址和账号 ID；offline_access 才会给刷新令牌 */
const SCOPE = "offline_access openid email https://graph.microsoft.com/Mail.Read";
const REQUEST_TIMEOUT_MS = 20_000;
/** 收件箱和垃圾箱都收：网站发的验证码经常进垃圾箱 */
const FOLDERS = [
  { key: "inbox", path: "inbox" },
  { key: "junk", path: "junkemail" },
] as const;

interface TokenBody {
  access_token?: unknown;
  refresh_token?: unknown;
  expires_in?: unknown;
  id_token?: unknown;
  error?: unknown;
}

interface DeltaItem {
  id?: string;
  "@odata.type"?: string;
  "@removed"?: unknown;
  receivedDateTime?: string;
  from?: { emailAddress?: { address?: string } };
}

interface DeltaBody {
  value?: DeltaItem[];
  "@odata.nextLink"?: string;
  "@odata.deltaLink"?: string;
}

const timeout = () => AbortSignal.timeout(REQUEST_TIMEOUT_MS);

async function postToken(params: URLSearchParams): Promise<{ status: number; body: TokenBody }> {
  let res: Response;
  try {
    res = await fetch(`${AUTHORITY}/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: params,
      signal: timeout(),
    });
  } catch {
    throw new ExternalError("network");
  }
  // 微软那边 5xx：暂时不可用，下次再试
  if (res.status >= 500) throw new ExternalError("server");
  const body = (await res.json().catch(() => ({}))) as TokenBody;
  return { status: res.status, body };
}

function tokensOf(body: TokenBody, fallbackRefresh?: string): ExternalTokens | null {
  if (typeof body.access_token !== "string") return null;
  const refreshToken = typeof body.refresh_token === "string" ? body.refresh_token : fallbackRefresh;
  if (!refreshToken) return null;
  const seconds = Number(body.expires_in);
  return {
    accessToken: body.access_token,
    refreshToken,
    expiresAt: Date.now() + (Number.isFinite(seconds) && seconds > 0 ? seconds : 3600) * 1000,
  };
}

/** 读 id_token 里那一段明文（从微软令牌接口直接拿到的，走的是 TLS，不用验签） */
function idTokenClaims(idToken: unknown): Record<string, unknown> {
  if (typeof idToken !== "string") return {};
  try {
    const payload = idToken.split(".")[1] ?? "";
    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const bytes = Uint8Array.from(atob(padded), (ch) => ch.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** 发一个 Graph 读请求；401、429、503、410 都翻成对应的错误码交给外面处理 */
async function graphGet(url: string, accessToken: string): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, {
      headers: { authorization: `Bearer ${accessToken}`, prefer: 'IdType="ImmutableId"' },
      signal: timeout(),
    });
  } catch {
    throw new ExternalError("network");
  }
  if (res.ok) return res;
  const status = res.status;
  const body = await res.text().catch(() => "");
  if (status === 401) throw new ExternalError("unauthorized");
  if (status === 429) throw new ExternalError("rate_limited");
  // 所有 5xx 都是暂时性问题：这一轮不前进，下次再试
  if (status >= 500) throw new ExternalError("server");
  if (status === 410 || /syncStateNotFound|ResyncRequired/i.test(body)) throw new ExternalError("resync");
  if (status === 404) throw new ExternalError("not_found");
  throw new ExternalError("http", `graph ${status}`);
}

/** 第一次查（还没有增量位置）：只查接入时间之后收到的信 */
function initialDeltaUrl(path: string, since: Date): string {
  const filter = encodeURIComponent(`receivedDateTime ge ${since.toISOString()}`);
  return `${GRAPH}/me/mailFolders/${path}/messages/delta?$top=50&$select=id,receivedDateTime,from&$filter=${filter}`;
}

function collect(items: DeltaItem[] | undefined, folder: "inbox" | "junk", since: Date, out: ExternalMailRef[]) {
  for (const item of items ?? []) {
    // 被删掉的、改动过的旧信都会出现在增量结果里：只要接入之后收到的、还在的信
    if (!item.id || item["@removed"]) continue;
    if (item["@odata.type"] && item["@odata.type"] !== "#microsoft.graph.message") continue;
    const at = item.receivedDateTime ? new Date(item.receivedDateTime) : null;
    if (!at || Number.isNaN(at.getTime()) || at.getTime() < since.getTime()) continue;
    out.push({ id: item.id, receivedAt: at, from: item.from?.emailAddress?.address ?? "", junk: folder === "junk" });
  }
}

export const outlookAdapter: ExternalAdapter = {
  provider: "outlook",

  async startDeviceLogin(clientId: string): Promise<DeviceLoginCode> {
    let res: Response;
    try {
      res = await fetch(`${AUTHORITY}/devicecode`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ client_id: clientId, scope: SCOPE }),
        signal: timeout(),
      });
    } catch {
      throw new ExternalError("network");
    }
    if (res.status >= 500) throw new ExternalError("server");
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok || typeof body.device_code !== "string" || typeof body.user_code !== "string") {
      throw new ExternalError("http", `devicecode ${res.status}`);
    }
    const expiresIn = Number(body.expires_in);
    const interval = Number(body.interval);
    return {
      deviceCode: body.device_code,
      userCode: body.user_code,
      verificationUri:
        typeof body.verification_uri === "string" ? body.verification_uri : "https://www.microsoft.com/link",
      expiresIn: Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : 900,
      interval: Number.isFinite(interval) && interval > 0 ? interval : 5,
      message: typeof body.message === "string" ? body.message : "",
    };
  },

  async pollDeviceLogin(clientId: string, deviceCode: string, interval: number): Promise<DevicePollResult> {
    const { status, body } = await postToken(
      new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:device_code",
        client_id: clientId,
        device_code: deviceCode,
      }),
    );
    if (status === 200) {
      const tokens = tokensOf(body);
      const claims = idTokenClaims(body.id_token);
      const address =
        typeof claims.email === "string"
          ? claims.email
          : typeof claims.preferred_username === "string"
            ? claims.preferred_username
            : typeof claims.upn === "string"
              ? claims.upn
              : null;
      if (!tokens || !address?.includes("@")) return { status: "error", code: "login_failed" };
      const accountId =
        typeof claims.oid === "string" ? claims.oid : typeof claims.sub === "string" ? claims.sub : null;
      return { status: "done", tokens, address: address.toLowerCase(), accountId };
    }
    const code = typeof body.error === "string" ? body.error : "";
    if (code === "authorization_pending") return { status: "pending", interval };
    if (code === "slow_down") return { status: "pending", interval: interval + 5 };
    if (code === "expired_token") return { status: "expired" };
    if (code === "access_denied" || code === "authorization_declined") return { status: "error", code };
    return { status: "error", code: code || "login_failed" };
  },

  async refreshTokens(clientId: string, refreshToken: string): Promise<ExternalTokens> {
    // 不传 scope：沿用当初授权给这个刷新令牌的权限（传了反而要求是原来权限的子集）
    const { status, body } = await postToken(
      new URLSearchParams({
        grant_type: "refresh_token",
        client_id: clientId,
        refresh_token: refreshToken,
      }),
    );
    const tokens = status === 200 ? tokensOf(body, refreshToken) : null;
    if (tokens) return tokens;
    const code = typeof body.error === "string" ? body.error : "";
    // 改了密码、在微软那边撤销了授权、太久没用：都要重新授权
    if (code === "invalid_grant" || code === "interaction_required" || code === "consent_required") {
      throw new ExternalError("invalid_grant", code);
    }
    if (status === 429) throw new ExternalError("rate_limited");
    throw new ExternalError("http", `token ${status} ${code}`);
  },

  async fetchNewMessages(accessToken: string, state: ExternalSyncState, since: Date): Promise<ExternalChanges> {
    let inboxDelta = state.inboxDelta;
    let junkDelta = state.junkDelta;
    const messages: ExternalMailRef[] = [];
    for (const folder of FOLDERS) {
      const known = folder.key === "inbox" ? state.inboxDelta : state.junkDelta;
      let url: string | undefined = known ?? initialDeltaUrl(folder.path, since);
      let nextDelta: string | null = null;
      while (url) {
        const body = (await (await graphGet(url, accessToken)).json()) as DeltaBody;
        collect(body.value, folder.key, since, messages);
        if (body["@odata.deltaLink"]) nextDelta = body["@odata.deltaLink"];
        url = body["@odata.nextLink"];
      }
      if (!nextDelta) throw new ExternalError("http", "delta link missing");
      if (folder.key === "inbox") inboxDelta = nextDelta;
      else junkDelta = nextDelta;
    }
    return { messages, state: { inboxDelta, junkDelta } };
  },

  async fetchRawMessage(accessToken: string, id: string): Promise<Response> {
    return graphGet(`${GRAPH}/me/messages/${encodeURIComponent(id)}/$value`, accessToken);
  },

  canPush(): boolean {
    return true;
  },
};
