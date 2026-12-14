ALTER TABLE `orders` ADD `cashback_credited_cents` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `orders` ADD `cashback_used_cents` integer DEFAULT 0 NOT NULL;
