CREATE TABLE `external_accounts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`address_id` integer NOT NULL,
	`provider` text NOT NULL,
	`client_id` text NOT NULL,
	`token_cipher` text NOT NULL,
	`inbox_delta` text,
	`junk_delta` text,
	`status` text DEFAULT 'ok' NOT NULL,
	`status_reason` text,
	`last_mail_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`address_id`) REFERENCES `addresses`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `external_accounts_address_id_unique` ON `external_accounts` (`address_id`);--> statement-breakpoint
ALTER TABLE `messages` ADD `external_id` text;--> statement-breakpoint
ALTER TABLE `messages` ADD `from_junk` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `messages_external_id_idx` ON `messages` (`external_id`) WHERE "messages"."external_id" IS NOT NULL;--> statement-breakpoint
-- 占位域名：外部邮箱的地址都挂在它下面（.invalid 是保留域名，永远收不到真信）。界面上不出现。
INSERT INTO `domains` (`name`, `unknown_policy`, `created_at`)
VALUES ('external.invalid', 'reject', CAST(strftime('%s', 'now') AS integer) * 1000)
ON CONFLICT(`name`) DO NOTHING;
