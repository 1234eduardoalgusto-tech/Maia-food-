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
//   PAYMENT_WEBHOOK_SECRET + PUBLIC_BASE_URL — mensalidade automática PIX.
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

import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { dirname, extname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { InferenceSchemaError } from "@hatch/space-sdk";
import { Actions } from "./dist/actions.js";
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
const client = createClient({ url: `file:${DB_PATH}` });
const db = drizzle(client, { schema });
await migrate(db, { migrationsFolder: join(ROOT, "drizzle") });
console.log(`[maia-food] database ready: ${DB_PATH}`);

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
};

async function serveFile(path: string, headers: Record<string, string> = {}) {
  const file = Bun.file(path);
  if (!(await file.exists())) return null;
  return new Response(file, { headers: { "content-type": MIME[extname(path).toLowerCase()] ?? "application/octet-stream", ...headers } });
}

const server = Bun.serve({
  hostname: HOST,
  port: PORT,
  async fetch(req) {
    const url = new URL(req.url);
    const path = decodeURIComponent(url.pathname);

    if (req.method === "GET" && path === "/healthz") {
      return Response.json({ ok: true, slug: "maia-food", actions: ACTION_NAMES.length, aiConfigured: Boolean(LLM_API_KEY), paymentProvider: (process.env.PAYMENT_PROVIDER ?? "manual").toLowerCase(), mercadoPagoOAuthConfigured: Boolean((process.env.MERCADOPAGO_CLIENT_ID || process.env.MP_CLIENT_ID) && (process.env.MERCADOPAGO_CLIENT_SECRET || process.env.MP_CLIENT_SECRET)) });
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
        await def.handler(buildCtx(randomUUID(), db), args);
        return new Response(null, { status: 302, headers: { location: "/?mercadopago=conectado" } });
      } catch {
        return new Response(null, { status: 302, headers: { location: "/?mercadopago=erro" } });
      }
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
      const webhookSecret = process.env.PAYMENT_WEBHOOK_SECRET ?? "";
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
        const valid = Boolean(webhookSecret && parts.ts && parts.v1) &&
          [chargeId, chargeId.toLowerCase()].some((id) => {
            const expected = createHmac("sha256", webhookSecret).update(manifestFor(id)).digest("hex");
            return expected.length === String(parts.v1).length &&
              timingSafeEqual(Buffer.from(expected), Buffer.from(String(parts.v1)));
          });
        if (!valid) return Response.json({ error: "Webhook recusado: assinatura inválida." }, { status: 401 });
        secret = webhookSecret;
      }
      const def: any = (Actions as any).paymentWebhook;
      try {
        const args = def.request.parse({ provider: process.env.PAYMENT_PROVIDER ?? "", chargeId, status, secret });
        const result = await def.handler(buildCtx(randomUUID(), db), args);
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
        const result = await def.handler(ctx, args);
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
      const clean = path === "/" ? "/index.html" : path;
      const candidate = join(DIST, clean);
      if (!candidate.startsWith(DIST)) return new Response("Not found", { status: 404 });
      const file = await serveFile(candidate);
      if (file) return file;
      if (!extname(clean)) {
        const index = await serveFile(join(DIST, "index.html"));
        if (index) return index;
      }
      return new Response("Not found", { status: 404 });
    }

    return new Response("Not found", { status: 404 });
  },
});

console.log(`[maia-food] listening on http://${HOST}:${PORT} (DATA_DIR=${DATA_DIR}, AI=${LLM_API_KEY ? "configurada" : "não configurada"})`);
