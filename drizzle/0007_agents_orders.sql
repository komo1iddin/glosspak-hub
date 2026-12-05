CREATE TABLE `agent_runs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`agent` text(64) NOT NULL,
	`trigger` text(16) NOT NULL,
	`requested_by` text(64) DEFAULT '' NOT NULL,
	`started_at` text NOT NULL,
	`finished_at` text,
	`status` text(16) NOT NULL,
	`reason` text(64) DEFAULT '' NOT NULL,
	`input` text,
	`findings` text,
	`ref_kind` text(32),
	`ref_id` integer,
	`brief` text,
	`brief_status` text(64) DEFAULT '' NOT NULL,
	`model` text(64) DEFAULT '' NOT NULL,
	`prompt_hash` text(16) DEFAULT '' NOT NULL,
	`cost_usd` real DEFAULT 0 NOT NULL,
	`error` text DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ix_agent_runs_agent` ON `agent_runs` (`agent`,`started_at`);--> statement-breakpoint
CREATE TABLE `reorder_order_lines` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`order_id` integer NOT NULL,
	`product_key` text(36) NOT NULL,
	`code` text(64) NOT NULL,
	`name` text(255) NOT NULL,
	`status` text(32) NOT NULL,
	`calc_qty` real NOT NULL,
	`final_qty` real NOT NULL,
	`unit_cost` real,
	`stockout_date` text,
	`order_deadline` text,
	`edited_by` text(64),
	`edit_reason` text DEFAULT '' NOT NULL,
	FOREIGN KEY (`order_id`) REFERENCES `reorder_orders`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ix_reorder_order_lines_order_id` ON `reorder_order_lines` (`order_id`);--> statement-breakpoint
CREATE TABLE `reorder_orders` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`created_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	`run_id` integer NOT NULL,
	`as_of` text NOT NULL,
	`agent_run_id` integer,
	`status` text(16) DEFAULT 'draft' NOT NULL,
	`reviewed_by` text(64),
	`reviewed_at` text,
	`approved_by` text(64),
	`approved_at` text,
	`comment` text DEFAULT '' NOT NULL,
	`excel_path` text(512) DEFAULT '' NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ix_reorder_orders_status` ON `reorder_orders` (`status`);