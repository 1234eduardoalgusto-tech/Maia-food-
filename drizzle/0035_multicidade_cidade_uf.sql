-- Multicidade (decisao do Eduardo, 2026-12-14): cada loja informa a
-- cidade e a UF onde fica. O cliente escolhe a cidade dele no marketplace
-- e ve SO as lojas daquela cidade (Rolandia nao mistura com Sao Paulo);
-- o link direto de cada loja continua abrindo so ela. O dono com varias
-- lojas acha e troca entre todas as dele em Minhas lojas no painel.
-- Lojas existentes nascem sem cidade: o dono preenche em Configuracoes.
ALTER TABLE `stores` ADD COLUMN `city` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `stores` ADD COLUMN `state` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `stores` ADD COLUMN `multi_city_enabled` integer DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE `orders` ADD COLUMN `delivery_city` text DEFAULT '' NOT NULL;
--> statement-breakpoint
CREATE TABLE `store_cities` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`store_id` integer NOT NULL,
	`name` text NOT NULL,
	`state` text DEFAULT '' NOT NULL,
	`delivery_fee_cents` integer,
	`min_order_cents` integer,
	`delivery_time_min` integer,
	`active` integer DEFAULT true NOT NULL,
	`deleted` integer DEFAULT false NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL
);
