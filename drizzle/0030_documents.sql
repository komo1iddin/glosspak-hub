CREATE TABLE `documents_headers` (
	`key` text(36) PRIMARY KEY NOT NULL,
	`kind` text(24) NOT NULL,
	`entity` text(64) NOT NULL,
	`number` text(32) DEFAULT '' NOT NULL,
	`date` text NOT NULL,
	`month` text NOT NULL,
	`org_key` text(36) DEFAULT '' NOT NULL,
	`partner_key` text(36) DEFAULT '' NOT NULL,
	`employee_key` text(36) DEFAULT '' NOT NULL,
	`amount` real DEFAULT 0 NOT NULL,
	`currency_key` text(36) DEFAULT '' NOT NULL,
	`posted` integer NOT NULL,
	`deleted` integer NOT NULL,
	`version` text(32) NOT NULL,
	`synced_at` text DEFAULT (CURRENT_TIMESTAMP) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `ix_documents_headers_kind_month` ON `documents_headers` (`kind`,`month`);--> statement-breakpoint
CREATE INDEX `ix_documents_headers_partner` ON `documents_headers` (`partner_key`,`date`);--> statement-breakpoint
CREATE TABLE `documents_lines` (
	`doc_key` text(36) NOT NULL,
	`line_no` integer NOT NULL,
	`product_key` text(36) DEFAULT '' NOT NULL,
	`qty` real DEFAULT 0 NOT NULL,
	`amount` real DEFAULT 0 NOT NULL,
	PRIMARY KEY(`doc_key`, `line_no`)
);
--> statement-breakpoint
CREATE INDEX `ix_documents_lines_product` ON `documents_lines` (`product_key`);