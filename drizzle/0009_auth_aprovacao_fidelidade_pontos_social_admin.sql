ALTER TABLE `stores` ADD COLUMN `password_hash` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `stores` ADD COLUMN `approval_status` text DEFAULT 'aprovada' NOT NULL;
--> statement-breakpoint
ALTER TABLE `stores` ADD COLUMN `approval_reason` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `stores` ADD COLUMN `loyalty_points_mode` text DEFAULT 'por_real' NOT NULL;
--> statement-breakpoint
ALTER TABLE `stores` ADD COLUMN `loyalty_points_value` integer DEFAULT 1 NOT NULL;
--> statement-breakpoint
ALTER TABLE `stores` ADD COLUMN `loyalty_min_order_cents` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `stores` ADD COLUMN `loyalty_expiry_days` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `items` ADD COLUMN `options_json` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `orders` ADD COLUMN `refusal_reason` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `orders` ADD COLUMN `loyalty_points_credited` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `order_items` ADD COLUMN `options_text` text DEFAULT '' NOT NULL;
--> statement-breakpoint
CREATE TABLE `loyalty_history` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`store_id` integer NOT NULL,
	`customer_id` integer,
	`phone` text DEFAULT '' NOT NULL,
	`points_delta` integer NOT NULL,
	`kind` text DEFAULT 'ganho' NOT NULL,
	`reason` text DEFAULT '' NOT NULL,
	`order_id` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `loyalty_rewards` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`store_id` integer NOT NULL,
	`name` text NOT NULL,
	`kind` text DEFAULT 'desconto_reais' NOT NULL,
	`value_cents` integer DEFAULT 0 NOT NULL,
	`percent` integer DEFAULT 0 NOT NULL,
	`item_id` integer,
	`points_cost` integer DEFAULT 100 NOT NULL,
	`active` integer DEFAULT 1 NOT NULL,
	`max_uses` integer,
	`used_count` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `social_posts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`store_id` integer NOT NULL,
	`kind` text DEFAULT 'novidade' NOT NULL,
	`text` text DEFAULT '' NOT NULL,
	`image_key` text,
	`video_url` text DEFAULT '' NOT NULL,
	`item_id` integer,
	`coupon_code` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `social_likes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`post_id` integer NOT NULL,
	`device_key` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `social_comments` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`post_id` integer NOT NULL,
	`author_name` text DEFAULT 'Cliente' NOT NULL,
	`text` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `social_follows` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`store_id` integer NOT NULL,
	`device_key` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `admin_audit` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`action` text NOT NULL,
	`detail` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL
);
