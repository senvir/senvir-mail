import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";

import {
  EXTERNAL_CLIENT_ID_PATTERN,
  EXTERNAL_IMPORT_ADDRESS,
  EXTERNAL_TOKEN_MAX,
  INBOX_CATEGORY_ID,
  MEMO_MAX,
} from "../../shared/rules";
import { categoryExists } from "../categories";
import {
  externalMessageCount,
  externalMessageCountMany,
  externalTotals,
  getExternalAccount,
  listExternalAccounts,
  readClientId,
  setExternalCategory,
  setExternalCategoryMany,
  setExternalMemo,
} from "../external/accounts";
import { externalHub } from "../external/hub";
import { OUTLOOK_CLIENT_ID } from "../external/outlook/adapter";
import { pushSummary } from "../external/push";
import { type AppEnv, addressIds, idParam, jsonBody, requireAuth, sweepAfterDelete } from "./common";

/** 登录会话的编号（输码、复制网址都一样）：ExternalHub 生成的 UUID */
const SESSION_ID = /^[0-9a-f-]{36}$/;
/** 粘回来的网址最长这么长：微软跳回的网址只有一两千个字符 */
const PASTED_MAX = 4096;
const categoryBody = z.object({ categoryId: z.number().int().positive().default(INBOX_CATEGORY_ID) });
/**
 * 按实际读到的字节数限请求体（分块传输没有 content-length 也挡得住）：
 * 导入一行最多一个 8192 字符的令牌，批量操作最多 200 个编号，都远用不到这么多
 */
const limitBody = (maxSize: number) =>
  bodyLimit({ maxSize, onError: (c) => c.json({ error: "too_large" as const }, 413) });
const IMPORT_BODY_MAX = 16 * 1024;
const BATCH_BODY_MAX = 8 * 1024;

/** 批量操作的一批号：去重 */
const batchIds = addressIds.transform((ids) => [...new Set(ids)]);
/**
 * 批量导入的一行：只有邮箱、应用编号、刷新令牌和分类。行里的密码在页面上就丢了，不会送到这里；
 * 格式不对一律回 400，不把请求里的内容带进回复
 */
const importLine = z.object({
  address: z.string().trim().toLowerCase().max(254).regex(EXTERNAL_IMPORT_ADDRESS),
  clientId: z
    .string()
    .trim()
    .regex(EXTERNAL_CLIENT_ID_PATTERN)
    .transform((id) => id.toLowerCase()),
  token: z.string().trim().min(1).max(EXTERNAL_TOKEN_MAX),
  categoryId: z.number().int().positive().default(INBOX_CATEGORY_ID),
});

/**
 * 管理员这次是从哪个地址打开站点的：微软的推送通知要打到这里，所以订阅用它。
 * 通过隧道或反向代理访问时，Worker 看到的可能是 http，真正的协议在 x-forwarded-proto 里
 */
export function originOf(requestUrl: string, forwardedProto: string | undefined): string {
  const url = new URL(requestUrl);
  const forwarded = forwardedProto?.split(",")[0]?.trim().toLowerCase();
  const protocol = forwarded === "https" || forwarded === "http" ? forwarded : url.protocol.slice(0, -1);
  return `${protocol}://${url.host}`;
}

const siteOrigin = (c: Context) => originOf(c.req.url, c.req.header("x-forwarded-proto"));

/**
 * 设置页「外部邮箱」：已接入的号列表、输码登录和复制网址授权、立即检查、改备注和分类、暂停、恢复、删除。
 * 这里不碰令牌、也不直接请求微软：都交给 ExternalHub（见 external/hub.ts）。
 */
export const externalRoutes = new Hono<AppEnv>()
  // 这个页签的接口出错时只记一句不带参数的通用错误，返回通用错误：
  // 不记错误对象，数据库错误里可能带着 SQL 参数（账号地址、令牌密文）
  .onError((_err, c) => {
    console.error("external mailbox request failed");
    return c.json({ error: "internal" as const }, 500);
  })
  .use(requireAuth)

  .get("/", async (c) => c.json({ accounts: await listExternalAccounts(c.var.db) }))

  /** 设置页每个号收进来几封信：要把信都数一遍，不放进上面那个到处在拉的列表，只在设置页按需取 */
  .get("/totals", async (c) => c.json({ totals: await externalTotals(c.var.db) }))

  /** "收信方式"：推送是否正常、兜底检查间隔、上一轮检查的结果。顺便把这次的站点地址告诉 ExternalHub（订阅用它） */
  .get("/receiving", async (c) => {
    // 推送状态按 ExternalHub 记着的站点地址算，不按这次请求的地址（同时开着两个网址时，两边看到的是同一个状态）
    const { origin, lastRun } = await externalHub(c.env).receiving(siteOrigin(c));
    return c.json({ push: await pushSummary(c.var.db, origin), lastRun });
  })

  /** 输码登录第一步：向微软要个码，回给页面显示。用的应用编号是设置里现在填的（没填就是 Thunderbird 的） */
  .post("/device", async (c) => {
    const clientId = await readClientId(c.var.db);
    const started = await externalHub(c.env).deviceStart("outlook", clientId);
    // 编号有问题回 400（界面指向「高级」），微软暂时连不上回 502
    if ("error" in started)
      return c.json({ error: started.error }, started.error === "microsoft_unavailable" ? 502 : 400);
    return c.json({ ...started, ownApp: clientId !== OUTLOOK_CLIENT_ID });
  })

  /** 输码登录第二步：页面隔几秒问一次；登录好了就在这一步建好账号（同一个号算重新授权） */
  .post("/device/:id/poll", jsonBody(categoryBody), async (c) => {
    const sessionId = c.req.param("id");
    if (!SESSION_ID.test(sessionId)) return c.json({ error: "not_found" as const }, 404);
    const { categoryId } = c.req.valid("json");
    if (!(await categoryExists(c.var.db, categoryId))) return c.json({ error: "category_not_found" as const }, 404);
    return c.json(await externalHub(c.env).devicePoll(sessionId, categoryId, siteOrigin(c)));
  })

  /** 复制网址授权第一步（输码用不了时的后备）：生成授权网址，回给页面让用户打开 */
  .post("/url", async (c) => {
    const clientId = await readClientId(c.var.db);
    const started = await externalHub(c.env).urlStart("outlook", clientId);
    if ("error" in started)
      return c.json({ error: started.error }, started.error === "microsoft_unavailable" ? 502 : 400);
    return c.json({ ...started, ownApp: clientId !== OUTLOOK_CLIENT_ID });
  })

  /** 复制网址授权第二步：用户登录后把浏览器地址栏里的整段网址粘回来，在这里换令牌、建号 */
  .post(
    "/url/:id/finish",
    jsonBody(categoryBody.extend({ url: z.string().trim().min(1).max(PASTED_MAX) })),
    async (c) => {
      const sessionId = c.req.param("id");
      if (!SESSION_ID.test(sessionId)) return c.json({ error: "not_found" as const }, 404);
      const { categoryId, url } = c.req.valid("json");
      if (!(await categoryExists(c.var.db, categoryId))) return c.json({ error: "category_not_found" as const }, 404);
      return c.json(await externalHub(c.env).urlFinish(sessionId, url, categoryId, siteOrigin(c)));
    },
  )

  /**
   * 批量导入的一行：向微软换一次新令牌来验证，换得动就建号（已经接过的更新令牌）。
   * 页面按顺序一行一行来、每秒一行左右，所以每次只处理一个号；结果是 created / updated / failed（带原因）
   */
  .post("/import", limitBody(IMPORT_BODY_MAX), jsonBody(importLine), async (c) => {
    const { address, clientId, token, categoryId } = c.req.valid("json");
    if (!(await categoryExists(c.var.db, categoryId))) return c.json({ error: "category_not_found" as const }, 404);
    return c.json(
      await externalHub(c.env).importToken(
        "outlook",
        { address, clientId, refreshToken: token, categoryId },
        siteOrigin(c),
      ),
    );
  })

  /**
   * 批量暂停、恢复、改分类、删除：一次改完状态，页面马上看到结果。
   * 微软那边的善后（暂停、删除时删订阅）交给 ExternalHub 在后台一轮几个慢慢做，不会在一次调用里超额
   */
  .post(
    "/batch",
    limitBody(BATCH_BODY_MAX),
    jsonBody(
      z.discriminatedUnion("action", [
        z.object({ action: z.literal("pause"), ids: batchIds }),
        z.object({ action: z.literal("resume"), ids: batchIds }),
        z.object({ action: z.literal("remove"), ids: batchIds }),
        z.object({ action: z.literal("move"), ids: batchIds, categoryId: z.number().int().positive() }),
      ]),
    ),
    async (c) => {
      const body = c.req.valid("json");
      const hub = externalHub(c.env);
      if (body.action === "pause") return c.json({ done: await hub.pauseMany(body.ids) });
      if (body.action === "resume") return c.json({ done: await hub.resumeMany(body.ids) });
      if (body.action === "move") {
        if (!(await categoryExists(c.var.db, body.categoryId))) {
          return c.json({ error: "category_not_found" as const }, 404);
        }
        return c.json({ done: await setExternalCategoryMany(c.var.db, body.ids, body.categoryId) });
      }
      const removed = await hub.removeMany(body.ids);
      sweepAfterDelete(c, c.var.db);
      return c.json({ done: removed.accounts, deleted: removed.deleted });
    },
  )

  /** 批量删除前告诉用户一共会删几封信（回收站里的也算） */
  .post("/stats", limitBody(BATCH_BODY_MAX), jsonBody(z.object({ ids: batchIds })), async (c) =>
    c.json({ messages: await externalMessageCountMany(c.var.db, c.req.valid("json").ids) }),
  )

  /** 立即检查一个号：先换一次令牌（授权被撤销了马上能看出来），再收它收件箱和垃圾箱里接入之后的新信 */
  .post("/:id/check", async (c) => {
    const id = idParam(c.req.param("id"));
    if (id === null) return c.json({ error: "not_found" as const }, 404);
    if (!(await getExternalAccount(c.var.db, id))) return c.json({ error: "not_found" as const }, 404);
    return c.json(await externalHub(c.env).check(id));
  })

  /** 删除前告诉用户会一起删几封信（回收站里的也算） */
  .get("/:id/stats", async (c) => {
    const id = idParam(c.req.param("id"));
    const account = id === null ? undefined : await getExternalAccount(c.var.db, id);
    if (!account) return c.json({ error: "not_found" as const }, 404);
    return c.json({ messages: await externalMessageCount(c.var.db, account.addressId) });
  })

  /** 行内改备注、改分类（已经收进来的信跟着一起移过去） */
  .patch(
    "/:id",
    jsonBody(
      z.object({
        memo: z.string().trim().max(MEMO_MAX).optional(),
        categoryId: z.number().int().positive().optional(),
      }),
    ),
    async (c) => {
      const id = idParam(c.req.param("id"));
      const { memo, categoryId } = c.req.valid("json");
      if (id === null || !(await getExternalAccount(c.var.db, id))) return c.json({ error: "not_found" as const }, 404);
      if (categoryId !== undefined && !(await categoryExists(c.var.db, categoryId))) {
        return c.json({ error: "category_not_found" as const }, 404);
      }
      if (memo !== undefined) await setExternalMemo(c.var.db, id, memo);
      if (categoryId !== undefined) await setExternalCategory(c.var.db, id, categoryId);
      return c.json({ ok: true });
    },
  )

  /** 暂停收信：删掉微软那边的订阅，不再检查 */
  .post("/:id/pause", async (c) => {
    const id = idParam(c.req.param("id"));
    if (id === null || !(await externalHub(c.env).pause(id))) return c.json({ error: "not_found" as const }, 404);
    return c.json({ ok: true });
  })

  /** 恢复收信：从恢复那一刻起收，暂停期间的信不补 */
  .post("/:id/resume", async (c) => {
    const id = idParam(c.req.param("id"));
    if (id === null || !(await externalHub(c.env).resume(id))) return c.json({ error: "not_found" as const }, 404);
    return c.json({ ok: true });
  })

  /** 删除：先删微软那边的订阅，再删这个号和它收进来的信。不记进"已用过"名单，以后还能重新接这个号 */
  .delete("/:id", async (c) => {
    const id = idParam(c.req.param("id"));
    const removed = id === null ? null : await externalHub(c.env).remove(id);
    if (!removed) return c.json({ error: "not_found" as const }, 404);
    sweepAfterDelete(c, c.var.db);
    return c.json({ deleted: removed.deleted });
  });
