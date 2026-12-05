CREATE TABLE `assistant_telegram` (
	`user_id` integer PRIMARY KEY NOT NULL,
	`tg_user_id` integer,
	`link_code` text(64),
	`code_expires_at` text,
	`chat_id` integer,
	`linked_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`chat_id`) REFERENCES `assistant_chats`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ix_assistant_telegram_tg_user_id` ON `assistant_telegram` (`tg_user_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `ix_assistant_telegram_link_code` ON `assistant_telegram` (`link_code`);