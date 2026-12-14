CREATE TABLE `print_pairing_codes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`store_id` integer NOT NULL,
	`code_hash` text NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `print_agents` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`store_id` integer NOT NULL,
	`name` text DEFAULT 'PC da loja' NOT NULL,
	`token_hash` text NOT NULL,
	`printer_label` text DEFAULT '' NOT NULL,
	`active` integer DEFAULT true NOT NULL,
	`last_seen_at` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `print_jobs` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`store_id` integer NOT NULL,
	`order_id` integer,
	`agent_id` integer,
	`kind` text DEFAULT 'pedido' NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`receipt_text` text NOT NULL,
	`paper` text DEFAULT '80' NOT NULL,
	`copies` integer DEFAULT 1 NOT NULL,
	`cutter` integer DEFAULT true NOT NULL,
	`status` text DEFAULT 'pendente' NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`last_error` text DEFAULT '' NOT NULL,
	`dedupe_key` text,
	`claimed_at` integer,
	`printed_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `print_jobs_dedupe_unique` ON `print_jobs` (`dedupe_key`);
