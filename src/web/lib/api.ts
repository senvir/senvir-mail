import { hc } from "hono/client";
import type { AppType } from "../../worker/api";

/** 类型化的接口客户端：路径、参数、返回值都由后端的 Hono 路由推导 */
export const api = hc<AppType>("/").api;

/** 接口返回了错误。code 是后端给的错误名（比如 wrong_password），data 是它带的其他字段。 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly data: Record<string, unknown> = {},
  ) {
    super(code);
    this.name = "ApiError";
  }
}

/** 接口报的错误名；不是接口报的错时是空字符串 */
export const errorCode = (cause: unknown) => (cause instanceof ApiError ? cause.code : "");

/** 重试也不会成功的错误：接口回了 4xx（请求本身有问题；408 超时和 429 限流除外）。网络不通、5xx 过会儿再试可能就好了 */
export const isPermanentError = (cause: unknown) =>
  cause instanceof ApiError &&
  cause.status >= 400 &&
  cause.status < 500 &&
  cause.status !== 408 &&
  cause.status !== 429;

/** 没有专门说法的错误统一用这两句里的一句：连不上服务器，或者没成功。返回的是文案的 key */
export const fallbackErrorKey = (cause: unknown) =>
  errorCode(cause) === "network" ? ("common.network" as const) : ("common.failed" as const);

interface JsonResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

/** 一个接口可能返回的所有内容（成功的和各种报错的）里，只留下成功的那几种 */
type Success<R> = R extends { json(): Promise<infer T> } ? (T extends { error: string } ? never : T) : never;

/**
 * 发一个请求并取回结果；失败（网络不通或接口报错）时抛 ApiError。
 * 用法：`await call(api.mailboxes.$get())`
 */
export async function call<R extends JsonResponse>(request: Promise<R>): Promise<Success<R>> {
  let res: R;
  try {
    res = await request;
  } catch {
    throw new ApiError(0, "network");
  }
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    throw new ApiError(res.status, typeof body?.error === "string" ? body.error : `http_${res.status}`, body ?? {});
  }
  return body as Success<R>;
}
