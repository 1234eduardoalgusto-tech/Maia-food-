-- Equipe/permissoes (pedido do Eduardo, 2026-12-14): dono com acesso
-- principal em todas as lojas dele; gerente/funcionario com login proprio
-- so na loja dele e permissoes por funcao. Financeiro e mensalidade
-- nascem desligados para a equipe: so aparecem se o dono liberar.
CREATE TABLE `store_staff` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`store_id` integer NOT NULL,
	`name` text NOT NULL,
	`email` text DEFAULT '' NOT NULL,
	`phone` text DEFAULT '' NOT NULL,
	`role` text DEFAULT 'atendente' NOT NULL,
	`permissions_json` text DEFAULT '[]' NOT NULL,
	`password_hash` text DEFAULT '' NOT NULL,
	`session_token_hash` text DEFAULT '' NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`last_login_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `store_staff_store_email_unique` ON `store_staff` (`store_id`,`email`);
