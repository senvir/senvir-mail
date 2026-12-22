import { and, asc, count, eq, ne, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";

import { INBOX_CATEGORY_ID, LOCAL_PART, MEMO_MAX } from "../../shared/rules";
import {
  defaultDomain,
  getAddressConfig,
  insertMailbox,
  prefixProblem,
  retireAddresses,
  retireAddressIds,
} from "../addresses";
import { categoryExists } from "../categories";
import { type Db, idIn } from "../db";
import { addresses, domains, forwardTargets, messages } from "../db/schema";
import { countReauthAccounts, EXTERNAL_DOMAIN } from "../external/accounts";
import { unreadActiveMail } from "../mail/kind";
import { wakeDue } from "../mail/snooze";
import { dbUsage } from "../storage";
import { type AppEnv, addressIds, idParam, jsonBody, requireAuth, sweepAfterDelete } from "./common";

const memo = z.string().trim().max(MEMO_MAX);

/**
 * 一个地址的未读数（放在查 addresses 表的语句里用）。
 * 手写表名和列名：Drizzle 在单表查询里会省掉表名前缀，子查询里的 "id" 就指错表了。
 * 指定用"只含未读邮件"的那个小索引：数未读时只碰未读的那几行，不会把邮箱里的邮件全读一遍
 * （D1 按读了多少行计费）。未读的条件要和索引的定义一模一样，见 unreadActiveMail。
 * 归档的、稍后提醒中的邮件不算未读：这两个条件也写在索引的定义里，所以它们不会被读到。
 */
export const unreadCount = sql<number>`(SELECT count(*) FROM messages m INDEXED BY messages_unread_active_idx WHERE m.address_id = addresses.id AND ${unreadActiveMail("m")})`;

/** 一个地址的邮件数和最近来信时间（不算回收站里的）。同样放在查 addresses 表的语句里用 */
export const mailCount = sql<number>`(SELECT count(*) FROM messages m WHERE m.address_id = addresses.id AND m.deleted_at IS NULL)`;
export const lastMailAt = sql<
  number | null
>`(SELECT max(m.received_at) FROM messages m WHERE m.address_id = addresses.id AND m.deleted_at IS NULL)`;

const mailboxColumns = {
  id: addresses.id,
  address: addresses.address,
  categoryId: addresses.categoryId,
  memo: addresses.memo,
  paused: addresses.paused,
  forwardTargetId: addresses.forwardTargetId,
  forwardKeep: addresses.forwardKeep,
  unread: unreadCount,
};

const isMailbox = (id: number) => and(eq(addresses.id, id), eq(addresses.kind, "mailbox"));

/** 单个改和批量改共用的字段 */
const mailboxPatch = z.object({
  memo: memo.optional(),
  paused: z.boolean().optional(),
  /** 转发到哪个目标（设置里加的、已经通过验证的）；null = 不转发 */
  forwardTargetId: z.number().int().positive().nullable().optional(),
  /** 转发后站内还留不留一份 */
  forwardKeep: z.boolean().optional(),
  /** 移到哪个分类 */
  categoryId: z.number().int().positive().optional(),
});

/** 只留传了的字段；一个都没传、转发目标还没验证、分类不存在，就给出错误码 */
async function checkPatch(db: Db, input: z.infer<typeof mailboxPatch>) {
  const patch = {
    ...(input.memo !== undefined ? { memo: input.memo } : {}),
    ...(input.paused !== undefined ? { paused: input.paused } : {}),
    ...(input.forwardTargetId !== undefined ? { forwardTargetId: input.forwardTargetId } : {}),
    ...(input.forwardKeep !== undefined ? { forwardKeep: input.forwardKeep } : {}),
    ...(input.categoryId !== undefined ? { categoryId: input.categoryId } : {}),
  };
  if (Object.keys(patch).length === 0) return { error: "invalid_input" as const };
  if (input.forwardTargetId != null) {
    // 没验证的目标 Cloudflare 不给转，选了也白选，所以不让选
    const target = await db
      .select({ verifiedAt: forwardTargets.verifiedAt })
      .from(forwardTargets)
      .where(eq(forwardTargets.id, input.forwardTargetId))
      .get();
    if (!target?.verifiedAt) return { error: "target_not_verified" as const };
  }
  if (input.categoryId !== undefined && !(await categoryExists(db, input.categoryId))) {
    return { error: "category_not_found" as const };
  }
  return { patch };
}

export const mailboxRoutes = new Hono<AppEnv>()
  .use(requireAuth)

  /** 所有正式邮箱（不分分类）和各自的未读数。排序（有未读的排前面）由页面来做 */
  .get("/", async (c) => {
    // 到点的提醒先放回收件箱：放回来的是未读邮件，要算进未读数
    await wakeDue(c.var.db);
    const rows = await c.var.db
      .select(mailboxColumns)
      .from(addresses)
      .where(eq(addresses.kind, "mailbox"))
      .orderBy(asc(addresses.address));
    return c.json({ mailboxes: rows });
  })

  /**
   * 邮箱管理里每个邮箱有几封信，回收站里的也算：和删除时会一起删掉的数目一致（同 /:id/stats）。
   * 要把每封信都数一遍，所以不放进上面那个每个页面都在拉的列表里
   */
  .get("/totals", async (c) => {
    const rows = await c.var.db
      .select({
        id: addresses.id,
        messages: sql<number>`(SELECT count(*) FROM messages m WHERE m.address_id = addresses.id)`,
      })
      .from(addresses)
      .where(eq(addresses.kind, "mailbox"));
    return c.json({ totals: rows });
  })

  /** 侧栏和邮箱管理上的数字：未认领里有几个地址收到了信、存储快满了没有、有几个外部邮箱要重新授权 */
  .get("/counts", async (c) => {
    const db = c.var.db;
    const [unclaimed, usage, externalReauth] = await Promise.all([
      // 每个未认领地址只看有没有一封信（索引里找到第一封就停），不用把未认领的信全数一遍：读信、标已读都会刷新这个数
      db
        .select({ n: count() })
        .from(addresses)
        .where(
          and(
            eq(addresses.kind, "unclaimed"),
            sql`EXISTS (SELECT 1 FROM messages m WHERE m.address_id = addresses.id AND m.deleted_at IS NULL)`,
          ),
        ),
      dbUsage(c.env),
      countReauthAccounts(db),
    ]);
    return c.json({
      unclaimed: unclaimed[0]?.n ?? 0,
      /** 状态是"需要重新授权"的外部邮箱有几个：侧栏设置图标上的红点、「外部邮箱」页签旁边的数字 */
      externalReauth,
      /** 数据库用了百分之几、快满了没有：侧栏"设置"旁边的提示和写满时的横幅用 */
      storage: { level: usage.level, percent: usage.percent },
    });
  })

  /**
   * 新建邮箱：前缀可以不填（按设置的地址样式随机生成，撞名会换一个）；域名不填用默认域名。
   * 没指定分类就放收件箱。
   */
  .post(
    "/",
    jsonBody(
      z.object({
        localPart: z.string().trim().toLowerCase().regex(LOCAL_PART).optional(),
        domainId: z.number().int().positive().optional(),
        memo: memo.default(""),
        categoryId: z.number().int().positive().default(INBOX_CATEGORY_ID),
      }),
    ),
    async (c) => {
      const db = c.var.db;
      const input = c.req.valid("json");
      const [category, list, config] = await Promise.all([
        categoryExists(db, input.categoryId),
        db
          .select({ id: domains.id, name: domains.name })
          .from(domains)
          .where(ne(domains.name, EXTERNAL_DOMAIN))
          .orderBy(asc(domains.name)),
        getAddressConfig(db),
      ]);
      if (!category) return c.json({ error: "category_not_found" as const }, 404);
      const domain =
        input.domainId === undefined ? defaultDomain(list, config) : list.find((item) => item.id === input.domainId);
      if (!domain) return c.json({ error: "domain_not_found" as const }, 404);
      if (input.localPart !== undefined) {
        const problem = await prefixProblem(db, input.localPart, domain.name);
        if (problem) return c.json({ error: problem }, 409);
      }
      const row = await insertMailbox(db, config, domain, input.localPart, {
        categoryId: input.categoryId,
        memo: input.memo,
      });
      if (!row) return c.json({ error: "address_taken" as const }, 409);
      return c.json({ mailbox: { ...row, unread: 0 } }, 201);
    },
  )

  /** 删除邮箱前要告诉用户"将删除 N 封邮件"（回收站里的也算，它们会一起消失） */
  .get("/:id/stats", async (c) => {
    const id = idParam(c.req.param("id"));
    if (id === null) return c.json({ error: "not_found" as const }, 404);
    const row = await c.var.db.select({ n: count() }).from(messages).where(eq(messages.addressId, id)).get();
    return c.json({ messages: row?.n ?? 0 });
  })

  /** 邮箱管理里一次改一批：暂停或恢复收信、统一设置转发、移到同一个分类。只动正式邮箱，别的类型的 id 会被跳过 */
  .post("/batch", jsonBody(mailboxPatch.omit({ memo: true }).extend({ ids: addressIds })), async (c) => {
    const db = c.var.db;
    const { ids, ...input } = c.req.valid("json");
    const checked = await checkPatch(db, input);
    if ("error" in checked) return c.json({ error: checked.error }, 400);
    const rows = await db
      .update(addresses)
      .set(checked.patch)
      .where(and(idIn(addresses.id, ids), eq(addresses.kind, "mailbox")))
      .returning({ id: addresses.id });
    return c.json({ updated: rows.length });
  })

  /** 一次删一批正式邮箱，和单个删除一样：邮件一起删，地址记进"已用过"名单 */
  .post("/delete", jsonBody(z.object({ ids: addressIds })), async (c) => {
    const deleted = await retireAddressIds(c.var.db, c.req.valid("json").ids);
    sweepAfterDelete(c, c.var.db);
    return c.json({ deleted });
  })

  .patch("/:id", jsonBody(mailboxPatch), async (c) => {
    const db = c.var.db;
    const id = idParam(c.req.param("id"));
    if (id === null) return c.json({ error: "not_found" as const }, 404);
    const checked = await checkPatch(db, c.req.valid("json"));
    if ("error" in checked) return c.json({ error: checked.error }, 400);
    const row = await db
      .update(addresses)
      .set(checked.patch)
      .where(isMailbox(id))
      .returning({ id: addresses.id })
      .get();
    if (!row) return c.json({ error: "not_found" as const }, 404);
    return c.json({ ok: true });
  })

  /**
   * 删除邮箱：里面的邮件一起彻底删除（数据库的级联删除），地址记进"已用过"名单。
   * 之后发给它的信拒收；管理员自己想要的话可以原样再建一个。
   */
  .delete("/:id", async (c) => {
    const id = idParam(c.req.param("id"));
    if (id === null) return c.json({ error: "not_found" as const }, 404);
    if ((await retireAddresses(c.var.db, isMailbox(id))) === 0) return c.json({ error: "not_found" as const }, 404);
    sweepAfterDelete(c, c.var.db);
    return c.json({ ok: true });
  });
