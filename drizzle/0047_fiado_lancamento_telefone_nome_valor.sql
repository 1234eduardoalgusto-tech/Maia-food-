-- Fiado lancado na mao (Relatorios > Fiado / A Receber, Eduardo 2026-12-16):
-- o lojista coloca telefone, nome e valor de quem ficou devendo; o lancamento
-- vira conta a receber categoria Fiado, listada na tela e baixada quando paga.
ALTER TABLE `bills` ADD `customer_name` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `bills` ADD `customer_phone` text DEFAULT '' NOT NULL;
