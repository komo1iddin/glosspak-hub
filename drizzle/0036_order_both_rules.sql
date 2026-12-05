ALTER TABLE `reorder_order_lines` ADD `alt_qty` real;--> statement-breakpoint
ALTER TABLE `reorder_order_lines` ADD `daily_rate` real;--> statement-breakpoint
ALTER TABLE `reorder_order_lines` ADD `abc` text(1);--> statement-breakpoint
ALTER TABLE `reorder_orders` ADD `rule` text(8) DEFAULT 'old' NOT NULL;--> statement-breakpoint
ALTER TABLE `reorder_orders` ADD `profile` text;