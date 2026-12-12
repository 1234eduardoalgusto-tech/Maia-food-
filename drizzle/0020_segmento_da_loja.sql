-- Segmento/tipo de comida da loja (decisão do Eduardo em 2026-12-12):
-- cada dono escolhe o segmento da própria loja (Lanches, Pizza, Açaí,
-- Sushi / Comida Japonesa, Comida Árabe, Adega / Bebidas, Salgados,
-- Marmita / Comida Caseira, Doces / Sobremesas ou Outro).
-- Lojas existentes nascem com 'Outro' e o dono troca nas Configurações/Perfil.
ALTER TABLE `stores` ADD COLUMN `segment` text DEFAULT 'Outro' NOT NULL;
