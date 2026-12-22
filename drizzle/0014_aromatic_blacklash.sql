ALTER TABLE `external_accounts` ADD `account_id` text;--> statement-breakpoint
CREATE INDEX `external_accounts_account_id_idx` ON `external_accounts` (`account_id`);