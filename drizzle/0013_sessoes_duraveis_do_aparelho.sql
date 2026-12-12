CREATE TABLE IF NOT EXISTS `device_sessions` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `device_key` text NOT NULL,
  `store_id` integer,
  `store_token_hash` text DEFAULT '' NOT NULL,
  `courier_id` integer,
  `courier_token_hash` text DEFAULT '' NOT NULL,
  `updated_at` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `device_sessions_device_key_unique` ON `device_sessions` (`device_key`);
--> statement-breakpoint
ALTER TABLE `couriers` ADD COLUMN `session_token_hash` text DEFAULT '' NOT NULL;
