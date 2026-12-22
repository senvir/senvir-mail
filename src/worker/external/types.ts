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
}

/**
 * 适配器出的错：
 * - invalid_grant：授权失效（改了密码、在微软那边撤销了授权），要重新授权；
 * - unauthorized：访问令牌被拒，换个新的再试；
 * - resync：增量位置失效了，从接入时间重新查；
 * - network / rate_limited / server：临时的问题，下次再试（server 是对方 5xx）；
 * - http：其余请求错误；not_found：要取的那封信（或资源）返回 404，已经被删或移走了
 */
export type ExternalErrorCode =
  | "invalid_grant"
  | "unauthorized"
  | "resync"
  | "network"
  | "rate_limited"
  | "server"
  | "not_found"
  | "http";

export class ExternalError extends Error {
  constructor(
    readonly code: ExternalErrorCode,
    detail?: string,
  ) {
    super(detail ?? code);
    this.name = "ExternalError";
  }
}

export interface ExternalAdapter {
  readonly provider: ExternalProvider;
  /** 拿凭证：开始输码登录 */
  startDeviceLogin(clientId: string): Promise<DeviceLoginCode>;
  /** 拿凭证：问一次微软登录好没有（authorization_pending 时返回 pending） */
  pollDeviceLogin(clientId: string, deviceCode: string, interval: number): Promise<DevicePollResult>;
  /** 拿凭证：用刷新令牌换新的访问令牌（顺带换到新的刷新令牌） */
  refreshTokens(clientId: string, refreshToken: string): Promise<ExternalTokens>;
  /** 查新信：从 state 接着往后查，只返回 since 之后收到的信。没查过就从 since 开始查第一遍 */
  fetchNewMessages(accessToken: string, state: ExternalSyncState, since: Date): Promise<ExternalChanges>;
  /** 取原信：返回原始的 .eml 内容 */
  fetchRawMessage(accessToken: string, id: string): Promise<Response>;
  /** 能不能收推送（第二步接订阅用）；Outlook 可以 */
  canPush(): boolean;
}
