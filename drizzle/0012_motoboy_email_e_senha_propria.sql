ALTER TABLE `couriers` ADD COLUMN `email` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `couriers` ADD COLUMN `password_hash` text DEFAULT '' NOT NULL;
