-- Acompanhamento do cliente (2026-12-14): pedido entregue/cancelado/recusado
-- fica visivel na tela do cliente por ~6 horas depois de finalizado e depois
-- some de la. Nada e apagado: painel, relatorios e historico do lojista
-- continuam com o pedido (retencao de 30 dias no painel segue igual).
ALTER TABLE `orders` ADD `finished_at` integer;
--> statement-breakpoint
-- Pedidos ja finalizados: sem carimbo proprio antigo, vale a entrega
-- (entregue) ou a criacao (cancelado/recusado).
UPDATE `orders` SET `finished_at` = COALESCE(`delivered_at`, `created_at`)
WHERE `status` IN ('entregue', 'cancelado', 'recusado') AND `finished_at` IS NULL;
