DROP INDEX `messages_unread_idx`;--> statement-breakpoint
ALTER TABLE `messages` ADD `snoozed_until` integer;--> statement-breakpoint
ALTER TABLE `messages` ADD `original_received_at` integer;--> statement-breakpoint
CREATE INDEX `messages_unread_active_idx` ON `messages` (`address_id`) WHERE "messages"."is_read" = 0 AND "messages"."deleted_at" IS NULL AND "messages"."archived_at" IS NULL AND "messages"."snoozed_until" IS NULL;--> statement-breakpoint
CREATE INDEX `messages_snoozed_idx` ON `messages` (`snoozed_until`,`id`) WHERE "messages"."snoozed_until" IS NOT NULL;