-- Bloquear Cliente (Eduardo, 2026-12-20): a tela era so um aviso de
-- "proxima etapa", sem bloqueio de verdade. Tabela por loja/telefone.
CREATE TABLE `blocked_customers` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `store_id` integer NOT NULL,
  `name` text DEFAULT '' NOT NULL,
  `phone` text NOT NULL,
  `reason` text DEFAULT '' NOT NULL,
  `created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `blocked_customers_store_phone_unique` ON `blocked_customers` (`store_id`, `phone`);
