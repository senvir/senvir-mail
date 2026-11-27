import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/**
 * 全局设置（键值对，值是 JSON 字符串）。第一步只放这一张表，用来打通"部署时自动迁移"；
 * 正式的邮箱 / 邮件表在第三步设计。
 */
export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: integer("updated_at", { mode: "timestamp" })
    .notNull()
    .$defaultFn(() => new Date()),
});
