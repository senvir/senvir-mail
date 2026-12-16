import { and, asc, eq, inArray, lte, type SQL, sql } from "drizzle-orm";

import { formatProblem, generateFromFormat } from "../shared/address-format";
import { randomLocalPart, randomToken } from "../shared/random";
import {
  ANON_HOURLY_LIMIT,
  ANON_PREFIX_LENGTH,
  type AnonStyle,
  cleanAnonKeys,
  DEFAULT_WORD_FORMAT,
  RESERVED_LOCAL_PARTS,
} from "../shared/rules";
import { hmacHex, safeEqual, sha256Hex } from "./crypto";
import { type Db, getOrCreateSetting, getSettings, IDS_PER_STATEMENT, setSettings } from "./db";
import { addresses, anonRate, domains, usedAddresses } from "./db/schema";

/** 匿名页的设置，都存在 settings 表里 */
export interface AnonConfig {
  /** 访问口令。空着表示匿名页只有登录的管理员能用 */
  passphrase: string;
  /** 给"已经输过口令"的 cookie 签名用的密钥，第一次用到时自动生成 */
  cookieSecret: string;
  defaultDomainId: number | null;
  prefixLength: number;
  /** 生成地址用随机字符还是易记单词；单词样式按 wordFormat 拼 */
  style: AnonStyle;
  wordFormat: string;
  hourlyLimit: number;
  turnstileEnabled: boolean;
  turnstileSiteKey: string;
  turnstileSecret: string;
}

const KEYS = {
  passphrase: "anon.passphrase",
  cookieSecret: "anon.cookieSecret",
  defaultDomainId: "anon.defaultDomainId",
  prefixLength: "anon.prefixLength",
  style: "anon.style",
  wordFormat: "anon.wordFormat",
  hourlyLimit: "anon.hourlyLimit",
  turnstileEnabled: "anon.turnstile.enabled",
  turnstileSiteKey: "anon.turnstile.siteKey",
  turnstileSecret: "anon.turnstile.secret",
} as const satisfies Record<keyof AnonConfig, string>;

const DEFAULTS: AnonConfig = {
  passphrase: "",
  cookieSecret: "",
  defaultDomainId: null,
  prefixLength: ANON_PREFIX_LENGTH.fallback,
  style: "random",
  wordFormat: DEFAULT_WORD_FORMAT,
  hourlyLimit: ANON_HOURLY_LIMIT.fallback,
  turnstileEnabled: false,
  turnstileSiteKey: "",
  turnstileSecret: "",
};

const FIELDS = Object.keys(KEYS) as (keyof AnonConfig)[];

export async function getAnonConfig(db: Db): Promise<AnonConfig> {
  const stored = await getSettings(db, Object.values(KEYS));
  const config: Record<string, unknown> = { ...DEFAULTS };
  for (const field of FIELDS) {
    if (stored.has(KEYS[field])) config[field] = stored.get(KEYS[field]);
  }
  const result = config as unknown as AnonConfig;
  // 以后规则变严了（比如单词表换了），存着的旧格式可能不再合规；那就按默认格式来，免得拼出不合规的地址
  if (formatProblem(result.wordFormat) !== null) result.wordFormat = DEFAULTS.wordFormat;
  return result;
}

export async function saveAnonConfig(db: Db, patch: Partial<AnonConfig>): Promise<void> {
  await setSettings(
    db,
    FIELDS.filter((field) => patch[field] !== undefined).map((field) => [KEYS[field], patch[field]] as const),
  );
}

/** 人机验证真的在起作用：开关开着，而且两个密钥都填了 */
export const turnstileActive = (config: AnonConfig) =>
  config.turnstileEnabled && config.turnstileSiteKey !== "" && config.turnstileSecret !== "";

// ---------- 口令 ----------

/** 记着"这个浏览器输过口令了"的 cookie */
export const ANON_COOKIE = "sm_anon";
/** 输过一次口令后 30 天内不用再输 */
export const ANON_PASS_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export async function passphraseMatches(config: AnonConfig, input: string): Promise<boolean> {
  return config.passphrase !== "" && (await safeEqual(config.passphrase, input));
}

/** 签名用的密钥；还没有就生成一个存起来 */
async function cookieSecret(db: Db, config: AnonConfig): Promise<string> {
  return config.cookieSecret || getOrCreateSetting(db, KEYS.cookieSecret, () => randomToken());
}

const passSignature = (secret: string, passphrase: string, expiresAt: number) =>
  hmacHex(secret, `${expiresAt}|${passphrase}`);

/**
 * 口令输对后发给浏览器的凭据："到期时间.签名"。
 * 签名里带着口令本身，所以管理员一改口令，以前发出去的凭据全部作废。
 */
export async function issuePass(db: Db, config: AnonConfig, now = Date.now()) {
  const expiresAt = now + ANON_PASS_TTL_MS;
  const secret = await cookieSecret(db, config);
  return { value: `${expiresAt}.${await passSignature(secret, config.passphrase, expiresAt)}`, expiresAt };
}

export async function passValid(config: AnonConfig, value: string | undefined, now = Date.now()): Promise<boolean> {
  if (!value || !config.passphrase || !config.cookieSecret) return false;
  const [expires = "", signature = ""] = value.split(".");
  const expiresAt = Number(expires);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= now) return false;
  return safeEqual(signature, await passSignature(config.cookieSecret, config.passphrase, expiresAt));
}

// ---------- 设备钥匙 ----------

/** 从请求里带的一串钥匙（用点隔开）里挑出格式对的，去重，最多留 ANON_KEYS_MAX 把 */
export function parseKeys(raw: string | undefined | null): string[] {
  return raw ? cleanAnonKeys(raw.split(".")) : [];
}

/** 接口请求把钥匙放在 Authorization 头里：`Keys 钥匙1.钥匙2` */
export function keysFromHeader(header: string | undefined): string[] {
  const match = /^Keys\s+(\S+)$/i.exec(header?.trim() ?? "");
  return parseKeys(match?.[1]);
}

/** 库里只存钥匙的摘要 */
export const hashKeys = (keys: readonly string[]) => Promise.all(keys.map((key) => sha256Hex(key)));

// ---------- 生成地址 ----------

/** 能用来生成匿名地址的域名 */
export function anonDomains(db: Db) {
  return db
    .select({ id: domains.id, name: domains.name })
    .from(domains)
    .where(inArray(domains.purpose, ["anon", "both"]))
    .orderBy(asc(domains.name));
}

/** 生成地址时没指定域名就用这个：管理员设的默认域名，没设或已经不能用了就取第一个 */
export const defaultDomain = <T extends { id: number }>(list: T[], config: AnonConfig) =>
  list.find((d) => d.id === config.defaultDomainId) ?? list[0];

/** 这个地址能不能分配出去：taken = 现在有人在用；used = 以前用过（永不再分配） */
export async function addressStatus(db: Db, address: string): Promise<"free" | "taken" | "used"> {
  const [taken, used] = await db.batch([
    db.select({ id: addresses.id }).from(addresses).where(eq(addresses.address, address)),
    db.select({ address: usedAddresses.address }).from(usedAddresses).where(eq(usedAddresses.address, address)),
  ]);
  return taken.length > 0 ? "taken" : used.length > 0 ? "used" : "free";
}

/** 指定的前缀能不能用在这个域名上，能用返回 null */
export async function prefixProblem(db: Db, localPart: string, domainName: string) {
  // postmaster@、admin@ 这类地址能用来给域名申请证书，谁都不能拿
  if (RESERVED_LOCAL_PARTS.has(localPart)) return "prefix_reserved" as const;
  const status = await addressStatus(db, `${localPart}@${domainName}`);
  if (status === "taken") return "address_taken" as const;
  return status === "used" ? ("address_used" as const) : null;
}

/** 随机生成的前缀撞上已有地址时最多重试几次（8 位随机字符有八千多亿种；单词格式种数少的，设置页会提醒容易重名） */
const RANDOM_TRIES = 5;

/**
 * 建一个匿名地址，匿名页和开放 API 共用。给了前缀就用它（要先用 prefixProblem 查过）；
 * 没给就按匿名页设置的样式生成，撞上已有的就换一个再试。没建成返回 undefined。
 */
export async function insertAnonAddress(
  db: Db,
  config: AnonConfig,
  domain: { id: number; name: string },
  localPart: string | undefined,
  fields: Pick<typeof addresses.$inferInsert, "ownerAdmin" | "ownerKeyHash" | "memo" | "createdByKey">,
) {
  const create = (part: string) =>
    db
      .insert(addresses)
      .values({ address: `${part}@${domain.name}`, domainId: domain.id, kind: "anon", ...fields })
      .onConflictDoNothing()
      .returning({
        id: addresses.id,
        address: addresses.address,
        memo: addresses.memo,
        ownerAdmin: addresses.ownerAdmin,
        createdAt: addresses.createdAt,
      })
      .get();
  if (localPart !== undefined) return create(localPart);
  for (let attempt = 0; attempt < RANDOM_TRIES; attempt++) {
    const part =
      config.style === "words" ? generateFromFormat(config.wordFormat) : randomLocalPart(config.prefixLength);
    if (RESERVED_LOCAL_PARTS.has(part)) continue;
    if ((await addressStatus(db, `${part}@${domain.name}`)) !== "free") continue;
    const row = await create(part);
    if (row) return row;
  }
  return undefined;
}

/** 每个 IP 的生成次数按一小时算 */
export const RATE_WINDOW_MS = 60 * 60 * 1000;

/** 这个 IP 这一小时还能不能生成地址。不能时返回还要等多少秒 */
export async function rateWait(db: Db, ip: string, limit: number, now = Date.now()): Promise<number> {
  const row = await db.select().from(anonRate).where(eq(anonRate.ip, ip)).get();
  if (!row) return 0;
  const resetsAt = row.windowStart.getTime() + RATE_WINDOW_MS;
  return resetsAt > now && row.count >= limit ? Math.ceil((resetsAt - now) / 1000) : 0;
}

/**
 * 记一次生成，返回这个 IP 这一小时一共生成了几次（含这次）。
 * 计数加一和读回来是同一条语句，同时来一堆请求也不会多放行。
 * 顺手清掉已经过了一小时的旧计数，所以表里留下的都是这一小时内的。
 */
export async function rateTake(db: Db, ip: string, now = Date.now()): Promise<{ count: number; retryAfter: number }> {
  const [, rows] = await db.batch([
    db.delete(anonRate).where(lte(anonRate.windowStart, new Date(now - RATE_WINDOW_MS))),
    db
      .insert(anonRate)
      .values({ ip, count: 1, windowStart: new Date(now) })
      .onConflictDoUpdate({ target: anonRate.ip, set: { count: sql`${anonRate.count} + 1` } })
      .returning({ count: anonRate.count, windowStart: anonRate.windowStart }),
  ]);
  const row = rows[0];
  if (!row) return { count: 1, retryAfter: RATE_WINDOW_MS / 1000 };
  return { count: row.count, retryAfter: Math.ceil((row.windowStart.getTime() + RATE_WINDOW_MS - now) / 1000) };
}

/** 拿页面上人机验证给的凭据去 Cloudflare 核对。核对不了（网络不通等）一律算没通过 */
export async function verifyTurnstile(secret: string, token: string, ip: string | undefined): Promise<boolean> {
  try {
    const body = new FormData();
    body.append("secret", secret);
    body.append("response", token);
    if (ip) body.append("remoteip", ip);
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body });
    return (await res.json<{ success?: boolean }>()).success === true;
  } catch {
    return false;
  }
}

// ---------- 删除 ----------

/**
 * 把符合条件的地址"退役"：地址记进"已用过"名单（匿名页永不再把它分给别人，来信拒收），地址和它的邮件一起删掉。
 * 匿名地址和长期邮箱删除时都走这里——长期邮箱也要记：不然在"两者都用"的域名上，
 * 删掉的邮箱地址可以被访客在匿名页重新领走，收到本来发给原主人的信。返回删掉了几个。
 */
export async function retireAddresses(db: Db, where: SQL | undefined, now = Date.now()): Promise<number> {
  // 两条语句放在一个事务里：不会出现"地址删了、却没记进已用名单"
  const [, removed] = await db.batch([
    db
      .insert(usedAddresses)
      .select(
        db
          .select({ address: addresses.address, usedAt: sql<Date>`${now}`.as("used_at") })
          .from(addresses)
          .where(where),
      )
      .onConflictDoNothing(),
    db.delete(addresses).where(where).returning({ id: addresses.id }),
  ]);
  return removed.length;
}

/** 按 id 退役一批地址。只动 kind 这一类，传进来的 id 里有别的类型会被忽略。返回删掉了几个。 */
export async function retireAddressIds(
  db: Db,
  ids: readonly number[],
  kind: "anon" | "long",
  now = Date.now(),
): Promise<number> {
  let deleted = 0;
  for (let i = 0; i < ids.length; i += IDS_PER_STATEMENT) {
    deleted += await retireAddresses(
      db,
      and(inArray(addresses.id, ids.slice(i, i + IDS_PER_STATEMENT)), eq(addresses.kind, kind)),
      now,
    );
  }
  return deleted;
}
