CREATE TABLE `usage_events` (
	`user_id` integer NOT NULL,
	`day` text(10) NOT NULL,
	`kind` text(16) NOT NULL,
	`target` text(128) NOT NULL,
	`count` integer DEFAULT 1 NOT NULL,
	`last_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `day`, `kind`, `target`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
ALTER TABLE `assistant_telegram` ADD `digest_minute` integer DEFAULT 0 NOT NULL;