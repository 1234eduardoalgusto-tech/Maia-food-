CREATE TABLE `couriers` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`store_id` integer NOT NULL,
	`name` text NOT NULL,
	`phone` text DEFAULT '' NOT NULL,
	`access_code_hash` text DEFAULT '' NOT NULL,
	`fee_cents` integer DEFAULT 0 NOT NULL,
	`active` integer DEFAULT 1 NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `orders` ADD COLUMN `courier_id` integer;
--> statement-breakpoint
ALTER TABLE `orders` ADD COLUMN `dispatched_at` integer;
--> statement-breakpoint
ALTER TABLE `orders` ADD COLUMN `delivered_at` integer;
--> statement-breakpoint
ALTER TABLE `orders` ADD COLUMN `delivery_problem` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `stores` ADD COLUMN `show_courier_name` integer DEFAULT 1 NOT NULL;
