import { and, eq, type SQL, sql } from "drizzle-orm";

import { formatProblem, generateFromFormat } from "../shared/address-format";
import { randomLocalPart } from "../shared/random";
import { ADDRESS_PREFIX_LENGTH, type AddressStyle, DEFAULT_WORD_FORMAT, RESERVED_LOCAL_PARTS } from "../shared/rules";
import { type Db, getSettings, idIn, setSettings } from "./db";
import { addresses, usedAddresses } from "./db/schema";

/** 新建邮箱时的地址样式设置，都存在 settings 表里。只有登录的管理员能用。 */
export interface AddressConfig {
  /** 新建邮箱时默认预选哪个域名；null 或那个域名已经不在时用第一个 */
  defaultDomainId: number | null;
  prefixLength: number;
  /** 生成地址用随机字符还是易记单词；单词样式按 wordFormat 拼 */
  style: AddressStyle;
  wordFormat: string;
}

const KEYS = {
  defaultDomainId: "newMailbox.defaultDomainId",
  prefixLength: "newMailbox.prefixLength",
  style: "newMailbox.style",
  wordFormat: "newMailbox.wordFormat",
} as const satisfies Record<keyof AddressConfig, string>;

const DEFAULTS: AddressConfig = {
  defaultDomainId: null,
  prefixLength: ADDRESS_PREFIX_LENGTH.fallback,
  style: "random",
  wordFormat: DEFAULT_WORD_FORMAT,
};

const FIELDS = Object.keys(KEYS) as (keyof AddressConfig)[];

export async function getAddressConfig(db: Db): Promise<AddressConfig> {
  const stored = await getSettings(db, Object.values(KEYS));
  const config: Record<string, unknown> = { ...DEFAULTS };
  for (const field of FIELDS) {
    if (stored.has(KEYS[field])) config[field] = stored.get(KEYS[field]);
  }
  const result = config as unknown as AddressConfig;
  // 以后规则变严了（比如单词表换了），存着的旧格式可能不再合规；那就按默认格式来，免得拼出不合规的地址
  if (formatProblem(result.wordFormat) !== null) result.wordFormat = DEFAULTS.wordFormat;
  return result;
}

export async function saveAddressConfig(db: Db, patch: Partial<AddressConfig>): Promise<void> {
  await setSettings(
    db,
    FIELDS.filter((field) => patch[field] !== undefined).map((field) => [KEYS[field], patch[field]] as const),
  );
}

/** 新建邮箱时没指定域名就用这个：设的默认域名，没设或已经不在域名列表里就取第一个 */
export const defaultDomain = <T extends { id: number }>(list: T[], config: AddressConfig) =>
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
 * 建一个正式邮箱，后台和开放 API 共用。给了前缀就用它（要先用 prefixProblem 查过）；
 * 没给就按设置的样式生成，撞上已有的就换一个再试。没建成返回 undefined。
 */
export async function insertMailbox(
  db: Db,
  config: AddressConfig,
  domain: { id: number; name: string },
  localPart: string | undefined,
  fields: { categoryId: number; memo?: string; createdByKey?: number },
) {
  const create = (part: string) =>
    db
      .insert(addresses)
      .values({
        address: `${part}@${domain.name}`,
        domainId: domain.id,
        kind: "mailbox",
        categoryId: fields.categoryId,
        memo: fields.memo ?? "",
        createdByKey: fields.createdByKey,
      })
      .onConflictDoNothing()
      .returning({
        id: addresses.id,
        address: addresses.address,
        memo: addresses.memo,
        categoryId: addresses.categoryId,
        paused: addresses.paused,
        forwardTargetId: addresses.forwardTargetId,
        forwardKeep: addresses.forwardKeep,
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
 * 正式邮箱删除时走这里——删掉的地址不能再被领走，不然会收到本来发给原主人的信。返回删掉了几个。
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

/** 按 id 退役一批正式邮箱，整批一个事务。只动正式邮箱，未认领的 id 会被忽略。返回删掉了几个。 */
export function retireAddressIds(db: Db, ids: readonly number[], now = Date.now()): Promise<number> {
  return retireAddresses(db, and(idIn(addresses.id, ids), eq(addresses.kind, "mailbox")), now);
}
