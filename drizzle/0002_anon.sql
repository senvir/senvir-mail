CREATE TABLE `anon_rate` (
	`ip` text PRIMARY KEY NOT NULL,
	`count` integer DEFAULT 0 NOT NULL,
	`window_start` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `addresses` ADD `owner_admin` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `addresses` ADD `owner_key_hash` text;--> statement-breakpoint
CREATE INDEX `addresses_owner_key_idx` ON `addresses` (`owner_key_hash`);