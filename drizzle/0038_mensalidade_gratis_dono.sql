-- Mensalidade gratis concedida pelo dono da plataforma (2026-12-14): so no
-- Painel do dono, invisivel para o lojista (sem opcao de pedir). Concedida
-- por e-mail/telefone/CPF-CNPJ; loja ainda nao cadastrada fica pendente pelo
-- identificador e amarra no cadastro. Fatura coberta vira status 'gratis'
-- (texto livre na coluna, sem mudanca de tabela nas invoices).
CREATE TABLE `subscription_free_periods` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`store_id` integer,
	`identifier_kind` text NOT NULL,
	`identifier_value` text NOT NULL,
	`months` integer NOT NULL,
	`starts_on` text NOT NULL,
	`ends_on` text NOT NULL,
	`reason` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'ativa' NOT NULL,
	`revoked_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
