// Standalone production server for Maia Food.
//
// This is the shim that replaces the Muse runtime when the app runs outside
// Muse (e.g. Railway). It serves the built React client and implements the
// `POST /actions` endpoint the client already talks to (`./actions`,
// `{action, args, actionCallId}` -> `{data}` or `{error}`), using the exact
// same server actions (`server/dist/actions.js`, built from
// `server/src/actions.ts`) and the same Drizzle migrations (`drizzle/`).
//
// What this shim provides for the `Ctx` the actions expect:
//   - db:       Drizzle + libsql on a local SQLite file (DATA_DIR/app.db).
//               MUST live on a persistent volume in production, or the
//               database is lost on every redeploy/restart.
//   - blobs:    local files under BLOB_DIR (menu photos), served at /blobs/*.
//   - viewer:   undefined — outside Muse there is no authenticated Muse
//               account, so `getViewerSession` always returns empty and the
//               "reopen directly even with wiped device storage" session
//               does not exist. Login by e-mail/senha still works, and the
//               device-token session (localStorage/cookie/IndexedDB) still
//               works exactly as before.
//   - inference: OpenAI-compatible LLM adapter (see `createInference`).
//               WITHOUT LLM_API_KEY it throws a clear error: the AI chat
//               handler catches it and answers with its fallback message,
//               and "Gerar descrição com IA" surfaces the error honestly.
//               Nothing here pretends to be real AI.
//   - agent/tool: not used by any Maia Food action (verified by grep);
//               the stubs throw a clear error if one is ever called.
//   - invalidateQueries / emit: no-ops (single-server deploy; every client
//               refetches after its own mutations via React Query).
//
// Env vars:
//   PORT (default 3000), HOST (default 0.0.0.0)
//   DATA_DIR (default <package>/data) — SQLite file + blobs live here.
//   BLOB_DIR (default $DATA_DIR/blobs)
//   LLM_API_KEY (optional) — OpenAI-compatible API key for Atendimento IA.
//   LLM_BASE_URL (default https://api.openai.com/v1)
//   LLM_MODEL (default gpt-4o-mini)
//   PAYMENT_PROVIDER (mercadopago|asaas|stub) + PAYMENT_API_KEY +
//   PAYMENT_WEBHOOK_SECRET (+ PAYMENT_WEBHOOK_SECRET_OLD, se a aplicação
//   antiga da mensalidade tiver outro segredo) + PUBLIC_BASE_URL.
//   Mercado Pago (API de Orders): PAYMENT_API_KEY = Access Token de
//   produção; PAYMENT_WEBHOOK_SECRET = chave secreta gerada no painel
//   de desenvolvedores (Webhooks > Configurar notificações, evento
//   "Order (Mercado Pago)") — valida a assinatura x-signature.
//   Sem provedor, a fatura usa PIX manual e nada é fingido como automático.
//   MERCADOPAGO_CLIENT_ID + MERCADOPAGO_CLIENT_SECRET (+ opcional
//   MERCADOPAGO_REDIRECT_URI) — aplicação da plataforma para o Pix
//   automático do cliente: cada lojista conecta a própria conta pelo
//   botão "Conectar Mercado Pago" (OAuth) e recebe direto nela. A
//   Redirect URL cadastrada na aplicação é
//   https://maiafood.com.br/oauth/mercadopago/callback.
//   SMTP_HOST/SMTP_PORT/SMTP_USER/SMTP_PASS/SMTP_FROM (opcional) — caixa de
//   e-mail já existente para enviar o código do "Esqueci a Senha" sozinho.
//   Sem SMTP, o pedido fica no Painel do dono para o suporte liberar.
//   IFOOD_CLIENT_ID + IFOOD_CLIENT_SECRET (ou ID_DO_CLIENTE_IFOOD + SEGREDO_DO_CLIENTE_IFOOD) — aplicativo PDV (distribuído)
//   do MaiaFood no Portal do Desenvolvedor iFood (conta CNPJ, módulos
//   Order + Events, após homologação). Cada lojista autoriza a própria
//   loja no painel (código do Portal do Parceiro); pedidos chegam já
//   aceitos via polling de 30s e webhook assinado em /webhooks/ifood
//   (cadastrar essa URL no app). IFOOD_POLLING=0 desliga o polling.
//   Sem as credenciais, nada é fingido como conectado.
//   BACKUP_DIR (default $DATA_DIR/backups), BACKUP_INTERVAL_HOURS (24),
//   BACKUP_RETENTION (14), BACKUP_ENABLED=0 desliga o automático. Backup é
//   cópia consistente do SQLite (VACUUM INTO) + fotos, no mesmo volume, sem
//   custo novo; exportar pelo Painel do dono guarda cópia fora do servidor.

import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { cp, mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { gunzipSync, gzipSync } from "node:zlib";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { InferenceSchemaError } from "@hatch/space-sdk";
import { Actions, paymentWebhookSecrets, ifoodPlatformConfig, ingestIfoodEvents, pollIfoodOnce } from "./dist/actions.js";
import * as schema from "./src/schema.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DATA_DIR = resolve(process.env.DATA_DIR ?? join(ROOT, "data"));
const BLOB_DIR = resolve(process.env.BLOB_DIR ?? join(DATA_DIR, "blobs"));
const DB_PATH = join(DATA_DIR, "app.db");
const PORT = Number(process.env.PORT ?? "3000");
const HOST = process.env.HOST ?? "0.0.0.0";

const LLM_API_KEY = (process.env.LLM_API_KEY ?? "").trim();
const LLM_BASE_URL = (process.env.LLM_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, "");
const LLM_MODEL = process.env.LLM_MODEL ?? "gpt-4o-mini";

const ACTION_NAMES = Object.keys(Actions as Record<string, unknown>);
console.log(`[maia-food] actions loaded: ${ACTION_NAMES.length}`);

// ---------------------------------------------------------------- blobs ---
function safeBlobPath(key: string): string {
  const parts = key.split("/").filter((p) => p !== "" && p !== "." && p !== "..");
  if (parts.length === 0) throw new Error("Chave de foto inválida.");
  return join(BLOB_DIR, ...parts);
}

function contentTypeFor(key: string): string {
  switch (extname(key).toLowerCase()) {
    case ".jpg":
    case ".jpeg":
      return "image/jpeg";
    case ".png":
      return "image/png";
    case ".webp":
      return "image/webp";
    case ".gif":
      return "image/gif";
    default:
      return "application/octet-stream";
  }
}

async function listBlobFiles(dir: string, prefix: string): Promise<string[]> {
  const out: string[] = [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const full = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await listBlobFiles(full, `${prefix}${e.name}/`)));
    else if (!e.name.endsWith(".meta.json")) out.push(`${prefix}${e.name}`);
  }
  return out;
}

const blobs = {
  async put(key: string, data: string | ArrayBuffer | ArrayBufferView | Blob, options?: { contentType?: string }) {
    const path = safeBlobPath(key);
    await mkdir(dirname(path), { recursive: true });
    const bytes =
      typeof data === "string"
        ? Buffer.from(data)
        : data instanceof Blob
          ? Buffer.from(await data.arrayBuffer())
          : Buffer.from(data as ArrayBuffer);
    await writeFile(path, bytes);
    await writeFile(`${path}.meta.json`, JSON.stringify({ contentType: options?.contentType ?? contentTypeFor(key), size: bytes.length }));
  },
  async getUrl(key: string) {
    return `/blobs/${key.split("/").map(encodeURIComponent).join("/")}`;
  },
  async delete(key: string) {
    const path = safeBlobPath(key);
    const { rm } = await import("node:fs/promises");
    await rm(path, { force: true });
    await rm(`${path}.meta.json`, { force: true });
  },
  async head(key: string) {
    try {
      const path = safeBlobPath(key);
      const s = await stat(path);
      let contentType = contentTypeFor(key);
      try {
        const meta = JSON.parse(await readFile(`${path}.meta.json`, "utf8"));
        if (meta.contentType) contentType = meta.contentType;
      } catch { /* meta opcional */ }
      return { key, contentType, size: s.size, sizeBytes: s.size, etag: `${s.size}-${s.mtimeMs}`, visibility: "public" as const, createdAtMs: s.birthtimeMs, updatedAtMs: s.mtimeMs, public: true };
    } catch {
      return null;
    }
  },
  async list(prefix = "") {
    const keys = await listBlobFiles(BLOB_DIR, "");
    const out = [];
    for (const key of keys.filter((k) => k.startsWith(prefix))) {
      const meta = await blobs.head(key);
      if (meta) out.push(meta);
    }
    return out;
  },
};

// ------------------------------------------------------------ inference ---
function isStringSchema(schemaDef: any): boolean {
  try {
    return schemaDef?.safeParse("maia-food-probe-string")?.success === true;
  } catch {
    return false;
  }
}

const inference = {
  async complete(prompt: string, options: any) {
    if (!LLM_API_KEY) {
      throw new Error(
        "IA externa não configurada: defina LLM_API_KEY no servidor para ativar o Atendimento IA e a descrição com IA. Sem ela, o atendimento responde com a mensagem de fallback e a descrição mostra este erro.",
      );
    }
    if (options?.images?.length) {
      throw new Error("A IA externa neste deploy não recebe imagens.");
    }
    const schemaDef = options?.schema;
    const stringMode = isStringSchema(schemaDef);
    const timeoutMs = Math.max(5, Math.min(300, options?.timeout_secs ?? 90)) * 1000;
    const messages: { role: string; content: string }[] = [];
    if (options?.system) messages.push({ role: "system", content: options.system });
    messages.push({
      role: "user",
      content: stringMode
        ? prompt
        : `${prompt}\n\nResponda SOMENTE com JSON válido, exatamente no formato exigido pelo esquema, sem texto fora do JSON.`,
    });
    const res = await fetch(`${LLM_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${LLM_API_KEY}` },
      body: JSON.stringify({
        model: LLM_MODEL,
        messages,
        ...(stringMode ? {} : { response_format: { type: "json_object" } }),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      throw new Error(`A IA externa respondeu HTTP ${res.status}. Verifique LLM_API_KEY / LLM_MODEL.`);
    }
    const body: any = await res.json();
    const content = String(body?.choices?.[0]?.message?.content ?? "").trim();
    if (!content) throw new Error("A IA externa respondeu vazia.");
    if (stringMode) {
      const text = content.startsWith('"') ? (() => { try { return JSON.parse(content); } catch { return content; } })() : content;
      return schemaDef.parse(text);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch {
      throw new Error("A IA externa não respondeu em JSON válido.");
    }
    const checked = schemaDef.safeParse(parsed);
    if (!checked.success) {
      throw new InferenceSchemaError((checked as any).error?.issues ?? []);
    }
    return checked.data;
  },
};

// ------------------------------------------------------------------ ctx ---
function buildCtx(invocationId: string, db: any): any {
  const unavailable = (what: string) => () => {
    throw new Error(`${what} não está disponível fora da Muse.`);
  };
  return {
    slug: "maia-food",
    invocationId,
    spaceDir: ROOT,
    db: () => db,
    viewer: undefined,
    blobs,
    inference,
    agent: { spawnTask: unavailable("Tarefas de agente da Muse"), send: unavailable("Tarefas de agente da Muse"), status: unavailable("Tarefas de agente da Muse") },
    tool: new Proxy({}, { get: () => unavailable("Ferramentas da Muse") }),
    emit: () => {},
    invalidateQueries: () => {},
    executePrivileged: unavailable("Funções privilegiadas da Muse"),
  };
}

// --------------------------------------------------------------- server ---
await mkdir(DATA_DIR, { recursive: true });
await mkdir(BLOB_DIR, { recursive: true });
let client: any;
let db: any;
async function openDatabase() {
  client = createClient({ url: `file:${DB_PATH}` });
  db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: join(ROOT, "drizzle") });
}
await openDatabase();
console.log(`[maia-food] database ready: ${DB_PATH}`);

// ---------------------------------------------------------------- backup --
// Backup automático/restauração/exportação (2026-12-16), sem custo novo:
// snapshot consistente do SQLite com VACUUM INTO + cópia das fotos (blobs),
// guardado no mesmo volume persistente. O Painel do dono lista, cria,
// exporta (.tar.gz p/ guardar fora do servidor), importa e restaura.
// Restaurar exige a sessão do dono, valida integridade antes, cria backup
// de segurança do estado atual e só então troca banco+fotos, com rollback
// automático se a reabertura/migração falhar.
const BACKUP_DIR = resolve(process.env.BACKUP_DIR ?? join(DATA_DIR, "backups"));
const BACKUP_ENABLED = !["0", "false", "nao", "não"].includes(String(process.env.BACKUP_ENABLED ?? "1").toLowerCase());
const BACKUP_INTERVAL_HOURS = Math.max(1, Math.min(168, Number(process.env.BACKUP_INTERVAL_HOURS ?? "24") || 24));
const BACKUP_RETENTION = Math.max(1, Math.min(60, Number(process.env.BACKUP_RETENTION ?? "14") || 14));
const BACKUP_IMPORT_MAX_BYTES = Math.max(1, Number(process.env.BACKUP_IMPORT_MAX_MB ?? "512") || 512) * 1024 * 1024;
let backupRunning: Promise<any> | null = null;
let restoringBackup = false;
let activeDataRequests = 0;
let lastBackupAtCache: string | null = null;

type BackupManifest = {
  format: "maiafood-backup-v1";
  id: string;
  createdAt: string;
  kind: string;
  dbSizeBytes: number;
  dbSha256: string;
  blobFiles: number;
  blobBytes: number;
  sizeBytes: number;
};

function ownerPasswordForBackup(): string {
  return String(process.env.MAIA_OWNER_PASSWORD ?? process.env.OWNER_PASSWORD ?? process.env.ADMIN_PASSWORD ?? "").trim();
}
async function isOwnerRequest(req: Request): Promise<boolean> {
  const password = ownerPasswordForBackup();
  if (!password) return false;
  const token = req.headers.get("x-maia-owner-token") ?? (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return false;
  const exp = Number(parts[1]);
  if (!Number.isFinite(exp) || exp < Date.now()) return false;
  const expected = createHmac("sha256", password).update(`maia-owner:v1:${exp}`).digest("hex");
  const given = parts[2] ?? "";
  return given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}
function backupIdNow(): string {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..+$/, "").replace("T", "-");
  return `${stamp}-${randomBytes(3).toString("hex")}`;
}
function safeBackupId(raw: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{5,80}$/.test(raw)) throw new Error("Backup não encontrado.");
  return raw;
}
async function walkFiles(dir: string, prefix = ""): Promise<{ rel: string; path: string; size: number; mtimeMs: number }[]> {
  const out: { rel: string; path: string; size: number; mtimeMs: number }[] = [];
  let entries: any[] = [];
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...(await walkFiles(full, rel)));
    else if (entry.isFile()) {
      const info = await stat(full);
      out.push({ rel, path: full, size: info.size, mtimeMs: info.mtimeMs });
    }
  }
  return out.sort((a, b) => a.rel.localeCompare(b.rel));
}
async function sha256File(path: string): Promise<string> {
  return createHash("sha256").update(await readFile(path)).digest("hex");
}
async function readBackupManifest(dir: string): Promise<BackupManifest | null> {
  try {
    const manifest = JSON.parse(await readFile(join(dir, "manifest.json"), "utf8"));
    if (manifest?.format !== "maiafood-backup-v1" || !manifest.id || !manifest.createdAt) return null;
    return manifest as BackupManifest;
  } catch { return null; }
}
async function listBackups(): Promise<(BackupManifest & { dir: string })[]> {
  await mkdir(BACKUP_DIR, { recursive: true });
  const entries = await readdir(BACKUP_DIR, { withFileTypes: true }).catch(() => []);
  const backups: (BackupManifest & { dir: string })[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const dir = join(BACKUP_DIR, entry.name);
    const manifest = await readBackupManifest(dir);
    if (manifest) backups.push({ ...manifest, id: entry.name, dir });
  }
  backups.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  lastBackupAtCache = backups[0]?.createdAt ?? null;
  return backups;
}
function publicBackup(manifest: BackupManifest) {
  return {
    id: manifest.id, createdAt: manifest.createdAt, kind: manifest.kind,
    sizeBytes: manifest.sizeBytes, dbSizeBytes: manifest.dbSizeBytes,
    blobFiles: manifest.blobFiles, blobBytes: manifest.blobBytes, sha256: manifest.dbSha256,
  };
}
async function pruneBackups() {
  const backups = await listBackups();
  for (const old of backups.slice(BACKUP_RETENTION)) {
    await rm(old.dir, { recursive: true, force: true });
  }
}
async function createBackup(kind = "manual", options: { prune?: boolean } = {}): Promise<BackupManifest> {
  if (backupRunning) return backupRunning;
  backupRunning = (async () => {
    await mkdir(BACKUP_DIR, { recursive: true });
    await mkdir(BLOB_DIR, { recursive: true });
    const id = backupIdNow();
    const tmpDir = join(BACKUP_DIR, `.tmp-${id}`);
    const finalDir = join(BACKUP_DIR, id);
    await rm(tmpDir, { recursive: true, force: true });
    await mkdir(join(tmpDir, "blobs"), { recursive: true });
    try {
      await cp(BLOB_DIR, join(tmpDir, "blobs"), { recursive: true, force: true });
      const snapshotDb = join(tmpDir, "app.db");
      await client.execute(`VACUUM INTO '${snapshotDb.replace(/'/g, "''")}'`);
      await cp(BLOB_DIR, join(tmpDir, "blobs"), { recursive: true, force: true });
      const dbInfo = await stat(snapshotDb);
      const blobFiles = await walkFiles(join(tmpDir, "blobs"));
      const blobBytes = blobFiles.reduce((sum, file) => sum + file.size, 0);
      const manifest: BackupManifest = {
        format: "maiafood-backup-v1",
        id,
        createdAt: new Date().toISOString(),
        kind,
        dbSizeBytes: dbInfo.size,
        dbSha256: await sha256File(snapshotDb),
        blobFiles: blobFiles.length,
        blobBytes,
        sizeBytes: dbInfo.size + blobBytes,
      };
      await writeFile(join(tmpDir, "manifest.json"), JSON.stringify(manifest, null, 2));
      await rename(tmpDir, finalDir);
      lastBackupAtCache = manifest.createdAt;
      if (options.prune !== false) await pruneBackups();
      console.log(`[maia-food] backup ${kind} criado: ${id} (${manifest.sizeBytes} bytes)`);
      return manifest;
    } catch (error) {
      await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    }
  })();
  try { return await backupRunning; }
  finally { backupRunning = null; }
}
async function validateBackupDir(dir: string): Promise<BackupManifest> {
  const manifest = await readBackupManifest(dir);
  if (!manifest) throw new Error("Arquivo de backup inválido: manifesto do MaiaFood não encontrado.");
  const dbPath = join(dir, "app.db");
  const info = await stat(dbPath).catch(() => null);
  if (!info?.isFile() || info.size === 0) throw new Error("Arquivo de backup inválido: banco app.db não encontrado.");
  if (manifest.dbSha256 && (await sha256File(dbPath)) !== manifest.dbSha256) {
    throw new Error("Arquivo de backup corrompido: a conferência do banco não bateu.");
  }
  const checkClient = createClient({ url: `file:${dbPath}` });
  try {
    const integrity = await checkClient.execute("PRAGMA integrity_check");
    const value = String((integrity.rows[0] as any)?.integrity_check ?? Object.values(integrity.rows[0] ?? {})[0] ?? "");
    if (value.toLowerCase() !== "ok") throw new Error("Arquivo de backup corrompido: o banco não passou na conferência de integridade.");
    const tables = await checkClient.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='stores'");
    if (tables.rows.length === 0) throw new Error("Arquivo de backup inválido: não é um banco do MaiaFood.");
  } finally {
    try { checkClient.close(); } catch { /* já fechado */ }
  }
  return manifest;
}
async function movePath(from: string, to: string) {
  try { await rename(from, to); }
  catch {
    await cp(from, to, { recursive: true, force: true });
    await rm(from, { recursive: true, force: true });
  }
}
async function restoreBackupDir(sourceDir: string): Promise<{ restored: BackupManifest; safetyBackup: BackupManifest }> {
  if (restoringBackup) throw new Error("Já existe uma restauração em andamento.");
  const restored = await validateBackupDir(sourceDir);
  restoringBackup = true;
  const rollbackDir = join(DATA_DIR, `.restore-rollback-${Date.now()}`);
  let swapped = false;
  try {
    const deadline = Date.now() + 30_000;
    while (activeDataRequests > 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100));
    if (activeDataRequests > 0) throw new Error("Sistema ocupado com pedidos em andamento. Tente restaurar de novo em alguns segundos.");
    const safetyBackup = await createBackup("seguranca", { prune: false });
    await mkdir(rollbackDir, { recursive: true });
    try { client.close(); } catch { /* já fechado */ }
    client = null; db = null;
    for (const suffix of ["", "-wal", "-shm"]) {
      const current = `${DB_PATH}${suffix}`;
      if (await stat(current).catch(() => null)) await movePath(current, join(rollbackDir, `app.db${suffix}`));
    }
    if (await stat(BLOB_DIR).catch(() => null)) await movePath(BLOB_DIR, join(rollbackDir, "blobs"));
    swapped = true;
    await cp(join(sourceDir, "app.db"), DB_PATH, { force: true });
    await mkdir(BLOB_DIR, { recursive: true });
    const sourceBlobs = join(sourceDir, "blobs");
    if (await stat(sourceBlobs).catch(() => null)) await cp(sourceBlobs, BLOB_DIR, { recursive: true, force: true });
    await openDatabase();
    const stores = await client.execute("SELECT COUNT(*) AS total FROM stores");
    if (!stores.rows.length) throw new Error("Banco restaurado não respondeu.");
    await rm(rollbackDir, { recursive: true, force: true });
    console.log(`[maia-food] backup restaurado: ${restored.id}; seguranca: ${safetyBackup.id}`);
    return { restored, safetyBackup };
  } catch (error) {
    if (swapped) {
      try { client?.close?.(); } catch { /* já fechado */ }
      client = null; db = null;
      await rm(DB_PATH, { force: true }).catch(() => undefined);
      await rm(`${DB_PATH}-wal`, { force: true }).catch(() => undefined);
      await rm(`${DB_PATH}-shm`, { force: true }).catch(() => undefined);
      await rm(BLOB_DIR, { recursive: true, force: true }).catch(() => undefined);
      for (const suffix of ["", "-wal", "-shm"]) {
        const saved = join(rollbackDir, `app.db${suffix}`);
        if (await stat(saved).catch(() => null)) await movePath(saved, `${DB_PATH}${suffix}`);
      }
      if (await stat(join(rollbackDir, "blobs")).catch(() => null)) await movePath(join(rollbackDir, "blobs"), BLOB_DIR);
      await mkdir(BLOB_DIR, { recursive: true });
      await openDatabase();
    } else if (!client) {
      await openDatabase();
    }
    throw error;
  } finally {
    restoringBackup = false;
    await rm(rollbackDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
function tarHeader(name: string, size: number, mtimeMs: number, type = "0"): Buffer {
  let prefix = "";
  let shortName = name;
  if (Buffer.byteLength(name) > 100) {
    const cut = name.lastIndexOf("/", name.length - 100);
    if (cut <= 0 || Buffer.byteLength(name.slice(0, cut)) > 155) throw new Error(`Nome de arquivo longo demais para exportar: ${name}`);
    prefix = name.slice(0, cut);
    shortName = name.slice(cut + 1);
  }
  const header = Buffer.alloc(512, 0);
  const write = (value: string, offset: number, length: number) => header.write(value, offset, length, "utf8");
  const octal = (value: number, offset: number, length: number) => write(`${Math.floor(value).toString(8).padStart(length - 1, "0")}\0`, offset, length);
  write(shortName, 0, 100);
  octal(0o644, 100, 8); octal(0, 108, 8); octal(0, 116, 8);
  octal(size, 124, 12); octal(mtimeMs / 1000, 136, 12);
  header.fill(0x20, 148, 156);
  write(type, 156, 1);
  write("ustar\0", 257, 6); write("00", 263, 2);
  if (prefix) write(prefix, 345, 155);
  let checksum = 0;
  for (const byte of header) checksum += byte;
  write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148, 8);
  return header;
}
async function exportBackupTarGz(dir: string): Promise<Buffer> {
  const files = [
    { rel: "manifest.json", path: join(dir, "manifest.json") },
    { rel: "app.db", path: join(dir, "app.db") },
    ...(await walkFiles(join(dir, "blobs"))).map((file) => ({ rel: `blobs/${file.rel}`, path: file.path })),
  ];
  const chunks: Buffer[] = [];
  for (const file of files) {
    const data = await readFile(file.path);
    const info = await stat(file.path);
    chunks.push(tarHeader(file.rel, data.length, info.mtimeMs), data);
    const padding = (512 - (data.length % 512)) % 512;
    if (padding) chunks.push(Buffer.alloc(padding, 0));
  }
  chunks.push(Buffer.alloc(1024, 0));
  return gzipSync(Buffer.concat(chunks), { level: 6 });
}
async function importBackupTarGz(bytes: Buffer): Promise<{ dir: string; manifest: BackupManifest }> {
  if (bytes.length === 0 || bytes.length > BACKUP_IMPORT_MAX_BYTES) throw new Error("Arquivo de backup vazio ou grande demais.");
  let tar: Buffer;
  try { tar = gunzipSync(bytes, { maxOutputLength: BACKUP_IMPORT_MAX_BYTES * 4 }); }
  catch { throw new Error("Arquivo inválido: não é um .tar.gz exportado do MaiaFood."); }
  await mkdir(BACKUP_DIR, { recursive: true });
  const id = backupIdNow();
  const tmpDir = join(BACKUP_DIR, `.tmp-import-${id}`);
  const finalDir = join(BACKUP_DIR, id);
  await rm(tmpDir, { recursive: true, force: true });
  await mkdir(join(tmpDir, "blobs"), { recursive: true });
  try {
    let offset = 0;
    let fileCount = 0;
    while (offset + 512 <= tar.length) {
      const header = tar.subarray(offset, offset + 512);
      if (header.every((byte) => byte === 0)) break;
      const text = (start: number, length: number) => header.subarray(start, start + length).toString("utf8").replace(/\0.*$/, "").trim();
      const name = text(0, 100);
      const prefix = text(345, 155);
      const rel = prefix ? `${prefix}/${name}` : name;
      const size = parseInt(text(124, 12) || "0", 8);
      const type = text(156, 1) || "0";
      if (!Number.isFinite(size) || size < 0 || offset + 512 + size > tar.length) throw new Error("Arquivo de backup corrompido.");
      const parts = rel.split("/").filter(Boolean);
      const safeRel = parts.join("/");
      if (rel.startsWith("/") || parts.includes("..") || safeRel !== rel.replace(/\/$/, "")) throw new Error("Arquivo de backup recusado por caminho inválido.");
      if (type === "5") {
        if (safeRel !== "blobs" && !safeRel.startsWith("blobs/")) throw new Error("Arquivo de backup recusado: pasta inesperada.");
        await mkdir(join(tmpDir, ...parts), { recursive: true });
      } else if (type === "0" || type === "") {
        if (safeRel !== "manifest.json" && safeRel !== "app.db" && !safeRel.startsWith("blobs/")) {
          throw new Error("Arquivo de backup recusado: contém arquivo inesperado.");
        }
        const destination = join(tmpDir, ...parts);
        await mkdir(dirname(destination), { recursive: true });
        await writeFile(destination, tar.subarray(offset + 512, offset + 512 + size));
        fileCount++;
        if (fileCount > 20000) throw new Error("Arquivo de backup com arquivos demais.");
      } else {
        throw new Error("Arquivo de backup recusado: links e tipos especiais não são aceitos.");
      }
      offset += 512 + Math.ceil(size / 512) * 512;
    }
    const manifest = await validateBackupDir(tmpDir);
    const imported: BackupManifest = { ...manifest, id, kind: "importado", createdAt: manifest.createdAt };
    await writeFile(join(tmpDir, "manifest.json"), JSON.stringify(imported, null, 2));
    await rename(tmpDir, finalDir);
    return { dir: finalDir, manifest: imported };
  } catch (error) {
    await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
}
async function backupStatus() {
  const backups = await listBackups();
  const last = backups[0] ?? null;
  return {
    ok: true,
    enabled: BACKUP_ENABLED,
    intervalHours: BACKUP_INTERVAL_HOURS,
    retention: BACKUP_RETENTION,
    lastBackupAt: last?.createdAt ?? null,
    nextBackupAt: BACKUP_ENABLED && last ? new Date(new Date(last.createdAt).getTime() + BACKUP_INTERVAL_HOURS * 60 * 60 * 1000).toISOString() : null,
    backups: backups.map(publicBackup),
    totalSizeBytes: backups.reduce((sum, backup) => sum + backup.sizeBytes, 0),
    restoring: restoringBackup,
  };
}
async function checkAutomaticBackup() {
  if (!BACKUP_ENABLED || restoringBackup || backupRunning) return;
  try {
    const backups = await listBackups();
    const last = backups[0];
    const due = !last || Date.now() - new Date(last.createdAt).getTime() >= BACKUP_INTERVAL_HOURS * 60 * 60 * 1000;
    if (due) await createBackup("automatico");
  } catch (error) {
    console.error("[maia-food] backup automático falhou:", error instanceof Error ? error.message : error);
  }
}

const DIST = join(ROOT, "client", "dist");
const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webp": "image/webp",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".apk": "application/vnd.android.package-archive",
};

async function serveFile(path: string, headers: Record<string, string> = {}) {
  const file = Bun.file(path);
  if (!(await file.exists())) return null;
  return new Response(file, { headers: { "content-type": MIME[extname(path).toLowerCase()] ?? "application/octet-stream", ...headers } });
}

const PRIVACY_POLICY_HTML = `<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Política de Privacidade — MaiaFood</title>
<meta name="description" content="Política de Privacidade da plataforma MaiaFood: quais dados coletamos, para que usamos e como pedir a exclusão.">
<style>
body{font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;margin:0;background:#fff;color:#1a1a1a;line-height:1.6}
main{max-width:760px;margin:0 auto;padding:32px 20px 64px}
h1{color:#c81e1e;font-size:28px;margin:0 0 4px}
h2{font-size:19px;margin:28px 0 8px}
p,li{font-size:16px}
ul{padding-left:22px}
.data{color:#555;font-size:14px}
a{color:#c81e1e}
</style>
</head>
<body>
<main>
<h1>Política de Privacidade — MaiaFood</h1>
<p class="data">Última atualização: 26 de dezembro de 2026.</p>
<p>O MaiaFood é uma plataforma de cardápio digital, pedidos e delivery usada por lojas de alimentação (lojistas) para vender aos seus clientes. Esta página explica, em linguagem simples, quais dados pessoais coletamos, para que usamos, com quem compartilhamos e como você pode pedir a exclusão dos seus dados.</p>

<h2>1. Quais dados coletamos</h2>
<p><strong>De lojistas</strong> (donos e equipe das lojas cadastradas): nome da loja e do responsável, e-mail, telefone/WhatsApp, CPF ou CNPJ informado no cadastro, cidade/UF, cardápio, preços, horários e configurações da loja, além dos pedidos recebidos e dos valores de vendas registrados na plataforma.</p>
<p><strong>De clientes finais</strong> (quem pede pelo cardápio de uma loja): nome, telefone/WhatsApp, endereço de entrega, itens e observações do pedido, forma de pagamento escolhida e histórico de pedidos feitos naquela loja. Quando o cliente conversa com a loja pelo WhatsApp ou pelo atendimento da plataforma, guardamos o conteúdo dessas conversas pelo tempo necessário ao atendimento.</p>
<p><strong>Pagamentos:</strong> os pagamentos online são processados pelo Mercado Pago. O MaiaFood <strong>não guarda dados de cartão</strong> de nenhum usuário; recebemos apenas a confirmação de que um pagamento foi aprovado, recusado ou estornado.</p>

<h2>2. Para que usamos os dados</h2>
<ul>
<li>Operar o cardápio digital e receber, organizar e acompanhar pedidos;</li>
<li>Enviar notificações ao cliente sobre o pedido (por exemplo, pedido aceito e saiu para entrega), inclusive por WhatsApp, usando o número da própria loja;</li>
<li>Permitir que cada lojista gerencie sua loja, seus pedidos, sua equipe e seus relatórios;</li>
<li>Processar pagamentos e a mensalidade da plataforma;</li>
<li>Dar suporte, prevenir fraudes e manter a segurança da plataforma.</li>
</ul>
<p>Não vendemos dados pessoais e não usamos os dados dos clientes de uma loja para beneficiar outra loja: cada loja enxerga apenas os dados dos seus próprios clientes e pedidos.</p>

<h2>3. Com quem compartilhamos</h2>
<p>Compartilhamos dados apenas com os serviços necessários para a plataforma funcionar:</p>
<ul>
<li><strong>Meta / WhatsApp:</strong> nome, telefone e conteúdo das mensagens de notificação e atendimento, para entregar as mensagens entre a loja e o cliente pela Plataforma WhatsApp Business;</li>
<li><strong>Mercado Pago:</strong> dados do pedido e do pagador necessários para processar o pagamento via Pix e confirmar o recebimento;</li>
<li><strong>Provedor de hospedagem:</strong> os dados ficam armazenados em servidor contratado para operar a plataforma, com acesso restrito.</li>
</ul>
<p>Também podemos fornecer dados quando exigido por lei ou ordem de autoridade competente.</p>

<h2>4. Por quanto tempo guardamos</h2>
<p>Guardamos os dados enquanto a loja estiver ativa na plataforma e pelo tempo necessário para cumprir obrigações legais, fiscais e de segurança. Conversas de atendimento são apagadas automaticamente após um período curto (7 dias por mensagem). Pedidos finalizados saem das telas do dia a dia e ficam apenas no histórico da loja pelo prazo de retenção definido na plataforma.</p>

<h2>5. Seus direitos e exclusão de dados</h2>
<p>Você pode pedir, a qualquer momento, acesso, correção ou <strong>exclusão</strong> dos seus dados pessoais, conforme a Lei Geral de Proteção de Dados (LGPD). Para isso, fale com a gente pelo suporte dentro da plataforma, em <a href="https://maiafood.com.br">maiafood.com.br</a>, informando seu nome e telefone. Clientes finais também podem pedir a exclusão diretamente à loja onde fizeram o pedido. Após confirmar a identidade de quem pede, excluímos os dados que não precisarmos manter por obrigação legal e avisamos quando a exclusão estiver concluída.</p>
<p>Lojistas podem encerrar a loja e pedir a exclusão da conta e dos dados da loja pelo mesmo canal de suporte.</p>

<h2>6. Segurança</h2>
<p>Senhas são guardadas de forma criptografada (hash), o acesso de cada loja é isolado das demais e o painel do lojista é protegido por login. Nenhum sistema é 100% inviolável, mas trabalhamos para proteger os dados contra acesso não autorizado.</p>

<h2>7. Contato</h2>
<p>Dúvidas sobre esta política ou sobre seus dados: use o suporte dentro da plataforma em <a href="https://maiafood.com.br">maiafood.com.br</a>. Se esta política mudar, a nova versão será publicada nesta mesma página, com a data de atualização no topo.</p>
</main>
</body>
</html>`;

const server = Bun.serve({
  hostname: HOST,
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);
    const path = decodeURIComponent(url.pathname);

    if (req.method === "GET" && (path === "/privacidade" || path === "/politica-de-privacidade")) {
      // Página pública (sem login) exigida pela Análise do app da Meta.
      return new Response(PRIVACY_POLICY_HTML, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=3600" } });
    }

    if (req.method === "GET" && path === "/healthz") {
      return Response.json({ ok: true, slug: "maia-food", actions: ACTION_NAMES.length, aiConfigured: Boolean(LLM_API_KEY), paymentProvider: (process.env.PAYMENT_PROVIDER ?? "manual").toLowerCase(), mercadoPagoOAuthConfigured: Boolean((process.env.MERCADOPAGO_CLIENT_ID || process.env.MP_CLIENT_ID) && (process.env.MERCADOPAGO_CLIENT_SECRET || process.env.MP_CLIENT_SECRET)), ifoodConfigured: ifoodPlatformConfig().configured, backupEnabled: BACKUP_ENABLED, lastBackupAt: lastBackupAtCache, passwordResetEmailConfigured: Boolean(process.env.SMTP_HOST && (process.env.SMTP_FROM || process.env.SMTP_USER)) });
    }


    if (path === "/admin/backups" || path.startsWith("/admin/backups/")) {
      if (!(await isOwnerRequest(req))) return Response.json({ error: "Acesso restrito ao dono da plataforma." }, { status: 401 });
      try {
        if (req.method === "GET" && path === "/admin/backups") return Response.json(await backupStatus());
        if (req.method === "POST" && path === "/admin/backups") {
          const backup = await createBackup("manual");
          return Response.json({ ok: true, backup: publicBackup(backup) });
        }
        if (req.method === "POST" && path === "/admin/backups/import-restore") {
          const form = await req.formData();
          const file = form.get("backup");
          if (!(file instanceof File)) return Response.json({ error: "Escolha o arquivo .tar.gz exportado do MaiaFood." }, { status: 400 });
          const imported = await importBackupTarGz(Buffer.from(await file.arrayBuffer()));
          const result = await restoreBackupDir(imported.dir);
          return Response.json({ ok: true, restored: publicBackup(result.restored), safetyBackup: publicBackup(result.safetyBackup) });
        }
        const match = /^\/admin\/backups\/([^/]+)\/(export|restore)$/.exec(path);
        if (match) {
          const id = safeBackupId(decodeURIComponent(match[1]!));
          const dir = join(BACKUP_DIR, id);
          const manifest = await validateBackupDir(dir);
          if (req.method === "GET" && match[2] === "export") {
            const archive = await exportBackupTarGz(dir);
            return new Response(archive, {
              headers: {
                "content-type": "application/gzip",
                "content-disposition": `attachment; filename="maiafood-backup-${id}.tar.gz"`,
                "cache-control": "no-store",
              },
            });
          }
          if (req.method === "POST" && match[2] === "restore") {
            const result = await restoreBackupDir(dir);
            return Response.json({ ok: true, restored: publicBackup(result.restored), safetyBackup: publicBackup(result.safetyBackup) });
          }
          void manifest;
        }
        return Response.json({ error: "Rota de backup não encontrada." }, { status: 404 });
      } catch (error: any) {
        return Response.json({ error: error?.message ? String(error.message) : "Erro no backup." }, { status: 400 });
      }
    }

    if (restoringBackup && (path === "/actions" || path === "/webhooks/pagamento" || path === "/webhooks/ifood" || path === "/oauth/mercadopago/callback")) {
      return Response.json({ error: "MaiaFood restaurando backup. Tente de novo em alguns segundos." }, { status: 503 });
    }

    if (path === "/oauth/mercadopago/callback") {
      // Retorno do lojista autorizando o MaiaFood na conta dele do Mercado
      // Pago (Pix automático): troca o código pelos tokens no servidor e
      // volta para o painel com o aviso. Código/state nunca são logados.
      if (req.method !== "GET") return Response.json({ error: "Method not allowed" }, { status: 405 });
      const code = url.searchParams.get("code") ?? "";
      const state = url.searchParams.get("state") ?? "";
      const def: any = (Actions as any).mercadoPagoOAuthCallback;
      try {
        const args = def.request.parse({ code, state });
        activeDataRequests++;
        try { await def.handler(buildCtx(randomUUID(), db), args); } finally { activeDataRequests--; }
        return new Response(null, { status: 302, headers: { location: "/?mercadopago=conectado" } });
      } catch {
        return new Response(null, { status: 302, headers: { location: "/?mercadopago=erro" } });
      }
    }

    if (path === "/webhooks/ifood") {
      // Webhook de eventos do iFood: valida a assinatura ANTES de ler o
      // corpo (HMAC-SHA256 do byte bruto com o clientSecret do app),
      // responde 202 rápido e processa em seguida. Assinatura inválida =
      // 401 (a homologação testa isso de propósito).
      if (req.method !== "POST") return Response.json({ error: "Method not allowed" }, { status: 405 });
      const cfg = ifoodPlatformConfig();
      if (!cfg.configured) return Response.json({ error: "iFood não configurado no servidor." }, { status: 503 });
      const raw = Buffer.from(await req.arrayBuffer());
      const signature = (req.headers.get("x-ifood-signature") ?? "").trim().toLowerCase();
      const expected = createHmac("sha256", cfg.clientSecret).update(raw).digest("hex");
      if (!signature || signature.length !== expected.length || !timingSafeEqual(Buffer.from(signature), Buffer.from(expected))) {
        return Response.json({ error: "Assinatura inválida." }, { status: 401 });
      }
      let payload: any = null;
      try { payload = JSON.parse(raw.toString("utf8")); } catch { return Response.json({ error: "Corpo inválido." }, { status: 400 }); }
      const events = Array.isArray(payload) ? payload : (Array.isArray(payload?.events) ? payload.events : [payload]);
      activeDataRequests++;
      void ingestIfoodEvents(db, events, "webhook")
        .catch((e: any) => console.error("[maia-food] webhook iFood:", e?.message ?? e))
        .finally(() => { activeDataRequests--; });
      return Response.json({ ok: true }, { status: 202 });
    }

    if (path === "/webhooks/pagamento") {
      if (req.method !== "POST") return Response.json({ error: "Method not allowed" }, { status: 405 });
      let payload: any = {};
      try { payload = await req.json(); } catch { /* corpo vazio/inválido */ }
      // Mercado Pago (API de Orders): POST ?data.id=ORD...&type=order com
      // corpo { type: "order", action: "order.updated", data: { id } } e
      // header x-signature (ts=...,v1=HMAC-SHA256) + x-request-id.
      // Asaas: { event, payment: { id } } + header asaas-access-token.
      // Stub de teste: mesmo formato do Mercado Pago (assinado) ou
      // { chargeId, status } + header x-webhook-secret.
      const chargeId = String(url.searchParams.get("data.id") ?? payload?.chargeId ?? payload?.data?.id ?? payload?.payment?.id ?? "");
      const status = String(payload?.status ?? payload?.event ?? payload?.payment?.status ?? "");
      const webhookSecrets = paymentWebhookSecrets();
      let secret = req.headers.get("x-webhook-secret") ?? req.headers.get("asaas-access-token") ?? "";
      const xSignature = req.headers.get("x-signature");
      if (xSignature || (process.env.PAYMENT_PROVIDER ?? "").toLowerCase() === "mercadopago") {
        // Valida a assinatura do Mercado Pago: manifesto
        // "id:{data.id};request-id:{x-request-id};ts:{ts};" (partes
        // ausentes são omitidas; data.id alfanumérico em minúsculas),
        // HMAC-SHA256 com a chave secreta do painel de webhooks.
        const parts = Object.fromEntries(xSignature?.split(",").map((kv) => kv.split("=").map((x) => x.trim())) ?? []);
        const requestId = req.headers.get("x-request-id") ?? "";
        const manifestFor = (id: string) =>
          `${id ? `id:${id};` : ""}${requestId ? `request-id:${requestId};` : ""}${parts.ts ? `ts:${parts.ts};` : ""}`;
        const matchedSecret = webhookSecrets.find((candidate) =>
          Boolean(parts.ts && parts.v1) &&
          [chargeId, chargeId.toLowerCase()].some((id) => {
            const expected = createHmac("sha256", candidate).update(manifestFor(id)).digest("hex");
            return expected.length === String(parts.v1).length &&
              timingSafeEqual(Buffer.from(expected), Buffer.from(String(parts.v1)));
          }));
        if (!matchedSecret) return Response.json({ error: "Webhook recusado: assinatura inválida." }, { status: 401 });
        secret = matchedSecret;
      }
      const def: any = (Actions as any).paymentWebhook;
      try {
        const args = def.request.parse({ provider: process.env.PAYMENT_PROVIDER ?? "", chargeId, status, secret });
        activeDataRequests++;
        let result: any;
        try { result = await def.handler(buildCtx(randomUUID(), db), args); } finally { activeDataRequests--; }
        return Response.json(def.response.parse(result));
      } catch (e: any) {
        return Response.json({ error: e?.message ? String(e.message) : "Webhook recusado." }, { status: 400 });
      }
    }

    if (path === "/actions") {
      if (req.method !== "POST") return Response.json({ error: "Method not allowed" }, { status: 405 });
      let payload: any;
      try {
        payload = await req.json();
      } catch {
        return Response.json({ error: "Corpo inválido: esperado JSON {action, args}." }, { status: 400 });
      }
      const def: any = (Actions as any)[payload?.action];
      if (!def) return Response.json({ error: `Ação desconhecida: ${String(payload?.action ?? "")}` }, { status: 404 });
      let args: any;
      try {
        args = def.request.parse(payload?.args ?? {});
      } catch (e: any) {
        return Response.json({ error: "Dados inválidos para esta ação.", issues: e?.issues ?? [] }, { status: 400 });
      }
      try {
        const ctx = buildCtx(typeof payload?.actionCallId === "string" ? payload.actionCallId : randomUUID(), db);
        activeDataRequests++;
        let result: any;
        try { result = await def.handler(ctx, args); } finally { activeDataRequests--; }
        let data: any = result;
        try {
          data = def.response.parse(result);
        } catch (e) {
          console.error(`[maia-food] resposta fora do esquema em ${payload.action}:`, e);
          return Response.json({ error: "Resposta interna fora do formato esperado." }, { status: 500 });
        }
        return Response.json({ data });
      } catch (e: any) {
        return Response.json({ error: e?.message ? String(e.message) : "Erro interno." }, { status: 400 });
      }
    }

    if (req.method === "GET" && path.startsWith("/blobs/")) {
      const key = path.slice("/blobs/".length);
      try {
        const filePath = safeBlobPath(key);
        const res = await serveFile(filePath, { "content-type": contentTypeFor(key), "cache-control": "public, max-age=86400" });
        return res ?? new Response("Foto não encontrada.", { status: 404 });
      } catch {
        return new Response("Foto não encontrada.", { status: 404 });
      }
    }

    if (req.method === "GET") {
      // Static client (SPA): arquivo real, senão index.html.
      // index.html nunca fica em cache: é ele que aponta para a versão
      // nova do sistema — com cache, o celular do lojista continua na
      // versão antiga depois de publicar. Arquivo com nome versionado
      // (assets/index-XXXX.js) pode ficar em cache por um ano.
      const clean = path === "/" ? "/index.html" : path;
      const candidate = join(DIST, clean);
      if (!candidate.startsWith(DIST)) return new Response("Not found", { status: 404 });
      const cache = clean.startsWith("/assets/")
        ? "public, max-age=31536000, immutable"
        : "no-cache";
      const file = await serveFile(candidate, { "cache-control": cache });
      if (file) return file;
      if (!extname(clean)) {
        const index = await serveFile(join(DIST, "index.html"), { "cache-control": "no-cache" });
        if (index) return index;
      }
      return new Response("Not found", { status: 404 });
    }

    return new Response("Not found", { status: 404 });
  },
});

console.log(`[maia-food] listening on http://${HOST}:${PORT} (DATA_DIR=${DATA_DIR}, AI=${LLM_API_KEY ? "configurada" : "não configurada"}, backup=${BACKUP_ENABLED ? `automático a cada ${BACKUP_INTERVAL_HOURS}h` : "desligado"})`);
void checkAutomaticBackup();
setInterval(() => { void checkAutomaticBackup(); }, 60 * 60 * 1000);
// iFood: polling de eventos a cada 30s (exigência da homologação) só roda
// com credencial da plataforma e loja conectada; sem isso é no-op.
let ifoodPolling = false;
async function checkIfoodPolling() {
  if (ifoodPolling || restoringBackup) return;
  ifoodPolling = true;
  activeDataRequests++;
  try { await pollIfoodOnce(db); }
  catch (e: any) { console.error("[maia-food] polling iFood:", e?.message ?? e); }
  finally { activeDataRequests--; ifoodPolling = false; }
}
void checkIfoodPolling();
setInterval(() => { void checkIfoodPolling(); }, 30 * 1000);
