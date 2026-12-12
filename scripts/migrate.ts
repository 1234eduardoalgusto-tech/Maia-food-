// Apply the Drizzle migrations in ./drizzle to DATA_DIR/app.db.
// Run on every boot too (the server does it), but this script lets you
// migrate/check a database copy without starting the server.
//
// Usage: DATA_DIR=/caminho/para/dados bun ./scripts/migrate.ts
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";

const DATA_DIR = resolve(process.env.DATA_DIR ?? join(import.meta.dir, "..", "data"));
await mkdir(DATA_DIR, { recursive: true });
const db = drizzle(createClient({ url: `file:${join(DATA_DIR, "app.db")}` }));
await migrate(db, { migrationsFolder: join(import.meta.dir, "..", "drizzle") });
console.log(`migrations aplicadas em ${join(DATA_DIR, "app.db")}`);
