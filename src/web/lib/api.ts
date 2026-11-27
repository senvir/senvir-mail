import { hc } from "hono/client";
import type { AppType } from "../../worker/api";

/** 类型化的接口客户端：路径、参数、返回值都由后端的 Hono 路由推导 */
export const api = hc<AppType>("/").api;
