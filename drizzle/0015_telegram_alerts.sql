CREATE TABLE `assistant_telegram_alerts` (
	`user_id` integer NOT NULL,
	`event_key` text(200) NOT NULL,
	`seen_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	PRIMARY KEY(`user_id`, `event_key`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `assistant_telegram` ADD `alert_kinds` text;