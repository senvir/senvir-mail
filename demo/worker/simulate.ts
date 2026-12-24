import { and, asc, desc, eq, inArray, notInArray } from "drizzle-orm";

import { INBOX_CATEGORY_ID } from "../../src/shared/rules";
import { getDb } from "../../src/worker/db";
import { addresses } from "../../src/worker/db/schema";
import { resolveRecipient } from "../../src/worker/mail/recipient";
import { hub } from "../../src/worker/realtime";
import { buildMime } from "./mime";
import { INBOX, MAILBOXES, SENDERS } from "./samples";

const SERVICES = ["brightloop", "loomstack", "datapier", "lumenbox"] as const;
const SAMPLE_ADDRESSES = MAILBOXES.map(({ address }) => address);
const SAMPLE_INBOX = MAILBOXES.filter(({ category }) => category === INBOX).map(({ address }) => address);

/**
 * "模拟来信"：往收件箱里收一封带随机验证码的信，返回收信的地址；收件箱里没有能收信的邮箱时返回 null。
 * 按钮只在收件箱页面上，所以只挑收件箱分类里的邮箱：先是访客最近新建的，没有就用样例里的收件箱邮箱。
 * 走的是真的收信入库，所以验证码由后台自己识别，列表靠实时推送马上出现
 */
export async function simulateMail(env: Env) {
  const db = getDb(env);
  const receiving = and(
    eq(addresses.kind, "mailbox"),
    eq(addresses.categoryId, INBOX_CATEGORY_ID),
    eq(addresses.paused, false),
  );
  const created = await db
    .select({ address: addresses.address })
    .from(addresses)
    .where(and(receiving, notInArray(addresses.address, SAMPLE_ADDRESSES)))
    .orderBy(desc(addresses.id))
    .limit(1)
    .get();
  const sample = created
    ? undefined
    : await db
        .select({ address: addresses.address })
        .from(addresses)
        .where(and(receiving, inArray(addresses.address, SAMPLE_INBOX)))
        .orderBy(asc(addresses.id))
        .limit(1)
        .get();
  const to = (created ?? sample)?.address;
  if (!to) return null;
  const decision = await resolveRecipient(db, to);
  if (!decision.accept) throw new Error(`simulated mail: ${to} does not accept mail (${decision.reason})`);

  const random = crypto.getRandomValues(new Uint32Array(2));
  const [name, from] = SENDERS[SERVICES[(random[0] ?? 0) % SERVICES.length] ?? SERVICES[0]];
  const code = 100000 + ((random[1] ?? 0) % 900000);
  const now = new Date();
  const raw = buildMime({
    from: [name, from],
    to,
    subject: `Your ${name} verification code`,
    date: now,
    text: `Your ${name} verification code is ${code}.\n\nIt expires in 10 minutes. If you didn't try to sign in, you can safely ignore this email.`,
  });
  await hub(env).ingest(
    { addressId: decision.addressId, to, from, rawSize: raw.byteLength, keepRaw: true, receivedAt: now },
    new Blob([raw]).stream(),
  );
  return { address: to };
}
