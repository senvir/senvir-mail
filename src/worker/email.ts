import { getDb } from "./db";
import { resolveRecipient } from "./mail/recipient";
import { hub } from "./realtime";

/**
 * 收信入口（Cloudflare 邮件路由把每封来信交到这里）。
 * 这里只做轻活：查一下收件地址收不收，收的话把原文的流原样交给 Durable Object 去解析、入库。
 * 同步等它做完再返回：中途出错的话这次投递算失败，Cloudflare 回"临时失败"，发件方会自动重试，信不会丢。
 */
export async function handleEmail(message: ForwardableEmailMessage, env: Env, _ctx: ExecutionContext): Promise<void> {
  const decision = await resolveRecipient(getDb(env), message.to);
  if (!decision.accept) {
    message.setReject(decision.reason);
    return;
  }
  await hub(env).ingest(
    {
      addressId: decision.addressId,
      to: decision.address,
      from: message.from,
      rawSize: message.rawSize,
      ownerKeyHash: decision.ownerKeyHash,
    },
    message.raw,
  );
}
