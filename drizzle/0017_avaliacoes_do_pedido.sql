CREATE TABLE order_reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL,
  order_id INTEGER NOT NULL UNIQUE,
  customer_name TEXT NOT NULL DEFAULT '',
  stars INTEGER NOT NULL,
  comment TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX order_reviews_store_idx ON order_reviews (store_id);
