CREATE TABLE `finance_credit_limits` (
	`customer_key` text(36) PRIMARY KEY NOT NULL,
	`limit_amount` real NOT NULL,
	`set_by` text(64) NOT NULL,
	`set_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `finance_customer_flags` (
	`customer_key` text(36) PRIMARY KEY NOT NULL,
	`flag` text(16) NOT NULL,
	`until` text,
	`note` text(255) DEFAULT '' NOT NULL,
	`set_by` text(64) NOT NULL,
	`set_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `finance_promises` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`customer_key` text(36) NOT NULL,
	`promised_on` text NOT NULL,
	`amount` real,
	`note` text(255) DEFAULT '' NOT NULL,
	`created_by` text(64) NOT NULL,
	`created_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	`cancelled_at` text
);
--> statement-breakpoint
CREATE INDEX `ix_finance_promises_customer` ON `finance_promises` (`customer_key`,`promised_on`);