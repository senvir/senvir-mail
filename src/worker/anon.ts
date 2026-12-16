import { and, asc, eq, inArray, type SQL, sql } from "drizzle-orm";

import { formatProblem, generateFromFormat } from "../shared/address-format";
import { randomLocalPart } from "../shared/random";
import { ANON_PREFIX_LENGTH, type AnonStyle, DEFAULT_WORD_FORMAT, RESERVED_LOCAL_PARTS } from "../shared/rules";
import { type Db, getSettings, idIn, setSettings } from "./db";
import { addresses, domains, usedAddresses } from "./db/schema";

/** 临时邮箱的设置，都存在 settings 表里。只有登录的管理员能用。 */
export interface AnonConfig {
  /** 可以拿来建临时地址的域名。删掉的域名留在这里的旧编号直接忽略 */
  domainIds: number[];
  defaultDomainId: number | null;
  prefixLength: number;
  /** 生成地址用随机字符还是易记单词；单词样式按 wordFormat 拼 */
  style: AnonStyle;
  wordFormat: string;
}

const KEYS = {
  domainIds: "anon.domainIds",
  defaultDomainId: "anon.defaultDomainId",
  prefixLength: "anon.prefixLength",
  style: "anon.style",
  wordFormat: "anon.wordFormat",
} as const satisfies Record<keyof AnonConfig, string>;

const DEFAULTS: AnonConfig = {
  domainIds: [],
  defaultDomainId: null,
  prefixLength: ANON_PREFIX_LENGTH.fallback,
  style: "random",
  wordFormat: DEFAULT_WORD_FORMAT,
};

const FIELDS = Object.keys(KEYS) as (keyof AnonConfig)[];

/** 设置里存的域名编号：不是正整数的丢掉，重复的只留一个 */
function domainIdList(value: unknown): number[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((id): id is number => Number.isInteger(id) && id > 0))];
}

export async function getAnonConfig(db: Db): Promise<AnonConfig> {
  const stored = await getSettings(db, Object.values(KEYS));
  const config: Record<string, unknown> = { ...DEFAULTS };
  for (const field of FIELDS) {
    if (stored.has(KEYS[field])) config[field] = stored.get(KEYS[field]);
  }
  const result = config as unknown as AnonConfig;
  result.domainIds = domainIdList(result.domainIds);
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

/** 勾选了、而且现在还在的域名，按名字排 */
export function anonDomains(db: Db, ids: readonly number[]) {
  if (ids.length === 0) return Promise.resolve([]);
  return db
    .select({ id: domains.id, name: domains.name })
    .from(domains)
    .where(inArray(domains.id, [...ids]))
    .orderBy(asc(domains.name));
}

/** 生成地址时没指定域名就用这个：设的默认域名，没设或已经不在可用列表里就取第一个 */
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
 * 建一个临时地址，临时邮箱页和开放 API 共用。给了前缀就用它（要先用 prefixProblem 查过）；
 * 没给就按设置的样式生成，撞上已有的就换一个再试。没建成返回 undefined。
 */
export async function insertAnonAddress(
  db: Db,
  config: AnonConfig,
  domain: { id: number; name: string },
  localPart: string | undefined,
  fields: { memo?: string; createdByKey?: number } = {},
) {
  const create = (part: string) =>
    db
      .insert(addresses)
      .values({
        address: `${part}@${domain.name}`,
        domainId: domain.id,
        kind: "anon",
        memo: fields.memo ?? "",
        createdByKey: fields.createdByKey,
      })
      .onConflictDoNothing()
      .returning({
        id: addresses.id,
        address: addresses.address,
        memo: addresses.memo,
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

/**
 * 把符合条件的地址"退役"：地址记进"已用过"名单（永不再把它分出去，来信拒收），地址和它的邮件一起删掉。
 * 临时地址和长期邮箱删除时都走这里——长期邮箱也要记：不然删掉的地址可以再被领走，收到本来发给原主人的信。返回删掉了几个。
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

/** 按 id 退役一批地址，整批一个事务。只动 kind 这一类，传进来的 id 里有别的类型会被忽略。返回删掉了几个。 */
export function retireAddressIds(
  db: Db,
  ids: readonly number[],
  kind: "anon" | "long",
  now = Date.now(),
): Promise<number> {
  return retireAddresses(db, and(idIn(addresses.id, ids), eq(addresses.kind, kind)), now);
}
