CREATE TABLE `portal_order_lines` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`order_id` integer NOT NULL,
	`product_key` text(36) NOT NULL,
	`code` text(64) DEFAULT '' NOT NULL,
	`name` text(255) DEFAULT '' NOT NULL,
	`qty` real NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `portal_orders`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ix_portal_order_lines_order_id` ON `portal_order_lines` (`order_id`);--> statement-breakpoint
CREATE TABLE `portal_orders` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`customer_key` text(36) NOT NULL,
	`customer_name` text(255) DEFAULT '' NOT NULL,
	`status` text(16) DEFAULT 'new' NOT NULL,
	`note` text(500) DEFAULT '' NOT NULL,
	`reason` text(500) DEFAULT '' NOT NULL,
	`created_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	`updated_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	`updated_by` integer,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ix_portal_orders_user_id` ON `portal_orders` (`user_id`);--> statement-breakpoint
CREATE INDEX `ix_portal_orders_status` ON `portal_orders` (`status`);