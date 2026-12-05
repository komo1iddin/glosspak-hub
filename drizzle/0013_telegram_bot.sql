CREATE TABLE `assistant_telegram_bot` (
	`id` integer PRIMARY KEY NOT NULL,
	`username` text(64),
	`started_at` text,
	`heartbeat_at` text,
	`last_message_at` text
);
