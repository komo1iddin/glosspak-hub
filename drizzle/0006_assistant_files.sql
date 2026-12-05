CREATE TABLE `assistant_files` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer,
	`message_id` integer,
	`name` text(255) NOT NULL,
	`type` text(128) DEFAULT '' NOT NULL,
	`size` integer DEFAULT 0 NOT NULL,
	`kind` text(16) NOT NULL,
	`path` text(512) NOT NULL,
	`text` text,
	`file_id` text(128),
	`created_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ix_assistant_files_message_id` ON `assistant_files` (`message_id`);--> statement-breakpoint
CREATE INDEX `ix_assistant_files_user_id` ON `assistant_files` (`user_id`);