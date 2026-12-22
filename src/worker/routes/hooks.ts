import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { sha256Hex } from "../crypto";
import { idIn } from "../db";
import { externalAccounts } from "../db/schema";
import { externalHub } from "../external/hub";
import type { PushEvent } from "../external/service";
import type { AppEnv } from "./common";

/**
 * 微软一次通知最多这么大：再大的肯定不是它发的。条数不另设上限、也不截断：
 * 截掉的尾巴里可能有「要重新授权」「订阅被撤」，拒收的话微软会重发同一批，永远收不进来。
 * 条数由大小间接限住；按订阅查账号只有一条语句（编号都放在一个参数里），不会超 D1 的限制
 */
const BODY_MAX = 512 * 1024;
/** 建订阅时 clientState 最长 128 个字符 */
const CLIENT_STATE_MAX = 128;
/** 验证码最长这么长：微软给的是几十个字符 */
const VALIDATION_TOKEN_MAX = 4096;

const LIFECYCLE = ["missed", "reauthorizationRequired", "subscriptionRemoved"] as const;

interface RawNotification {
  subscriptionId?: unknown;
  clientState?: unknown;
  changeType?: unknown;
  lifecycleEvent?: unknown;
}

/**
 * 微软的推送通知打到这里（/api/open/hooks/outlook）。不要 API key、不要登录：微软不会带，
 * 所以靠建订阅时我们给的 clientState 核对，对不上的直接丢掉。
 * 挂在开放 API 的密钥检查和跨站保护前面（见 api.ts）；挂了 Access 的站点沿用 /api/open/ 的放行规则。
 */
export const hookRoutes = new Hono<AppEnv>().post(
  "/outlook",
  // 按实际读到的字节数限制（分块传输没有 content-length，也绕不过去）；验证请求没有请求体，直接放行
  bodyLimit({ maxSize: BODY_MAX, onError: (c) => c.body(null, 413) }),
  async (c) => {
    // 建订阅时微软先来验证这个地址：10 秒内把 validationToken 原样（纯文本）回过去
    const token = c.req.query("validationToken");
    if (token !== undefined) {
      if (token.length > VALIDATION_TOKEN_MAX) return c.body(null, 400);
      return c.text(token, 200, { "x-content-type-options": "nosniff" });
    }

    let items: RawNotification[];
    try {
      const body = JSON.parse(await c.req.text()) as { value?: unknown };
      if (!Array.isArray(body.value)) return c.body(null, 400);
      items = body.value.filter((item): item is RawNotification => !!item && typeof item === "object");
    } catch {
      return c.body(null, 400);
    }

    const ids = [
      ...new Set(items.map((item) => item.subscriptionId).filter((id): id is string => typeof id === "string")),
    ];
    const known =
      ids.length === 0
        ? []
        : await c.var.db
            .select({
              id: externalAccounts.id,
              subscriptionId: externalAccounts.subscriptionId,
              secret: externalAccounts.subscriptionSecret,
            })
            .from(externalAccounts)
            .where(idIn(externalAccounts.subscriptionId, ids));
    const bySubscription = new Map(known.map((row) => [row.subscriptionId, row]));

    const events = new Map<string, PushEvent>();
    for (const item of items) {
      const account = typeof item.subscriptionId === "string" ? bySubscription.get(item.subscriptionId) : undefined;
      // 编号认不得、clientState 对不上的：不是我们建的订阅，直接丢掉（还是回 202，不告诉对方为什么）
      if (!account?.secret || typeof item.clientState !== "string" || item.clientState.length > CLIENT_STATE_MAX)
        continue;
      const kind =
        LIFECYCLE.find((name) => name === item.lifecycleEvent) ?? (item.changeType === "created" ? "created" : null);
      // 同一个号同一种事只要核对过一次就够了：一次通知里的几百条不重复算哈希
      if (!kind || events.has(`${account.id}:${kind}`)) continue;
      if ((await sha256Hex(item.clientState)) !== account.secret) continue;
      events.set(`${account.id}:${kind}`, { accountId: account.id, kind });
    }

    // 3 秒内先回 202；ExternalHub 只标记"这些号马上该查"，取信由它的闹钟来做
    if (events.size > 0) {
      c.executionCtx.waitUntil(
        externalHub(c.env)
          .notify([...events.values()])
          .catch(() => console.error("external: push handling failed")),
      );
    }
    return c.body(null, 202);
  },
);
