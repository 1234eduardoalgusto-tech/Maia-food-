ALTER TABLE `invoices` ADD `reference_month` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `invoices` ADD `provider` text DEFAULT 'manual' NOT NULL;
--> statement-breakpoint
ALTER TABLE `invoices` ADD `provider_charge_id` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `invoices` ADD `pix_qr_code` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `invoices` ADD `paid_at` integer;
--> statement-breakpoint
CREATE UNIQUE INDEX `invoices_store_reference_month_unique` ON `invoices` (`store_id`,`reference_month`) WHERE `reference_month` <> '';
