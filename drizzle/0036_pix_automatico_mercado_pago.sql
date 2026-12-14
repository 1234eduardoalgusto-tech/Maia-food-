-- Pix automatico do cliente (decisao do Eduardo, 2026-12-14): SO Pix
-- automatico via Mercado Pago, cada lojista conecta a propria conta
-- sozinho (OAuth, botao Conectar Mercado Pago, sem colar chave e sem o
-- dono da plataforma confirmar); o dinheiro cai direto na conta do
-- lojista. Cartao online NAO entra: continua na maquininha na entrega.
-- Pedido Pix nasce aguardando_pagamento e so libera para o painel
-- depois de pago; se nao pagar no prazo, expira e cancela.
ALTER TABLE `stores` ADD COLUMN `mp_user_id` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `stores` ADD COLUMN `mp_access_token` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `stores` ADD COLUMN `mp_refresh_token` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `stores` ADD COLUMN `mp_token_expires_at` integer;
--> statement-breakpoint
ALTER TABLE `stores` ADD COLUMN `mp_connected_at` integer;
--> statement-breakpoint
ALTER TABLE `stores` ADD COLUMN `mp_pix_enabled` integer DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE `stores` ADD COLUMN `mp_last_event` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `orders` ADD COLUMN `payment_status` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `orders` ADD COLUMN `payment_provider` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `orders` ADD COLUMN `payment_charge_id` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `orders` ADD COLUMN `pix_code` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `orders` ADD COLUMN `pix_qr_code` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `orders` ADD COLUMN `payment_expires_at` integer;
--> statement-breakpoint
ALTER TABLE `orders` ADD COLUMN `paid_at` integer;
