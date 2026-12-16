-- Integracao iFood (app distribuido/PDV, Eduardo 2026-12-16): cada lojista
-- autoriza a propria loja; tokens ficam so no servidor. Pedido do iFood
-- entra ja aceito no painel, sem duplicar em polling/webhook repetido.
ALTER TABLE `stores` ADD `ifood_merchant_name` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `stores` ADD `ifood_access_token` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `stores` ADD `ifood_refresh_token` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `stores` ADD `ifood_token_expires_at` integer;
--> statement-breakpoint
ALTER TABLE `stores` ADD `ifood_connected_at` integer;
--> statement-breakpoint
ALTER TABLE `stores` ADD `ifood_last_event_at` integer;
--> statement-breakpoint
ALTER TABLE `stores` ADD `ifood_last_error` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `stores` ADD `ifood_auth_verifier` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `stores` ADD `ifood_auth_verifier_expires_at` integer;
--> statement-breakpoint
-- Pedido iFood chega ja aceito: aceite automatico e a regra, nao opcao.
UPDATE `stores` SET `ifood_auto_accept` = 1;
--> statement-breakpoint
ALTER TABLE `orders` ADD `external_provider` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `orders` ADD `external_order_id` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `orders` ADD `external_display_id` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `orders` ADD `external_status` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `orders` ADD `external_payload_json` text DEFAULT '' NOT NULL;
--> statement-breakpoint
CREATE UNIQUE INDEX `orders_external_unique` ON `orders` (`store_id`, `external_provider`, `external_order_id`) WHERE `external_order_id` <> '';
--> statement-breakpoint
CREATE TABLE `ifood_events` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `store_id` integer,
  `merchant_id` text DEFAULT '' NOT NULL,
  `event_id` text NOT NULL,
  `external_order_id` text DEFAULT '' NOT NULL,
  `code` text DEFAULT '' NOT NULL,
  `full_code` text DEFAULT '' NOT NULL,
  `source` text DEFAULT 'polling' NOT NULL,
  `payload_json` text DEFAULT '{}' NOT NULL,
  `processed_at` integer,
  `acknowledged_at` integer,
  `attempts` integer DEFAULT 0 NOT NULL,
  `last_error` text DEFAULT '' NOT NULL,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ifood_events_event_id_unique` ON `ifood_events` (`event_id`);
--> statement-breakpoint
CREATE TABLE `ifood_outbox` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `store_id` integer NOT NULL,
  `order_id` integer,
  `external_order_id` text NOT NULL,
  `action` text NOT NULL,
  `payload_json` text DEFAULT '{}' NOT NULL,
  `status` text DEFAULT 'pendente' NOT NULL,
  `attempts` integer DEFAULT 0 NOT NULL,
  `next_attempt_at` integer,
  `last_error` text DEFAULT '' NOT NULL,
  `dedupe_key` text,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ifood_outbox_dedupe_unique` ON `ifood_outbox` (`dedupe_key`);
