import { eq, inArray } from "drizzle-orm";

import type { Db } from "../db";
import { type AddressKind, addresses, messages } from "../db/schema";

/**
 * 条件："属于某一类地址的邮件"（长期邮箱 / 匿名 / 未认领）。
 * 列表页和自动清理都用它，所以放在邮件本身这边，不放路由里——自动清理不该反过来依赖网页的接口。
 */
export const mailOfKind = (db: Db, kind: AddressKind) =>
  inArray(messages.addressId, db.select({ id: addresses.id }).from(addresses).where(eq(addresses.kind, kind)));
