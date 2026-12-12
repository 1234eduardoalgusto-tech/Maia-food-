ALTER TABLE stores ADD COLUMN pix_key TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE stores ADD COLUMN payment_methods TEXT NOT NULL DEFAULT 'Pix,Cartão,Dinheiro';
--> statement-breakpoint
ALTER TABLE stores ADD COLUMN prep_time_min INTEGER NOT NULL DEFAULT 30;
--> statement-breakpoint
ALTER TABLE stores ADD COLUMN delivery_time_min INTEGER NOT NULL DEFAULT 45;
--> statement-breakpoint
ALTER TABLE stores ADD COLUMN delivery_radius_km INTEGER NOT NULL DEFAULT 5;
--> statement-breakpoint
ALTER TABLE stores ADD COLUMN neighborhood_fees TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE stores ADD COLUMN auto_print INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE stores ADD COLUMN printer_name TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE stores ADD COLUMN opening_hours_json TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE stores ADD COLUMN scheduled_pause TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE stores ADD COLUMN loyalty_enabled INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE stores ADD COLUMN cashback_percent INTEGER NOT NULL DEFAULT 5;
--> statement-breakpoint
ALTER TABLE stores ADD COLUMN ifood_merchant_id TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE stores ADD COLUMN ifood_status TEXT NOT NULL DEFAULT 'desconectado';
--> statement-breakpoint
ALTER TABLE stores ADD COLUMN ifood_auto_accept INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE stores ADD COLUMN ifood_sync_menu INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE orders ADD COLUMN source TEXT NOT NULL DEFAULT 'online';
--> statement-breakpoint
ALTER TABLE orders ADD COLUMN table_id INTEGER;
--> statement-breakpoint
ALTER TABLE orders ADD COLUMN discount_cents INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE orders ADD COLUMN coupon_code TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
CREATE TABLE tables_store (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  seats INTEGER NOT NULL DEFAULT 4,
  status TEXT NOT NULL DEFAULT 'livre',
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE cash_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL,
  opened_at INTEGER NOT NULL,
  closed_at INTEGER,
  opening_cents INTEGER NOT NULL DEFAULT 0,
  closing_cents INTEGER,
  notes TEXT NOT NULL DEFAULT ''
);
--> statement-breakpoint
CREATE TABLE cash_movements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL,
  session_id INTEGER,
  type TEXT NOT NULL DEFAULT 'entrada',
  amount_cents INTEGER NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  payment_method TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE coupons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL,
  code TEXT NOT NULL,
  discount_type TEXT NOT NULL DEFAULT 'percent',
  discount_value INTEGER NOT NULL DEFAULT 0,
  min_order_cents INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  max_uses INTEGER,
  used_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  points INTEGER NOT NULL DEFAULT 0,
  cashback_cents INTEGER NOT NULL DEFAULT 0,
  total_orders INTEGER NOT NULL DEFAULT 0,
  total_spent_cents INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE broadcasts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  audience TEXT NOT NULL DEFAULT 'todos',
  status TEXT NOT NULL DEFAULT 'rascunho',
  created_at INTEGER NOT NULL
);
