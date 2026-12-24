import { eq } from "drizzle-orm";

import { INBOX_CATEGORY_ID } from "../../src/shared/rules";
import { getDb } from "../../src/worker/db";
import { apiKeys, forwardTargets, messages } from "../../src/worker/db/schema";
import { patchExternalAccount, saveExternalAccount, updateExternalAddress } from "../../src/worker/external/accounts";
import { OUTLOOK_CLIENT_ID } from "../../src/worker/external/outlook/adapter";
import { resolveRecipient } from "../../src/worker/mail/recipient";
import { hub } from "../../src/worker/realtime";
import { buildMime } from "./mime";
import {
  API_KEYS,
  CATEGORIES,
  DOMAINS,
  EXTERNAL,
  FORWARD_TARGETS,
  INBOX,
  MAILBOXES,
  SAVED_SEARCHES,
  SENDERS,
  sampleMails,
} from "./samples";

type Call = <T>(method: string, path: string, json?: unknown) => Promise<T>;

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

/** 第一次开机时放进去的样例：分类、邮箱、常用搜索、信、设置页里的内容（数据在 samples.ts）。能调后台接口的都调后台自己的接口 */
export async function seed(
  env: Env,
  call: Call,
  {
    origin,
    password,
    onProgress,
  }: { origin: string; password: string; onProgress: (done: number, total: number) => void },
) {
  const db = getDb(env);
  const now = Date.now();
  const need = <T>(value: T | null | undefined, what: string): T => {
    if (value === undefined || value === null) throw new Error(`sample data: ${what} is missing`);
    return value;
  };

  const domainIds = new Map<string, number>();
  for (const { name, unclaimed } of DOMAINS) {
    const { domain } = await call<{ domain: { id: number } }>("POST", "/api/domains", { name });
    domainIds.set(name, domain.id);
    if (unclaimed) await call("PATCH", `/api/domains/${domain.id}`, { unknownPolicy: "unclaimed" });
  }

  const categoryIds = new Map<string, number>([[INBOX, INBOX_CATEGORY_ID]]);
  for (const { name, retentionDays } of CATEGORIES) {
    const { category } = await call<{ category: { id: number } }>("POST", "/api/categories", { name, retentionDays });
    categoryIds.set(name, category.id);
  }

  // 转发目标要连 Cloudflare 才加得进去，所以直接写表
  const targetIds = new Map<string, number>();
  for (const { email, verified } of FORWARD_TARGETS) {
    const row = await db
      .insert(forwardTargets)
      .values({ email, verifiedAt: verified ? new Date(now - 3 * DAY) : null })
      .returning({ id: forwardTargets.id })
      .get();
    targetIds.set(email, need(row?.id, email));
  }

  const mailboxIds = new Map<string, number>();
  for (const { address, category, memo, forward } of MAILBOXES) {
    const [localPart, domain] = address.split("@") as [string, string];
    const { mailbox } = await call<{ mailbox: { id: number } }>("POST", "/api/mailboxes", {
      localPart,
      domainId: need(domainIds.get(domain), domain),
      categoryId: need(categoryIds.get(category), category),
      memo,
    });
    mailboxIds.set(address, mailbox.id);
    if (forward) {
      await call("PATCH", `/api/mailboxes/${mailbox.id}`, { forwardTargetId: need(targetIds.get(forward), forward) });
    }
  }

  for (const { name, terms } of SAVED_SEARCHES) {
    const { place, ...rest } = terms;
    const where = place === undefined ? {} : { place: `category:${need(categoryIds.get(place), place)}` };
    await call("POST", "/api/saved-searches", { name, terms: { ...rest, ...where } });
  }

  // 外部邮箱：令牌是假的，状态和最近来信时间在信放完以后再写
  const externalAccounts = new Map<string, { id: number; addressId: number }>();
  for (const { address, category, memo } of EXTERNAL) {
    const saved = await saveExternalAccount(db, {
      address,
      accountId: null,
      clientId: OUTLOOK_CLIENT_ID,
      tokenCipher: "sample",
      categoryId: need(categoryIds.get(category), category),
      nextCheckAt: new Date(now + 30 * 60_000),
    });
    if ("error" in saved) throw new Error(`sample data: external account ${address}: ${saved.error}`);
    await updateExternalAddress(db, saved.addressId, { memo });
    externalAccounts.set(address, { id: saved.accountId, addressId: saved.addressId });
  }

  const keyIds: number[] = [];
  for (const { name, permission, scope, addresses = [], usedHoursAgo } of API_KEYS) {
    const { item } = await call<{ item: { id: number } }>("POST", "/api/api-keys", {
      name,
      permission,
      scope,
      addressIds: addresses.map((address) => need(mailboxIds.get(address), address)),
      password,
    });
    keyIds.push(item.id);
    if (usedHoursAgo !== undefined) {
      await db
        .update(apiKeys)
        .set({ lastUsedAt: new Date(now - usedHoursAgo * HOUR) })
        .where(eq(apiKeys.id, item.id));
    }
  }

  // 信：和真的来信走同一条路（先看收件地址收不收，没建过的地址收进"未认领"，再解析入库）
  const samples = sampleMails(origin, now);
  const ids: number[] = [];
  for (const [index, mail] of samples.entries()) {
    const [name, from] = SENDERS[mail.from];
    const external = externalAccounts.get(mail.to);
    let addressId = external?.addressId;
    if (addressId === undefined) {
      const decision = await resolveRecipient(db, mail.to);
      if (!decision.accept) throw new Error(`sample data: ${mail.to} does not accept mail`);
      addressId = decision.addressId;
    }
    const raw = buildMime({
      from: [name, from],
      to: mail.to,
      subject: mail.subject,
      date: new Date(mail.at),
      text: mail.text,
      html: mail.html,
      attachments: mail.attachments,
    });
    const { id } = await hub(env).ingest(
      {
        addressId,
        to: mail.to,
        from,
        rawSize: raw.byteLength,
        keepRaw: true,
        receivedAt: new Date(mail.at),
        ...(external ? { externalId: `sample-${index}`, fromJunk: mail.junk } : {}),
      },
      new Blob([raw]).stream(),
    );
    ids.push(need(id, mail.subject));
    onProgress(index + 1, samples.length);
  }

  // 已读、星标、归档、稍后提醒：用批量接口改
  const idsWhere = (test: (mail: (typeof samples)[number]) => unknown) =>
    ids.filter((_, index) => test(need(samples[index], String(index))));
  for (const action of ["read", "star", "archive"] as const) {
    const picked = idsWhere((mail) => mail[action]);
    if (picked.length > 0) await call("POST", "/api/messages/batch", { ids: picked, action });
  }
  for (const [index, mail] of samples.entries()) {
    if (mail.snooze) {
      await call("POST", "/api/messages/batch", {
        ids: [need(ids[index], String(index))],
        action: "snooze",
        snoozedUntil: mail.snooze,
      });
    }
    // 回收站：进回收站的时间要倒推（超过 30 天的那封用来说明不会自动清理），所以直接写
    if (mail.trashed) {
      await db
        .update(messages)
        .set({ deletedAt: new Date(mail.trashed) })
        .where(eq(messages.id, need(ids[index], String(index))));
    }
  }

  // 暂停收信要等信放完，不然这个邮箱收不进样例信
  for (const { address, paused } of MAILBOXES) {
    if (paused) await call("PATCH", `/api/mailboxes/${need(mailboxIds.get(address), address)}`, { paused: true });
  }
  for (const { address, reauth } of EXTERNAL) {
    const lastMailAt = Math.max(...samples.filter((mail) => mail.to === address).map((mail) => mail.at));
    await patchExternalAccount(db, need(externalAccounts.get(address), address).id, {
      lastMailAt: new Date(lastMailAt),
      ...(reauth ? { status: "reauth", statusReason: "invalid_grant", nextCheckAt: null } : {}),
    });
  }
}
