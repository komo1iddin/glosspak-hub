CREATE TABLE `login_failures` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`key` text(200) NOT NULL,
	`at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ix_login_failures_at` ON `login_failures` (`at`);--> statement-breakpoint
ALTER TABLE `assistant_messages` ADD `unverified` text;