import { and, eq, getTableColumns, isNotNull, isNull, not, type SQL, sql } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { z } from "zod";
import { INBOX_CATEGORY_ID, SEARCH_TEXT_MAX } from "../../shared/rules";
import { idIn } from "../db";
import { type AddressKind, messages } from "../db/schema";
import { activeMail, archivedMail, mailInCategory, snoozedMail, unclaimedMail } from "../mail/kind";
import {
  addressKind,
  afterDueCursor,
  BEFORE_CURSOR,
  beforeCursor,
  listPage,
  NEWEST_FIRST_SQL,
  PAGE_SIZE,
  toListItem,
  viaIds,
  viaIndex,
} from "../mail/list";
import {
  getSearchSegment,
  narrowScope,
  PROBE_ROWS,
  scopeIds,
  segmentPage,
  textMatchAll,
  unreadScopeIds,
} from "../mail/search";
import { wakeDue } from "../mail/snooze";
import { attachmentResponse, fullDetailResponse, rawAvailable, rawResponse } from "../raw";
import { bucketOf } from "../storage";
import { type AppEnv, idParam, jsonBody, queryParams, requireAuth, sweepAfterDelete } from "./common";

export const BATCH_ACTIONS = [
  "read",
  "unread",
  "star",
  "unstar",
  "archive",
  "unarchive",
  "snooze",
  "unsnooze",
  "trash",
  "restore",
  "delete",
] as const;

/** 库里的一整封邮件，加上所属地址的类型（列表行和详情共用） */
type MessageRow = typeof messages.$inferSelect & { addressKind: AddressKind };

/** 一封邮件的全部内容（读信时用） */
function toDetail(env: Env, row: MessageRow) {
  return {
    ...toListItem(row),
    textBody: row.textBody,
    htmlBody: row.htmlBody,
    attachments: row.attachments,
    truncated: row.truncated,
    rawSize: row.rawSize,
    /** 原始邮件现在取不取得到（要接了附件存储，而且这封信是接上之后收的）。取得到才能下载附件、看原文 */
    hasRaw: rawAvailable(env, row),
    /** 附件存储现在接没接上。没有原文时，页面靠它说清是"还没开通"还是"这封信收到时没存" */
    storageEnabled: bucketOf(env) !== null,
  };
}

/**
 * 读信接口的回答。
 * 正文在数据库里被截断过、原文又还在的话，回答里的正文会换成完整的（见 fullDetailResponse）。
 */
export async function detailResponse(c: Context<AppEnv>, row: MessageRow) {
  const detail = toDetail(c.env, row);
  const full = await fullDetailResponse(c.env, row, detail);
  // 换上完整正文的那份和下面这份形状一样（只是 truncated 变成了 false），所以接口的类型只按下面这份算
  if (full) return full as never;
  return c.json({ message: detail });
}

/** 网址里的"第几个附件" */
export const attachmentIndex = (raw: string): number | null => (/^\d{1,4}$/.test(raw) ? Number(raw) : null);

/** "查看原始邮件"带 view=1（只要开头一段、当文字看）；下载 .eml 不带 */
export const rawQuery = z.object({ view: z.literal("1").optional() });

const listQuery = z.object({
  /**
   * trash：回收站；starred：所有加星的邮件（不含回收站）；archived：所有归档的邮件，archived:编号 只看某一个邮箱的；
   * snoozed：所有稍后提醒中的邮件，snoozed:编号 只看某一个邮箱的；
   * category:编号：某个分类；数字：某一个地址。分类、单个邮箱的列表里没有归档的邮件，这几个列表（星标除外）里也没有提醒中的邮件
   */
  scope: z
    .string()
    .regex(
      /^(?:trash|starred|archived(?::[1-9]\d{0,15})?|snoozed(?::[1-9]\d{0,15})?|category:[1-9]\d{0,15}|[1-9]\d{0,15})$/,
    )
    .default(`category:${INBOX_CATEGORY_ID}`),
  filter: z.enum(["all", "unread"]).default("all"),
  q: z.string().trim().max(SEARCH_TEXT_MAX).optional(),
  /** 翻页用：上一页最后一封的"时间_编号" */
  before: z.string().regex(BEFORE_CURSOR).optional(),
});

export const messageRoutes = new Hono<AppEnv>()
  .use(requireAuth)

  .get("/", queryParams(listQuery), async (c) => {
    const db = c.var.db;
    const { scope, filter, q, before } = c.req.valid("query");
    // 到点的提醒先放回收件箱再查，这一页才看得到
    await wakeDue(db);
    const where: (SQL | undefined)[] = [];
    const archived = scope.startsWith("archived");
    const snoozed = scope.startsWith("snoozed");
    // 收信列表（某个分类，或某一个邮箱）才有：范围条件单独留着，范围小的时候要用（见 narrowScope）
    let inbox: { inScope: SQL; mailbox?: number } | undefined;

    if (scope === "trash") {
      where.push(isNotNull(messages.deletedAt));
    } else if (scope === "starred") {
      // 星标是状态：除回收站外所有地址都算，包括自定义分类和未认领；归档了的、提醒中的也在，列表里带着标记
      // 星标的值写成字面量：走 viaIndex 强制用星标索引，绑定参数它认不出
      where.push(isNull(messages.deletedAt), sql`${messages.isStarred} = 1`);
    } else if (archived || snoozed) {
      // 未认领的邮件不能归档、不能设提醒，所以这里不用再排除它们
      // 归档了又设了提醒的，只出现在稍后提醒页里
      where.push(isNull(messages.deletedAt), snoozed ? snoozedMail : archivedMail);
      const [, mailbox] = scope.split(":");
      if (mailbox) where.push(eq(messages.addressId, Number(mailbox)));
    } else {
      const mailbox = scope.startsWith("category:") ? undefined : Number(scope);
      const inScope =
        mailbox === undefined
          ? mailInCategory(db, Number(scope.slice("category:".length)))
          : eq(messages.addressId, mailbox);
      where.push(isNull(messages.deletedAt), activeMail, inScope);
      inbox = { inScope, mailbox };
    }
    if (filter === "unread") where.push(eq(messages.isRead, false));
    // shortcut: 稍后提醒页里的搜索不分段（提醒中的邮件不会多），搜索词直接放进条件；提醒攒到上万封时要改成和别的页一样分段
    if (q && snoozed) where.push(textMatchAll(q));
    if (before) where.push(snoozed ? afterDueCursor(before) : beforeCursor(before));

    const cond = and(...where);
    if (snoozed) {
      const order = sql`${messages.snoozedUntil}, ${messages.id}`;
      return c.json(await listPage(db, viaIndex("messages_snoozed_idx", order, cond), true));
    }
    // 归档页、星标页：符合的邮件比全部邮件少得多，强制走各自的部分索引，只读符合的那些
    const index = archived ? "messages_archived_idx" : scope === "starred" ? "messages_starred_idx" : null;
    // 搜索：只往前查一段，没查完的交给"继续往前搜"
    const segment = q ? await getSearchSegment(db) : 0;
    const hit = q ? textMatchAll(q) : undefined;
    // 小分类、邮箱里很少的未读：不让数据库为了凑够一页把整张邮件表读一遍。
    // 邮箱的全部邮件走"按地址"的索引，本来就只读这个邮箱里的，不用管
    let ids: number[] | undefined;
    if (inbox && (filter === "unread" || inbox.mailbox === undefined)) {
      const narrowed = await narrowScope(db, {
        base: and(
          inbox.mailbox === undefined ? undefined : eq(messages.addressId, inbox.mailbox),
          isNull(messages.deletedAt),
          before ? beforeCursor(before) : undefined,
        ),
        hit: and(cond, hit),
        window: q ? Math.min(PROBE_ROWS, segment) : PROBE_ROWS,
        limit: PAGE_SIZE,
        candidates: (filter === "unread" ? unreadScopeIds : scopeIds)(inbox.inScope),
      });
      if (narrowed.page) return c.json(narrowed.page);
      ids = narrowed.ids;
    }
    // 要查的邮件已经圈小了（编号、归档或星标的索引）就只查它们，没有就直接按条件查
    const scoped = (limit?: number) =>
      ids ? viaIds(ids, NEWEST_FIRST_SQL, cond, limit) : index ? viaIndex(index, NEWEST_FIRST_SQL, cond, limit) : cond;
    if (q) return c.json(await segmentPage(db, scoped(segment + 1), hit, PAGE_SIZE, segment));
    return c.json(await listPage(db, scoped()));
  })

  /** 一封邮件的全部内容。只是读，不会顺手标成已读（标已读由页面单独发请求） */
  .get("/:id", async (c) => {
    const id = idParam(c.req.param("id"));
    if (id === null) return c.json({ error: "not_found" as const }, 404);
    const row = await c.var.db
      .select({ ...getTableColumns(messages), addressKind })
      .from(messages)
      .where(eq(messages.id, id))
      .get();
    if (!row) return c.json({ error: "not_found" as const }, 404);
    return detailResponse(c, row);
  })

  /** 原始邮件：查看（开头一段文字）或下载整封 .eml。要接了附件存储才有 */
  .get("/:id/raw", queryParams(rawQuery), async (c) => {
    const id = idParam(c.req.param("id"));
    const row =
      id === null
        ? undefined
        : await c.var.db
            .select({ r2Key: messages.r2Key, subject: messages.subject })
            .from(messages)
            .where(eq(messages.id, id))
            .get();
    const res = row ? await rawResponse(c.env, row, c.req.valid("query").view === "1") : null;
    return res ?? c.json({ error: "not_found" as const }, 404);
  })

  /** 下载一个附件（正文里的内嵌图片也从这里取） */
  .get("/:id/attachments/:index", async (c) => {
    const id = idParam(c.req.param("id"));
    const index = attachmentIndex(c.req.param("index"));
    const row =
      id === null || index === null
        ? undefined
        : await c.var.db
            .select({ r2Key: messages.r2Key, attachments: messages.attachments })
            .from(messages)
            .where(eq(messages.id, id))
            .get();
    const res = row && index !== null ? await attachmentResponse(c.env, row, index) : null;
    return res ?? c.json({ error: "not_found" as const }, 404);
  })

  /** 对一批邮件做同一个操作；单封操作也走这里 */
  .post(
    "/batch",
    jsonBody(
      z
        .object({
          ids: z
            .array(z.number().int().positive())
            .min(1)
            .max(PAGE_SIZE * 4),
          action: z.enum(BATCH_ACTIONS),
          /** 稍后提醒到点的时间（毫秒时间戳）。snooze 必填；改时间也是再发一次 snooze。上限是 JS 日期能表示的最大值 */
          snoozedUntil: z.number().int().positive().max(8.64e15).optional(),
        })
        // 提醒时间必须在将来：过去的时间会被立刻放回去，收信时间也跟着被改成那个过去的时间
        .refine(
          (body) => body.action !== "snooze" || (body.snoozedUntil !== undefined && body.snoozedUntil > Date.now()),
        ),
    ),
    async (c) => {
      const db = c.var.db;
      const { ids, action, snoozedUntil } = c.req.valid("json");
      const snoozeAt = snoozedUntil === undefined ? null : new Date(snoozedUntil);
      const selected = idIn(messages.id, ids);
      switch (action) {
        case "read":
          await db.update(messages).set({ isRead: true }).where(selected);
          break;
        case "unread":
          await db.update(messages).set({ isRead: false }).where(selected);
          break;
        case "star":
          await db.update(messages).set({ isStarred: true }).where(selected);
          break;
        case "unstar":
          await db.update(messages).set({ isStarred: false }).where(selected);
          break;
        case "archive":
          // 未认领的邮件不能归档；已经归档的、在回收站里的不用再写一遍
          await db
            .update(messages)
            .set({ archivedAt: new Date() })
            .where(and(selected, isNull(messages.deletedAt), isNull(messages.archivedAt), not(unclaimedMail(db))));
          break;
        case "unarchive":
          await db
            .update(messages)
            .set({ archivedAt: null })
            .where(and(selected, isNotNull(messages.archivedAt)));
          break;
        case "snooze":
          // 未认领的、回收站里的邮件不能设提醒；已经有提醒的直接改成新时间
          await db
            .update(messages)
            .set({ snoozedUntil: snoozeAt })
            .where(and(selected, isNull(messages.deletedAt), not(unclaimedMail(db))));
          break;
        case "unsnooze":
          await db
            .update(messages)
            .set({ snoozedUntil: null })
            .where(and(selected, isNotNull(messages.snoozedUntil)));
          break;
        case "trash":
          // 删掉的邮件不再提醒：恢复后回到原来的位置，不会自己再冒出来
          await db
            .update(messages)
            .set({ deletedAt: new Date(), snoozedUntil: null })
            .where(and(selected, isNull(messages.deletedAt)));
          break;
        case "restore":
          await db.update(messages).set({ deletedAt: null }).where(selected);
          break;
        case "delete":
          // 彻底删除只对回收站里的邮件生效，防止误删还在收件箱的
          await db.delete(messages).where(and(selected, isNotNull(messages.deletedAt)));
          break;
      }
      if (action === "delete") sweepAfterDelete(c, db);
      return c.json({ ok: true });
    },
  )

  .post("/empty-trash", async (c) => {
    await c.var.db.delete(messages).where(isNotNull(messages.deletedAt));
    sweepAfterDelete(c, c.var.db);
    return c.json({ ok: true });
  });
