CREATE TABLE `agent_brief_feedback` (
	`run_id` integer NOT NULL,
	`user_id` integer NOT NULL,
	`rating` text(8),
	`reasons` text,
	`comment` text DEFAULT '' NOT NULL,
	`at` text NOT NULL,
	PRIMARY KEY(`run_id`, `user_id`),
	FOREIGN KEY (`run_id`) REFERENCES `agent_runs`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
