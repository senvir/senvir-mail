CREATE TABLE `addresses` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`address` text NOT NULL,
	`domain_id` integer NOT NULL,
	`kind` text NOT NULL,
	`memo` text DEFAULT '' NOT NULL,
	`paused` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`domain_id`) REFERENCES `domains`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `addresses_address_unique` ON `addresses` (`address`);--> statement-breakpoint
CREATE INDEX `addresses_kind_idx` ON `addresses` (`kind`);--> statement-breakpoint
CREATE INDEX `addresses_domain_idx` ON `addresses` (`domain_id`);--> statement-breakpoint
CREATE TABLE `domains` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`purpose` text NOT NULL,
	`unknown_policy` text DEFAULT 'reject' NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `domains_name_unique` ON `domains` (`name`);--> statement-breakpoint
CREATE TABLE `login_throttle` (
	`ip` text PRIMARY KEY NOT NULL,
	`fails` integer DEFAULT 0 NOT NULL,
	`window_start` integer NOT NULL,
	`locked_until` integer
);
--> statement-breakpoint
CREATE TABLE `messages` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`address_id` integer NOT NULL,
	`to_addr` text NOT NULL,
	`from_addr` text NOT NULL,
	`from_name` text DEFAULT '' NOT NULL,
	`subject` text DEFAULT '' NOT NULL,
	`preview` text DEFAULT '' NOT NULL,
	`code` text,
	`text_body` text DEFAULT '' NOT NULL,
	`html_body` text,
	`attachments` text DEFAULT '[]' NOT NULL,
	`raw_size` integer NOT NULL,
	`r2_key` text,
	`truncated` integer DEFAULT false NOT NULL,
	`is_read` integer DEFAULT false NOT NULL,
	`is_starred` integer DEFAULT false NOT NULL,
	`received_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`address_id`) REFERENCES `addresses`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `messages_address_idx` ON `messages` (`address_id`,`deleted_at`,`received_at`);--> statement-breakpoint
CREATE INDEX `messages_time_idx` ON `messages` (`deleted_at`,`received_at`);--> statement-breakpoint
CREATE INDEX `messages_unread_idx` ON `messages` (`address_id`) WHERE "messages"."is_read" = 0 AND "messages"."deleted_at" IS NULL;--> statement-breakpoint
CREATE TABLE `sessions` (
	`token_hash` text PRIMARY KEY NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `used_addresses` (
	`address` text PRIMARY KEY NOT NULL,
	`used_at` integer NOT NULL
);
