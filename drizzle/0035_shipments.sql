CREATE TABLE `reorder_shipment_lines` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`shipment_id` integer NOT NULL,
	`product_key` text(36) NOT NULL,
	`qty` real NOT NULL,
	`received_qty` real DEFAULT 0 NOT NULL,
	FOREIGN KEY (`shipment_id`) REFERENCES `reorder_shipments`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_key`) REFERENCES `products`(`key`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ix_reorder_shipment_lines_shipment` ON `reorder_shipment_lines` (`shipment_id`);--> statement-breakpoint
CREATE INDEX `ix_reorder_shipment_lines_product` ON `reorder_shipment_lines` (`product_key`);--> statement-breakpoint
CREATE TABLE `reorder_shipment_stages` (
	`shipment_id` integer NOT NULL,
	`stage` text(16) NOT NULL,
	`plan_date` text,
	`fact_date` text,
	PRIMARY KEY(`shipment_id`, `stage`),
	FOREIGN KEY (`shipment_id`) REFERENCES `reorder_shipments`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `reorder_shipments` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`created_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	`created_by` text(64) DEFAULT '' NOT NULL,
	`source` text(16) NOT NULL,
	`order_id` integer,
	`stage` text(16) DEFAULT 'ordered' NOT NULL,
	`ordered_on` text NOT NULL,
	`eta` text,
	`closed_by` text(8),
	`closed_on` text,
	`note` text(255) DEFAULT '' NOT NULL,
	`excel_missing_at` text,
	`updated_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	`updated_by` text(64) DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ix_reorder_shipments_order_id` ON `reorder_shipments` (`order_id`);--> statement-breakpoint
CREATE INDEX `ix_reorder_shipments_stage` ON `reorder_shipments` (`stage`);