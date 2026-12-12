ALTER TABLE `stores` ADD COLUMN `email` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `stores` ADD COLUMN `tax_id` text DEFAULT '' NOT NULL;
--> statement-breakpoint
UPDATE `stores` SET `monthly_fee_cents` = 0 WHERE `monthly_fee_cents` = 8990;
