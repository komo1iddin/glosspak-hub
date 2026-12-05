CREATE TABLE `hub_audit` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer,
	`at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	`action` text(48) NOT NULL,
	`detail` text(500) DEFAULT '' NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ix_hub_audit_user_id` ON `hub_audit` (`user_id`);--> statement-breakpoint
CREATE INDEX `ix_hub_audit_at` ON `hub_audit` (`at`);