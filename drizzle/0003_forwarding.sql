CREATE TABLE `forward_targets` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`email` text NOT NULL,
	`verified_at` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `forward_targets_email_unique` ON `forward_targets` (`email`);--> statement-breakpoint
ALTER TABLE `addresses` ADD `forward_target_id` integer REFERENCES forward_targets(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `addresses` ADD `forward_keep` integer DEFAULT true NOT NULL;