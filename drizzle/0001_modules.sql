CREATE TABLE `analytics_daily_sales` (
	`day` text NOT NULL,
	`org_key` text(36) NOT NULL,
	`product_key` text(36) DEFAULT '' NOT NULL,
	`amount` real DEFAULT 0 NOT NULL,
	`cost` real DEFAULT 0 NOT NULL,
	`synced_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	PRIMARY KEY(`day`, `org_key`, `product_key`)
);
--> statement-breakpoint
CREATE TABLE `analytics_sales_plan` (
	`month` text NOT NULL,
	`org_key` text(36) NOT NULL,
	`employee_key` text(36) DEFAULT '' NOT NULL,
	`amount` real DEFAULT 0 NOT NULL,
	`updated_by` text(64) DEFAULT '' NOT NULL,
	`updated_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	PRIMARY KEY(`month`, `org_key`, `employee_key`)
);
--> statement-breakpoint
CREATE TABLE `analytics_sales_window` (
	`period` text(8) NOT NULL,
	`product_key` text(36) NOT NULL,
	`customer_key` text(36) NOT NULL,
	`employee_key` text(36) NOT NULL,
	`department_key` text(36) NOT NULL,
	`org_key` text(36) DEFAULT '' NOT NULL,
	`start` text NOT NULL,
	`end` text NOT NULL,
	`qty` real DEFAULT 0 NOT NULL,
	`amount` real DEFAULT 0 NOT NULL,
	`cost` real DEFAULT 0 NOT NULL,
	PRIMARY KEY(`period`, `product_key`, `customer_key`, `employee_key`, `department_key`, `org_key`)
);
--> statement-breakpoint
CREATE TABLE `sales_facts` (
	`month` text NOT NULL,
	`product_key` text(36) NOT NULL,
	`customer_key` text(36) NOT NULL,
	`employee_key` text(36) NOT NULL,
	`department_key` text(36) NOT NULL,
	`org_key` text(36) DEFAULT '' NOT NULL,
	`qty` real DEFAULT 0 NOT NULL,
	`amount` real DEFAULT 0 NOT NULL,
	`cost` real DEFAULT 0 NOT NULL,
	PRIMARY KEY(`month`, `product_key`, `customer_key`, `employee_key`, `department_key`, `org_key`)
);
--> statement-breakpoint
CREATE INDEX `ix_sales_facts_product_key` ON `sales_facts` (`product_key`);--> statement-breakpoint
CREATE INDEX `ix_sales_facts_customer_key` ON `sales_facts` (`customer_key`);--> statement-breakpoint
CREATE TABLE `stock_monthly` (
	`product_key` text(36) NOT NULL,
	`month` text NOT NULL,
	`org_key` text(36) DEFAULT '' NOT NULL,
	`qty` real DEFAULT 0 NOT NULL,
	PRIMARY KEY(`product_key`, `month`, `org_key`)
);
--> statement-breakpoint
CREATE TABLE `finance_cash` (
	`as_of` text NOT NULL,
	`org_key` text(36) NOT NULL,
	`account_key` text(36) NOT NULL,
	`currency` text(16) NOT NULL,
	`account` text(255) DEFAULT '' NOT NULL,
	`kind` text(8) DEFAULT 'bank' NOT NULL,
	`amount` real DEFAULT 0 NOT NULL,
	`amount_cur` real DEFAULT 0 NOT NULL,
	`synced_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	PRIMARY KEY(`as_of`, `org_key`, `account_key`, `currency`)
);
--> statement-breakpoint
CREATE TABLE `finance_cashflow` (
	`month` text NOT NULL,
	`org_key` text(36) NOT NULL,
	`item_key` text(36) NOT NULL,
	`item` text(255) DEFAULT '' NOT NULL,
	`inflow` real DEFAULT 0 NOT NULL,
	`outflow` real DEFAULT 0 NOT NULL,
	`synced_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	PRIMARY KEY(`month`, `org_key`, `item_key`)
);
--> statement-breakpoint
CREATE TABLE `finance_payables` (
	`supplier_key` text(36) NOT NULL,
	`as_of` text NOT NULL,
	`org_key` text(36) NOT NULL,
	`debt` real DEFAULT 0 NOT NULL,
	`advance` real DEFAULT 0 NOT NULL,
	`age_0` real DEFAULT 0 NOT NULL,
	`age_1` real DEFAULT 0 NOT NULL,
	`age_2` real DEFAULT 0 NOT NULL,
	`age_3` real DEFAULT 0 NOT NULL,
	`synced_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	PRIMARY KEY(`supplier_key`, `as_of`, `org_key`)
);
--> statement-breakpoint
CREATE TABLE `finance_pnl` (
	`month` text NOT NULL,
	`org_key` text(36) NOT NULL,
	`account_key` text(36) NOT NULL,
	`account` text(255) DEFAULT '' NOT NULL,
	`kind` text(16) NOT NULL,
	`amount` real DEFAULT 0 NOT NULL,
	`synced_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	PRIMARY KEY(`month`, `org_key`, `account_key`)
);
--> statement-breakpoint
CREATE TABLE `finance_purchases` (
	`month` text NOT NULL,
	`org_key` text(36) NOT NULL,
	`product_key` text(36) NOT NULL,
	`qty` real DEFAULT 0 NOT NULL,
	`amount` real DEFAULT 0 NOT NULL,
	`synced_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	PRIMARY KEY(`month`, `org_key`, `product_key`)
);
--> statement-breakpoint
CREATE TABLE `finance_receivables` (
	`customer_key` text(36) NOT NULL,
	`as_of` text NOT NULL,
	`org_key` text(36) NOT NULL,
	`debt` real DEFAULT 0 NOT NULL,
	`advance` real DEFAULT 0 NOT NULL,
	`age_0` real DEFAULT 0 NOT NULL,
	`age_1` real DEFAULT 0 NOT NULL,
	`age_2` real DEFAULT 0 NOT NULL,
	`age_3` real DEFAULT 0 NOT NULL,
	`synced_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	PRIMARY KEY(`customer_key`, `as_of`, `org_key`)
);
--> statement-breakpoint
CREATE TABLE `in_transit` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`product_key` text(36) NOT NULL,
	`qty` real NOT NULL,
	`ordered_on` text,
	`eta` text,
	`note` text(255) DEFAULT '' NOT NULL,
	`source` text(16) DEFAULT 'csv' NOT NULL,
	`stage` text(32) DEFAULT '' NOT NULL,
	`import_id` integer,
	FOREIGN KEY (`product_key`) REFERENCES `products`(`key`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`import_id`) REFERENCES `in_transit_imports`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ix_in_transit_product_key` ON `in_transit` (`product_key`);--> statement-breakpoint
CREATE INDEX `ix_in_transit_source` ON `in_transit` (`source`);--> statement-breakpoint
CREATE TABLE `in_transit_imports` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`imported_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	`filename` text(255) DEFAULT '' NOT NULL,
	`username` text(64) DEFAULT '' NOT NULL,
	`rows` integer DEFAULT 0 NOT NULL,
	`products` integer DEFAULT 0 NOT NULL,
	`total_qty` real DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE `reorder_lines` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`run_id` integer NOT NULL,
	`product_key` text(36) NOT NULL,
	`code` text(64) NOT NULL,
	`name` text(255) NOT NULL,
	`monthly` text NOT NULL,
	`max_month` real NOT NULL,
	`target_qty` real NOT NULL,
	`stock` real NOT NULL,
	`in_transit` real NOT NULL,
	`net_need` real NOT NULL,
	`order_qty` real NOT NULL,
	`daily_rate` real NOT NULL,
	`cover_days` real,
	`stockout_date` text,
	`order_deadline` text,
	`status` text(32) NOT NULL,
	`comment` text DEFAULT '[]' NOT NULL,
	FOREIGN KEY (`run_id`) REFERENCES `reorder_runs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`product_key`) REFERENCES `products`(`key`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `ix_reorder_lines_run_id` ON `reorder_lines` (`run_id`);--> statement-breakpoint
CREATE INDEX `ix_reorder_lines_status` ON `reorder_lines` (`status`);--> statement-breakpoint
CREATE TABLE `reorder_runs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`created_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL,
	`as_of` text NOT NULL,
	`months` text NOT NULL,
	`rules` text NOT NULL,
	`report_path` text(512) DEFAULT '' NOT NULL
);
