import { sql } from "drizzle-orm";
import { Hono } from "hono";

import { percentOf } from "../../shared/rules";
import { runCleanup } from "../cleanup";
import type { AddressKind } from "../db/schema";
import { bucketOf, dbUsage, gbToBytes, getFilesLimitGb } from "../storage";
import { type AppEnv, requireAuth } from "./common";

/** "占用最多的邮箱"列几行 */
const TOP_ROWS = 5;

interface UsageRow {
  kind: AddressKind;
  /** 正式邮箱和外部邮箱才有：未认领地址合成一行 */
  id: number | null;
  address: string | null;
  count: number;
  bytes: number;
  rawBytes: number;
}

/**
 * 设置里"存储与清理"用的数：数据库用了多少、附件存储接没接上和用了多少、哪些邮箱占得最多（自动清理的开关在设置接口里）。
 * "每个邮箱占多少"按邮件原文的大小算，只读一条索引（messages_size_idx），不碰邮件正文。
 */
export const storageRoutes = new Hono<AppEnv>()
  .use(requireAuth)

  .get("/", async (c) => {
    const db = c.var.db;
    const [usage, limitGb, rows] = await Promise.all([
      dbUsage(c.env),
      getFilesLimitGb(db),
      db.all<UsageRow>(sql`
        SELECT a.kind AS kind,
               CASE WHEN a.kind IN ('mailbox', 'external') THEN a.id END AS id,
               CASE WHEN a.kind IN ('mailbox', 'external') THEN a.address END AS address,
               sum(m.n) AS count, sum(m.bytes) AS bytes, sum(m.raw_bytes) AS rawBytes
        FROM (
          SELECT address_id, count(*) AS n, sum(raw_size) AS bytes,
                 sum(CASE WHEN r2_key IS NOT NULL THEN raw_size ELSE 0 END) AS raw_bytes
          FROM messages INDEXED BY messages_size_idx
          GROUP BY address_id
        ) m
        JOIN addresses a ON a.id = m.address_id
        GROUP BY a.kind, CASE WHEN a.kind IN ('mailbox', 'external') THEN a.id END
        ORDER BY bytes DESC`),
    ]);
    const rawBytes = rows.reduce((total, row) => total + row.rawBytes, 0);
    const bucket = bucketOf(c.env);
    /** 管理员给这个程序定的额度（字节）。超过只提醒，不会停 */
    const limitBytes = gbToBytes(limitGb);
    return c.json({
      db: usage,
      files: {
        /** 附件存储接上了没有 */
        enabled: bucket !== null,
        /** 存过原文、现在却没接上：多半是哪次部署没带上它，重新部署一次就好 */
        lost: bucket === null && rawBytes > 0,
        used: rawBytes,
        limit: limitBytes,
        percent: percentOf(rawBytes, limitBytes),
      },
      top: rows.slice(0, TOP_ROWS).map(({ kind, id, address, count, bytes }) => ({ kind, id, address, count, bytes })),
      /** 开发和验收用的入口开没开（见下面的 /cleanup） */
      devTools: c.env.DEV_TOOLS === "1",
    });
  })

  /**
   * 立即跑一轮自动清理，不等定时任务。只给开发和验收用：要在 Worker 的变量里设了 DEV_TOOLS=1 才有，正式部署没有。
   */
  .post("/cleanup", async (c) => {
    if (c.env.DEV_TOOLS !== "1") return c.json({ error: "not_found" as const }, 404);
    return c.json({ removed: await runCleanup(c.env) });
  });
