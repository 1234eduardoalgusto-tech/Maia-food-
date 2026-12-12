-- Indique e ganhe automático (regra do Eduardo em 2026-12-12):
-- cada loja tem um código estável de indicação (nasce igual ao slug
-- inicial) e a loja indicada fica vinculada a quem indicou.
-- Comissão de R$ 20/mês vitalícia, só nos meses em que a indicada
-- produzir a mensalidade de R$ 100 (calculada das vendas do mês).
-- Lojas existentes ganham o código a partir do slug atual e ficam
-- sem indicador (referred_by_store_id NULL), como estavam.
ALTER TABLE `stores` ADD COLUMN `referral_code` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `stores` ADD COLUMN `referred_by_store_id` integer;
--> statement-breakpoint
UPDATE `stores` SET `referral_code` = `slug` WHERE `referral_code` = '';
--> statement-breakpoint
CREATE UNIQUE INDEX `stores_referral_code_unique` ON `stores` (`referral_code`);
