import { getDb } from "./db";
import { resolveRecipient } from "./mail/recipient";
import { hub } from "./realtime";
import { takeTestMail } from "./setup";
import { bucketOf, dbUsage } from "./storage";

/** 数据库写满时的退信原因（发件人看得到，所以用英文、说人话） */
export const REJECT_FULL = "This mailbox is full and cannot accept new mail right now";

/**
 * 收信入口（Cloudflare 邮件路由把每封来信交到这里）。
 * 这里只做轻活：查一下收件地址收不收，收的话把原文的流原样交给 Durable Object 去解析、入库
 * （接了附件存储的话，原文也在那边存一份）。
 * 同步等它做完再返回：中途出错的话这次投递算失败，Cloudflare 回"临时失败"，发件方会自动重试，信不会丢。
 *
 * 邮箱设了转发时：
 * - 站内保留：先入库，再转发。转发没成（比如目标在 Cloudflare 那边被删了）只记一笔日志，信已经在站内了；
 * - 不保留：只转发、不入库。转发没成就改为入库——宁可多留一封，也不能让信凭空消失。
 */
export async function handleEmail(message: ForwardableEmailMessage, env: Env, _ctx: ExecutionContext): Promise<void> {
  const db = getDb(env);
  // 首次引导里的测试邮件：只确认"收信通了"，不进收件箱。它自己先看前缀，平时的来信不会为它多查一次数据库
  if (await takeTestMail(db, message.to, message.from)) return;

  const decision = await resolveRecipient(db, message.to);
  if (!decision.accept) {
    message.setReject(decision.reason);
    return;
  }
  const { forward } = decision;
  if (forward && !forward.keep) {
    try {
      await message.forward(forward.to);
      return;
    } catch (cause) {
      console.error("forward failed, keeping the message instead", cause);
    }
  }
  if ((await dbUsage(env)).level === "full") {
    // 数据库写满了，这封信存不下。设了转发的至少把它转走；别的只能退回，发件人会收到退信，后台有醒目的提醒
    if (forward?.keep) {
      try {
        await message.forward(forward.to);
        return;
      } catch (cause) {
        console.error("storage is full and forwarding failed, rejecting the message", cause);
      }
    }
    message.setReject(REJECT_FULL);
    return;
  }
  await hub(env).ingest(
    {
      addressId: decision.addressId,
      to: decision.address,
      from: message.from,
      rawSize: message.rawSize,
      keepRaw: bucketOf(env) !== null,
      ownerKeyHash: decision.ownerKeyHash,
    },
    message.raw,
  );
  if (forward?.keep) {
    try {
      await message.forward(forward.to);
    } catch (cause) {
      console.error("forward failed, the message is kept in the inbox", cause);
    }
  }
}
