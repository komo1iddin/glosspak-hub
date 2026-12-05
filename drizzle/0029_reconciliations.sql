CREATE TABLE `reconciliations` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`run_at` text NOT NULL,
	`control` text(32) NOT NULL,
	`period` text(32) NOT NULL,
	`hub` real NOT NULL,
	`onec` real NOT NULL,
	`diff` real NOT NULL,
	`ok` integer NOT NULL,
	`reloaded` integer DEFAULT 0 NOT NULL,
	`note` text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE INDEX `reconciliations_run_at` ON `reconciliations` (`run_at`);