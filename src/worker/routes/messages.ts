import { and, desc, eq, getTableColumns, inArray, isNotNull, isNull, lt, not, or, type SQL, sql } from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import { type Context, Hono } from "hono";
import { z } from "zod";
import { INBOX_CATEGORY_ID } from "../../shared/rules";
import { type Db, IDS_PER_STATEMENT } from "../db";
import { messages } from "../db/schema";
import { mailInCategory, unclaimedMail } from "../mail/kind";
import { attachmentResponse, fullDetailResponse, rawAvailable, rawResponse } from "../raw";
import { bucketOf } from "../storage";
import { type AppEnv, idParam, jsonBody, queryParams, requireAuth, sweepAfterDelete } from "./common";

/** 列表一页多少封 */
export const PAGE_SIZE = 50;
/** 搜索时正文只看开头这么多字符 */
const SEARCH_BODY_CHARS = 20_000;

export const BATCH_ACTIONS = [
  "read",
  "unread",
  "star",
  "unstar",
  "archive",
  "unarchive",
  "trash",
  "restore",
  "delete",
] as const;

/** 这封信所属地址的类型：正式邮箱还是未认领（列表里点收件地址时决定去哪个页面） */
export const addressKind = sql<
  "mailbox" | "unclaimed"
>`(SELECT a.kind FROM addresses a WHERE a.id = ${messages.addressId})`;

export const listColumns = {
  id: messages.id,
  addressId: messages.addressId,
  addressKind,
  toAddr: messages.toAddr,
  fromAddr: messages.fromAddr,
  fromName: messages.fromName,
  subject: messages.subject,
  preview: messages.preview,
  code: messages.code,
  link: messages.link,
  attachments: messages.attachments,
  isRead: messages.isRead,
  isStarred: messages.isStarred,
  receivedAt: messages.receivedAt,
  deletedAt: messages.deletedAt,
  archivedAt: messages.archivedAt,
};

type ListRow = Awaited<ReturnType<typeof selectList>>[number];

export function selectList(db: Db, where: SQL | undefined, limit: number) {
  return db
    .select(listColumns)
    .from(messages)
    .where(where)
    .orderBy(desc(messages.receivedAt), desc(messages.id))
    .limit(limit);
}

export function toListItem(row: ListRow) {
  const files = row.attachments.filter((a) => !a.inline);
  return {
    id: row.id,
    addressId: row.addressId,
    addressKind: row.addressKind,
    toAddr: row.toAddr,
    fromAddr: row.fromAddr,
    fromName: row.fromName,
    subject: row.subject,
    preview: row.preview,
    code: row.code,
    link: row.link,
    /** 第一个附件的文件名和附件总数，列表里只显示这些 */
    attachment: files[0]?.filename || null,
    attachmentCount: files.length,
    isRead: row.isRead,
    isStarred: row.isStarred,
    receivedAt: row.receivedAt.getTime(),
    inTrash: row.deletedAt !== null,
    archived: row.archivedAt !== null,
  };
}

/** 库里的一整封邮件，加上所属地址的类型（列表行和详情共用） */
type MessageRow = typeof messages.$inferSelect & { addressKind: "mailbox" | "unclaimed" };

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
 * 读信接口的回答（后台和匿名页共用）。
 * 正文在数据库里被截断过、原文又还在的话，回答里的正文会换成完整的（见 fullDetailResponse）。
 */
export async function detailResponse<E extends AppEnv>(c: Context<E>, row: MessageRow) {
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

/** 翻页：只要比"上一页最后一封"更早的。before 是那一封的"时间_编号" */
export function beforeCursor(before: string): SQL | undefined {
  const [time = "0", id = "0"] = before.split("_");
  const at = new Date(Number(time));
  return or(lt(messages.receivedAt, at), and(eq(messages.receivedAt, at), lt(messages.id, Number(id))));
}

/** 取一页邮件（多取一封，用来判断后面还有没有），整理成接口返回的样子 */
export async function listPage(db: Db, where: SQL | undefined) {
  const rows = await selectList(db, where, PAGE_SIZE + 1);
  const page = rows.slice(0, PAGE_SIZE);
  const last = page.at(-1);
  return {
    items: page.map(toListItem),
    nextBefore: rows.length > PAGE_SIZE && last ? `${last.receivedAt.getTime()}_${last.id}` : null,
  };
}

/** 翻页参数的格式："时间_编号" */
export const BEFORE_CURSOR = /^\d{1,16}_\d{1,16}$/;

/** 把搜索词里的英文字母转成小写。SQLite 的 lower() 只管英文字母，这里也只转英文字母，两边才对得上 */
export const searchNeedle = (q: string) => q.replace(/[A-Z]/g, (ch) => ch.toLowerCase());

/** 不分大小写（只对英文字母）的"包含"。不用 LIKE：D1 的 LIKE 匹配串最长 50 字节，中文十几个字就超了 */
export function contains(column: AnySQLiteColumn | SQL, needle: string): SQL {
  return sql`instr(lower(${column}), ${needle}) > 0`;
}

function searchCondition(q: string): SQL | undefined {
  const needle = searchNeedle(q);
  return or(
    contains(messages.subject, needle),
    contains(messages.fromName, needle),
    contains(messages.fromAddr, needle),
    contains(messages.toAddr, needle),
    contains(sql`substr(${messages.textBody}, 1, ${SEARCH_BODY_CHARS})`, needle),
  );
}

const listQuery = z.object({
  /**
   * trash：回收站；starred：所有加星的邮件（不含回收站）；archived：所有归档的邮件，archived:编号 只看某一个邮箱的；
   * category:编号：某个分类；数字：某一个地址。分类和单个邮箱的列表里没有归档的邮件
   */
  scope: z
    .string()
    .regex(/^(?:trash|starred|archived(?::[1-9]\d{0,15})?|category:[1-9]\d{0,15}|[1-9]\d{0,15})$/)
    .default(`category:${INBOX_CATEGORY_ID}`),
  filter: z.enum(["all", "unread", "starred"]).default("all"),
  q: z.string().trim().max(100).optional(),
  /** 翻页用：上一页最后一封的"时间_编号" */
  before: z.string().regex(BEFORE_CURSOR).optional(),
});

/**
 * 已归档列表：强制走归档的部分索引。不指定的话 SQLite 会选"按时间的总索引"，从所有邮件里一封封挑出归档的，
 * 归档得少时一次就扫全表（D1 按扫过的行数计费）。drizzle 的查询构造器写不出 INDEXED BY，
 * 所以先在子查询里按这个索引挑出这一页的编号（数量和 listPage 多取一封一致），外面再按编号取整行。
 */
const viaArchivedIndex = (cond: SQL | undefined) =>
  sql`${messages.id} IN (SELECT id FROM messages INDEXED BY messages_archived_idx WHERE ${cond} ORDER BY ${messages.receivedAt} DESC, ${messages.id} DESC LIMIT ${PAGE_SIZE + 1})`;

export const messageRoutes = new Hono<AppEnv>()
  .use(requireAuth)

  .get("/", queryParams(listQuery), async (c) => {
    const db = c.var.db;
    const { scope, filter, q, before } = c.req.valid("query");
    const where: (SQL | undefined)[] = [];

    if (scope === "trash") {
      where.push(isNotNull(messages.deletedAt));
    } else if (scope === "starred") {
      // 星标是状态：除回收站外所有地址都算，包括自定义分类和未认领；归档了的也在，列表里带着归档标记
      where.push(isNull(messages.deletedAt), eq(messages.isStarred, true));
    } else if (scope.startsWith("archived")) {
      // 未认领的邮件不能归档，所以这里不用再排除它们
      where.push(isNull(messages.deletedAt), isNotNull(messages.archivedAt));
      const [, mailbox] = scope.split(":");
      if (mailbox) where.push(eq(messages.addressId, Number(mailbox)));
    } else {
      where.push(isNull(messages.deletedAt), isNull(messages.archivedAt));
      if (scope.startsWith("category:")) {
        where.push(mailInCategory(db, Number(scope.slice("category:".length))));
      } else {
        where.push(eq(messages.addressId, Number(scope)));
      }
    }
    if (filter === "unread") where.push(eq(messages.isRead, false));
    if (filter === "starred" && scope !== "starred") where.push(eq(messages.isStarred, true));
    if (q) where.push(searchCondition(q));
    if (before) where.push(beforeCursor(before));

    const cond = and(...where);
    return c.json(await listPage(db, scope.startsWith("archived") ? viaArchivedIndex(cond) : cond));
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
      z.object({
        ids: z
          .array(z.number().int().positive())
          .min(1)
          .max(PAGE_SIZE * 4),
        action: z.enum(BATCH_ACTIONS),
      }),
    ),
    async (c) => {
      const db = c.var.db;
      const { ids, action } = c.req.valid("json");
      for (let i = 0; i < ids.length; i += IDS_PER_STATEMENT) {
        const chunk = inArray(messages.id, ids.slice(i, i + IDS_PER_STATEMENT));
        switch (action) {
          case "read":
            await db.update(messages).set({ isRead: true }).where(chunk);
            break;
          case "unread":
            await db.update(messages).set({ isRead: false }).where(chunk);
            break;
          case "star":
            await db.update(messages).set({ isStarred: true }).where(chunk);
            break;
          case "unstar":
            await db.update(messages).set({ isStarred: false }).where(chunk);
            break;
          case "archive":
            // 未认领的邮件不能归档；已经归档的、在回收站里的不用再写一遍
            await db
              .update(messages)
              .set({ archivedAt: new Date() })
              .where(and(chunk, isNull(messages.deletedAt), isNull(messages.archivedAt), not(unclaimedMail(db))));
            break;
          case "unarchive":
            await db
              .update(messages)
              .set({ archivedAt: null })
              .where(and(chunk, isNotNull(messages.archivedAt)));
            break;
          case "trash":
            await db
              .update(messages)
              .set({ deletedAt: new Date() })
              .where(and(chunk, isNull(messages.deletedAt)));
            break;
          case "restore":
            await db.update(messages).set({ deletedAt: null }).where(chunk);
            break;
          case "delete":
            // 彻底删除只对回收站里的邮件生效，防止误删还在收件箱的
            await db.delete(messages).where(and(chunk, isNotNull(messages.deletedAt)));
            break;
        }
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
