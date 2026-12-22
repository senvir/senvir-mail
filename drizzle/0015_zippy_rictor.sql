ALTER TABLE `external_accounts` ADD `next_check_at` integer;--> statement-breakpoint
ALTER TABLE `external_accounts` ADD `subscription_id` text;--> statement-breakpoint
ALTER TABLE `external_accounts` ADD `subscription_secret` text;--> statement-breakpoint
ALTER TABLE `external_accounts` ADD `subscription_expires_at` integer;--> statement-breakpoint
ALTER TABLE `external_accounts` ADD `push_origin` text;--> statement-breakpoint
ALTER TABLE `external_accounts` ADD `push_reason` text;--> statement-breakpoint
ALTER TABLE `external_accounts` ADD `push_tried_at` integer;--> statement-breakpoint
CREATE INDEX `external_accounts_subscription_idx` ON `external_accounts` (`subscription_id`);--> statement-breakpoint
CREATE INDEX `external_accounts_next_check_idx` ON `external_accounts` (`next_check_at`);