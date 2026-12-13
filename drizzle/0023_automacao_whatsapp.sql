ALTER TABLE `stores` ADD `wa_automation_enabled` integer DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE `stores` ADD `wa_phone_number_id` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `stores` ADD `wa_access_token` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `stores` ADD `wa_out_extra_text` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `stores` ADD `wa_robot_mode` text DEFAULT 'maiafood' NOT NULL;
--> statement-breakpoint
ALTER TABLE `stores` ADD `wa_last_event` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `orders` ADD `wa_accepted_notified_at` integer;
--> statement-breakpoint
ALTER TABLE `orders` ADD `wa_dispatched_notified_at` integer;
