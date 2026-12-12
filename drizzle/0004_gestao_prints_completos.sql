ALTER TABLE stores ADD COLUMN loyalty_mode TEXT NOT NULL DEFAULT 'desativado';
--> statement-breakpoint
ALTER TABLE stores ADD COLUMN coupons_text_enabled INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE stores ADD COLUMN show_inactive_coupons INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE stores ADD COLUMN delivery_open INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE items ADD COLUMN code TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE items ADD COLUMN tag TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE items ADD COLUMN stock INTEGER;
--> statement-breakpoint
ALTER TABLE items ADD COLUMN is_upsell INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE items ADD COLUMN is_highlight INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE items ADD COLUMN complements TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE items ADD COLUMN deleted INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE customers ADD COLUMN email TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE customers ADD COLUMN birthday TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE customers ADD COLUMN neighborhood TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE customers ADD COLUMN street TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE customers ADD COLUMN number TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE customers ADD COLUMN complement TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE customers ADD COLUMN is_ambassador INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE orders ADD COLUMN order_type TEXT NOT NULL DEFAULT 'delivery';
--> statement-breakpoint
ALTER TABLE orders ADD COLUMN scheduled_at TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
CREATE TABLE bills (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'pagar',
  description TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '',
  supplier TEXT NOT NULL DEFAULT '',
  amount_cents INTEGER NOT NULL,
  due_date TEXT NOT NULL DEFAULT '',
  paid INTEGER NOT NULL DEFAULT 0,
  deleted INTEGER NOT NULL DEFAULT 0,
  payment_method TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE referrals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL,
  referred_name TEXT NOT NULL,
  referred_store TEXT NOT NULL DEFAULT '',
  month TEXT NOT NULL DEFAULT '',
  commission_cents INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pendente',
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE referral_bank (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL UNIQUE,
  pix_key TEXT NOT NULL DEFAULT '',
  bank_name TEXT NOT NULL DEFAULT '',
  holder_name TEXT NOT NULL DEFAULT ''
);
--> statement-breakpoint
CREATE TABLE partners (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  site_url TEXT NOT NULL DEFAULT '',
  whatsapp TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL,
  due_date TEXT NOT NULL DEFAULT '',
  amount_cents INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'aberto',
  pix_code TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE platform_settings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL UNIQUE,
  value TEXT NOT NULL DEFAULT ''
);
