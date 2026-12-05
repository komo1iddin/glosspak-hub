ALTER TABLE `assistant_telegram` ADD `tg_username` text;--> statement-breakpoint
ALTER TABLE `assistant_telegram` ADD `tg_name` text;--> statement-breakpoint
ALTER TABLE `assistant_telegram` ADD `voice_off` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE TABLE `assistant_telegram_contacts` (
	`tg_user_id` integer PRIMARY KEY NOT NULL,
	`username` text,
	`name` text,
	`reason` text(16) NOT NULL,
	`attempts` integer DEFAULT 1 NOT NULL,
	`first_seen_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	`last_seen_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL
);
