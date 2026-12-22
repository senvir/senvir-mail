import { and, asc, eq, ne, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";

import { createAddress, listAddresses, listZones } from "../cloudflare";
import type { Db } from "../db";
import { domains, forwardTargets } from "../db/schema";
import { EXTERNAL_DOMAIN } from "../external/accounts";
import { type AppEnv, activeKey, cloudflareFailed, idParam, jsonBody, requireAuth } from "./common";

const targetColumns = {
  id: forwardTargets.id,
  email: forwardTargets.email,
  verifiedAt: forwardTargets.verifiedAt,
  /** 有几个长期邮箱正转发到它。手写表名的原因见 mailboxes.ts 里的 unreadCount */
  mailboxes: sql<number>`(SELECT count(*) FROM addresses a WHERE a.forward_target_id = forward_targets.id)`,
};

type TargetRow = { id: number; email: string; verifiedAt: Date | null; mailboxes: number };

const view = (row: TargetRow) => ({
  id: row.id,
  email: row.email,
  verified: row.verifiedAt !== null,
  mailboxes: row.mailboxes,
});

/**
 * 转发目标在 Cloudflare 那边是按账号登记的。这里找出"我们的域名所在的账号"；
 * 对不上（比如域名是手动添加的、这把密钥看不到它）就用这把密钥看得到的全部账号，通常也就一个。
 */
async function mailAccounts(token: string, db: Db): Promise<string[]> {
  const [zones, local] = await Promise.all([
    listZones(token),
    db.select({ name: domains.name }).from(domains).where(ne(domains.name, EXTERNAL_DOMAIN)),
  ]);
  const ours = zones.filter((zone) => local.some(({ name }) => name === zone.name || name.endsWith(`.${zone.name}`)));
  return [...new Set((ours.length > 0 ? ours : zones).map((zone) => zone.account.id))];
}

/**
 * 确保这个邮箱在 Cloudflare 那边登记成了转发目标，返回它通过验证的时间（还没验证是 null）。
 * 没登记过就登记一下，Cloudflare 会给它发一封验证邮件；登记过的不重复登记。
 */
async function ensureDestination(token: string, db: Db, email: string): Promise<Date | null | "no_account"> {
  const accounts = await mailAccounts(token, db);
  if (accounts.length === 0) return "no_account";
  const verified = await Promise.all(
    accounts.map(async (account) => {
      const existing = (await listAddresses(token, account)).find((item) => item.email.toLowerCase() === email);
      return (existing ?? (await createAddress(token, account, email))).verified;
    }),
  );
  const times = verified.map((value) => (value ? new Date(value).getTime() : Number.NaN));
  return times.every(Number.isFinite) ? new Date(Math.max(...times)) : null;
}

/** 长期邮箱可以转发到的外部邮箱。平台规定只能转给通过验证的地址，所以要先在这里加、去邮箱里点验证链接 */
export const forwardTargetRoutes = new Hono<AppEnv>()
  .use(requireAuth)

  .get("/", async (c) => {
    const rows = await c.var.db.select(targetColumns).from(forwardTargets).orderBy(asc(forwardTargets.email));
    return c.json({ targets: rows.map(view) });
  })

  /** 加一个转发目标。要用到 Cloudflare 密钥：没有解开着的密钥时回 key_required，页面会先要密码或让粘贴一把 */
  .post("/", jsonBody(z.object({ email: z.email().max(254).toLowerCase() })), async (c) => {
    const db = c.var.db;
    const { email } = c.req.valid("json");
    // 转给自己这里收信的域名会绕圈：信转出去又被送回来
    const own = await db
      .select({ id: domains.id })
      .from(domains)
      .where(and(ne(domains.name, EXTERNAL_DOMAIN), eq(domains.name, email.slice(email.lastIndexOf("@") + 1))))
      .get();
    if (own) return c.json({ error: "own_domain" as const }, 400);
    if (await db.select({ id: forwardTargets.id }).from(forwardTargets).where(eq(forwardTargets.email, email)).get()) {
      return c.json({ error: "target_exists" as const }, 409);
    }
    const key = await activeKey(c);
    if (!key) return c.json({ error: "key_required" as const }, 409);
    let verifiedAt: Date | null | "no_account";
    try {
      verifiedAt = await ensureDestination(key.token, db, email);
    } catch (cause) {
      return cloudflareFailed(c, cause, key);
    }
    if (verifiedAt === "no_account") return c.json({ error: "no_account" as const }, 409);
    const row = await db
      .insert(forwardTargets)
      .values({ email, verifiedAt })
      .onConflictDoUpdate({ target: forwardTargets.email, set: { verifiedAt } })
      .returning({ id: forwardTargets.id, email: forwardTargets.email, verifiedAt: forwardTargets.verifiedAt })
      .get();
    return c.json({ target: view({ ...row, mailboxes: 0 }) }, 201);
  })

  /** 去 Cloudflare 问一下这个目标验证了没有（用户点完验证邮件里的链接后来这里刷新） */
  .post("/:id/check", async (c) => {
    const db = c.var.db;
    const id = idParam(c.req.param("id"));
    const target =
      id === null ? undefined : await db.select().from(forwardTargets).where(eq(forwardTargets.id, id)).get();
    if (!target) return c.json({ error: "not_found" as const }, 404);
    const key = await activeKey(c);
    if (!key) return c.json({ error: "key_required" as const }, 409);
    let verifiedAt: Date | null | "no_account";
    try {
      verifiedAt = await ensureDestination(key.token, db, target.email);
    } catch (cause) {
      return cloudflareFailed(c, cause, key);
    }
    if (verifiedAt === "no_account") return c.json({ error: "no_account" as const }, 409);
    await db.update(forwardTargets).set({ verifiedAt }).where(eq(forwardTargets.id, target.id));
    return c.json({ verified: verifiedAt !== null });
  })

  /**
   * 移除转发目标。正转发到它的邮箱自动变回"不转发"（数据库的外键做的），来信照常留在站内。
   * 只从这个程序里移除，不去动 Cloudflare 那边的登记：那边可能还有别的规则在用它。
   */
  .delete("/:id", async (c) => {
    const id = idParam(c.req.param("id"));
    if (id === null) return c.json({ error: "not_found" as const }, 404);
    const row = await c.var.db
      .delete(forwardTargets)
      .where(eq(forwardTargets.id, id))
      .returning({ id: forwardTargets.id })
      .get();
    if (!row) return c.json({ error: "not_found" as const }, 404);
    return c.json({ ok: true });
  });
