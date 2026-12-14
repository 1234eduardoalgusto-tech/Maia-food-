ALTER TABLE `stores` ADD `online_open` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `stores` ADD `ifood_open` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `stores` ADD `scheduled_close_at` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `stores` ADD `scheduled_reopen_at` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `stores` ADD `scheduled_close_scope` text DEFAULT 'tudo' NOT NULL;
