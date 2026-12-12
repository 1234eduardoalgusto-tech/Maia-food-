ALTER TABLE `items` ADD COLUMN `stock_controlled` integer DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `price_from_cents` integer;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `pdv_id` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `strike_price_cents` integer;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `cost_cents` integer;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `active_days` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `tag_promo` integer DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `tag_best_seller` integer DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `tag_new` integer DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `show_delivery` integer DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `show_table` integer DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `no_loyalty` integer DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `is_alcoholic` integer DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `price_by_kg` integer DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `free_shipping` integer DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `requires_schedule` integer DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `custom_tag1` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `custom_tag2` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `custom_tag3` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `note_label` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `specific_hours` integer DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `specific_start` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `specific_end` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `image_key2` text;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `image_key3` text;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `image_key4` text;
--> statement-breakpoint
ALTER TABLE `tables_store` ADD COLUMN `customer_name` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `tables_store` ADD COLUMN `opened_at` integer;
