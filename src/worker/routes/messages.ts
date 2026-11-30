import { and, desc, eq, inArray, isNotNull, isNull, lt, or, type SQL, sql } from "drizzle-orm";
import type { AnySQLiteColumn } from "drizzle-orm/sqlite-core";
import { Hono } from "hono";
import { z } from "zod";

import type { Db } from "../db";
import { addresses, messages } from "../db/schema";
import { type AppEnv, idParam, jsonBody, queryParams, requireAuth } from "./common";

/** 列表一页多少封 */
export const PAGE_SIZE = 50;
/** 搜索时正文只看开头这么多字符 */
const SEARCH_BODY_CHARS = 20_000;
/** D1 一条语句最多 100 个参数，批量操作按这个数分批 */
const IDS_PER_STATEMENT = 90;

export const BATCH_ACTIONS = ["read", "unread", "star", "unstar", "trash", "restore", "delete"] as const;
export type BatchAction = (typeof BATCH_ACTIONS)[number];

const listColumns = {
  id: messages.id,
  addressId: messages.addressId,
  toAddr: messages.toAddr,
  fromAddr: messages.fromAddr,
  fromName: messages.fromName,
  subject: messages.subject,
  preview: messages.preview,
  code: messages.code,
  attachments: messages.attachments,
  isRead: messages.isRead,
  isStarred: messages.isStarred,
  receivedAt: messages.receivedAt,
  deletedAt: messages.deletedAt,
};

type ListRow = Awaited<ReturnType<typeof selectList>>[number];

function selectList(db: Db, where: SQL | undefined, limit: number) {
  return db
    .select(listColumns)
    .from(messages)
    .where(where)
    .orderBy(desc(messages.receivedAt), desc(messages.id))
    .limit(limit);
}

function toListItem(row: ListRow) {
  const files = row.attachments.filter((a) => !a.inline);
  return {
    id: row.id,
    addressId: row.addressId,
    toAddr: row.toAddr,
    fromAddr: row.fromAddr,
    fromName: row.fromName,
    subject: row.subject,
    preview: row.preview,
    code: row.code,
    /** 第一个附件的文件名和附件总数，列表里只显示这些 */
    attachment: files[0]?.filename || null,
    attachmentCount: files.length,
    isRead: row.isRead,
    isStarred: row.isStarred,
    receivedAt: row.receivedAt.getTime(),
    inTrash: row.deletedAt !== null,
  };
}

/** 不分大小写（只对英文字母）的"包含"。不用 LIKE：D1 的 LIKE 匹配串最长 50 字节，中文十几个字就超了 */
function contains(column: AnySQLiteColumn | SQL, needle: string): SQL {
  return sql`instr(lower(${column}), ${needle}) > 0`;
}

function searchCondition(q: string): SQL | undefined {
  // SQLite 的 lower() 只管英文字母，这里也只把英文字母转小写，两边才对得上
  const needle = q.replace(/[A-Z]/g, (ch) => ch.toLowerCase());
  return or(
    contains(messages.subject, needle),
    contains(messages.fromName, needle),
    contains(messages.fromAddr, needle),
    contains(messages.toAddr, needle),
    contains(sql`substr(${messages.textBody}, 1, ${SEARCH_BODY_CHARS})`, needle),
  );
}

const listQuery = z.object({
  /** all：全部长期邮箱；trash：回收站；数字：某一个邮箱 */
  scope: z
    .string()
    .regex(/^(?:all|trash|[1-9]\d{0,15})$/)
    .default("all"),
  filter: z.enum(["all", "unread", "starred"]).default("all"),
  q: z.string().trim().max(100).optional(),
  /** 翻页用：上一页最后一封的"时间_编号" */
  before: z
    .string()
    .regex(/^\d{1,16}_\d{1,16}$/)
    .optional(),
});

export const messageRoutes = new Hono<AppEnv>()
  .use(requireAuth)

  .get("/", queryParams(listQuery), async (c) => {
    const db = c.var.db;
    const { scope, filter, q, before } = c.req.valid("query");
    const where: (SQL | undefined)[] = [];

    if (scope === "trash") {
      where.push(isNotNull(messages.deletedAt));
    } else {
      where.push(isNull(messages.deletedAt));
      if (scope === "all") {
        // "全部邮箱"只汇总长期邮箱，匿名和未认领的邮件不混进来
        where.push(
          inArray(
            messages.addressId,
            db.select({ id: addresses.id }).from(addresses).where(eq(addresses.kind, "long")),
          ),
        );
      } else {
        where.push(eq(messages.addressId, Number(scope)));
      }
    }
    if (filter === "unread") where.push(eq(messages.isRead, false));
    if (filter === "starred") where.push(eq(messages.isStarred, true));
    if (q) where.push(searchCondition(q));
    if (before) {
      const [time = "0", id = "0"] = before.split("_");
      const at = new Date(Number(time));
      where.push(or(lt(messages.receivedAt, at), and(eq(messages.receivedAt, at), lt(messages.id, Number(id)))));
    }

    // 多取一封，用来判断后面还有没有
    const rows = await selectList(db, and(...where), PAGE_SIZE + 1);
    const page = rows.slice(0, PAGE_SIZE);
    const last = page.at(-1);
    return c.json({
      items: page.map(toListItem),
      nextBefore: rows.length > PAGE_SIZE && last ? `${last.receivedAt.getTime()}_${last.id}` : null,
    });
  })

  /** 一封邮件的全部内容。只是读，不会顺手标成已读（标已读由页面单独发请求） */
  .get("/:id", async (c) => {
    const id = idParam(c.req.param("id"));
    if (id === null) return c.json({ error: "not_found" as const }, 404);
    const row = await c.var.db.select().from(messages).where(eq(messages.id, id)).get();
    if (!row) return c.json({ error: "not_found" as const }, 404);
    return c.json({
      message: {
        ...toListItem(row),
        textBody: row.textBody,
        htmlBody: row.htmlBody,
        attachments: row.attachments,
        truncated: row.truncated,
        rawSize: row.rawSize,
        /** 原始邮件有没有存下来（要开附件存储，第六步） */
        hasRaw: row.r2Key !== null,
      },
    });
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
      return c.json({ ok: true });
    },
  )

  .post("/empty-trash", async (c) => {
    await c.var.db.delete(messages).where(isNotNull(messages.deletedAt));
    return c.json({ ok: true });
  });
