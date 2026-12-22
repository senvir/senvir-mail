import { and, asc, count, eq, isNotNull, isNull, ne, sql } from "drizzle-orm";

import { EXTERNAL_CLIENT_ID_PATTERN } from "../../shared/rules";
import { type Db, getSetting, idIn } from "../db";
import { addresses, domains, type ExternalStatus, externalAccounts, messages } from "../db/schema";
import { unreadActiveMail } from "../mail/kind";
import { OUTLOOK_CLIENT_ID } from "./outlook/adapter";

/**
 * 外部邮箱的账号表读写（公共部分，各适配器共用）。
 * 外部地址在 addresses 里也占一行（kind = external），挂在占位域 external.invalid 下：
 * 这样分类、未读、开放 API 取验证码、保留天数、删信级联都能直接用。
 * 占位域是保留域名，永远收不到真信，界面上不显示。
 */
export const EXTERNAL_DOMAIN = "external.invalid";

/** 设置里"用自己的微软应用编号"存在这个键下；没存（或存坏了）就用 Thunderbird 的 */
export const EXTERNAL_CLIENT_ID_KEY = "external.clientId";

/** 现在接入、重新授权用哪个应用编号。已经接入的号各自记着接入时用的编号，不受它影响 */
export async function readClientId(db: Db): Promise<string> {
  const value = await getSetting<unknown>(db, EXTERNAL_CLIENT_ID_KEY, "");
  return typeof value === "string" && EXTERNAL_CLIENT_ID_PATTERN.test(value) ? value.toLowerCase() : OUTLOOK_CLIENT_ID;
}

/** 占位域名的编号；还没有就建一行（迁移里建过了，测试清库后需要重建） */
export async function externalDomainId(db: Db): Promise<number> {
  const inserted = await db
    .insert(domains)
    .values({ name: EXTERNAL_DOMAIN, unknownPolicy: "reject" })
    .onConflictDoNothing()
    .returning({ id: domains.id })
    .get();
  if (inserted) return inserted.id;
  const row = await db.select({ id: domains.id }).from(domains).where(eq(domains.name, EXTERNAL_DOMAIN)).get();
  if (!row) throw new Error("external domain missing");
  return row.id;
}

export interface SaveExternalAccountInput {
  /** 微软账号的邮箱地址（小写） */
  address: string;
  /** 微软账号 ID（id_token 的 oid）；拿不到时是 null */
  accountId: string | null;
  clientId: string;
  /** 加密后的令牌密文（钥匙只在 ExternalHub 里） */
  tokenCipher: string;
  /** 新接入时放进哪个分类 */
  categoryId: number;
  /** 第一次（重新授权时是下一次）检查什么时候做；不给就是马上。批量导入用它把一批号的第一次检查错开 */
  nextCheckAt?: Date;
  /**
   * 批量导入拿不到账号 ID 的令牌时开：确认不了这个令牌是不是那个号的，
   * 所以不能顶掉登录接入的号（记了账号 ID 的）。原本就是导入进来的号照常更新
   */
  guardLogin?: boolean;
}

/**
 * 重新授权时要改的：换上新令牌，状态恢复正常、马上查一次。
 * 暂停是用户自己选的，重新授权只换令牌，不替他恢复收信。旧订阅由 core.ts 用新令牌删掉并重建
 */
const reauthSet = (input: Pick<SaveExternalAccountInput, "clientId" | "tokenCipher" | "nextCheckAt">) => ({
  clientId: input.clientId,
  tokenCipher: input.tokenCipher,
  statusReason: null,
  status: sql<ExternalStatus>`CASE WHEN ${externalAccounts.status} = 'paused' THEN 'paused' ELSE 'ok' END`,
  nextCheckAt: sql<Date | null>`CASE WHEN ${externalAccounts.status} = 'paused' THEN NULL ELSE ${input.nextCheckAt?.getTime() ?? Date.now()} END`,
});

export type SaveExternalAccountResult =
  | { addressId: number; accountId: number; address: string; reauthorized: boolean }
  | { error: "address_conflict" | "login_account" };

/**
 * 这个接入身份对应的已有账号编号：先按微软账号 ID 认，没有账号 ID（或者还没存过）时再按地址认。
 * 用别名登录同一个号时，只有账号 ID 认得出它。
 * 账号 ID 只在应用编号相同时才比：授权没带 oid 时存的是 sub，而 sub 对每个应用编号都不一样，
 * 换了应用编号以后同一个号的 sub 对不上，就退回按地址认（遗留：换了编号又用别名登录，会多出一个号）。
 */
export async function findExternalAccountId(
  db: Db,
  identity: { address: string; accountId: string | null; clientId: string },
): Promise<number | null> {
  if (identity.accountId) {
    const byId = await db
      .select({ id: externalAccounts.id })
      .from(externalAccounts)
      .where(and(eq(externalAccounts.accountId, identity.accountId), eq(externalAccounts.clientId, identity.clientId)))
      .get();
    if (byId) return byId.id;
  }
  const address = identity.address.trim().toLowerCase();
  const byAddress = await db
    .select({ id: externalAccounts.id })
    .from(externalAccounts)
    .innerJoin(addresses, eq(addresses.id, externalAccounts.addressId))
    .where(and(eq(addresses.address, address), eq(addresses.kind, "external")))
    .get();
  return byAddress?.id ?? null;
}

/**
 * 接入或重新授权：同一个号（按微软账号 ID 认，应用编号不同或没有账号 ID 时按地址认）再接一次只是更新它的令牌和状态，不会多出一个号。
 * 已经接过的号保留原来的分类和地址。
 */
export async function saveExternalAccount(db: Db, input: SaveExternalAccountInput): Promise<SaveExternalAccountResult> {
  const address = input.address.trim().toLowerCase();
  const identity = input.accountId?.trim() || null;
  if (identity) {
    const existing = await db
      .select({ id: externalAccounts.id, addressId: externalAccounts.addressId, address: addresses.address })
      .from(externalAccounts)
      .innerJoin(addresses, eq(addresses.id, externalAccounts.addressId))
      .where(and(eq(externalAccounts.accountId, identity), eq(externalAccounts.clientId, input.clientId)))
      .get();
    if (existing) {
      await db.update(externalAccounts).set(reauthSet(input)).where(eq(externalAccounts.id, existing.id));
      return { addressId: existing.addressId, accountId: existing.id, address: existing.address, reauthorized: true };
    }
  }
  const existing = await db
    .select({ id: addresses.id, kind: addresses.kind })
    .from(addresses)
    .where(eq(addresses.address, address))
    .get();
  if (existing) {
    if (existing.kind !== "external") return { error: "address_conflict" };
    const account = await db
      .update(externalAccounts)
      .set({ ...reauthSet(input), ...(identity ? { accountId: identity } : {}) })
      .where(
        and(
          eq(externalAccounts.addressId, existing.id),
          input.guardLogin && !identity ? isNull(externalAccounts.accountId) : undefined,
        ),
      )
      .returning({ id: externalAccounts.id })
      .get();
    if (!account) return { error: input.guardLogin && !identity ? "login_account" : "address_conflict" };
    return { addressId: existing.id, accountId: account.id, address, reauthorized: true };
  }
  const domainId = await externalDomainId(db);
  const created = await db
    .insert(addresses)
    .values({ address, domainId, kind: "external", categoryId: input.categoryId })
    .onConflictDoNothing()
    .returning({ id: addresses.id })
    .get();
  // 同一时刻接入了同一个号：按已经接过再处理一次
  if (!created) return saveExternalAccount(db, input);
  const account = await db
    .insert(externalAccounts)
    .values({
      addressId: created.id,
      provider: "outlook",
      accountId: identity,
      clientId: input.clientId,
      tokenCipher: input.tokenCipher,
      nextCheckAt: input.nextCheckAt ?? new Date(),
    })
    .returning({ id: externalAccounts.id })
    .get();
  return { addressId: created.id, accountId: account.id, address, reauthorized: false };
}

/** 一个外部地址的未读数。和 routes/mailboxes.ts 的 unreadCount 是同一套算法，走只含未读邮件的小索引 */
const unreadCount = sql<number>`(SELECT count(*) FROM messages m INDEXED BY messages_unread_active_idx WHERE m.address_id = addresses.id AND ${unreadActiveMail("m")})`;
/**
 * 每个号收进来的邮件数（不算回收站里的），按号的编号。要把每封信都数一遍，所以不放进下面那个每个页面都在拉的列表里
 * （常驻的侧栏、头部下拉每次来信都会重拉它），只给设置页按需取。手写表名：子查询里不能省掉表名前缀
 */
export function externalTotals(db: Db) {
  return db
    .select({
      id: externalAccounts.id,
      messages: sql<number>`(SELECT count(*) FROM messages m WHERE m.address_id = external_accounts.address_id AND m.deleted_at IS NULL)`,
    })
    .from(externalAccounts);
}

/**
 * 外部邮箱列表，侧栏、头部下拉、搜索结果的"在哪"都在用，每次来信都会重拉，所以只放便宜的字段：
 * unread 走只含未读邮件的小索引，lastMailAt 是账号表自己的列；邮件数见 externalTotals
 */
export async function listExternalAccounts(db: Db) {
  const rows = await db
    .select({
      id: externalAccounts.id,
      addressId: addresses.id,
      address: addresses.address,
      provider: externalAccounts.provider,
      categoryId: addresses.categoryId,
      memo: addresses.memo,
      status: externalAccounts.status,
      statusReason: externalAccounts.statusReason,
      lastMailAt: externalAccounts.lastMailAt,
      clientId: externalAccounts.clientId,
      unread: unreadCount,
    })
    .from(externalAccounts)
    .innerJoin(addresses, eq(addresses.id, externalAccounts.addressId))
    .orderBy(asc(addresses.address));
  // 用的是不是自己注册的应用：界面据此换说法（授权页写"未验证"、删除时要去移除哪个应用）。应用编号本身不往外给
  return rows.map(({ clientId, ...row }) => ({
    ...row,
    ownApp: clientId !== OUTLOOK_CLIENT_ID,
    lastMailAt: row.lastMailAt?.getTime() ?? null,
  }));
}

/** 需要重新授权的号有几个：侧栏设置图标上的红点、「外部邮箱」页签旁边的数字 */
export async function countReauthAccounts(db: Db): Promise<number> {
  const row = await db.select({ n: count() }).from(externalAccounts).where(eq(externalAccounts.status, "reauth")).get();
  return row?.n ?? 0;
}

/** 一个号收进来的邮件有几封（回收站里的也算）：删除前告诉用户会一起删几封 */
export async function externalMessageCount(db: Db, addressId: number): Promise<number> {
  const row = await db.select({ n: count() }).from(messages).where(eq(messages.addressId, addressId)).get();
  return row?.n ?? 0;
}

/**
 * 删掉一个号：删 addresses 里那一行，账号表和邮件靠级联一起删（原信的清理走 raw_orphans）。
 * 不走 retireAddresses：不往"已用过"名单里记，以后还能重新接这个号
 */
export async function deleteExternalAddress(db: Db, addressId: number): Promise<void> {
  await db.delete(addresses).where(and(eq(addresses.id, addressId), eq(addresses.kind, "external")));
}

/** 检查、刷新令牌时要用的整行（只给服务端，不直接回给页面） */
export type ExternalAccountRow = NonNullable<Awaited<ReturnType<typeof getExternalAccount>>>;

export function getExternalAccount(db: Db, accountId: number) {
  return db
    .select({
      id: externalAccounts.id,
      addressId: addresses.id,
      address: addresses.address,
      provider: externalAccounts.provider,
      clientId: externalAccounts.clientId,
      tokenCipher: externalAccounts.tokenCipher,
      inboxDelta: externalAccounts.inboxDelta,
      junkDelta: externalAccounts.junkDelta,
      status: externalAccounts.status,
      statusReason: externalAccounts.statusReason,
      createdAt: externalAccounts.createdAt,
      sinceAt: externalAccounts.sinceAt,
      syncedAt: externalAccounts.syncedAt,
      lastMailAt: externalAccounts.lastMailAt,
      subscriptionId: externalAccounts.subscriptionId,
      subscriptionExpiresAt: externalAccounts.subscriptionExpiresAt,
      pushOrigin: externalAccounts.pushOrigin,
      pushReason: externalAccounts.pushReason,
      pushTriedAt: externalAccounts.pushTriedAt,
      backoffUntil: externalAccounts.backoffUntil,
    })
    .from(externalAccounts)
    .innerJoin(addresses, eq(addresses.id, externalAccounts.addressId))
    .where(eq(externalAccounts.id, accountId))
    .get();
}

export interface ExternalAccountPatch {
  clientId?: string;
  tokenCipher?: string;
  inboxDelta?: string | null;
  junkDelta?: string | null;
  status?: ExternalStatus;
  statusReason?: string | null;
  lastMailAt?: Date | null;
  nextCheckAt?: Date | null;
  subscriptionId?: string | null;
  subscriptionSecret?: string | null;
  subscriptionExpiresAt?: Date | null;
  pushOrigin?: string | null;
  pushReason?: string | null;
  pushTriedAt?: Date | null;
  backoffUntil?: Date | null;
  sinceAt?: Date | null;
  syncedAt?: Date | null;
}

export async function patchExternalAccount(db: Db, accountId: number, patch: ExternalAccountPatch): Promise<void> {
  await db.update(externalAccounts).set(patch).where(eq(externalAccounts.id, accountId));
}

/** 改分类：改 addresses 里那一行，已经收进来的信按地址归类，自然跟着走 */
export async function setExternalCategory(db: Db, accountId: number, categoryId: number): Promise<boolean> {
  const row = await db
    .select({ addressId: externalAccounts.addressId })
    .from(externalAccounts)
    .where(eq(externalAccounts.id, accountId))
    .get();
  if (!row) return false;
  await db
    .update(addresses)
    .set({ categoryId })
    .where(and(eq(addresses.id, row.addressId), eq(addresses.kind, "external")));
  return true;
}

/** 行内改备注：改的是 addresses 里那一行的备注 */
export async function setExternalMemo(db: Db, accountId: number, memo: string): Promise<boolean> {
  const row = await db
    .select({ addressId: externalAccounts.addressId })
    .from(externalAccounts)
    .where(eq(externalAccounts.id, accountId))
    .get();
  if (!row) return false;
  await db
    .update(addresses)
    .set({ memo })
    .where(and(eq(addresses.id, row.addressId), eq(addresses.kind, "external")));
  return true;
}

/*
 * 批量操作：每个动作一两条语句改完一批号，不管选了多少个。
 * 免费版一次调用最多查 50 次 D1，所以不能一个号一个号地查；微软那边的善后另外分批做（见 service.ts）。
 */

/** 这批账号对应的地址（给 addresses 表的批量改、删用） */
const addressesOf = (ids: readonly number[]) =>
  sql`${addresses.id} IN (SELECT address_id FROM external_accounts WHERE ${idIn(externalAccounts.id, ids)})`;

/** 批量暂停：状态马上改成已暂停，不再检查。订阅记录先留着，由后台去微软那边删。返回真的改了的号和它们有没有订阅 */
export function pauseExternalAccounts(db: Db, ids: readonly number[]) {
  return db
    .update(externalAccounts)
    .set({ status: "paused", statusReason: null, nextCheckAt: null, backoffUntil: null })
    .where(and(idIn(externalAccounts.id, ids), ne(externalAccounts.status, "paused")))
    .returning({ id: externalAccounts.id, subscriptionId: externalAccounts.subscriptionId });
}

/**
 * 批量恢复：从恢复那一刻起收，暂停期间的信不补（增量位置清掉）。
 * 第一次检查（也是重建订阅的时候）在 spreadMs 内随机错开，一批号不会同时去建订阅。返回恢复了几个
 */
export async function resumeExternalAccounts(db: Db, ids: readonly number[], spreadMs: number, now = Date.now()) {
  const rows = await db
    .update(externalAccounts)
    .set({
      status: "ok",
      statusReason: null,
      inboxDelta: null,
      junkDelta: null,
      sinceAt: new Date(now),
      syncedAt: null,
      nextCheckAt: sql`cast(${now} as integer) + (abs(random()) % ${sql.raw(String(Math.max(1, Math.floor(spreadMs))))})`,
    })
    .where(and(idIn(externalAccounts.id, ids), eq(externalAccounts.status, "paused")))
    .returning({ id: externalAccounts.id });
  return rows.length;
}

/** 批量改分类：已经收进来的信按地址归类，跟着走。返回改了几个 */
export async function setExternalCategoryMany(db: Db, ids: readonly number[], categoryId: number): Promise<number> {
  const rows = await db
    .update(addresses)
    .set({ categoryId })
    .where(and(eq(addresses.kind, "external"), addressesOf(ids)))
    .returning({ id: addresses.id });
  return rows.length;
}

/** 这批号一共收进来几封信（回收站里的也算）：删除前告诉用户 */
export async function externalMessageCountMany(db: Db, ids: readonly number[]): Promise<number> {
  const row = await db
    .select({ n: count() })
    .from(messages)
    .where(
      sql`${messages.addressId} IN (SELECT address_id FROM external_accounts WHERE ${idIn(externalAccounts.id, ids)})`,
    )
    .get();
  return row?.n ?? 0;
}

/** 删掉前先记下这批号手里的订阅和令牌（号一删就没了）：微软那边的订阅要用它们去删 */
export function externalSubscriptionsOf(db: Db, ids: readonly number[]) {
  return db
    .select({
      provider: externalAccounts.provider,
      clientId: externalAccounts.clientId,
      tokenCipher: externalAccounts.tokenCipher,
      subscriptionId: externalAccounts.subscriptionId,
    })
    .from(externalAccounts)
    .where(and(idIn(externalAccounts.id, ids), isNotNull(externalAccounts.subscriptionId)));
}

/** 批量删除：删 addresses 里那些行，账号表和邮件靠级联一起删（原信的清理走 raw_orphans）。不记进"已用过"名单。返回删了几个号 */
export async function deleteExternalAddresses(db: Db, ids: readonly number[]): Promise<number> {
  const rows = await db
    .delete(addresses)
    .where(and(eq(addresses.kind, "external"), addressesOf(ids)))
    .returning({ id: addresses.id });
  return rows.length;
}
