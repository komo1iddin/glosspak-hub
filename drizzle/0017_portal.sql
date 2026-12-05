CREATE TABLE `portal_scopes` (
	`user_id` integer NOT NULL,
	`category` text(128) NOT NULL,
	`created_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	PRIMARY KEY(`user_id`, `category`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ix_portal_scopes_category` ON `portal_scopes` (`category`);