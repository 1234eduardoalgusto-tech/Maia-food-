CREATE TABLE `viewer_sessions` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `viewer_key` text NOT NULL,
  `store_id` integer,
  `courier_id` integer,
  `updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `viewer_sessions_viewer_key_unique` ON `viewer_sessions` (`viewer_key`);
