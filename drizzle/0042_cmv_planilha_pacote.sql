-- CMV planilha do pacote (2026-12-15): o lojista cadastra o nome do
-- insumo, o valor do pacote e quanto o pacote traz (cheddar 120 fatias,
-- carne 1 kg); o sistema divide e acha o custo por unidade, e a
-- quantidade por hamburguer/produto (ex.: 90 g) da o custo final.
-- package_quantity_milli em milesimos da unidade (120 fatias = 120000).
-- 0 = insumo antigo, custo por unidade digitado (cost_cents).
ALTER TABLE `raw_materials` ADD `package_cents` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `raw_materials` ADD `package_quantity_milli` integer DEFAULT 0 NOT NULL;
