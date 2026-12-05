CREATE TABLE `agent_starter_picks` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`agent` text(64) NOT NULL,
	`starter` text(128) NOT NULL,
	`user_id` integer,
	`picked_at` text NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ix_agent_starter_picks_agent` ON `agent_starter_picks` (`agent`,`picked_at`);--> statement-breakpoint
ALTER TABLE `assistant_chats` ADD `agent` text(64);