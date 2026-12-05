ALTER TABLE `users` ADD `employee_key` text(36) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `own_customers` integer DEFAULT false NOT NULL;--> statement-breakpoint
-- v2 stage 2.2: margin, profit and cost became their own permission (sales.margin). Hub users saw them until now, so
-- they keep them; the owner withdraws it where it should not be. Portal-only users never saw the hub.
INSERT OR IGNORE INTO `user_grants` (`user_id`, `permission`)
SELECT u.`id`, 'sales.margin' FROM `users` u
WHERE NOT (
    EXISTS (SELECT 1 FROM `user_grants` g WHERE g.`user_id` = u.`id` AND g.`permission` = 'portal')
    AND NOT EXISTS (
        SELECT 1 FROM `user_grants` g
        WHERE g.`user_id` = u.`id`
          AND NOT (g.`permission` = 'portal' OR (g.`permission` LIKE 'portal.%' AND g.`permission` <> 'portal.admin'))
    )
);
