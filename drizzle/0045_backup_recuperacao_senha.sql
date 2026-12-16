-- Esqueci a Senha funcionando e seguro (2026-12-16): pedido de recuperacao
-- com codigo temporario guardado so como hash, uso unico, expiracao curta e
-- limite de tentativas. Sem envio automatico conectado, o dono/suporte
-- confere a identidade pelo contato cadastrado e libera o codigo no Painel
-- do dono. O backup automatico/restauracao/exportacao fica no servidor de
-- producao (volume /data), sem tabela nova.
CREATE TABLE `password_reset_requests` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `public_ref` text NOT NULL,
  `store_ids_json` text DEFAULT '[]' NOT NULL,
  `identifier_hash` text DEFAULT '' NOT NULL,
  `identifier_masked` text DEFAULT '' NOT NULL,
  `channel` text DEFAULT 'suporte' NOT NULL,
  `status` text DEFAULT 'aguardando_suporte' NOT NULL,
  `code_hash` text DEFAULT '' NOT NULL,
  `attempts` integer DEFAULT 0 NOT NULL,
  `expires_at` integer NOT NULL,
  `approved_at` integer,
  `used_at` integer,
  `created_at` integer NOT NULL,
  `updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `password_reset_requests_public_ref_unique` ON `password_reset_requests` (`public_ref`);
