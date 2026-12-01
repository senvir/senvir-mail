import { and, eq, inArray } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";

import { ANON_HOURLY_LIMIT, ANON_PREFIX_LENGTH, FILES_LIMIT_GB, PASSPHRASE_MAX, TRASH_DAYS } from "../../shared/rules";
import { type AnonConfig, getAnonConfig, saveAnonConfig, turnstileActive } from "../anon";
import { getCleanup, getTrashDays, saveCleanup, saveTrashDays } from "../cleanup";
import { type Db, getSetting, setSetting } from "../db";
import { domains } from "../db/schema";
import { getFilesLimitGb, saveFilesLimitGb } from "../storage";
import { type AppEnv, jsonBody, requireAuth } from "./common";

const BLOCK_REMOTE_IMAGES = "reading.blockRemoteImages";

/** 人机验证的两个密钥都不长，上限只是防止乱填 */
const TURNSTILE_KEY_MAX = 200;

const anonPatch = z.object({
  /** 留空 = 匿名页不对外开放，只有登录的管理员能用 */
  passphrase: z.string().trim().max(PASSPHRASE_MAX).optional(),
  defaultDomainId: z.number().int().positive().nullable().optional(),
  prefixLength: z.number().int().min(ANON_PREFIX_LENGTH.min).max(ANON_PREFIX_LENGTH.max).optional(),
  hourlyLimit: z.number().int().min(ANON_HOURLY_LIMIT.min).max(ANON_HOURLY_LIMIT.max).optional(),
  turnstileEnabled: z.boolean().optional(),
  turnstileSiteKey: z.string().trim().max(TURNSTILE_KEY_MAX).optional(),
  turnstileSecret: z.string().trim().max(TURNSTILE_KEY_MAX).optional(),
});

/** 给页面看的匿名页设置。口令原样给（管理员要能看、能改、能发给别人）；人机验证的私钥只说填没填 */
function anonView(config: AnonConfig) {
  return {
    passphrase: config.passphrase,
    defaultDomainId: config.defaultDomainId,
    prefixLength: config.prefixLength,
    hourlyLimit: config.hourlyLimit,
    turnstileEnabled: config.turnstileEnabled,
    turnstileSiteKey: config.turnstileSiteKey,
    turnstileHasSecret: config.turnstileSecret !== "",
  };
}

async function readSettings(db: Db) {
  const [blockRemoteImages, anon, cleanup, trashDays, filesLimitGb] = await Promise.all([
    getSetting(db, BLOCK_REMOTE_IMAGES, true),
    getAnonConfig(db),
    getCleanup(db),
    getTrashDays(db),
    getFilesLimitGb(db),
  ]);
  /**
   * blockRemoteImages：屏蔽邮件里的远程图片，默认开；cleanup：自动清理的四条规则各自开没开；
   * trashDays：回收站里的邮件放满几天后清空；filesLimitGb：附件存储给这个程序用多少 GB（只用来显示和提醒）
   */
  return { blockRemoteImages, anon: anonView(anon), cleanup, trashDays, filesLimitGb };
}

/** 自动清理的开关：只改传过来的那几条 */
const cleanupPatch = z.object({
  trash: z.boolean().optional(),
  anon: z.boolean().optional(),
  unclaimed: z.boolean().optional(),
  longRead: z.boolean().optional(),
});

/** 跟着账号走的设置（存在服务端）。语言和深浅色是每台设备自己的，存在浏览器里，不在这儿 */
export const settingsRoutes = new Hono<AppEnv>()
  .use(requireAuth)

  .get("/", async (c) => c.json(await readSettings(c.var.db)))

  /** 只改传过来的那几项，返回改完后的全部设置 */
  .patch(
    "/",
    jsonBody(
      z.object({
        blockRemoteImages: z.boolean().optional(),
        anon: anonPatch.optional(),
        cleanup: cleanupPatch.optional(),
        trashDays: z.number().int().min(TRASH_DAYS.min).max(TRASH_DAYS.max).optional(),
        filesLimitGb: z.number().int().min(FILES_LIMIT_GB.min).max(FILES_LIMIT_GB.max).optional(),
      }),
    ),
    async (c) => {
      const db = c.var.db;
      const { blockRemoteImages, anon, cleanup, trashDays, filesLimitGb } = c.req.valid("json");

      if (anon) {
        const next = { ...(await getAnonConfig(db)), ...anon };
        // 开关开着却缺密钥的话，访客那边其实没有验证，管理员还以为有。所以不让存成这样
        if (next.turnstileEnabled && !turnstileActive(next)) {
          return c.json({ error: "turnstile_keys_required" as const }, 400);
        }
        if (anon.defaultDomainId != null) {
          const usable = await db
            .select({ id: domains.id })
            .from(domains)
            .where(and(eq(domains.id, anon.defaultDomainId), inArray(domains.purpose, ["anon", "both"])))
            .get();
          if (!usable) return c.json({ error: "invalid_input" as const }, 400);
        }
        await saveAnonConfig(db, anon);
      }
      if (blockRemoteImages !== undefined) await setSetting(db, BLOCK_REMOTE_IMAGES, blockRemoteImages);
      if (cleanup) await saveCleanup(db, cleanup);
      if (trashDays !== undefined) await saveTrashDays(db, trashDays);
      if (filesLimitGb !== undefined) await saveFilesLimitGb(db, filesLimitGb);

      return c.json(await readSettings(db));
    },
  );
