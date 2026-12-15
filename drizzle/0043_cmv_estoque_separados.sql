-- CMV e Estoque separados (2026-12-15): o Eduardo viu os ingredientes
-- criados na calculadora de CMV (Carne, Cheddar, papel...) aparecendo
-- dentro do Estoque e pediu para nao misturar. origin marca de qual
-- lista cada insumo e: "estoque" (Meus Insumos, quantidade + ficha
-- tecnica) ou "cmv" (calculadora, so preco/custo). Quem ja tinha
-- pacote da compra cadastrado (valor + quantidade) nasceu na
-- calculadora do CMV, entao vai para a lista do CMV e sai do Estoque;
-- ligacao antiga desses ingredientes com ficha tecnica e desfeita.
ALTER TABLE `raw_materials` ADD `origin` text DEFAULT 'estoque' NOT NULL;
--> statement-breakpoint
UPDATE `raw_materials` SET `origin` = 'cmv' WHERE `package_cents` > 0 AND `package_quantity_milli` > 0;
--> statement-breakpoint
DELETE FROM `item_ingredients` WHERE `raw_material_id` IN (SELECT `id` FROM `raw_materials` WHERE `origin` = 'cmv');
