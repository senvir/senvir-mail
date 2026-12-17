import { inArray } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";

import { formatProblem, normalizeFormat } from "../../shared/address-format";
import {
  ANON_PREFIX_LENGTH,
  ANON_STYLES,
  API_NEW_ADDRESSES_PER_HOUR,
  API_PER_MINUTE,
  CLEANUP_RULES,
  FILES_LIMIT_GB,
  TRASH_DAYS,
} from "../../shared/rules";
import { type AnonConfig, getAnonConfig, saveAnonConfig } from "../anon";
import { CLEANUP_KEY, cleanupOf, TRASH_DAYS_KEY } from "../cleanup";
import { type Db, getSettings, setSettings } from "../db";
import { domains } from "../db/schema";
import { FILES_LIMIT_KEY } from "../storage";
import { type AppEnv, jsonBody, requireAuth } from "./common";
import { API_NEW_ADDRESSES_KEY, API_PER_MINUTE_KEY } from "./open";

const BLOCK_REMOTE_IMAGES = "reading.blockRemoteImages";

/** 一次最多勾这么多个域名。再多也不是这个程序要服务的用法 */
const ANON_DOMAINS_MAX = 100;

const anonPatch = z.object({
  domainIds: z.array(z.number().int().positive()).max(ANON_DOMAINS_MAX).optional(),
  defaultDomainId: z.number().int().positive().nullable().optional(),
  prefixLength: z.number().int().min(ANON_PREFIX_LENGTH.min).max(ANON_PREFIX_LENGTH.max).optional(),
  style: z.enum(ANON_STYLES).optional(),
  wordFormat: z
    .string()
    .transform(normalizeFormat)
    .refine((format) => formatProblem(format) === null)
    .optional(),
});

/** 给页面看的临时邮箱设置 */
function anonView(config: AnonConfig) {
  return {
    domainIds: config.domainIds,
    defaultDomainId: config.defaultDomainId,
    prefixLength: config.prefixLength,
    style: config.style,
    wordFormat: config.wordFormat,
  };
}

/** 这几项设置的存法：一次读回来、一次写下去 */
const SETTINGS_KEYS = [
  BLOCK_REMOTE_IMAGES,
  CLEANUP_KEY,
  TRASH_DAYS_KEY,
  FILES_LIMIT_KEY,
  API_PER_MINUTE_KEY,
  API_NEW_ADDRESSES_KEY,
] as const;

/** 存着的一个数；没有或者存坏了的用默认值 */
const storedNumber = (stored: Map<string, unknown>, key: string, fallback: number) => {
  const value = stored.get(key);
  return typeof value === "number" ? value : fallback;
};

/**
 * 给页面看的全部设置。
 * blockRemoteImages：屏蔽邮件里的远程图片，默认开；cleanup：自动清理的四条规则各自开没开；
 * trashDays：回收站里的邮件放满几天后清空；filesLimitGb：附件存储给这个程序用多少 GB（只用来显示和提醒）；
 * api.perMinute：开放 API 每把密钥每分钟最多几次请求；api.newAddressesPerHour：每把密钥每小时最多新建几个地址
 */
function settingsView(stored: Map<string, unknown>, anon: AnonConfig) {
  return {
    blockRemoteImages: (stored.get(BLOCK_REMOTE_IMAGES) as boolean | undefined) ?? true,
    anon: anonView(anon),
    cleanup: cleanupOf(stored.get(CLEANUP_KEY)),
    trashDays: storedNumber(stored, TRASH_DAYS_KEY, TRASH_DAYS.fallback),
    filesLimitGb: storedNumber(stored, FILES_LIMIT_KEY, FILES_LIMIT_GB.fallback),
    api: {
      perMinute: storedNumber(stored, API_PER_MINUTE_KEY, API_PER_MINUTE.fallback),
      newAddressesPerHour: storedNumber(stored, API_NEW_ADDRESSES_KEY, API_NEW_ADDRESSES_PER_HOUR.fallback),
    },
  };
}

async function readSettings(db: Db) {
  const [stored, anon] = await Promise.all([getSettings(db, SETTINGS_KEYS), getAnonConfig(db)]);
  return settingsView(stored, anon);
}

/** 只留下现在还在的域名，顺序照传进来的 */
async function existingDomainIds(db: Db, ids: number[]): Promise<number[]> {
  if (ids.length === 0) return [];
  const found = await db.select({ id: domains.id }).from(domains).where(inArray(domains.id, ids));
  const ok = new Set(found.map((row) => row.id));
  return ids.filter((id) => ok.has(id));
}

/** 自动清理的开关：只改传过来的那几条。名字跟着 CLEANUP_RULES 走，加一条规则不用改这里 */
const cleanupPatch = z.partialRecord(z.enum(CLEANUP_RULES), z.boolean());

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
        api: z
          .object({
            perMinute: z.number().int().min(API_PER_MINUTE.min).max(API_PER_MINUTE.max).optional(),
            newAddressesPerHour: z
              .number()
              .int()
              .min(API_NEW_ADDRESSES_PER_HOUR.min)
              .max(API_NEW_ADDRESSES_PER_HOUR.max)
              .optional(),
          })
          .optional(),
      }),
    ),
    async (c) => {
      const db = c.var.db;
      const { blockRemoteImages, anon, cleanup, trashDays, filesLimitGb, api } = c.req.valid("json");

      const [stored, currentAnon] = await Promise.all([getSettings(db, SETTINGS_KEYS), getAnonConfig(db)]);
      let nextAnon = currentAnon;
      // 删掉的域名、乱填的编号不存进去；没改域名列表时不动它
      let anonToSave = anon;
      if (anon) {
        const domainIds = anon.domainIds ? await existingDomainIds(db, anon.domainIds) : undefined;
        // 没有默认域名要核对时，不必再查一遍现在还在的域名
        const needsAllowed = anon.defaultDomainId != null || currentAnon.defaultDomainId != null;
        const allowed = new Set(
          needsAllowed ? (domainIds ?? (await existingDomainIds(db, currentAnon.domainIds))) : [],
        );
        // 这次明确指定的默认域名必须在勾选里。没指定时，旧的如果已经不在，就清掉，别挡住别的保存
        if (anon.defaultDomainId != null && !allowed.has(anon.defaultDomainId)) {
          return c.json({ error: "invalid_input" as const }, 400);
        }
        const clearDefault =
          anon.defaultDomainId === undefined &&
          currentAnon.defaultDomainId != null &&
          !allowed.has(currentAnon.defaultDomainId);
        const nextDefault =
          anon.defaultDomainId !== undefined ? anon.defaultDomainId : clearDefault ? null : currentAnon.defaultDomainId;
        nextAnon = { ...currentAnon, ...anon, ...(domainIds ? { domainIds } : {}), defaultDomainId: nextDefault };
        anonToSave = {
          ...anon,
          ...(domainIds ? { domainIds } : {}),
          ...(clearDefault || anon.defaultDomainId !== undefined ? { defaultDomainId: nextDefault } : {}),
        };
      }

      // 这几项一次写完；匿名页那组字段各自是一批
      const entries: [string, unknown][] = [];
      if (blockRemoteImages !== undefined) entries.push([BLOCK_REMOTE_IMAGES, blockRemoteImages]);
      if (cleanup) entries.push([CLEANUP_KEY, { ...cleanupOf(stored.get(CLEANUP_KEY)), ...cleanup }]);
      if (trashDays !== undefined) entries.push([TRASH_DAYS_KEY, trashDays]);
      if (filesLimitGb !== undefined) entries.push([FILES_LIMIT_KEY, filesLimitGb]);
      if (api?.perMinute !== undefined) entries.push([API_PER_MINUTE_KEY, api.perMinute]);
      if (api?.newAddressesPerHour !== undefined) entries.push([API_NEW_ADDRESSES_KEY, api.newAddressesPerHour]);
      await Promise.all([setSettings(db, entries), anonToSave ? saveAnonConfig(db, anonToSave) : null]);

      for (const [key, value] of entries) stored.set(key, value);
      return c.json(settingsView(stored, nextAnon));
    },
  );
