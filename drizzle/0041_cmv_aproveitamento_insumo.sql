-- CMV desperdicio/aproveitamento (2026-12-15): cada insumo guarda quanto
-- se aproveita do que foi comprado. Compra 1 kg, limpa e sobram 900 g =
-- 90%. Custo bruto = preco de compra (cost_cents); custo liquido/real da
-- parte usada = bruto / (yield_percent/100), e e ele que entra na ficha
-- tecnica e no CMV. 100 = sem desperdicio (insumos antigos nao mudam).
ALTER TABLE `raw_materials` ADD `yield_percent` integer DEFAULT 100 NOT NULL;
