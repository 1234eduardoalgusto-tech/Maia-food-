-- Modulo CMV + Ficha Tecnica multissegmento integrado ao PDV (2026-12-15):
-- cadastro universal de insumos (categoria, fornecedor, data do preco),
-- receita com rendimento (porcoes) e embalagem por produto, custo de
-- producao gravado na venda, historico de custo e movimentacao de estoque.
-- As listas antigas cmv/estoque viram UMA lista universal integrada:
-- insumo do CMV passa a entrar na ficha tecnica e baixar do estoque.
ALTER TABLE `raw_materials` ADD `category` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `raw_materials` ADD `supplier` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `raw_materials` ADD `price_updated_at` integer;
--> statement-breakpoint
UPDATE `raw_materials` SET `origin` = 'estoque';
--> statement-breakpoint
ALTER TABLE `items` ADD `recipe_portions` integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE `items` ADD `packaging_cents` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `order_items` ADD `unit_cost_cents` integer;
--> statement-breakpoint
CREATE TABLE `raw_material_cost_history` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `store_id` integer NOT NULL,
  `raw_material_id` integer NOT NULL,
  `name` text DEFAULT '' NOT NULL,
  `old_unit_cost_cents` integer DEFAULT 0 NOT NULL,
  `new_unit_cost_cents` integer DEFAULT 0 NOT NULL,
  `package_cents` integer DEFAULT 0 NOT NULL,
  `package_quantity_milli` integer DEFAULT 0 NOT NULL,
  `supplier` text DEFAULT '' NOT NULL,
  `created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `stock_movements` (
  `id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
  `store_id` integer NOT NULL,
  `raw_material_id` integer NOT NULL,
  `type` text DEFAULT 'ajuste' NOT NULL,
  `quantity_milli` integer DEFAULT 0 NOT NULL,
  `unit_cost_cents` integer DEFAULT 0 NOT NULL,
  `order_id` integer,
  `note` text DEFAULT '' NOT NULL,
  `created_at` integer NOT NULL
);
