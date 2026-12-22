import { and, eq, ne } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";

import { formatProblem, normalizeFormat } from "../../shared/address-format";
import {
  ADDRESS_PREFIX_LENGTH,
  ADDRESS_STYLES,
  API_NEW_ADDRESSES_PER_HOUR,
  API_PER_MINUTE,
  CLEANUP_RULES,
  EXTERNAL_CLIENT_ID_PATTERN,
  EXTERNAL_INTERVAL,
  FILES_LIMIT_GB,
  SEARCH_SEGMENT,
  SNOOZE_TIMES,
  TRASH_DAYS,
} from "../../shared/rules";
import { type AddressConfig, getAddressConfig, saveAddressConfig } from "../addresses";
import { CLEANUP_KEY, cleanupOf, TRASH_DAYS_KEY } from "../cleanup";
import { type Db, getSettings, setSettings } from "../db";
import { domains } from "../db/schema";
import { EXTERNAL_CLIENT_ID_KEY, EXTERNAL_DOMAIN } from "../external/accounts";
import { externalHub } from "../external/hub";
import { capNextChecks, EXTERNAL_INTERVAL_KEY } from "../external/service";
import { SNOOZE_EVENING_KEY, SNOOZE_MORNING_KEY } from "../mail/snooze";
import { FILES_LIMIT_KEY } from "../storage";
import { type AppEnv, jsonBody, requireAuth } from "./common";
import { SEARCH_SEGMENT_KEY } from "./messages";
import { API_NEW_ADDRESSES_KEY, API_PER_MINUTE_KEY } from "./open";

const BLOCK_REMOTE_IMAGES = "reading.blockRemoteImages";

const newMailboxPatch = z.object({
  defaultDomainId: z.number().int().positive().nullable().optional(),
  prefixLength: z.number().int().min(ADDRESS_PREFIX_LENGTH.min).max(ADDRESS_PREFIX_LENGTH.max).optional(),
  style: z.enum(ADDRESS_STYLES).optional(),
  wordFormat: z
    .string()
    .transform(normalizeFormat)
    .refine((format) => formatProblem(format) === null)
    .optional(),
});

/** 给页面看的新建邮箱设置：默认域名和地址样式 */
function newMailboxView(config: AddressConfig) {
  return {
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
  SEARCH_SEGMENT_KEY,
  API_PER_MINUTE_KEY,
  API_NEW_ADDRESSES_KEY,
  SNOOZE_MORNING_KEY,
  SNOOZE_EVENING_KEY,
  EXTERNAL_INTERVAL_KEY,
  EXTERNAL_CLIENT_ID_KEY,
] as const;

/** 存着的一个数；没有或者存坏了的用默认值 */
const storedNumber = (stored: Map<string, unknown>, key: string, fallback: number) => {
  const value = stored.get(key);
  return typeof value === "number" ? value : fallback;
};

/** 存着的应用编号；没填、存坏了都当没填（空字符串） */
const storedClientId = (value: unknown) =>
  typeof value === "string" && EXTERNAL_CLIENT_ID_PATTERN.test(value) ? value.toLowerCase() : "";

/**
 * 给页面看的全部设置。
 * blockRemoteImages：屏蔽邮件里的远程图片，默认开；cleanup：自动清理留在设置页的两条规则各自开没开；
 * trashDays：回收站里的邮件放满几天后清空；filesLimitGb：附件存储给这个程序用多少 GB（只用来显示和提醒）；
 * searchSegment：搜索一次最多往前查多少封邮件；
 * api.perMinute：开放 API 每把密钥每分钟最多几次请求；api.newAddressesPerHour：每把密钥每小时最多新建几个地址；
 * snooze：稍后提醒里"早上""晚些时候"两个常用时间（从零点起的分钟数）；
 * external.interval：外部邮箱兜底检查的间隔（分钟）；external.clientId：自己注册的微软应用编号，空字符串是用默认的（Thunderbird 的）
 */
function settingsView(stored: Map<string, unknown>, config: AddressConfig) {
  return {
    blockRemoteImages: (stored.get(BLOCK_REMOTE_IMAGES) as boolean | undefined) ?? true,
    newMailbox: newMailboxView(config),
    cleanup: cleanupOf(stored.get(CLEANUP_KEY)),
    trashDays: storedNumber(stored, TRASH_DAYS_KEY, TRASH_DAYS.fallback),
    filesLimitGb: storedNumber(stored, FILES_LIMIT_KEY, FILES_LIMIT_GB.fallback),
    searchSegment: storedNumber(stored, SEARCH_SEGMENT_KEY, SEARCH_SEGMENT.fallback),
    api: {
      perMinute: storedNumber(stored, API_PER_MINUTE_KEY, API_PER_MINUTE.fallback),
      newAddressesPerHour: storedNumber(stored, API_NEW_ADDRESSES_KEY, API_NEW_ADDRESSES_PER_HOUR.fallback),
    },
    snooze: {
      morning: storedNumber(stored, SNOOZE_MORNING_KEY, SNOOZE_TIMES.fallback.morning),
      evening: storedNumber(stored, SNOOZE_EVENING_KEY, SNOOZE_TIMES.fallback.evening),
    },
    external: {
      interval: storedNumber(stored, EXTERNAL_INTERVAL_KEY, EXTERNAL_INTERVAL.fallback),
      clientId: storedClientId(stored.get(EXTERNAL_CLIENT_ID_KEY)),
    },
  };
}

async function readSettings(db: Db) {
  const [stored, config] = await Promise.all([getSettings(db, SETTINGS_KEYS), getAddressConfig(db)]);
  return settingsView(stored, config);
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
        newMailbox: newMailboxPatch.optional(),
        cleanup: cleanupPatch.optional(),
        trashDays: z.number().int().min(TRASH_DAYS.min).max(TRASH_DAYS.max).optional(),
        filesLimitGb: z.number().int().min(FILES_LIMIT_GB.min).max(FILES_LIMIT_GB.max).optional(),
        searchSegment: z.number().int().min(SEARCH_SEGMENT.min).max(SEARCH_SEGMENT.max).optional(),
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
        snooze: z
          .object({
            morning: z.number().int().min(SNOOZE_TIMES.min).max(SNOOZE_TIMES.max).optional(),
            evening: z.number().int().min(SNOOZE_TIMES.min).max(SNOOZE_TIMES.max).optional(),
          })
          .optional(),
        external: z
          .object({
            interval: z.number().int().min(EXTERNAL_INTERVAL.min).max(EXTERNAL_INTERVAL.max).optional(),
            // 空字符串是改回用默认的；填了就要是微软应用编号的格式
            clientId: z
              .string()
              .trim()
              .refine((value) => value === "" || EXTERNAL_CLIENT_ID_PATTERN.test(value))
              .optional(),
          })
          .optional(),
      }),
    ),
    async (c) => {
      const db = c.var.db;
      const { blockRemoteImages, newMailbox, cleanup, trashDays, filesLimitGb, searchSegment, api, snooze, external } =
        c.req.valid("json");

      const [stored, currentConfig] = await Promise.all([getSettings(db, SETTINGS_KEYS), getAddressConfig(db)]);
      let configPatch = newMailbox;
      if (newMailbox) {
        const domainExists = async (id: number) =>
          (await db
            .select({ id: domains.id })
            .from(domains)
            .where(and(eq(domains.id, id), ne(domains.name, EXTERNAL_DOMAIN)))
            .get()) !== undefined;
        // 明确指定的默认域名必须还在；没指定时，旧的如果指向已经删掉的域名，顺手清掉，别挡住别的保存
        if (newMailbox.defaultDomainId != null) {
          if (!(await domainExists(newMailbox.defaultDomainId)))
            return c.json({ error: "invalid_input" as const }, 400);
        } else if (
          newMailbox.defaultDomainId === undefined &&
          currentConfig.defaultDomainId != null &&
          !(await domainExists(currentConfig.defaultDomainId))
        ) {
          configPatch = { ...newMailbox, defaultDomainId: null };
        }
      }
      const nextConfig = configPatch ? { ...currentConfig, ...configPatch } : currentConfig;

      // 这几项一次写完；新建邮箱那组字段各自是一批
      const entries: [string, unknown][] = [];
      if (blockRemoteImages !== undefined) entries.push([BLOCK_REMOTE_IMAGES, blockRemoteImages]);
      if (cleanup) entries.push([CLEANUP_KEY, { ...cleanupOf(stored.get(CLEANUP_KEY)), ...cleanup }]);
      if (trashDays !== undefined) entries.push([TRASH_DAYS_KEY, trashDays]);
      if (filesLimitGb !== undefined) entries.push([FILES_LIMIT_KEY, filesLimitGb]);
      if (searchSegment !== undefined) entries.push([SEARCH_SEGMENT_KEY, searchSegment]);
      if (api?.perMinute !== undefined) entries.push([API_PER_MINUTE_KEY, api.perMinute]);
      if (api?.newAddressesPerHour !== undefined) entries.push([API_NEW_ADDRESSES_KEY, api.newAddressesPerHour]);
      if (snooze?.morning !== undefined) entries.push([SNOOZE_MORNING_KEY, snooze.morning]);
      if (snooze?.evening !== undefined) entries.push([SNOOZE_EVENING_KEY, snooze.evening]);
      if (external?.interval !== undefined) entries.push([EXTERNAL_INTERVAL_KEY, external.interval]);
      if (external?.clientId !== undefined) entries.push([EXTERNAL_CLIENT_ID_KEY, external.clientId.toLowerCase()]);
      await Promise.all([setSettings(db, entries), configPatch ? saveAddressConfig(db, configPatch) : null]);

      // 兜底检查间隔改了：已经排好的下次检查按新间隔压回来，再叫醒一次 ExternalHub 重新定闹钟
      if (external?.interval !== undefined) {
        await capNextChecks(db, external.interval);
        c.executionCtx.waitUntil(
          (async () => {
            try {
              await externalHub(c.env).wake();
            } catch {
              console.error("external wake failed");
            }
          })(),
        );
      }

      for (const [key, value] of entries) stored.set(key, value);
      return c.json(settingsView(stored, nextConfig));
    },
  );
