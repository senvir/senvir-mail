import { eq } from "drizzle-orm";

import type { Db } from "../db";
import {
  addresses,
  type DomainPurpose,
  domains,
  forwardTargets,
  type UnknownPolicy,
  usedAddresses,
} from "../db/schema";

export type RecipientDecision =
  | {
      accept: true;
      addressId: number;
      address: string;
      /** 访客生成的匿名地址才有：实时推送靠它找到该通知哪台设备 */
      ownerKeyHash: string | null;
      /** 长期邮箱设了转发、而且目标已通过验证时才有：转到哪、站内还留不留 */
      forward: { to: string; keep: boolean } | null;
    }
  /** reason 会出现在发件人收到的退信里，所以用英文、说人话 */
  | { accept: false; reason: string };

export const REJECT_UNKNOWN = "Address does not exist";
export const REJECT_PAUSED = "This mailbox is not accepting mail right now";

const domainColumns = { id: domains.id, purpose: domains.purpose, unknownPolicy: domains.unknownPolicy };

/** 这个域名现在收不收"没建过的地址"。只用于匿名的域名没有"未认领"，一律不收 */
const collectsUnknown = (domain: { purpose: DomainPurpose; unknownPolicy: UnknownPolicy }) =>
  domain.purpose !== "anon" && domain.unknownPolicy === "unclaimed";

/**
 * 一封信收不收：
 * - 建过的地址（长期、匿名）：没暂停就收；
 * - 没建过的地址：用过的匿名地址一律拒收；域名设成了"收进未认领"就先替它建一个未认领地址再收；其余拒收。
 *   已经在"未认领"里的地址也看域名现在的设置：域名改回"拒收"后，它跟着拒收。
 * 拒收时发件人会收到退信。
 */
export async function resolveRecipient(db: Db, to: string): Promise<RecipientDecision> {
  const address = to.trim().toLowerCase();
  const reject: RecipientDecision = { accept: false, reason: REJECT_UNKNOWN };
  const row = await db
    .select({
      id: addresses.id,
      kind: addresses.kind,
      paused: addresses.paused,
      ownerKeyHash: addresses.ownerKeyHash,
      forwardKeep: addresses.forwardKeep,
      forwardTo: forwardTargets.email,
      forwardVerifiedAt: forwardTargets.verifiedAt,
      purpose: domains.purpose,
      unknownPolicy: domains.unknownPolicy,
    })
    .from(addresses)
    .innerJoin(domains, eq(domains.id, addresses.domainId))
    .leftJoin(forwardTargets, eq(forwardTargets.id, addresses.forwardTargetId))
    .where(eq(addresses.address, address))
    .get();
  if (row) {
    if (row.paused) return { accept: false, reason: REJECT_PAUSED };
    if (row.kind === "unclaimed" && !collectsUnknown(row)) return reject;
    const forward =
      row.kind === "long" && row.forwardTo && row.forwardVerifiedAt
        ? { to: row.forwardTo, keep: row.forwardKeep }
        : null;
    return { accept: true, addressId: row.id, address, ownerKeyHash: row.ownerKeyHash, forward };
  }

  const at = address.lastIndexOf("@");
  if (at < 1) return reject;
  const [used, domain] = await db.batch([
    db.select({ address: usedAddresses.address }).from(usedAddresses).where(eq(usedAddresses.address, address)),
    db
      .select(domainColumns)
      .from(domains)
      .where(eq(domains.name, address.slice(at + 1))),
  ]);
  const target = domain[0];
  if (used.length > 0 || !target || !collectsUnknown(target)) return reject;

  // 同一个新地址同时来两封信时，只有一封能建成功，另一封再查一次就拿到了
  const created =
    (await db
      .insert(addresses)
      .values({ address, domainId: target.id, kind: "unclaimed" })
      .onConflictDoNothing()
      .returning({ id: addresses.id })
      .get()) ?? (await db.select({ id: addresses.id }).from(addresses).where(eq(addresses.address, address)).get());
  if (!created) return reject;
  return { accept: true, addressId: created.id, address, ownerKeyHash: null, forward: null };
}
