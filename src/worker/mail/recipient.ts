import { eq } from "drizzle-orm";

import type { Db } from "../db";
import { addresses } from "../db/schema";

export type RecipientDecision =
  | { accept: true; addressId: number; address: string }
  /** reason 会出现在发件人收到的退信里，所以用英文、说人话 */
  | { accept: false; reason: string };

export const REJECT_UNKNOWN = "Address does not exist";
export const REJECT_PAUSED = "This mailbox is not accepting mail right now";

/**
 * 一封信收不收：只收发给"建过的、没暂停"的地址的信，其余拒收（发件人会收到退信）。
 * 域名改成"收进未认领"、用过的匿名地址拒收，这两条在第四步加进来。
 */
export async function resolveRecipient(db: Db, to: string): Promise<RecipientDecision> {
  const address = to.trim().toLowerCase();
  const row = await db
    .select({ id: addresses.id, paused: addresses.paused })
    .from(addresses)
    .where(eq(addresses.address, address))
    .get();
  if (!row) return { accept: false, reason: REJECT_UNKNOWN };
  if (row.paused) return { accept: false, reason: REJECT_PAUSED };
  return { accept: true, addressId: row.id, address };
}
