CREATE TABLE `categories` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`retention_days` integer,
	`position` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `addresses` ADD `category_id` integer REFERENCES categories(id);--> statement-breakpoint
CREATE INDEX `addresses_category_idx` ON `addresses` (`category_id`);--> statement-breakpoint
-- 内置的收件箱分类；原来开着"长期邮箱已读 180 天清理"的，对应成收件箱保留 180 天
INSERT INTO `categories` (`id`, `name`, `retention_days`, `position`, `created_at`)
VALUES (
  1,
  '收件箱',
  CASE WHEN EXISTS (
    SELECT 1 FROM `settings` WHERE `key` = 'cleanup' AND json_extract(`value`, '$.longRead') = 1
  ) THEN 180 ELSE NULL END,
  0,
  CAST(strftime('%s', 'now') AS integer) * 1000
);--> statement-breakpoint
-- 原来的长期邮箱和临时地址都并进收件箱；临时地址不再是单独一类
UPDATE `addresses` SET `kind` = 'mailbox', `category_id` = 1 WHERE `kind` IN ('long', 'anon');--> statement-breakpoint
-- 设置键改名：anon.* 里除了"可用域名"（删掉）都变成 newMailbox.*
UPDATE `settings` SET `key` = 'newMailbox.' || substr(`key`, 6) WHERE `key` IN (
  'anon.defaultDomainId',
  'anon.prefixLength',
  'anon.style',
  'anon.wordFormat'
);--> statement-breakpoint
DELETE FROM `settings` WHERE `key` = 'anon.domainIds';
