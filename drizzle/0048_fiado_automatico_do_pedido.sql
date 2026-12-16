-- Fiado automatico do pedido (Eduardo, 2026-12-16): pedido com forma de
-- pagamento Fiado lanca sozinho no Fiado (nome, telefone e valor do pedido)
-- para baixar depois. bills.order_id liga o lancamento ao pedido (um por
-- pedido); baixar o fiado marca o pedido pago e vice-versa.
ALTER TABLE `bills` ADD `order_id` integer;
--> statement-breakpoint
CREATE UNIQUE INDEX `bills_order_id_unique` ON `bills` (`order_id`) WHERE `order_id` IS NOT NULL;
--> statement-breakpoint
-- Pedidos fiado em aberto que ja existiam entram na lista do Fiado agora,
-- sem o lojista lancar na mao (cancelado/recusado/aguardando Pix e ja pago
-- ficam de fora).
INSERT INTO `bills` (`store_id`, `kind`, `description`, `category`, `supplier`, `amount_cents`, `due_date`, `paid`, `deleted`, `payment_method`, `paid_at`, `customer_name`, `customer_phone`, `order_id`, `created_at`)
SELECT `store_id`, 'receber', 'Fiado — ' || `customer_name` || ' (pedido #' || `id` || ')', 'Fiado', '', `total_cents`, '', 0, 0, 'Fiado', '', `customer_name`, `customer_phone`, `id`, `created_at`
FROM `orders`
WHERE `paid` = 0 AND `total_cents` > 0
  AND `status` NOT IN ('cancelado', 'recusado', 'aguardando_pagamento')
  AND (lower(`payment_method`) LIKE '%fiado%' OR lower(`payment_method`) LIKE '%receber%');
