CREATE TABLE IF NOT EXISTS `health_events` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `store_id` integer,
  `kind` text NOT NULL,
  `severity` text DEFAULT 'alerta' NOT NULL,
  `title` text NOT NULL,
  `detail` text DEFAULT '' NOT NULL,
  `ref_type` text DEFAULT '' NOT NULL,
  `ref_id` integer,
  `action_taken` text DEFAULT '' NOT NULL,
  `status` text DEFAULT 'aberto' NOT NULL,
  `created_at` integer NOT NULL,
  `resolved_at` integer
);
