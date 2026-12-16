-- Seguranca por loja + mensalidade (2026-12-16): sessao revogavel do dono
-- lojista, guardada so como hash. As sessoes antigas de loja por aparelho/
-- conta eram emitidas sem conferir senha (so o storeId), entao sao encerradas
-- uma unica vez: o lojista entra de novo com a senha e ganha token seguro.
-- Motoboy nao e mexido (a sessao dele ja nascia conferindo a senha).
CREATE TABLE `store_access_sessions` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `token_hash` text NOT NULL,
  `store_ids_json` text DEFAULT '[]' NOT NULL,
  `created_at` integer NOT NULL,
  `expires_at` integer NOT NULL,
  `last_used_at` integer,
  `revoked_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `store_access_sessions_token_hash_unique` ON `store_access_sessions` (`token_hash`);
--> statement-breakpoint
ALTER TABLE `device_sessions` ADD `store_ids_json` text DEFAULT '[]' NOT NULL;
--> statement-breakpoint
ALTER TABLE `viewer_sessions` ADD `store_ids_json` text DEFAULT '[]' NOT NULL;
--> statement-breakpoint
UPDATE `device_sessions` SET `store_id` = NULL, `store_ids_json` = '[]', `store_token_hash` = '' WHERE `store_id` IS NOT NULL;
--> statement-breakpoint
UPDATE `viewer_sessions` SET `store_id` = NULL, `store_ids_json` = '[]' WHERE `store_id` IS NOT NULL;
--> statement-breakpoint
CREATE INDEX `invoices_store_reference_idx` ON `invoices` (`store_id`, `reference_month`);
--> statement-breakpoint
CREATE INDEX `invoices_provider_charge_idx` ON `invoices` (`provider_charge_id`);
