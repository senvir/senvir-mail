CREATE TABLE `raw_orphans` (
	`key` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE INDEX `messages_size_idx` ON `messages` (`address_id`,`raw_size`,`r2_key`);
--> statement-breakpoint
-- 手写的（Drizzle 的表定义表达不了触发器）：邮件不管怎么被删掉，都把它在附件存储里的原文位置记下来，等着去删文件。
-- 删邮箱时连带删掉的邮件（外键级联）也会触发，所以所有删除邮件的地方都不用各自操心。
CREATE TRIGGER `messages_raw_orphan` AFTER DELETE ON `messages`
WHEN old.`r2_key` IS NOT NULL
BEGIN
	INSERT OR IGNORE INTO `raw_orphans` (`key`) VALUES (old.`r2_key`);
END;