-- CMV (2026-12-15): janela de custo do produto na Gestao. Guarda por loja
-- os custos fixos do mes (luz, gas/energia, agua, aluguel, funcionarios,
-- outros), quantos produtos vende no mes (rateio por produto) e a margem
-- desejada para o preco sugerido. JSON simples, nasce vazio.
ALTER TABLE `stores` ADD `cmv_json` text DEFAULT '' NOT NULL;
