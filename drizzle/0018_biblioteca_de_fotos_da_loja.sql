CREATE TABLE store_photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL,
  image_key TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'enviada',
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX store_photos_store_key_unique ON store_photos (store_id, image_key);
--> statement-breakpoint
INSERT OR IGNORE INTO store_photos (store_id, image_key, label, source, created_at)
SELECT store_id, image_key, name, 'item', CAST(strftime('%s', 'now') AS INTEGER) * 1000
FROM items
WHERE image_key IS NOT NULL AND image_key <> '';
--> statement-breakpoint
INSERT OR IGNORE INTO store_photos (store_id, image_key, label, source, created_at)
SELECT store_id, image_key2, name, 'item', CAST(strftime('%s', 'now') AS INTEGER) * 1000
FROM items
WHERE image_key2 IS NOT NULL AND image_key2 <> '';
--> statement-breakpoint
INSERT OR IGNORE INTO store_photos (store_id, image_key, label, source, created_at)
SELECT store_id, image_key3, name, 'item', CAST(strftime('%s', 'now') AS INTEGER) * 1000
FROM items
WHERE image_key3 IS NOT NULL AND image_key3 <> '';
--> statement-breakpoint
INSERT OR IGNORE INTO store_photos (store_id, image_key, label, source, created_at)
SELECT store_id, image_key4, name, 'item', CAST(strftime('%s', 'now') AS INTEGER) * 1000
FROM items
WHERE image_key4 IS NOT NULL AND image_key4 <> '';
--> statement-breakpoint
INSERT OR IGNORE INTO store_photos (store_id, image_key, label, source, created_at)
SELECT store_id, image_key, 'Foto enviada para a loja', 'enviada', CAST(strftime('%s', 'now') AS INTEGER) * 1000
FROM social_posts
WHERE image_key IS NOT NULL AND image_key <> '';
