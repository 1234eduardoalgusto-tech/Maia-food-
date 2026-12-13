ALTER TABLE `stores` ADD `accepts_delivery` integer DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE `stores` ADD `accepts_pickup` integer DEFAULT true NOT NULL;
--> statement-breakpoint
ALTER TABLE `stores` ADD `optional_features_json` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `orders` ADD `customer_cpf` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `orders` ADD `pickup_code` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `orders` ADD `surcharge_cents` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `orders` ADD `service_fee_cents` integer DEFAULT 0 NOT NULL;
