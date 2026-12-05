ALTER TABLE `users` ADD `totp_secret` text(200);--> statement-breakpoint
ALTER TABLE `users` ADD `totp_last_step` integer;