ALTER TABLE `categories` ADD `available` integer DEFAULT true NOT NULL;
--> statement-breakpoint
CREATE TABLE `raw_materials` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`store_id` integer NOT NULL,
	`name` text NOT NULL,
	`unit` text DEFAULT 'un' NOT NULL,
	`cost_cents` integer DEFAULT 0 NOT NULL,
	`stock_milli` integer,
	`min_stock_milli` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `item_ingredients` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`store_id` integer NOT NULL,
	`item_id` integer NOT NULL,
	`raw_material_id` integer NOT NULL,
	`quantity_milli` integer DEFAULT 1000 NOT NULL
);
