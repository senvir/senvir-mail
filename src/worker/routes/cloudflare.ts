import { Hono } from "hono";
import { z } from "zod";

import { CF_TOKEN, CF_ZONE_ID } from "../../shared/rules";
import { clearLoginFailures, takeLoginAttempt, throttleKey } from "../auth";
import { deleteSavedKey, getSavedKey, SETUP_UNLOCK_TTL_MS, saveKey, UNLOCK_TTL_MS } from "../cfkey";
import {
  type CfCatchAll,
  type CfZone,
  CloudflareError,
  checkToken,
  enableRouting,
  getCatchAll,
  getRouting,
  getZone,
  listAddresses,
  listZones,
  setCatchAllToWorker,
} from "../cloudflare";
import type { Db } from "../db";
import { DOMAIN_PURPOSES, domains } from "../db/schema";
import { hub } from "../realtime";
import { getSetup } from "../setup";
import {
  type AppEnv,
  activeKey,
  clearActiveKey,
  cloudflareFailed,
  confirmPassword,
  jsonBody,
  passwordAttemptFailed,
  requireAuth,
  setActiveKey,
} from "./common";

/** 这个 Worker 自己的名字："任意前缀都收"的规则要指到它头上 */
const WORKER = __WORKER_NAME__;

const password = z.string().min(1).max(256);

/** 密钥解开后能用多久：引导期间不另外问密码，给到引导走完；平时 10 分钟 */
async function unlockTtl(db: Db): Promise<number> {
  const setup = await getSetup(db);
  return setup && !setup.done ? SETUP_UNLOCK_TTL_MS : UNLOCK_TTL_MS;
}

/** 自动配置卡在哪一步：读域名信息 / 开通邮件路由并加 DNS 记录 / 设置"任意前缀都收" */
type Stage = "zone" | "routing" | "catch_all";

export const cloudflareRoutes = new Hono<AppEnv>()
  .use(requireAuth)

  /** 设置里"Cloudflare 密钥"一栏：有没有保存、是哪一把（只给结尾 4 位）、现在是不是解开着。永远不给原文 */
  .get("/key", async (c) => {
    const [saved, active] = await Promise.all([getSavedKey(c.var.db), activeKey(c)]);
    return c.json({
      saved: saved ? { last4: saved.last4, savedAt: saved.savedAt, invalid: saved.invalid } : null,
      unlocked: active !== null,
    });
  })

  /**
   * 粘贴一把密钥。先拿去 Cloudflare 试一下能不能用，能用才收下，接下来一段时间可以直接用它。
   * remember = true 时用管理员密码加锁存进数据库（会顶替之前保存的那把），所以要带上管理员密码；
   * false 时哪儿也不存，到时间（或引导结束）就没了。
   */
  .post(
    "/key",
    jsonBody(
      z.object({ token: z.string().trim().regex(CF_TOKEN), remember: z.boolean(), password: password.optional() }),
    ),
    async (c) => {
      const db = c.var.db;
      const input = c.req.valid("json");
      if (input.remember) {
        if (!input.password) return c.json({ error: "password_required" as const }, 400);
        const denied = await confirmPassword(c, input.password);
        if (denied) return denied;
      }
      try {
        await checkToken(input.token);
      } catch (cause) {
        return cloudflareFailed(c, cause, null);
      }
      if (input.remember && input.password) {
        await saveKey(db, await hub(c.env).lockSecret(input.password, input.token), input.token);
      }
      await setActiveKey(c, input.token, input.remember, await unlockTtl(db));
      return c.json({ ok: true });
    },
  )

  /** 用管理员密码解开保存的那把密钥，接下来 10 分钟不用再输。密码输错和登录输错算在一起 */
  .post("/key/unlock", jsonBody(z.object({ password })), async (c) => {
    const db = c.var.db;
    const saved = await getSavedKey(db);
    if (!saved) return c.json({ error: "no_saved_key" as const }, 409);
    if (saved.invalid) return c.json({ error: "bad_token" as const }, 400);
    const key = throttleKey(c.req.header("cf-connecting-ip"));
    const attempt = await takeLoginAttempt(db, key);
    if (!attempt.allowed) return c.json({ error: "locked" as const, retryAfter: attempt.retryAfter }, 429);
    // 锁是用管理员密码加的：解得开就说明密码对，不用另外再核对一遍
    const token = await hub(c.env).unlockSecret(c.req.valid("json").password, saved.box);
    if (token === null) return passwordAttemptFailed(c, attempt, "wrong_password" as const);
    await clearLoginFailures(db, key);
    await setActiveKey(c, token, true, await unlockTtl(db));
    return c.json({ ok: true });
  })

  /** 删掉保存的密钥，正在用的那把也一起作废。Cloudflare 那边的密钥不受影响，要彻底作废得去那边删 */
  .delete("/key", async (c) => {
    await deleteSavedKey(c.var.db);
    clearActiveKey(c);
    return c.json({ ok: true });
  })

  /** 这把密钥看得到的域名，给"选域名"用。added = 已经添加到这个程序里了 */
  .get("/zones", async (c) => {
    const db = c.var.db;
    const key = await activeKey(c);
    if (!key) return c.json({ error: "key_required" as const }, 409);
    let zones: CfZone[];
    try {
      zones = await listZones(key.token);
    } catch (cause) {
      return cloudflareFailed(c, cause, key);
    }
    const added = new Set((await db.select({ name: domains.name }).from(domains)).map((row) => row.name));
    return c.json({
      zones: zones
        .map((zone) => ({
          id: zone.id,
          name: zone.name,
          /** 域名还没在 Cloudflare 生效（比如还没把域名服务器改过来）时配不了收信 */
          active: zone.status === "active",
          added: added.has(zone.name),
        }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    });
  })

  /**
   * 给一个域名自动配好收信，然后把它添加到程序里。一次请求只配一个域名，页面一个一个来，能看到每个的结果。
   * 三件事：开通邮件路由（Cloudflare 会自动加上收信要的 DNS 记录）、把"任意前缀都收"指到这个程序、登记域名。
   * 已经配好的部分不重复做。域名原来的"任意前缀都收"要是指着别处（转发到某个邮箱、另一个程序），
   * 先不动它，回 catch_all_in_use 让用户确认，带上 overwrite 再来才改。
   */
  .post(
    "/zones/:zoneId/configure",
    jsonBody(z.object({ purpose: z.enum(DOMAIN_PURPOSES), overwrite: z.boolean().default(false) })),
    async (c) => {
      const db = c.var.db;
      const zoneId = c.req.param("zoneId");
      if (!CF_ZONE_ID.test(zoneId)) return c.json({ error: "not_found" as const }, 404);
      const key = await activeKey(c);
      if (!key) return c.json({ error: "key_required" as const }, 409);
      const input = c.req.valid("json");
      const { token } = key;

      /** 密钥本身坏了走统一的处理（页面会让换一把）；其余的告诉页面卡在哪一步、大概为什么 */
      const failed = async (stage: Stage, cause: unknown, reason?: "needs_address") => {
        if (!(cause instanceof CloudflareError)) throw cause;
        if (cause.badToken) return cloudflareFailed(c, cause, key);
        return c.json(
          {
            error: "config_failed" as const,
            stage,
            reason: reason ?? (cause.forbidden ? "forbidden" : cause.mxConflict ? "mx_conflict" : "other"),
            detail: cause.detail,
          },
          409,
        );
      };

      let zone: CfZone;
      try {
        zone = await getZone(token, zoneId);
      } catch (cause) {
        return failed("zone", cause);
      }
      if (zone.status !== "active") {
        return c.json(
          { error: "config_failed" as const, stage: "zone" as Stage, reason: "zone_inactive" as const, detail: "" },
          409,
        );
      }

      try {
        const routing = await getRouting(token, zoneId);
        if (!(routing.enabled && routing.status === "ready")) await enableRouting(token, zoneId);
      } catch (cause) {
        return failed("routing", cause);
      }

      let current: CfCatchAll | null = null;
      try {
        current = await getCatchAll(token, zoneId);
      } catch (cause) {
        // 只有"还没有这条规则"（404）可以当成空的往下走。别的读不出来的情况（Cloudflare 一时出错、没权限）
        // 都不能猜：猜成"没有规则"，就可能不打招呼地把域名原来的转发盖掉
        if (!(cause instanceof CloudflareError && cause.status === 404)) return failed("catch_all", cause);
      }
      const action = current?.enabled ? current.actions[0] : undefined;
      const mine = action?.type === "worker" && action.value?.[0] === WORKER;
      if (action && action.type !== "drop" && !mine && !input.overwrite) {
        return c.json(
          { error: "catch_all_in_use" as const, current: { type: action.type, value: action.value?.[0] ?? "" } },
          409,
        );
      }
      if (!mine) {
        try {
          await setCatchAllToWorker(token, zoneId, WORKER);
        } catch (cause) {
          // 文档说指到 Worker 的规则不需要先有验证过的邮箱。万一 Cloudflare 还是不让（不是权限问题），
          // 而账号里又确实一个验证过的都没有，就按"要先验证一个常用邮箱"来引导
          const unexplained = cause instanceof CloudflareError && !cause.badToken && !cause.forbidden;
          const noVerified =
            unexplained &&
            (await listAddresses(token, zone.account.id)
              .then((list) => !list.some((address) => address.verified))
              .catch(() => false));
          return failed("catch_all", cause, noVerified ? "needs_address" : undefined);
        }
      }

      const domain = await db
        .insert(domains)
        .values({ name: zone.name, purpose: input.purpose })
        .onConflictDoUpdate({ target: domains.name, set: { purpose: input.purpose } })
        .returning({
          id: domains.id,
          name: domains.name,
          purpose: domains.purpose,
          unknownPolicy: domains.unknownPolicy,
        })
        .get();
      return c.json({ domain });
    },
  );
