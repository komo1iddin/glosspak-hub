CREATE TABLE `sync_lock` (
	`name` text(32) PRIMARY KEY NOT NULL,
	`owner` text(128) NOT NULL,
	`request_id` integer,
	`acquired_at` text NOT NULL,
	`heartbeat_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sync_log` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`started_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	`finished_at` text,
	`source` text(32) NOT NULL,
	`status` text(16) DEFAULT 'running' NOT NULL,
	`stats` text DEFAULT '{}' NOT NULL,
	`error` text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sync_requests` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`requested_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	`requested_by` text(64) DEFAULT '' NOT NULL,
	`trigger` text(16) NOT NULL,
	`status` text(16) DEFAULT 'pending' NOT NULL,
	`started_at` text,
	`finished_at` text,
	`error` text DEFAULT '' NOT NULL,
	`lines` text DEFAULT '[]' NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ix_sync_requests_status` ON `sync_requests` (`status`);--> statement-breakpoint
CREATE TABLE `user_grants` (
	`user_id` integer NOT NULL,
	`permission` text(64) NOT NULL,
	`granted_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	PRIMARY KEY(`user_id`, `permission`),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`username` text(64) NOT NULL,
	`password_hash` text(255) NOT NULL,
	`is_active` integer DEFAULT true NOT NULL,
	`created_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	`last_login_at` text,
	`locale` text(8) DEFAULT 'uz-Cyrl' NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ix_users_username` ON `users` (`username`);--> statement-breakpoint
CREATE TABLE `customers` (
	`key` text(36) PRIMARY KEY NOT NULL,
	`code` text(64) DEFAULT '' NOT NULL,
	`name` text(255) NOT NULL,
	`group_name` text(255) DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ix_customers_name` ON `customers` (`name`);--> statement-breakpoint
CREATE TABLE `departments` (
	`key` text(36) PRIMARY KEY NOT NULL,
	`name` text(255) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `employees` (
	`key` text(36) PRIMARY KEY NOT NULL,
	`name` text(255) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `monthly_consumption` (
	`product_key` text(36) NOT NULL,
	`month` text NOT NULL,
	`org_key` text(36) DEFAULT '' NOT NULL,
	`qty` real DEFAULT 0 NOT NULL,
	`amount` real DEFAULT 0 NOT NULL,
	`cost` real DEFAULT 0 NOT NULL,
	`synced_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	PRIMARY KEY(`product_key`, `month`, `org_key`),
	FOREIGN KEY (`product_key`) REFERENCES `products`(`key`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `organizations` (
	`key` text(36) PRIMARY KEY NOT NULL,
	`name` text(255) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `products` (
	`key` text(36) PRIMARY KEY NOT NULL,
	`code` text(64) NOT NULL,
	`name` text(255) NOT NULL,
	`unit` text(64) DEFAULT '' NOT NULL,
	`category` text(128) DEFAULT '' NOT NULL,
	`synced_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ix_products_category` ON `products` (`category`);--> statement-breakpoint
CREATE INDEX `ix_products_code` ON `products` (`code`);--> statement-breakpoint
CREATE TABLE `stock_snapshots` (
	`product_key` text(36) NOT NULL,
	`as_of` text NOT NULL,
	`org_key` text(36) DEFAULT '' NOT NULL,
	`qty` real DEFAULT 0 NOT NULL,
	`cost` real DEFAULT 0 NOT NULL,
	`synced_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	PRIMARY KEY(`product_key`, `as_of`, `org_key`),
	FOREIGN KEY (`product_key`) REFERENCES `products`(`key`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `synced_months` (
	`kind` text(32) NOT NULL,
	`month` text NOT NULL,
	`rows` integer DEFAULT 0 NOT NULL,
	`synced_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	PRIMARY KEY(`kind`, `month`)
);
--> statement-breakpoint
CREATE TABLE `reorder_products` (
	`product_key` text(36) PRIMARY KEY NOT NULL,
	`pack_size` integer,
	FOREIGN KEY (`product_key`) REFERENCES `products`(`key`) ON UPDATE no action ON DELETE no action
);
