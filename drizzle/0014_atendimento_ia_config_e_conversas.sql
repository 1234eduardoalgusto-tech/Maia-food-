ALTER TABLE `stores` ADD COLUMN `ai_support_enabled` integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE `stores` ADD COLUMN `ai_welcome_message` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `stores` ADD COLUMN `ai_handoff_rules` text DEFAULT '' NOT NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ai_chats` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `store_id` integer NOT NULL,
  `device_key` text NOT NULL,
  `customer_name` text DEFAULT '' NOT NULL,
  `customer_phone` text DEFAULT '' NOT NULL,
  `needs_human` integer DEFAULT 0 NOT NULL,
  `handoff_reason` text DEFAULT '' NOT NULL,
  `draft_json` text DEFAULT '' NOT NULL,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `ai_chat_messages` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `chat_id` integer NOT NULL,
  `role` text NOT NULL,
  `text` text NOT NULL,
  `created_at` integer NOT NULL
);
