import type { ExternalProvider } from "../db/schema";

/**
 * 外部邮箱适配器的公共类型。每种邮箱（Outlook，以后的 IMAP 等）各写一个适配器：
 * 怎么登录拿凭证、怎么查新信、怎么取原信、能不能推送。列表、调度、入库这些公共部分只写一份。
 */

/** 拿到的令牌。refreshToken 每次刷新都会换新的，拿到就要存回去 */
export interface ExternalTokens {
  accessToken: string;
  refreshToken: string;
  /** 访问令牌到什么时候过期（毫秒时间戳） */
  expiresAt: number;
}

/** 输码登录：微软给的码和网址。deviceCode 只在服务端用，不给页面 */
export interface DeviceLoginCode {
  deviceCode: string;
  userCode: string;
  verificationUri: string;
  /** 码多少秒后过期 */
  expiresIn: number;
  /** 隔几秒问一次微软登录好没有 */
  interval: number;
  message: string;
}

export type DevicePollResult =
  | { status: "pending"; interval: number }
  | { status: "expired" }
  | { status: "error"; code: string }
  | { status: "done"; tokens: ExternalTokens; address: string; accountId: string | null };

/** 复制网址授权：授权网址，加只在服务端留着的 PKCE 校验串和 state */
export interface UrlLoginStart {
  url: string;
  verifier: string;
  state: string;
}

/** 查新信时拿到的一封新信：先拿到清单，再按 id 去取原信 */
export interface ExternalMailRef {
  /** 对方那边的邮件编号（Outlook 用不可变 ID，在文件夹之间挪动也不变）。入库时用它去重 */
  id: string;
  /** 对方收到这封信的时间。收信时间以它为准 */
  receivedAt: Date;
  /** 发件人地址，邮件头里没有发件人时作备用 */
  from: string;
  /** 是不是在垃圾箱里收到的 */
  junk: boolean;
}

/** 下次从哪儿接着查：每个文件夹各自的增量位置（Outlook 是 deltaLink）；还没查过是 null */
export interface ExternalSyncState {
  inboxDelta: string | null;
  junkDelta: string | null;
}

export interface ExternalChanges {
  messages: ExternalMailRef[];
  state: ExternalSyncState;
  /** 请求额度用完，没查完（state 里记着接着查的位置，下一轮从那里继续） */
  incomplete?: boolean;
}

/** 对方那边的新信订阅（推送） */
export interface ExternalSubscription {
  id: string;
  expiresAt: Date;
}

/**
 * 适配器出的错：
 * - invalid_grant：授权失效（改了密码、在微软那边撤销了授权），要重新授权；
 * - unauthorized：访问令牌被拒，换个新的再试；
 * - resync：增量位置失效了，这个文件夹从上一次同步的时间往前一点重新查；
 * - network / rate_limited / server：临时的问题，下次再试（server 是对方 5xx；
 *   rate_limited 是 429 和 503，带着对方要求等多久）；
 * - http：其余请求错误；not_found：要取的那封信（或资源）返回 404，已经被删或移走了；
 * - budget：这一轮的对外请求额度用完了，剩下的留给下一轮（不是对方的错）；
 * - client：对方不认我们用的应用编号（detail 是 CLIENT_PROBLEMS 里的一种），要去「高级」里看；
 * - no_mail_scope：导入的令牌授权范围里没有读邮件（刷新得动，但收不了信）
 */
export type ExternalErrorCode =
  | "invalid_grant"
  | "unauthorized"
  | "resync"
  | "network"
  | "rate_limited"
  | "server"
  | "not_found"
  | "http"
  | "budget"
  | "client"
  | "no_mail_scope";

/** 应用编号出问题的几种情况（界面按语言翻成白话，并指向「高级」） */
export const CLIENT_PROBLEMS = ["app_not_found", "public_client_off", "app_unsupported", "app_problem"] as const;
export type ClientProblem = (typeof CLIENT_PROBLEMS)[number];

export class ExternalError extends Error {
  constructor(
    readonly code: ExternalErrorCode,
    detail?: string,
    /** rate_limited 时：对方（Retry-After）要求等多久，毫秒；没说是 undefined */
    readonly retryAfterMs?: number,
  ) {
    super(detail ?? code);
    this.name = "ExternalError";
  }
}

/**
 * 一轮里还能发多少个对外请求。Workers 免费版一次调用最多 50 个对外请求（D1、DO、R2 不算），
 * 闹钟每次醒来、每次通知、每次"立即检查"各自一份额度，用完的活留给下一轮。
 */
export class RequestBudget {
  constructor(public left: number) {}

  /** 要发一个对外请求前先拿一份；拿不到就别发 */
  take = (): boolean => {
    if (this.left <= 0) return false;
    this.left -= 1;
    return true;
  };
}

export interface ExternalAdapter {
  readonly provider: ExternalProvider;
  /** 拿凭证：开始输码登录 */
  startDeviceLogin(clientId: string): Promise<DeviceLoginCode>;
  /** 拿凭证：问一次微软登录好没有（authorization_pending 时返回 pending） */
  pollDeviceLogin(clientId: string, deviceCode: string, interval: number): Promise<DevicePollResult>;
  /** 拿凭证：用刷新令牌换新的访问令牌（顺带换到新的刷新令牌） */
  refreshTokens(clientId: string, refreshToken: string): Promise<ExternalTokens>;
  /**
   * 拿凭证（批量导入）：用别处拿到的刷新令牌换一次新令牌来验证。换得动才算有效；授权里带 openid 才拿得到地址和账号 ID，
   * 没有就是 null（以导入行里写的地址为准）。令牌失效、不能读邮件、应用编号有问题都用 ExternalError 抛出
   */
  importToken(
    clientId: string,
    refreshToken: string,
  ): Promise<{ tokens: ExternalTokens; address: string | null; accountId: string | null }>;
  /** 拿凭证（输码用不了时的后备）：生成授权网址，用户登录后把跳回的整段网址粘回来。verifier、state 只在服务端存 */
  startUrlLogin(clientId: string): Promise<UrlLoginStart>;
  /** 拿凭证：从粘回来的网址里取出授权码换令牌。没有授权码、不是这次授权的、授权码用过了，都回 error */
  finishUrlLogin(
    clientId: string,
    pasted: string,
    session: { verifier: string; state: string },
  ): Promise<Exclude<DevicePollResult, { status: "pending" | "expired" }>>;
  /**
   * 查新信：从 state 接着往后查，增量位置还有效时只返回 since 之后收到的信：它一页一页接着给，期间收到的新信一封不漏，
   * 不管隔了多久；早于 since 的是旧信的变动（在对方那里被标已读、被挪动也会重新给出来），不收。
   * since 由调用方定：接入或恢复收信的时间，和"上次同步往前留一点余量"取晚的。
   * 只有"从头查"的时候才限制往前翻多远（fresh）：start 是这个文件夹还没有增量位置时的起点，
   * resync 是增量位置对方不认了（resync）、只重置这个文件夹时的起点，另一个文件夹照常接着查。不给就都是 since。
   * 每发一个请求前先调 take，拿不到就停下来，把接着查的位置记在 state 里（incomplete）。重复收到的信靠邮件编号去重
   */
  fetchNewMessages(
    accessToken: string,
    state: ExternalSyncState,
    since: Date,
    take?: () => boolean,
    fresh?: { start: Date; resync: Date },
  ): Promise<ExternalChanges>;
  /** 取原信：返回原始的 .eml 内容 */
  fetchRawMessage(accessToken: string, id: string): Promise<Response>;
  /** 能不能收推送；Outlook 可以 */
  canPush(): boolean;
  /** 推送：向对方订阅"新信到了"的通知。url 是接收地址（通知和生命周期通知共用），clientState 对方原样带回来用于核对 */
  createSubscription(accessToken: string, input: { url: string; clientState: string }): Promise<ExternalSubscription>;
  /** 推送：续订阅（同时也算重新授权），返回新的到期时间 */
  renewSubscription(accessToken: string, id: string): Promise<Date>;
  /** 推送：只重新授权，不续期 */
  reauthorizeSubscription(accessToken: string, id: string): Promise<void>;
  /** 推送：删订阅（已经不在了不算错） */
  deleteSubscription(accessToken: string, id: string): Promise<void>;
}

/**
 * 一轮里还能查多少次 D1。Workers 免费版一次调用最多查 50 次 D1（和对外请求各算各的，DO、R2 不受这个限制），
 * 一次调用（闹钟醒来、一次通知、一次"立即检查"）各自一份；用 countQueries 包一层数据库，之后每次查询都自动记数。
 */
export class QueryCounter {
  used = 0;
  constructor(readonly limit: number) {}

  get left(): number {
    return this.limit - this.used;
  }
}

/** 换一份环境：里面的数据库每执行一条语句就在 counter 上记一次。其余绑定原样沿用 */
export function countQueries(env: Env, counter: QueryCounter): Env {
  const DB = new Proxy(env.DB, {
    get(target, prop) {
      if (prop === "prepare") {
        return (query: string) => {
          counter.used += 1;
          return target.prepare(query);
        };
      }
      if (prop === "batch") {
        return (statements: D1PreparedStatement[]) => {
          counter.used += statements.length;
          return target.batch(statements);
        };
      }
      const value = Reflect.get(target, prop);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
  return Object.create(env, { DB: { value: DB, enumerable: true } });
}
