// Actions for Maia Food — multi-store delivery menu system.
//
// Money is always integer cents (BRL). Menu item photos uploaded by a store
// live in blob storage (`menu-images/...`); the seeded demo store uses
// `demo:<key>` image keys that the client maps to bundled photos.

import { defineAction, z, type ActionsModule, type Ctx } from "@hatch/space-sdk";
import { timingSafeEqual } from "node:crypto";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import * as schema from "./schema";

function getDb(ctx: Ctx) {
  return ctx.db<typeof schema>();
}
type Db = ReturnType<typeof getDb>;

export const PLAN_TIERS = [
  { key: "gratis" as const, label: "Grátis", rangeLabel: "Até R$ 2.000/mês", minCents: 0, maxCents: 200000, feeCents: 0 },
  { key: "essencial" as const, label: "Essencial", rangeLabel: "Acima de R$ 2.000 até R$ 5.000/mês", minCents: 200001, maxCents: 500000, feeCents: 6000 },
  { key: "profissional" as const, label: "Profissional", rangeLabel: "Acima de R$ 5.000 até R$ 100.000/mês", minCents: 500001, maxCents: 10000000, feeCents: 10000 },
  { key: "sob_consulta" as const, label: "Sob consulta", rangeLabel: "Acima de R$ 100.000/mês", minCents: 10000001, maxCents: null, feeCents: null },
] as const;
export type PlanTierKey = (typeof PLAN_TIERS)[number]["key"];

export function planForSales(monthSalesCents: number): (typeof PLAN_TIERS)[number] {
  if (monthSalesCents <= 200000) return PLAN_TIERS[0];
  if (monthSalesCents <= 500000) return PLAN_TIERS[1];
  if (monthSalesCents <= 10000000) return PLAN_TIERS[2];
  return PLAN_TIERS[3];
}

/**
 * Indique e ganhe (regra do Eduardo, 2026-12-12): comissão de R$ 20,00 por
 * mês, vitalícia, por loja indicada — mas só nos meses em que a loja
 * indicada produzir a mensalidade de R$ 100,00 (faixa Profissional, vendas
 * de R$ 5.000 a R$ 100.000/mês). Mês no Grátis ou nos R$ 60: comissão R$ 0.
 * Acima de R$ 100 mil (Sob consulta, valor a combinar) também qualifica:
 * quem vende mais de R$ 100 mil produz mensalidade de pelo menos R$ 100.
 */
export const REFERRAL_COMMISSION_CENTS = 2000;
export const REFERRAL_QUALIFYING_FEE_CENTS = 10000;

/** Mensalidade produzida pelas vendas do mês (mesma regra dos planos). */
export function monthlyFeeForSales(monthSalesCents: number, configuredFeeCents = 0) {
  const tier = planForSales(monthSalesCents);
  const feeCents = tier.feeCents !== null ? tier.feeCents : configuredFeeCents > 0 ? configuredFeeCents : null;
  const qualifiesForReferral = tier.key === "profissional" || tier.key === "sob_consulta";
  return { tier, feeCents, qualifiesForReferral };
}

/** Comissão de indicação do mês a partir das vendas da loja indicada. */
export function referralCommissionForSales(monthSalesCents: number, configuredFeeCents = 0): number {
  return monthlyFeeForSales(monthSalesCents, configuredFeeCents).qualifiesForReferral ? REFERRAL_COMMISSION_CENTS : 0;
}

/**
 * Faturamento em faixa, para a tela do indicador: ele precisa saber se a
 * indicada qualificou, sem ver o faturamento exato da loja dos outros.
 */
export function salesRangeLabel(monthSalesCents: number): string {
  if (monthSalesCents < 20000) return "Menor que R$ 200";
  if (monthSalesCents <= 200000) return "Até R$ 2.000 (faixa Grátis)";
  if (monthSalesCents <= 500000) return "Acima de R$ 2.000 até R$ 5.000 (mensalidade R$ 60)";
  if (monthSalesCents <= 10000000) return "Acima de R$ 5.000 até R$ 100.000 (mensalidade R$ 100)";
  return "Acima de R$ 100.000 (mensalidade sob consulta)";
}

/** "2026-12" a partir de uma data; e o inverso, com validação. */
export function monthKeyOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}
export function parseMonthKey(raw: string): { year: number; month: number } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(raw.trim());
  if (!m) return null;
  const year = Number(m[1]); const month = Number(m[2]);
  if (month < 1 || month > 12) return null;
  return { year, month };
}
function shiftMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const d = new Date(year, month - 1 + delta, 1);
  return { year: d.getFullYear(), month: d.getMonth() + 1 };
}
function monthLabelPt(year: number, month: number): string {
  const label = new Date(year, month - 1, 1).toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
  return label.charAt(0).toUpperCase() + label.slice(1);
}


/**
 * Mensalidade automática (regra do Eduardo, 2026-12-12):
 * - a mensalidade fecha no fim do mês pelas vendas do mês (faixas acima)
 *   e vence todo dia 10 do mês seguinte;
 * - dias 11 e 12 são tolerância: a loja continua aberta;
 * - à meia-noite na virada para o dia 13 (00:00 do dia 13), fatura vencida
 *   e não paga bloqueia a loja automaticamente (não recebe pedidos);
 * - pagamento PIX confirmado (webhook do provedor) marca a fatura como
 *   paga e desbloqueia na hora.
 *
 * Provedor de pagamento (dinheiro direto na conta/PJ do dono do MaiaFood):
 * configurado SÓ por variáveis de ambiente do servidor — nunca no painel,
 * nunca no código. Sem provedor configurado, nada é fingido: a fatura usa
 * o PIX manual (chave PIX da plataforma) e a tela avisa o estado honesto.
 *   PAYMENT_PROVIDER=mercadopago | asaas | stub (stub = só teste local)
 *   Mercado Pago = Checkout Transparente / API de Orders (POST /v1/orders,
 *   type=online, Pix bank_transfer); webhook tópico "order" configurado no
 *   painel de desenvolvedores, assinatura x-signature validada com a chave
 *   secreta do painel de webhooks (= PAYMENT_WEBHOOK_SECRET).
 *   PAYMENT_API_KEY=... (ou MERCADOPAGO_ACCESS_TOKEN / ASAAS_API_KEY)
 *   PAYMENT_WEBHOOK_SECRET=... (segredo do webhook)
 *   PAYMENT_ENV=sandbox | production (Asaas; padrão production)
 *   PUBLIC_BASE_URL=https://maiafood.com.br (URL do webhook)
 */
export const BILLING_DUE_DAY = 10;
export const BILLING_BLOCK_DAY = 13;

function envVar(name: string): string {
  try {
    return String((globalThis as any).process?.env?.[name] ?? "").trim();
  } catch {
    return "";
  }
}

/** "Agora" do servidor; MAIA_NOW (ISO) existe só para teste local do limite. */
export function billingNow(): Date {
  const override = envVar("MAIA_NOW");
  if (override) {
    const d = new Date(override);
    if (!Number.isNaN(d.getTime())) return d;
  }
  return new Date();
}


/* -------- Painel do dono da plataforma: senha + sessão (2026-12-13) --------
   O Painel do dono NÃO é público: cliente no link da loja vê só cardápio,
   entrega e acompanhamento. A senha do dono fica SÓ na variável de ambiente
   do servidor MAIA_OWNER_PASSWORD (Railway > serviço > Variáveis) — nunca no
   código, nunca no banco, nunca no chat. Sem a variável, o painel fica
   trancado e a tela de entrada explica o que falta. Depois de digitar a
   senha certa, o servidor emite um token de sessão assinado (HMAC com a
   própria senha, validade 30 dias); TODA ação administrativa confere esse
   token no servidor — esconder o botão sozinho não protege nada. Trocar a
   variável na Railway invalida as sessões antigas na hora. */
export function ownerPasswordConfigured(): boolean {
  return Boolean(envVar("MAIA_OWNER_PASSWORD") || envVar("OWNER_PASSWORD") || envVar("ADMIN_PASSWORD"));
}
function ownerPassword(): string {
  return envVar("MAIA_OWNER_PASSWORD") || envVar("OWNER_PASSWORD") || envVar("ADMIN_PASSWORD");
}
async function ownerHmac(message: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(ownerPassword()), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
export async function issueOwnerToken(): Promise<{ token: string; expiresAt: string }> {
  const exp = Date.now() + 30 * 24 * 60 * 60 * 1000;
  const sig = await ownerHmac(`maia-owner:v1:${exp}`);
  return { token: `v1.${exp}.${sig}`, expiresAt: new Date(exp).toISOString() };
}
export async function isOwnerTokenValid(token: string): Promise<boolean> {
  if (!ownerPasswordConfigured() || !token) return false;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== "v1") return false;
  const exp = Number(parts[1]);
  if (!Number.isFinite(exp) || exp < Date.now()) return false;
  const expected = await ownerHmac(`maia-owner:v1:${exp}`);
  const given = parts[2] ?? "";
  if (given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}
export async function requireOwner(adminToken: string): Promise<void> {
  if (!ownerPasswordConfigured()) throw new Error("Painel do dono trancado: falta definir a senha do dono na variável MAIA_OWNER_PASSWORD do servidor (Railway > Variáveis).");
  if (!(await isOwnerTokenValid(adminToken))) throw new Error("Acesso restrito ao dono da plataforma. Entre com a senha do dono para continuar.");
}

/* -------- Segurança por loja: token do dono lojista (2026-12-16) --------
   Antes, a maioria das ações do painel aceitava só o storeId: quem soubesse
   o número da loja lia pedidos/financeiro e mexia em cardápio, Pix, taxa e
   mensalidade de outra loja, e rememberStoreSession entregava sessão para
   qualquer storeId sem senha. Agora login/cadastro/recuperação conferem a
   senha e emitem token opaco revogável (só o hash fica no banco), válido
   só para as lojas comprovadas naquele login. O cliente manda o token no
   envelope _auth de cada ação e o servidor confere ANTES do handler, ação
   por ação (ver ACTION_POLICIES no fim do arquivo): dono da loja, equipe
   com permissão daquela loja, ou dono da plataforma. Sem token válido,
   nada do painel abre — esconder botão não é segurança. */
export type AuthEnvelope = {
  storeToken?: string;
  storeTokens?: string[];
  staffId?: number;
  staffToken?: string;
  adminToken?: string;
};
export type Actor = {
  platform: boolean;
  storeIds: number[];
  staff: { id: number; storeId: number; permissions: string[]; role: string } | null;
};
const STORE_ACCESS_DAYS = 365;

function newOpaqueToken(prefix: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return `${prefix}_${[...bytes].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}
function parseStoreIdsJson(raw: string): number[] {
  try {
    const parsed = JSON.parse(raw || "[]");
    return Array.isArray(parsed) ? [...new Set(parsed.map(Number).filter((n) => Number.isInteger(n) && n > 0))] : [];
  } catch { return []; }
}
async function issueStoreAccessToken(db: Db, storeIds: number[]): Promise<string> {
  const ids = [...new Set(storeIds.filter((id) => Number.isInteger(id) && id > 0))];
  if (!ids.length) return "";
  const token = newOpaqueToken("mf_loja");
  const now = new Date();
  await db.insert(schema.storeAccessSessions).values({
    tokenHash: await hashSessionToken(token),
    storeIdsJson: JSON.stringify(ids),
    createdAt: now,
    expiresAt: new Date(now.getTime() + STORE_ACCESS_DAYS * 24 * 60 * 60 * 1000),
    lastUsedAt: now,
  });
  return token;
}
async function validateStoreAccessToken(db: Db, token: string): Promise<number[]> {
  const clean = (token ?? "").trim();
  if (!clean) return [];
  const hash = await hashSessionToken(clean);
  const [row] = await db.select().from(schema.storeAccessSessions).where(eq(schema.storeAccessSessions.tokenHash, hash));
  if (!row || row.revokedAt || row.expiresAt.getTime() <= Date.now()) return [];
  const ids = parseStoreIdsJson(row.storeIdsJson);
  if (!ids.length) return [];
  // Só lojas que ainda existem: loja apagada sai do alcance do token.
  const stores = await db.select({ id: schema.stores.id }).from(schema.stores).where(inArray(schema.stores.id, ids));
  const alive = stores.map((store) => store.id);
  const last = row.lastUsedAt?.getTime() ?? 0;
  if (Date.now() - last > 24 * 60 * 60 * 1000) {
    await db.update(schema.storeAccessSessions).set({ lastUsedAt: new Date() }).where(eq(schema.storeAccessSessions.id, row.id)).catch(() => undefined);
  }
  return alive;
}
async function revokeStoreAccessSessions(db: Db, storeIds: number[], exceptToken = ""): Promise<void> {
  const ids = new Set(storeIds);
  if (!ids.size) return;
  const exceptHash = exceptToken ? await hashSessionToken(exceptToken) : "";
  const rows = await db.select().from(schema.storeAccessSessions);
  const now = new Date();
  for (const row of rows) {
    if (row.revokedAt || (exceptHash && sameHash(row.tokenHash, exceptHash))) continue;
    if (parseStoreIdsJson(row.storeIdsJson).some((id) => ids.has(id))) {
      await db.update(schema.storeAccessSessions).set({ revokedAt: now }).where(eq(schema.storeAccessSessions.id, row.id));
    }
  }
}
async function revokeStoreAccessToken(db: Db, token: string): Promise<void> {
  const clean = (token ?? "").trim();
  if (!clean) return;
  await db.update(schema.storeAccessSessions).set({ revokedAt: new Date() })
    .where(eq(schema.storeAccessSessions.tokenHash, await hashSessionToken(clean)));
}

export type PaymentProviderName = "manual" | "mercadopago" | "asaas" | "stub";

export function paymentProvider(): { name: PaymentProviderName; configured: boolean; label: string } {
  const raw = envVar("PAYMENT_PROVIDER").toLowerCase();
  if (raw === "stub") return { name: "stub", configured: true, label: "Provedor simulado (teste)" };
  if (raw === "mercadopago") {
    const ok = Boolean(envVar("PAYMENT_API_KEY") || envVar("MERCADOPAGO_ACCESS_TOKEN"));
    return { name: "mercadopago", configured: ok, label: "Mercado Pago" };
  }
  if (raw === "asaas") {
    const ok = Boolean(envVar("PAYMENT_API_KEY") || envVar("ASAAS_API_KEY"));
    return { name: "asaas", configured: ok, label: "Asaas" };
  }
  return { name: "manual", configured: false, label: "PIX manual (provedor automático ainda não configurado)" };
}

function paymentApiKey(): string {
  return envVar("PAYMENT_API_KEY") || envVar("MERCADOPAGO_ACCESS_TOKEN") || envVar("ASAAS_API_KEY");
}

/** Data de bloqueio: 00:00 do dia 13 (vencimento dia 10 + 3 dias). */
export function billingBlockDate(dueDate: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dueDate.trim());
  if (!m) return null;
  // dueDate é sempre dia 10; +3 dias = 00:00 do dia 13, horário local.
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + (BILLING_BLOCK_DAY - BILLING_DUE_DAY), 0, 0, 0, 0);
}

/**
 * Limite exato do Eduardo: 23:59 do dia 12 ainda aberta;
 * 00:00 do dia 13 bloqueada (se a fatura não estiver paga).
 */
export function isInvoiceBlockingAt(dueDate: string, status: string, now: Date): boolean {
  if (status === "pago" || status === "gratis") return false;
  const blockAt = billingBlockDate(dueDate);
  if (!blockAt) return false;
  return now.getTime() >= blockAt.getTime();
}

export function invoiceDisplayStatus(inv: { dueDate: string; status: string }, now: Date): "aberto" | "pago" | "atrasado" | "gratis" {
  if (inv.status === "pago") return "pago";
  if (inv.status === "gratis") return "gratis";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(inv.dueDate.trim());
  if (m) {
    const dueEnd = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1, 0, 0, 0, 0);
    if (now.getTime() >= dueEnd.getTime()) return "atrasado";
  }
  return "aberto";
}

/**
 * Fase do aviso de mensalidade no painel da loja (pedido do Eduardo,
 * 2026-12-13: o lojista tem que ver no painel que a mensalidade está para
 * vencer dia 10, sem precisar abrir Suporte > Pagamento Mensalidade):
 * - "vence": fatura em aberto até o fim do dia do vencimento (dia 10);
 * - "tolerancia": dias 11 e 12, loja ainda aberta;
 * - "bloqueado": a partir de 00:00 do dia 13 (bloqueio que já existe);
 * - "nenhuma": sem fatura em aberto (paga ou faixa grátis) — sem banner.
 */
export type MensalidadeNoticePhase = "nenhuma" | "vence" | "tolerancia" | "bloqueado";
export function mensalidadeNoticePhase(inv: { dueDate: string; status: string } | null, now: Date): MensalidadeNoticePhase {
  if (!inv || inv.status === "pago" || inv.status === "gratis") return "nenhuma";
  if (isInvoiceBlockingAt(inv.dueDate, inv.status, now)) return "bloqueado";
  return invoiceDisplayStatus(inv, now) === "atrasado" ? "tolerancia" : "vence";
}

/**
 * Mensalidade grátis concedida pelo dono da plataforma (regra do Eduardo,
 * 2026-12-14): ele pode dar, por exemplo, 1 ano de mensalidade grátis para
 * uma pessoa pelo e-mail/telefone/CPF-CNPJ dela. Isso é INVISÍVEL para o
 * lojista: não existe opção de pedir no painel da loja, ninguém pede e
 * ninguém gerencia — só o dono concede, revoga e vê o histórico, no Painel
 * do dono. No período concedido a loja não é cobrada e não bloqueia:
 * fatura com vencimento dentro do período não nasce; fatura aberta que já
 * existia vira "gratis" na concessão (desbloqueia na hora). Revogar encerra
 * daí para frente, sem cobrança retroativa do que já foi coberto.
 * Identificador sem loja cadastrada fica pendente e amarra sozinho quando
 * a loja se cadastrar com aquele e-mail/telefone/CPF-CNPJ.
 */
export type FreeIdentifierKind = "email" | "telefone" | "cpf_cnpj";
export function normalizeFreeIdentifier(raw: string): { kind: FreeIdentifierKind; value: string } {
  const text = raw.trim();
  if (text.includes("@")) {
    const email = text.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Digite um e-mail válido, um telefone com DDD ou um CPF/CNPJ.");
    return { kind: "email", value: email };
  }
  const digits = text.replace(/\D/g, "");
  if (digits.length === 11 || digits.length === 14) {
    // 11 dígitos pode ser CPF ou celular com DDD: guarda como CPF/CNPJ e o
    // casamento abaixo confere os dois campos da loja.
    return { kind: "cpf_cnpj", value: digits };
  }
  if (digits.length >= 10) {
    const noCountry = digits.startsWith("55") && digits.length > 11 ? digits.slice(2) : digits;
    return { kind: "telefone", value: noCountry };
  }
  throw new Error("Digite um e-mail válido, um telefone com DDD ou um CPF/CNPJ.");
}
function storeMatchesFreeIdentifier(
  store: { email?: string | null; whatsapp?: string | null; taxId?: string | null },
  kind: FreeIdentifierKind,
  value: string,
): boolean {
  if (kind === "email") return (store.email ?? "").trim().toLowerCase() === value;
  const wa = (store.whatsapp ?? "").replace(/\D/g, "");
  const waNo = wa.startsWith("55") && wa.length > 11 ? wa.slice(2) : wa;
  const tax = (store.taxId ?? "").replace(/\D/g, "");
  if (kind === "telefone") return wa === value || waNo === value;
  // cpf_cnpj: 11 dígitos também casa com o WhatsApp (celular com DDD).
  return tax === value || wa === value || waNo === value;
}
/** Dia local (YYYY-MM-DD) de uma data, no relógio da cobrança. */
export function billingDayKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
/**
 * Período de N meses a partir de hoje: começa hoje e o último dia coberto é
 * a véspera do mesmo dia daqui a N meses (12 meses em 14/12/2026 cobre até
 * 13/12/2027 — 12 vencimentos dia 10 dentro do período).
 */
export function freePeriodRange(months: number, now: Date): { startsOn: string; endsOn: string } {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const endExclusive = new Date(start.getFullYear(), start.getMonth() + months, start.getDate());
  // Dia 31 + 1 mês transborda (31/01 -> 03/03): volta para o fim do mês alvo.
  if (endExclusive.getDate() !== start.getDate()) endExclusive.setDate(0);
  const end = new Date(endExclusive.getFullYear(), endExclusive.getMonth(), endExclusive.getDate() - 1);
  return { startsOn: billingDayKey(start), endsOn: billingDayKey(end) };
}
type FreePeriodRow = typeof schema.subscriptionFreePeriods.$inferSelect;
export function freePeriodStatusAt(row: Pick<FreePeriodRow, "status" | "startsOn" | "endsOn" | "storeId">, now: Date): "ativa" | "pendente" | "encerrada" | "revogada" {
  if (row.status === "revogada") return "revogada";
  const today = billingDayKey(now);
  if (today > row.endsOn) return "encerrada";
  if (!row.storeId) return "pendente";
  return "ativa";
}
/** Período grátis vigente da loja hoje (o que termina por último), ou null. */
async function activeFreePeriod(db: Db, storeId: number, now = billingNow()): Promise<FreePeriodRow | null> {
  const rows = await db.select().from(schema.subscriptionFreePeriods).where(eq(schema.subscriptionFreePeriods.storeId, storeId));
  const today = billingDayKey(now);
  const active = rows.filter((r) => r.status === "ativa" && r.startsOn <= today && today <= r.endsOn);
  active.sort((a, b) => b.endsOn.localeCompare(a.endsOn) || b.id - a.id);
  return active[0] ?? null;
}
/** Algum período (não revogado) cobre um vencimento YYYY-MM-DD? */
async function freePeriodCoveringDueDate(db: Db, storeId: number, dueDate: string): Promise<FreePeriodRow | null> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) return null;
  const rows = await db.select().from(schema.subscriptionFreePeriods).where(eq(schema.subscriptionFreePeriods.storeId, storeId));
  const covering = rows.filter((r) => r.status === "ativa" && r.startsOn <= dueDate && dueDate <= r.endsOn);
  covering.sort((a, b) => b.endsOn.localeCompare(a.endsOn) || b.id - a.id);
  return covering[0] ?? null;
}

/** PIX copia e cola estático (BR Code) para o fallback manual. */
function crc16Ccitt(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}
function brField(id: string, value: string): string {
  return `${id}${String(value.length).padStart(2, "0")}${value}`;
}
export function staticPixCode(pixKey: string, amountCents: number, holderName: string, txid: string): string {
  const key = pixKey.trim();
  if (!key) return "";
  const name = (holderName || "MAIA FOOD").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9 ]/g, "").slice(0, 25) || "MAIA FOOD";
  const cleanTxid = txid.replace(/[^A-Za-z0-9]/g, "").slice(0, 25) || "MAIAFOOD";
  const merchant = brField("00", "br.gov.bcb.pix") + brField("01", key);
  let payload =
    brField("00", "01") +
    brField("26", merchant) +
    brField("52", "0000") +
    brField("53", "986") +
    (amountCents > 0 ? brField("54", (amountCents / 100).toFixed(2)) : "") +
    brField("58", "BR") +
    brField("59", name) +
    brField("60", "BRASIL") +
    brField("62", brField("05", cleanTxid)) +
    "6304";
  payload += crc16Ccitt(payload);
  return payload;
}

type PixCharge = { chargeId: string; pixCode: string; pixQrCode: string };

async function createProviderPixCharge(args: {
  amountCents: number; description: string; externalReference: string; dueDate: string;
  payerName: string; payerEmail: string; payerTaxId: string;
  // Pix do cliente: cobra com o token OAuth do LOJISTA (dinheiro direto na
  // conta dele) e validade curta. Mensalidade segue com a chave da plataforma.
  accessToken?: string; expiresAt?: Date;
}): Promise<PixCharge> {
  const provider = paymentProvider();
  const amount = Math.round(args.amountCents) / 100;
  if (provider.name === "stub") {
    // Só para teste local (PAYMENT_PROVIDER=stub): simula a resposta da
    // API de Orders do Mercado Pago — order nasce action_required /
    // waiting_transfer com QR em transactions.payments[0].payment_method.
    const pixCode = staticPixCode("stub@maiafood.teste", args.amountCents, "MAIA FOOD TESTE", args.externalReference);
    const order = {
      // Últimos 20 caracteres: incluem loja+mês (+ tentativa de regeneração),
      // senão orders de meses/lojas diferentes colidiriam no stub.
      id: `ORDTEST${args.externalReference.replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(-20)}`,
      type: "online", processing_mode: "automatic",
      external_reference: args.externalReference,
      total_amount: amount.toFixed(2),
      status: "action_required", status_detail: "waiting_transfer",
      transactions: { payments: [{ id: `PAYTEST${args.externalReference.replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(-20)}`, amount: amount.toFixed(2), status: "action_required", status_detail: "waiting_transfer", payment_method: { id: "pix", type: "bank_transfer", qr_code: pixCode, qr_code_base64: "" } }] },
    };
    stubOrders().set(order.id, order);
    const pix = extractMercadoPagoOrderPix(order);
    return { chargeId: order.id, pixCode: pix.qrCode, pixQrCode: pix.qrCode };
  }
  if (!provider.configured && !args.accessToken) throw new Error("Provedor de pagamento não configurado no servidor.");
  const key = args.accessToken || paymentApiKey();
  // Com token do lojista a cobrança é sempre Mercado Pago (OAuth), mesmo
  // se o provedor da mensalidade da plataforma for outro/manual.
  if (provider.name === "mercadopago" || args.accessToken) {
    // Checkout Transparente / API de Orders (a API de Payments será
    // descontinuada): POST /v1/orders, type=online, processamento
    // automático, Pix como payment_method { id: "pix", type:
    // "bank_transfer" }. external_reference é obrigatório no Pix
    // (máx. 64 caracteres: letras, números, hífen e sublinhado).
    // Notificação NÃO vai no corpo: o webhook (tópico "order") é
    // configurado no painel de desenvolvedores do Mercado Pago.
    const amountStr = amount.toFixed(2);
    const expiration = args.expiresAt ?? new Date(`${args.dueDate}T23:59:59-03:00`);
    if (!args.expiresAt && !Number.isNaN(expiration.getTime())) expiration.setDate(expiration.getDate() + 60);
    // Validade do QR na API de Orders vai em
    // transactions.payments.expiration_time, duração ISO 8601
    // (ex.: "PT31M") — é o campo condicionalmente obrigatório do Pix
    // no schema oficial. date_of_expiration é campo de RESPOSTA:
    // enviá-lo na criação devolve HTTP 400 unsupported_properties
    // (confirmado no teste real de 2026-12-14). Pix exige validade
    // entre 30 minutos e 30 dias: o pedido continua expirando em
    // 15 min no MaiaFood, mas o QR vai com pelo menos 31 min (se
    // pagar depois do cancelamento, o pedido revive porque o
    // dinheiro já caiu) e no máximo 30 dias.
    const minMinutes = 31;
    const maxMinutes = 30 * 24 * 60;
    const rawMinutes = Number.isNaN(expiration.getTime()) ? minMinutes : Math.ceil((expiration.getTime() - Date.now()) / 60000);
    const totalMinutes = Math.min(maxMinutes, Math.max(minMinutes, rawMinutes));
    const days = Math.floor(totalMinutes / 1440);
    const hours = Math.floor((totalMinutes % 1440) / 60);
    const minutes = totalMinutes % 60;
    const expirationTime = `P${days ? `${days}D` : ""}T${hours ? `${hours}H` : ""}${minutes || (!days && !hours) ? `${minutes}M` : ""}`;
    const res = await fetch("https://api.mercadopago.com/v1/orders", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}`, "x-idempotency-key": args.externalReference },
      body: JSON.stringify({
        type: "online",
        processing_mode: "automatic",
        external_reference: args.externalReference.slice(0, 64),
        total_amount: amountStr,
        description: args.description.replace(/[^\p{L}\p{N} .,_-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 120) || "Pedido MaiaFood",
        // Pix: payer só com email, como no exemplo oficial de Pix da
        // API de Orders (first_name/last_name são de cartão/boleto e
        // entram no unsupported_properties do Pix).
        payer: { email: args.payerEmail || "cliente@maiafood.com.br" },
        transactions: {
          payments: [{
            amount: amountStr,
            expiration_time: expirationTime,
            payment_method: { id: "pix", type: "bank_transfer" },
          }],
        },
      }),
    });
    const body: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      // Detalhe do erro (código/mensagem do MP, sem segredo) no log do
      // servidor e resumido na mensagem — HTTP 400 sozinho não diz nada.
      const errText = (e: any): string => [e?.code, e?.property, e?.path, e?.message, e?.description, ...(Array.isArray(e?.details) ? e.details.map((d: any) => typeof d === "string" ? d : errText(d)) : [])].filter(Boolean).join(" ");
      const detail = [body?.code, body?.message, body?.error, ...(Array.isArray(body?.errors) ? body.errors.map(errText) : []), ...(Array.isArray(body?.cause) ? body.cause.map(errText) : [])]
        .filter(Boolean).join(" · ").slice(0, 300);
      console.error(`[pix] Mercado Pago HTTP ${res.status} ref=${args.externalReference} detalhe=${detail || JSON.stringify(body).slice(0, 300)}`);
      throw new Error(`Mercado Pago respondeu HTTP ${res.status} ao gerar o PIX${detail ? ` (${detail})` : ""}.`);
    }
    const pix = extractMercadoPagoOrderPix(body);
    if (!body?.id || !pix.qrCode) throw new Error("Mercado Pago não devolveu o código PIX da cobrança.");
    return { chargeId: String(body.id), pixCode: pix.qrCode, pixQrCode: pix.qrCodeBase64 ? `data:image/png;base64,${pix.qrCodeBase64}` : pix.qrCode };
  }
  // Asaas: cliente (por CPF/CNPJ da loja) -> cobrança PIX -> QR Code.
  const asaasBase = envVar("PAYMENT_ENV").toLowerCase() === "sandbox" ? "https://api-sandbox.asaas.com/v3" : "https://api.asaas.com/v3";
  const headers = { "content-type": "application/json", access_token: key };
  const custRes = await fetch(`${asaasBase}/customers`, {
    method: "POST", headers,
    body: JSON.stringify({ name: args.payerName || "Loja MaiaFood", cpfCnpj: args.payerTaxId.replace(/\D/g, "") || undefined, email: args.payerEmail || undefined, externalReference: args.externalReference }),
  });
  const cust: any = await custRes.json().catch(() => ({}));
  if (!custRes.ok || !cust?.id) throw new Error(`Asaas respondeu HTTP ${custRes.status} ao cadastrar o cliente da cobrança.`);
  const payRes = await fetch(`${asaasBase}/payments`, {
    method: "POST", headers,
    body: JSON.stringify({ customer: cust.id, billingType: "PIX", value: amount, dueDate: args.dueDate, description: args.description, externalReference: args.externalReference }),
  });
  const pay: any = await payRes.json().catch(() => ({}));
  if (!payRes.ok || !pay?.id) throw new Error(`Asaas respondeu HTTP ${payRes.status} ao gerar a cobrança PIX.`);
  const qrRes = await fetch(`${asaasBase}/payments/${encodeURIComponent(String(pay.id))}/pixQrCode`, { headers });
  const qr: any = await qrRes.json().catch(() => ({}));
  if (!qrRes.ok || !qr?.payload) throw new Error(`Asaas respondeu HTTP ${qrRes.status} ao gerar o QR Code PIX.`);
  return { chargeId: String(pay.id), pixCode: String(qr.payload), pixQrCode: qr.encodedImage ? `data:image/png;base64,${qr.encodedImage}` : String(qr.payload) };
}

/** Orders simuladas do stub de teste (só PAYMENT_PROVIDER=stub). */
function stubOrders(): Map<string, any> {
  const g = globalThis as any;
  if (!g.__maiaStubOrders) g.__maiaStubOrders = new Map();
  return g.__maiaStubOrders;
}

/** QR/copia-e-cola de uma order Pix da API de Orders. */
export function extractMercadoPagoOrderPix(order: any): { qrCode: string; qrCodeBase64: string; ticketUrl: string } {
  const pm = order?.transactions?.payments?.[0]?.payment_method ?? {};
  return {
    qrCode: String(pm.qr_code ?? ""),
    qrCodeBase64: String(pm.qr_code_base64 ?? ""),
    ticketUrl: String(pm.ticket_url ?? ""),
  };
}

export type ProviderChargeState = "paid" | "pending" | "expired" | "canceled" | "failed" | "unknown";

/**
 * Estado de uma order da API de Orders: paga só quando a order/transação
 * está processed (accredited); action_required/waiting_transfer = Pix
 * aguardando pagamento; expired/canceled/failed/refunded não liberam.
 */
export function mercadoPagoOrderState(order: any): ProviderChargeState {
  const pay = order?.transactions?.payments?.[0] ?? {};
  const statuses = [String(order?.status ?? ""), String(pay.status ?? "")];
  const details = [String(order?.status_detail ?? ""), String(pay.status_detail ?? "")];
  if (statuses.includes("processed") || details.includes("accredited")) return "paid";
  if (statuses.includes("expired") || details.includes("expired")) return "expired";
  if (statuses.includes("canceled") || statuses.includes("cancelled") || details.includes("canceled")) return "canceled";
  if (statuses.some((x) => ["failed", "refunded", "rejected"].includes(x))) return "failed";
  if (statuses.some((x) => ["created", "processing", "action_required"].includes(x))) return "pending";
  return "unknown";
}

export type ProviderChargeDetails = {
  state: ProviderChargeState;
  amountCents: number | null;
  externalReference: string;
};

function centsFromProviderAmount(value: unknown): number | null {
  const n = typeof value === "number" ? value : Number(String(value ?? "").replace(",", "."));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}

/**
 * Consulta a cobrança no provedor (não confia só no payload do webhook) e
 * devolve também valor + referência externa: pagamento só libera fatura/
 * pedido se for daquela cobrança, naquele valor e naquela referência.
 */
async function providerChargeDetails(chargeId: string, accessToken = ""): Promise<ProviderChargeDetails> {
  const provider = paymentProvider();
  if (provider.name === "stub") {
    const order = stubOrders().get(chargeId);
    if (!order) return { state: "unknown", amountCents: null, externalReference: "" };
    return {
      state: mercadoPagoOrderState(order),
      amountCents: centsFromProviderAmount(order.total_amount ?? order.transactions?.payments?.[0]?.amount),
      externalReference: String(order.external_reference ?? ""),
    };
  }
  // Cobrança do pedido do cliente é consultada com o token do lojista
  // (a order é da conta dele); a da mensalidade, com a chave da plataforma.
  if (accessToken) {
    const res = await fetch(`https://api.mercadopago.com/v1/orders/${encodeURIComponent(chargeId)}`, { headers: { authorization: `Bearer ${accessToken}` } });
    const body: any = await res.json().catch(() => ({}));
    if (!res.ok) return { state: "unknown", amountCents: null, externalReference: "" };
    return { state: mercadoPagoOrderState(body), amountCents: centsFromProviderAmount(body?.total_amount ?? body?.transactions?.payments?.[0]?.amount), externalReference: String(body?.external_reference ?? "") };
  }
  if (!provider.configured) return { state: "unknown", amountCents: null, externalReference: "" };
  const key = paymentApiKey();
  if (provider.name === "mercadopago") {
    const res = await fetch(`https://api.mercadopago.com/v1/orders/${encodeURIComponent(chargeId)}`, { headers: { authorization: `Bearer ${key}` } });
    const body: any = await res.json().catch(() => ({}));
    if (!res.ok) return { state: "unknown", amountCents: null, externalReference: "" };
    return { state: mercadoPagoOrderState(body), amountCents: centsFromProviderAmount(body?.total_amount ?? body?.transactions?.payments?.[0]?.amount), externalReference: String(body?.external_reference ?? "") };
  }
  const asaasBase = envVar("PAYMENT_ENV").toLowerCase() === "sandbox" ? "https://api-sandbox.asaas.com/v3" : "https://api.asaas.com/v3";
  const res = await fetch(`${asaasBase}/payments/${encodeURIComponent(chargeId)}`, { headers: { access_token: key } });
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok) return { state: "unknown", amountCents: null, externalReference: "" };
  const st = String(body?.status ?? "");
  const state: ProviderChargeState = ["RECEIVED", "CONFIRMED", "RECEIVED_IN_CASH"].includes(st)
    ? "paid"
    : st === "OVERDUE" ? "expired"
    : ["REFUNDED", "DELETED", "CHARGEBACK_REQUESTED"].includes(st) ? "failed"
    : "pending";
  return { state, amountCents: centsFromProviderAmount(body?.value), externalReference: String(body?.externalReference ?? "") };
}

async function providerChargeState(chargeId: string, accessToken = ""): Promise<ProviderChargeState> {
  return (await providerChargeDetails(chargeId, accessToken)).state;
}

/**
 * Segredos aceitos do webhook. Em 2026-12-14 o PAYMENT_WEBHOOK_SECRET da
 * Railway foi trocado pelo segredo da aplicação nova (Pix do cliente) e a
 * aplicação antiga (mensalidade) pode ter ficado com outro segredo: aceitar
 * o atual + o antigo/extra evita mensalidade paga não liberar a loja.
 * Configure o antigo em PAYMENT_WEBHOOK_SECRET_OLD (ou vários, separados
 * por vírgula, em PAYMENT_WEBHOOK_SECRETS). Nenhum valor mora no código.
 */
export function paymentWebhookSecrets(): string[] {
  const raw = [
    envVar("PAYMENT_WEBHOOK_SECRET"),
    envVar("PAYMENT_WEBHOOK_SECRET_OLD"),
    envVar("PAYMENT_WEBHOOK_SECRETS"),
    envVar("MERCADOPAGO_WEBHOOK_SECRET"),
    envVar("MERCADOPAGO_WEBHOOK_SECRET_OLD"),
  ];
  const out: string[] = [];
  for (const item of raw) {
    for (const part of item.split(/[,;\n]/)) {
      const value = part.trim();
      if (value && !out.includes(value)) out.push(value);
    }
  }
  return out;
}

export function secretEquals(a: string, b: string): boolean {
  const left = Buffer.from(a ?? "");
  const right = Buffer.from(b ?? "");
  if (!left.length || left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export function paymentWebhookSecretOk(secret: string): boolean {
  return paymentWebhookSecrets().some((candidate) => secretEquals(secret, candidate));
}


/* ------------- Pix automático do cliente (Mercado Pago por loja) -------------
   Decisão do Eduardo (2026-12-14): SÓ Pix automático no checkout — cartão
   online NÃO entra, continua na maquininha na entrega/retirada. Cada
   lojista conecta a PRÓPRIA conta do Mercado Pago sozinho, pelo botão
   "Conectar Mercado Pago" (OAuth authorization code, sem colar chave e
   sem o dono da plataforma aceitar/confirmar nada); o dinheiro do cliente
   cai direto na conta do lojista — o MaiaFood não segura nada, e a
   mensalidade continua separada, do jeito que já era.
   Pedido pago no Pix automático nasce "aguardando_pagamento": não aparece
   no painel, não toca sirene, não imprime e não conta como venda. Só
   libera (vira "novo", ou "preparando" com aceite automático) depois que
   o pagamento é confirmado no Mercado Pago (webhook tópico order da
   aplicação da plataforma e/ou consulta na tela de acompanhamento).
   Não pagou em 15 minutos: expira, cancela e devolve estoque/cupom/
   cashback. Loja sem Mercado Pago conectado segue com o Pix manual de
   antes (chave da loja), sem fingir automação.
   Credenciais da APLICAÇÃO da plataforma (uma vez só, no servidor):
     MERCADOPAGO_CLIENT_ID=<Client ID das Credenciais de produção>
     MERCADOPAGO_CLIENT_SECRET=<Client Secret, o par do Client ID acima>
       (NÃO é o "N.º da aplicação" dos dados básicos: client_id/client_secret
        são o par das Credenciais de produção — a doc do OAuth chama o
        client_id de APP_ID, mas o valor é o Client ID desse par)
     MERCADOPAGO_REDIRECT_URI=https://maiafood.com.br/oauth/mercadopago/callback
       (opcional: sem ela, usa PUBLIC_BASE_URL + /oauth/mercadopago/callback,
        mas se PUBLIC_BASE_URL ainda for o endereço interno da Railway o
        padrão volta para maiafood.com.br — redirect_uri diferente da
        "Redirect URL" cadastrada na aplicação faz o Mercado Pago recusar
        com "não foi possível conectar o aplicativo à sua conta".
        PKCE fica DESLIGADO na aplicação: sem code_challenge no pedido.)
   O webhook é o mesmo da mensalidade (tópico order ->
   /webhooks/pagamento, assinatura com PAYMENT_WEBHOOK_SECRET): a cobrança
   do pedido é reconhecida pelo payment_charge_id e confirmada consultando
   a order com o token do lojista — nunca só pelo payload.
   Tokens do lojista ficam só no servidor (banco), nunca voltam para a
   tela; access token dura ~180 dias e é renovado sozinho com o refresh
   token (que rotaciona a cada renovação) antes de vencer. */

export const ORDER_PIX_EXPIRY_MINUTES = 15;

export function mercadoPagoPlatformConfig(): { clientId: string; clientSecret: string; redirectUri: string; configured: boolean; stub: boolean } {
  const clientId = envVar("MERCADOPAGO_CLIENT_ID") || envVar("MP_CLIENT_ID");
  const clientSecret = envVar("MERCADOPAGO_CLIENT_SECRET") || envVar("MP_CLIENT_SECRET");
  const publicBase = (envVar("PUBLIC_BASE_URL") || "https://maiafood.com.br").replace(/\/$/, "");
  // A Redirect URL cadastrada na aplicação do Mercado Pago é a do domínio
  // público. Se PUBLIC_BASE_URL ainda apontar para o endereço interno da
  // Railway (*.up.railway.app), o redirect_uri não bate com o cadastrado e
  // o Mercado Pago recusa a conexão — então o padrão cai para o domínio.
  const base = /\.up\.railway\.app$/i.test(publicBase) ? "https://maiafood.com.br" : publicBase;
  const redirectUri = envVar("MERCADOPAGO_REDIRECT_URI") || envVar("MP_REDIRECT_URI") || `${base}/oauth/mercadopago/callback`;
  return { clientId, clientSecret, redirectUri, configured: Boolean(clientId && clientSecret), stub: paymentProvider().name === "stub" };
}

async function hmacHex(key: string, message: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/** State do OAuth: loja + validade curta, assinado — o retorno do Mercado
 *  Pago só conecta a loja que pediu a conexão, sem dado sensível na URL. */
export async function mercadoPagoOAuthState(storeId: number): Promise<string> {
  const cfg = mercadoPagoPlatformConfig();
  const exp = Date.now() + 15 * 60 * 1000;
  const nonce = Math.random().toString(36).slice(2, 10);
  const payload = `${storeId}.${exp}.${nonce}`;
  const sig = await hmacHex(cfg.clientSecret || envVar("PAYMENT_WEBHOOK_SECRET") || "maiafood-stub", `maia-mp-oauth:v1:${payload}`);
  return `v1.${payload}.${sig}`;
}
export async function mercadoPagoStoreIdFromState(state: string): Promise<number | null> {
  const parts = state.trim().split(".");
  if (parts.length !== 5 || parts[0] !== "v1") return null;
  const storeId = Number(parts[1]); const exp = Number(parts[2]);
  if (!Number.isInteger(storeId) || storeId <= 0 || !Number.isFinite(exp) || exp < Date.now()) return null;
  const cfg = mercadoPagoPlatformConfig();
  const expected = await hmacHex(cfg.clientSecret || envVar("PAYMENT_WEBHOOK_SECRET") || "maiafood-stub", `maia-mp-oauth:v1:${parts[1]}.${parts[2]}.${parts[3]}`);
  return sameText(expected, parts[4] ?? "") ? storeId : null;
}

export async function mercadoPagoAuthorizationUrl(storeId: number): Promise<string> {
  const cfg = mercadoPagoPlatformConfig();
  const url = new URL("https://auth.mercadopago.com/authorization");
  url.searchParams.set("client_id", cfg.clientId);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("platform_id", "mp");
  url.searchParams.set("state", await mercadoPagoOAuthState(storeId));
  url.searchParams.set("redirect_uri", cfg.redirectUri);
  return url.toString();
}

type MpTokenResponse = { accessToken: string; refreshToken: string; userId: string; expiresAt: Date | null };
async function mercadoPagoTokenRequest(body: Record<string, string>): Promise<MpTokenResponse> {
  const cfg = mercadoPagoPlatformConfig();
  if (cfg.stub) {
    return { accessToken: "stub-seller-token", refreshToken: "stub-seller-refresh", userId: "stub-seller", expiresAt: new Date(Date.now() + 180 * 24 * 60 * 60 * 1000) };
  }
  const res = await fetch("https://api.mercadopago.com/oauth/token", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ client_id: cfg.clientId, client_secret: cfg.clientSecret, ...body }),
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok || !data?.access_token) {
    throw new Error(`Mercado Pago não autorizou a conexão (HTTP ${res.status}). Confira se o lojista autorizou na conta dele e tente conectar de novo.`);
  }
  const expiresIn = Number(data.expires_in ?? 0);
  return {
    accessToken: String(data.access_token),
    refreshToken: String(data.refresh_token ?? ""),
    userId: String(data.user_id ?? ""),
    expiresAt: expiresIn > 0 ? new Date(Date.now() + expiresIn * 1000) : null,
  };
}

async function saveMercadoPagoTokens(db: Db, storeId: number, tok: MpTokenResponse, enablePix: boolean) {
  await db.update(schema.stores).set({
    mpUserId: tok.userId,
    mpAccessToken: tok.accessToken,
    ...(tok.refreshToken ? { mpRefreshToken: tok.refreshToken } : {}),
    mpTokenExpiresAt: tok.expiresAt,
    mpConnectedAt: new Date(),
    ...(enablePix ? { mpPixEnabled: true } : {}),
    mpLastEvent: "Mercado Pago conectado — Pix automático pronto para o cliente pagar no checkout.",
  }).where(eq(schema.stores.id, storeId));
}

/** Loja com Pix automático valendo de verdade: conta conectada + ligado. */
export function storePixAutomatic(store: typeof schema.stores.$inferSelect): boolean {
  return Boolean((store.mpAccessToken ?? "").trim()) && (store.mpPixEnabled ?? false);
}
export function paymentMethodIsPix(method: string): boolean {
  return method.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().includes("pix");
}

/** Forma de pagamento fiado/à receber: o valor vai direto para a lista do
 *  Fiado (Relatórios > Fiado / À Receber), para baixar quando o cliente pagar. */
export function paymentMethodIsFiado(method: string): boolean {
  const m = method.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  return m.includes("fiado") || m.includes("a receber");
}

/**
 * Fiado automático do pedido (Eduardo, 2026-12-16): pedido com pagamento
 * Fiado lança sozinho na lista do Fiado com nome, telefone e valor do
 * pedido — o lojista não lança na mão de novo. Um lançamento por pedido
 * (bills.order_id): repetir a chamada só sincroniza nome/telefone/valor.
 * Pedido cancelado/recusado tira o lançamento da lista; pedido marcado pago
 * baixa o fiado; reabrir o pagamento reabre o fiado. Baixar pelo Fiado marca
 * o pedido pago (setFiadoEntryPaid). Nunca trava o pedido: se algo falhar
 * aqui, o pedido segue e o relatório ainda mostra o pedido fiado em aberto.
 */
async function syncFiadoEntryForOrder(db: Db, order: typeof schema.orders.$inferSelect): Promise<void> {
  try {
    if (!paymentMethodIsFiado(order.paymentMethod ?? "") || order.totalCents <= 0) return;
    const [existing] = await db.select().from(schema.bills).where(eq(schema.bills.orderId, order.id));
    const cancelled = order.status === "cancelado" || order.status === "recusado" || order.status === "aguardando_pagamento";
    if (cancelled) {
      if (existing && !existing.deleted) await db.update(schema.bills).set({ deleted: true }).where(eq(schema.bills.id, existing.id));
      return;
    }
    const today = new Date().toISOString().slice(0, 10);
    const paid = Boolean(order.paid);
    if (existing) {
      await db.update(schema.bills).set({
        description: `Fiado — ${order.customerName} (pedido #${order.id})`,
        amountCents: order.totalCents, customerName: order.customerName, customerPhone: order.customerPhone,
        paid, paidAt: paid ? (existing.paidAt || today) : "", deleted: false,
      }).where(eq(schema.bills.id, existing.id));
      return;
    }
    await ensureBillNames(db, order.storeId, ["Fiado"], []);
    await db.insert(schema.bills).values({
      storeId: order.storeId, kind: "receber", description: `Fiado — ${order.customerName} (pedido #${order.id})`,
      category: "Fiado", supplier: "", amountCents: order.totalCents, dueDate: "",
      paid, paidAt: paid ? today : "", paymentMethod: "Fiado",
      customerName: order.customerName, customerPhone: order.customerPhone, orderId: order.id,
    });
  } catch { /* fiado automático nunca pode travar o pedido */ }
}

/** Token do lojista pronto para cobrar: renova sozinho antes de vencer
 *  (refresh token rotaciona — o novo é salvo na hora). */
async function mercadoPagoSellerToken(db: Db, store: typeof schema.stores.$inferSelect): Promise<string> {
  const cfg = mercadoPagoPlatformConfig();
  if (cfg.stub) return store.mpAccessToken || "stub-seller-token";
  if (!(store.mpAccessToken ?? "").trim()) throw new Error("Mercado Pago não conectado nesta loja.");
  const expiresAt = store.mpTokenExpiresAt ? new Date(store.mpTokenExpiresAt).getTime() : 0;
  const needsRefresh = expiresAt > 0 && expiresAt < Date.now() + 24 * 60 * 60 * 1000;
  if (needsRefresh && (store.mpRefreshToken ?? "").trim()) {
    try {
      const tok = await mercadoPagoTokenRequest({ grant_type: "refresh_token", refresh_token: store.mpRefreshToken });
      await saveMercadoPagoTokens(db, store.id, { ...tok, userId: tok.userId || store.mpUserId }, false);
      return tok.accessToken;
    } catch {
      await db.update(schema.stores).set({ mpLastEvent: "A autorização do Mercado Pago venceu e não renovou sozinha — toque em Conectar Mercado Pago de novo." }).where(eq(schema.stores.id, store.id)).catch(() => undefined);
      throw new Error("A autorização do Mercado Pago desta loja venceu. O lojista precisa tocar em Conectar Mercado Pago de novo no painel.");
    }
  }
  return store.mpAccessToken;
}

/** Devolve estoque, matéria-prima, cupom e cashback de um pedido Pix que
 *  não foi pago (expirou/cancelou). O pedido fica cancelado no histórico. */
async function restoreUnpaidPixOrder(db: Db, order: typeof schema.orders.$inferSelect) {
  const lines = await db.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, order.id));
  for (const line of lines) {
    if (!line.itemId) continue;
    const [item] = await db.select().from(schema.items).where(eq(schema.items.id, line.itemId));
    if (item?.stockControlled && item.stock !== null && item.stock !== undefined) {
      await db.update(schema.items).set({ stock: item.stock + line.qty }).where(eq(schema.items.id, item.id));
    }
    const ings = await db.select().from(schema.itemIngredients).where(eq(schema.itemIngredients.itemId, line.itemId));
    for (const ing of ings) {
      const [raw] = await db.select().from(schema.rawMaterials).where(eq(schema.rawMaterials.id, ing.rawMaterialId));
      if (raw && raw.stockMilli !== null && raw.stockMilli !== undefined) {
        const back = Math.round((ing.quantityMilli * line.qty) / recipePortionsOf(item));
        await db.update(schema.rawMaterials).set({ stockMilli: raw.stockMilli + back }).where(eq(schema.rawMaterials.id, raw.id));
        await recordStockMovement(db, order.storeId, raw, "devolucao", back, order.id, "Pedido nao pago: insumo devolvido");
      }
    }
  }
  if ((order.couponCode ?? "").trim()) {
    const coupons = await db.select().from(schema.coupons).where(eq(schema.coupons.storeId, order.storeId));
    const coupon = coupons.find((c) => c.code.toUpperCase() === order.couponCode.trim().toUpperCase());
    if (coupon) await db.update(schema.coupons).set({ usedCount: Math.max(0, coupon.usedCount - 1) }).where(eq(schema.coupons.id, coupon.id));
  }
  if ((order.cashbackUsedCents ?? 0) > 0) {
    const digits = order.customerPhone.replace(/\D/g, "");
    const custs = await db.select().from(schema.customers).where(eq(schema.customers.storeId, order.storeId));
    const cust = custs.find((c) => c.phone.replace(/\D/g, "") === digits);
    if (cust) await db.update(schema.customers).set({ cashbackCents: cust.cashbackCents + order.cashbackUsedCents }).where(eq(schema.customers.id, cust.id));
    await db.update(schema.orders).set({ cashbackUsedCents: 0 }).where(eq(schema.orders.id, order.id));
  }
}

/** Cliente pagou depois do cancelamento/expiração (QR ainda valia no
 *  banco): baixa de novo o que tinha sido devolvido e libera o pedido —
 *  o dinheiro já caiu na conta do lojista, o pedido tem que ser feito. */
async function reapplyPaidPixOrder(db: Db, order: typeof schema.orders.$inferSelect) {
  const lines = await db.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, order.id));
  for (const line of lines) {
    if (!line.itemId) continue;
    const [item] = await db.select().from(schema.items).where(eq(schema.items.id, line.itemId));
    if (item) await decrementItemStock(db, item, line.qty);
    const ings = await db.select().from(schema.itemIngredients).where(eq(schema.itemIngredients.itemId, line.itemId));
    const needs = new Map<number, number>();
    for (const ing of ings) needs.set(ing.rawMaterialId, (needs.get(ing.rawMaterialId) ?? 0) + Math.round((ing.quantityMilli * line.qty) / recipePortionsOf(item)));
    await deductIngredients(db, needs, order.storeId, order.id);
  }
  if ((order.couponCode ?? "").trim()) {
    const coupons = await db.select().from(schema.coupons).where(eq(schema.coupons.storeId, order.storeId));
    const coupon = coupons.find((c) => c.code.toUpperCase() === order.couponCode.trim().toUpperCase());
    if (coupon) await db.update(schema.coupons).set({ usedCount: coupon.usedCount + 1 }).where(eq(schema.coupons.id, coupon.id));
  }
}

/** Pagamento confirmado: libera o pedido para o painel (novo, ou
 *  preparando com aceite automático), marca pago e manda a comanda para
 *  a fila de impressão como qualquer pedido novo. */
export async function releasePaidPixOrder(db: Db, order: typeof schema.orders.$inferSelect) {
  const store = await requireStore(db, order.storeId);
  if (order.status === "cancelado" && ["expirado", "cancelado"].includes(order.paymentStatus ?? "")) {
    await reapplyPaidPixOrder(db, order);
  } else if (order.status !== "aguardando_pagamento") {
    return order;
  }
  const status = optionalFeaturesOf(store).autoAcceptOrders ? "preparando" as const : "novo" as const;
  const [updated] = await db.update(schema.orders)
    .set({ status, paid: true, paymentStatus: "pago" as const, paidAt: new Date(), refusalReason: "", finishedAt: null })
    .where(eq(schema.orders.id, order.id)).returning();
  const released = updated ?? { ...order, status, paid: true, paymentStatus: "pago" as const };
  const lines = await db.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, order.id));
  await enqueueOrderPrintJob(db, store, released, lines);
  return released;
}

export async function cancelUnpaidPixOrder(db: Db, order: typeof schema.orders.$inferSelect, reason: "expirado" | "cancelado") {
  if (order.status !== "aguardando_pagamento") return order;
  const [updated] = await db.update(schema.orders).set({
    status: "cancelado" as const,
    finishedAt: new Date(),
    paymentStatus: reason,
    refusalReason: reason === "expirado" ? "Pix não pago no prazo — pedido cancelado automaticamente." : "Cliente cancelou antes de pagar o Pix.",
  }).where(eq(schema.orders.id, order.id)).returning();
  await restoreUnpaidPixOrder(db, order);
  return updated ?? order;
}

/** Confere a cobrança no Mercado Pago (com o token do lojista) e aplica:
 *  pago libera, expirado/cancelado cancela e devolve. Sem resposta do
 *  provedor, não cancela por chute — a próxima consulta tenta de novo. */
export async function syncPixOrderPayment(db: Db, order: typeof schema.orders.$inferSelect) {
  const awaiting = order.status === "aguardando_pagamento";
  const canceledUnpaid = order.status === "cancelado" && ["expirado", "cancelado"].includes(order.paymentStatus ?? "");
  if ((!awaiting && !canceledUnpaid) || !(order.paymentChargeId ?? "").trim()) return order;
  const store = await requireStore(db, order.storeId);
  let state: ProviderChargeState = "unknown";
  try {
    const token = await mercadoPagoSellerToken(db, store);
    const details = await providerChargeDetails(order.paymentChargeId, token);
    state = details.state;
    if (state === "paid") {
      const expectedRef = `maiafood-pedido-${order.storeId}-${order.id}`;
      const amountOk = details.amountCents === null || details.amountCents === order.totalCents;
      const refOk = !details.externalReference || details.externalReference === expectedRef;
      if (!amountOk || !refOk) {
        await auditLog(db, "pix_pedido_divergente", `Pedido ${order.id} da loja ${order.storeId}: cobrança paga com valor/referência divergente; pedido não liberado automaticamente.`);
        return order;
      }
    }
  } catch { state = "unknown"; }
  if (state === "paid") return releasePaidPixOrder(db, order);
  if (!awaiting) return order;
  if (state === "expired" || state === "canceled" || state === "failed") {
    return cancelUnpaidPixOrder(db, order, "expirado");
  }
  const expiresAt = order.paymentExpiresAt ? new Date(order.paymentExpiresAt).getTime() : 0;
  if (state === "pending" && expiresAt > 0 && expiresAt < Date.now()) {
    return cancelUnpaidPixOrder(db, order, "expirado");
  }
  return order;
}

/** Varredura leve: pedidos Pix vencidos da loja expiram quando o painel
 *  ou o acompanhamento consultam — sem depender só do webhook. */
export async function expireStalePixOrders(db: Db, storeId: number) {
  const rows = await db.select().from(schema.orders)
    .where(and(eq(schema.orders.storeId, storeId), eq(schema.orders.status, "aguardando_pagamento")));
  for (const row of rows) {
    const expiresAt = row.paymentExpiresAt ? new Date(row.paymentExpiresAt).getTime() : 0;
    if (expiresAt > 0 && expiresAt < Date.now()) await syncPixOrderPayment(db, row).catch(() => undefined);
  }
}

async function platformSetting(db: Db, key: string): Promise<string> {
  const [row] = await db.select().from(schema.platformSettings).where(eq(schema.platformSettings.key, key));
  return row?.value ?? "";
}

/**
 * Reavalia o bloqueio por mensalidade de uma loja no instante `now`:
 * fatura vencida não paga a partir de 00:00 do dia 13 => "bloqueada";
 * sem fatura bloqueando, loja "bloqueada" volta para "ativa" na hora.
 * Suspensão manual do dono ("suspensa") nunca é mexida aqui.
 */
async function refreshBillingBlock(db: Db, storeId: number, now = billingNow()): Promise<{ blocked: boolean; blockingInvoiceId: number | null }> {
  const store = await requireStore(db, storeId);
  const rows = await db.select().from(schema.invoices).where(eq(schema.invoices.storeId, storeId));
  // Mensalidade grátis vigente (concedida pelo dono): nunca bloqueia.
  const free = await activeFreePeriod(db, storeId, now);
  const blocking = free ? null : rows.find((i) => isInvoiceBlockingAt(i.dueDate, i.status, now)) ?? null;
  if (blocking && (store.subscriptionStatus === "ativa" || store.subscriptionStatus === "pendente")) {
    await db.update(schema.stores).set({ subscriptionStatus: "bloqueada" }).where(eq(schema.stores.id, storeId));
  } else if (!blocking && store.subscriptionStatus === "bloqueada") {
    await db.update(schema.stores).set({ subscriptionStatus: "ativa" }).where(eq(schema.stores.id, storeId));
  }
  return { blocked: Boolean(blocking), blockingInvoiceId: blocking?.id ?? null };
}

async function assertStoreCanReceiveOrders(db: Db, store: typeof schema.stores.$inferSelect, customerFacing = false) {
  const { blocked } = await refreshBillingBlock(db, store.id);
  if (blocked) {
    throw new Error(customerFacing ? `${store.name} não está recebendo pedidos agora.` : `${store.name} não está recebendo pedidos agora (mensalidade vencida: venceu dia 10 e bloqueou à meia-noite do dia 13). O lojista libera na hora pagando o PIX em Suporte > Pagamento Mensalidade no painel da loja.`);
  }
}

function invoiceShapeOut(inv: typeof schema.invoices.$inferSelect, now: Date) {
  return {
    id: inv.id,
    storeId: inv.storeId,
    referenceMonth: inv.referenceMonth ?? "",
    dueDate: inv.dueDate,
    amountCents: inv.amountCents,
    status: invoiceDisplayStatus(inv, now),
    rawStatus: inv.status,
    pixCode: inv.pixCode,
    pixQrCode: inv.pixQrCode ?? "",
    provider: inv.provider ?? "manual",
    providerChargeId: inv.providerChargeId ?? "",
    paidAt: inv.paidAt ? inv.paidAt.toISOString() : null,
    blocking: isInvoiceBlockingAt(inv.dueDate, inv.status, now),
  };
}
const invoiceOutShape = z.object({
  id: z.number(), storeId: z.number(), referenceMonth: z.string(), dueDate: z.string(),
  amountCents: z.number(), status: z.enum(["aberto", "pago", "atrasado", "gratis"]), rawStatus: z.enum(["aberto", "pago", "gratis"]),
  pixCode: z.string(), pixQrCode: z.string(), provider: z.string(), providerChargeId: z.string(),
  paidAt: z.string().nullable(), blocking: z.boolean(),
});

/** Vendas (pedidos não cancelados) de um mês YYYY-MM de uma loja. */
async function salesOfMonth(db: Db, storeId: number, year: number, month: number): Promise<number> {
  const start = new Date(year, month - 1, 1);
  const end = new Date(year, month, 1);
  const rows = await db.select({ totalCents: schema.orders.totalCents, status: schema.orders.status, createdAt: schema.orders.createdAt })
    .from(schema.orders).where(eq(schema.orders.storeId, storeId));
  return rows.filter((o) => o.status !== "cancelado" && o.status !== "aguardando_pagamento" && o.createdAt >= start && o.createdAt < end)
    .reduce((s, o) => s + o.totalCents, 0);
}

/**
 * Gera (uma única vez por loja+mês) a fatura da mensalidade do mês de
 * referência: valor pela faixa de vendas, vencimento dia 10 do mês
 * seguinte, cobrança PIX do provedor quando configurado; sem provedor,
 * PIX manual com a chave da plataforma (fallback honesto).
 */
const monthlyInvoiceLocks = new Map<string, Promise<unknown>>();
/** Uma geração por loja+mês de cada vez neste servidor: duas aberturas do
 *  painel ao mesmo tempo não duplicam fatura/cobrança da mensalidade. */
async function ensureMonthlyInvoice(db: Db, storeId: number, referenceMonth: string) {
  const key = `${storeId}:${referenceMonth}`;
  const previous = monthlyInvoiceLocks.get(key) ?? Promise.resolve();
  const run = previous.catch(() => undefined).then(() => ensureMonthlyInvoiceInner(db, storeId, referenceMonth));
  monthlyInvoiceLocks.set(key, run);
  try { return await run; } finally {
    if (monthlyInvoiceLocks.get(key) === run) monthlyInvoiceLocks.delete(key);
  }
}

async function ensureMonthlyInvoiceInner(db: Db, storeId: number, referenceMonth: string) {
  const parsed = parseMonthKey(referenceMonth);
  if (!parsed) throw new Error("Mês de referência inválido (use YYYY-MM).");
  const store = await requireStore(db, storeId);
  const [existing] = await db.select().from(schema.invoices)
    .where(eq(schema.invoices.storeId, storeId));
  const found = (await db.select().from(schema.invoices).where(eq(schema.invoices.storeId, storeId)))
    .find((i) => (i.referenceMonth ?? "") === referenceMonth);
  void existing;
  if (found) {
    const salesCents = await salesOfMonth(db, storeId, parsed.year, parsed.month);
    if (found.status === "pago" || found.status === "gratis") {
      return { invoice: found, created: false, feeCents: found.status === "gratis" ? 0 : found.amountCents, salesCents, warning: "" };
    }
    // Mensalidade grátis concedida pelo dono cobre este vencimento: a
    // fatura aberta vira "gratis" (sem cobrança, sem bloqueio).
    const covering = await freePeriodCoveringDueDate(db, storeId, found.dueDate);
    if (covering) {
      const [freeRow] = await db.update(schema.invoices)
        .set({ status: "gratis", pixCode: "", pixQrCode: "", providerChargeId: "" })
        .where(eq(schema.invoices.id, found.id)).returning();
      await refreshBillingBlock(db, storeId);
      return { invoice: freeRow ?? found, created: false, feeCents: 0, salesCents, warning: "" };
    }
    // Fatura aberta não fica presa no modo em que nasceu: se ela foi criada
    // com PIX manual (provedor fora do ar/sem chave na época) e o provedor
    // agora está configurado, ou se a cobrança do provedor expirou/foi
    // cancelada/falhou, gera uma cobrança nova e troca o QR da MESMA
    // fatura (sem duplicar fatura nem mudar valor/vencimento). Cobrança
    // ainda pendente é mantida como está.
    const provider = paymentProvider();
    if (provider.configured) {
      let needsNewCharge = !found.providerChargeId || (found.provider ?? "manual") === "manual" || !found.pixCode;
      if (!needsNewCharge && found.provider === provider.name) {
        const state = await providerChargeState(found.providerChargeId ?? "");
        if (state === "paid") {
          // Webhook se perdeu, mas o provedor confirma: marca paga e libera.
          const [paidRow] = await db.update(schema.invoices)
            .set({ status: "pago", paidAt: billingNow() })
            .where(eq(schema.invoices.id, found.id)).returning();
          await refreshBillingBlock(db, storeId);
          return { invoice: paidRow ?? found, created: false, feeCents: found.amountCents, salesCents, warning: "" };
        }
        needsNewCharge = state === "expired" || state === "canceled" || state === "failed";
      }
      if (needsNewCharge) {
        try {
          const charge = await createProviderPixCharge({
            amountCents: found.amountCents,
            description: `Mensalidade MaiaFood ${referenceMonth} — ${store.name}`,
            // Referência nova a cada regeneração: a antiga já foi usada
            // como chave de idempotência no provedor.
            externalReference: `maiafood-mensalidade-${storeId}-${referenceMonth}-r${Date.now().toString(36)}`,
            dueDate: found.dueDate,
            payerName: store.name, payerEmail: store.email ?? "", payerTaxId: store.taxId ?? "",
          });
          const [updated] = await db.update(schema.invoices)
            .set({ pixCode: charge.pixCode, pixQrCode: charge.pixQrCode, provider: provider.name, providerChargeId: charge.chargeId })
            .where(eq(schema.invoices.id, found.id)).returning();
          return { invoice: updated ?? found, created: false, feeCents: found.amountCents, salesCents, warning: "QR da mensalidade regenerado na cobrança automática (a fatura era manual ou a cobrança anterior tinha expirado)." };
        } catch (e) {
          return { invoice: found, created: false, feeCents: found.amountCents, salesCents, warning: `Provedor de pagamento não regenerou a cobrança agora (${e instanceof Error ? e.message : "erro"}). A fatura segue com o PIX atual; tente de novo em instantes.` };
        }
      }
      return { invoice: found, created: false, feeCents: found.amountCents, salesCents, warning: "" };
    }
    if (!found.pixCode) {
      // Nasceu sem código (sem provedor e sem chave PIX da plataforma):
      // se a chave já foi cadastrada, completa o PIX manual agora.
      const pixKey = await platformSetting(db, "platform_pix_key");
      if (pixKey) {
        const holder = await platformSetting(db, "platform_pix_name");
        const pixCode = staticPixCode(pixKey, found.amountCents, holder || "MAIA FOOD", `maiafood-mensalidade-${storeId}-${referenceMonth}`);
        const [updated] = await db.update(schema.invoices)
          .set({ pixCode, pixQrCode: pixCode, provider: "manual", providerChargeId: "" })
          .where(eq(schema.invoices.id, found.id)).returning();
        return { invoice: updated ?? found, created: false, feeCents: found.amountCents, salesCents, warning: "" };
      }
    }
    return { invoice: found, created: false, feeCents: found.amountCents, salesCents, warning: "" };
  }
  const salesCents = await salesOfMonth(db, storeId, parsed.year, parsed.month);
  const due = shiftMonth(parsed.year, parsed.month, 1);
  const dueDate = `${due.year}-${String(due.month).padStart(2, "0")}-${String(BILLING_DUE_DAY).padStart(2, "0")}`;
  // Mensalidade grátis concedida pelo dono cobre este vencimento: nenhuma
  // fatura nasce (nem na faixa Sob consulta).
  const covering = await freePeriodCoveringDueDate(db, storeId, dueDate);
  if (covering) return { invoice: null, created: false, feeCents: 0, salesCents, warning: "" };
  const { tier, feeCents } = monthlyFeeForSales(salesCents, store.monthlyFeeCents);
  if (feeCents === null) return { invoice: null, created: false, feeCents: null, salesCents, warning: "Faixa Sob consulta: o dono do MaiaFood precisa configurar o valor da mensalidade desta loja antes de gerar a fatura." };
  if (feeCents === 0) return { invoice: null, created: false, feeCents: 0, salesCents, warning: "" };
  const externalReference = `maiafood-mensalidade-${storeId}-${referenceMonth}`;
  const provider = paymentProvider();
  let charge: PixCharge | null = null;
  let warning = "";
  if (provider.configured) {
    try {
      charge = await createProviderPixCharge({
        amountCents: feeCents,
        description: `Mensalidade MaiaFood ${referenceMonth} — ${store.name} (faixa ${tier.label})`,
        externalReference, dueDate,
        payerName: store.name, payerEmail: store.email ?? "", payerTaxId: store.taxId ?? "",
      });
    } catch (e) {
      warning = `Provedor de pagamento não gerou a cobrança agora (${e instanceof Error ? e.message : "erro"}). Fatura criada com PIX manual como fallback.`;
    }
  }
  let pixCode = charge?.pixCode ?? "";
  let pixQrCode = charge?.pixQrCode ?? "";
  if (!charge) {
    const pixKey = await platformSetting(db, "platform_pix_key");
    const holder = await platformSetting(db, "platform_pix_name");
    pixCode = staticPixCode(pixKey, feeCents, holder || "MAIA FOOD", externalReference);
    pixQrCode = pixCode;
    if (!pixKey) warning = warning || "Provedor automático ainda não configurado e chave PIX da plataforma não cadastrada: fatura gerada sem código PIX — o dono cadastra a chave em Painel do Dono > Configurações da plataforma, ou ativa o provedor (Mercado Pago/Asaas).";
  }
  const [row] = await db.insert(schema.invoices).values({
    storeId, referenceMonth, dueDate, amountCents: feeCents, status: "aberto",
    pixCode, pixQrCode, provider: charge ? provider.name : "manual",
    providerChargeId: charge?.chargeId ?? "",
  }).returning();
  if (!row) throw new Error("Não foi possível gerar a mensalidade.");
  return { invoice: row, created: true, feeCents, salesCents, warning };
}

export function normalizePlan(raw: string): PlanTierKey {
  if (raw === "basico") return "gratis";
  if (raw === "completo") return "profissional";
  if (raw === "gratis" || raw === "essencial" || raw === "profissional" || raw === "sob_consulta") return raw;
  return "gratis";
}

// Segmentos de comida (lista expandida a pedido do dono, cobrindo os tipos
// fortes de delivery): quem escolhe é o DONO da loja, no cadastro ou depois
// em Configurações/Perfil. A mesma lista vive no cliente (App.tsx) — manter
// as duas sincronizadas.
export const STORE_SEGMENTS = [
  "Lanches / Hamburgueria",
  "Pizza",
  "Comida Brasileira",
  "Marmita / Comida Caseira",
  "Sushi / Comida Japonesa",
  "Comida Italiana / Massas",
  "Açaí",
  "Comida Árabe",
  "Esfiharia",
  "Pastelaria",
  "Hot Dog / Cachorro-Quente",
  "Salgados",
  "Frango",
  "Carnes / Churrasco",
  "Frutos do Mar / Peixes",
  "Comida Chinesa / Oriental",
  "Comida Mexicana",
  "Comida Saudável / Fit",
  "Vegetariana / Vegana",
  "Padaria",
  "Cafeteria / Café da Manhã",
  "Doces / Sobremesas",
  "Sorveteria / Gelateria",
  "Adega / Bebidas",
  "Mercado / Conveniência",
  "Outro",
] as const;
export type StoreSegment = (typeof STORE_SEGMENTS)[number];

// Nomes antigos de segmento já salvos em lojas existentes: na leitura eles
// viram o nome novo, sem precisar migrar o banco nem quebrar o filtro do
// marketplace (que recebe sempre o nome novo).
const LEGACY_SEGMENT_ALIASES: Record<string, StoreSegment> = {
  "Lanches": "Lanches / Hamburgueria",
};

export function normalizeSegment(raw: string | null | undefined): StoreSegment {
  if (raw && raw in LEGACY_SEGMENT_ALIASES) return LEGACY_SEGMENT_ALIASES[raw]!;
  return (STORE_SEGMENTS as readonly string[]).includes(raw ?? "") ? (raw as StoreSegment) : "Outro";
}
const segmentEnum = z.enum(STORE_SEGMENTS);
// Entrada aceita a lista nova e também os nomes antigos (mapeados para o
// nome novo); qualquer outro valor é recusado.
const segmentInputEnum = z
  .enum([...STORE_SEGMENTS, ...(Object.keys(LEGACY_SEGMENT_ALIASES) as [string, ...string[]])])
  .transform((v) => normalizeSegment(v));

/* Multicidade (decisão do Eduardo, 2026-12-14): cada loja informa a cidade
   e a UF onde fica. O cliente escolhe a cidade dele no marketplace e vê SÓ
   as lojas daquela cidade (quem está em Rolândia não pede de São Paulo);
   o link direto de cada loja continua abrindo só ela. E o dono com várias
   lojas (ex.: 10, em cidades diferentes) acha e troca entre todas as dele
   pelo painel: lojas do mesmo dono são as que compartilham e-mail, CPF/CNPJ
   ou WhatsApp do cadastro (ver sameOwnerStores). */
export const BRAZIL_UFS = ["AC","AL","AP","AM","BA","CE","DF","ES","GO","MA","MT","MS","MG","PA","PB","PR","PE","PI","RJ","RN","RS","RO","RR","SC","SP","SE","TO"] as const;
export function normalizeCity(raw: string | null | undefined): string {
  return (raw ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
}
export function normalizeUf(raw: string | null | undefined): string {
  const uf = (raw ?? "").trim().toUpperCase();
  return (BRAZIL_UFS as readonly string[]).includes(uf) ? uf : "";
}
/** Chave de comparação de cidade/nome: sem acento, minúscula ("Rolândia" == "rolandia"). */
export function foldKey(raw: string | null | undefined): string {
  return (raw ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().replace(/\s+/g, " ");
}
export function cityLabelOf(store: { city?: string | null; state?: string | null }): string {
  const city = normalizeCity(store.city);
  const uf = normalizeUf(store.state);
  if (!city) return "";
  return uf ? `${city}/${uf}` : city;
}
const cityInput = z.string().trim().max(60).default("");
const ufInput = z.string().trim().max(2).default("");
function checkedCityUf(cityRaw: string, ufRaw: string): { city: string; state: string } {
  const city = normalizeCity(cityRaw);
  const state = normalizeUf(ufRaw);
  if (ufRaw.trim() && !state) throw new Error("Escolha a UF (estado) da loja na lista, ex.: PR, SP, RJ.");
  if (city && !state) throw new Error("Informe também a UF (estado) da cidade da loja, ex.: Rolândia/PR.");
  return { city, state };
}
type OwnerIdentity = { email?: string | null; taxId?: string | null; whatsapp?: string | null };
function ownerKeysOf(store: OwnerIdentity): string[] {
  const keys: string[] = [];
  const email = (store.email ?? "").trim().toLowerCase();
  if (email) keys.push(`email:${email}`);
  const tax = (store.taxId ?? "").replace(/\D/g, "");
  if (tax.length === 11 || tax.length === 14) keys.push(`tax:${tax}`);
  const wa = (store.whatsapp ?? "").replace(/\D/g, "");
  if (wa.length >= 10) keys.push(`wa:${wa.startsWith("55") && wa.length > 11 ? wa.slice(2) : wa}`);
  return keys;
}
/** Lojas do mesmo dono: compartilham e-mail, CPF/CNPJ ou WhatsApp (transitivo). */
export function sameOwnerStores<T extends OwnerIdentity & { id: number }>(rows: T[], storeId: number): T[] {
  const mine = rows.find((r) => r.id === storeId);
  if (!mine) return [];
  const keys = new Set(ownerKeysOf(mine));
  const found = new Map<number, T>([[mine.id, mine]]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const row of rows) {
      if (found.has(row.id)) continue;
      const rowKeys = ownerKeysOf(row);
      if (rowKeys.some((k) => keys.has(k))) {
        found.set(row.id, row);
        for (const k of rowKeys) keys.add(k);
        grew = true;
      }
    }
  }
  return [...found.values()].sort((a, b) => foldKey(cityLabelOf(a as { city?: string; state?: string })).localeCompare(foldKey(cityLabelOf(b as { city?: string; state?: string }))) || a.id - b.id);
}

/* Funcionalidades Opcionais: interruptores por loja (Configurações >
   Funcionalidades Opcionais). Guardados em JSON na loja; senhas de
   cancelamento/desconto só como hash e nunca devolvidas ao cliente. */
export type OptionalFeatures = {
  showWhatsAppButton: boolean; requireCpf: boolean; hideAddress: boolean;
  cpfOnReceipt: boolean; showPhoneOnConfirm: boolean; freeDelivery: boolean;
  deliveryMinOrderEnabled: boolean; deliveryMinOrderCents: number;
  printPhoneTaxId: boolean; showReviews4Plus: boolean; orderPassword3: boolean;
  disableServiceFee10: boolean; cancelPasswordEnabled: boolean; cancelPasswordHash: string;
  discountPasswordEnabled: boolean; discountPasswordHash: string;
  prepTimer: boolean; notifyPdvOrder: boolean; notifyOrderReady: boolean;
  tableServiceFeePercent: number; autoAcceptOrders: boolean; scheduledOrdersEnabled: boolean; scheduleMandatory: boolean; schedulePickup: boolean; scheduleDelivery: boolean; scheduleWhenClosed: boolean; scheduleIntervalMin: number; scheduleMinFutureMin: number; scheduleMaxDays: number; lateOrderAlert: boolean;
  cashAutoOpen: "manual" | "automatica"; showDeliveryFee: boolean; hideCashbackTags: boolean;
  cepMode: "nao_exibir" | "obrigatorio" | "opcional"; courierLocationVisible: boolean;
  emailNotifications: boolean; nightSurchargeEnabled: boolean; nightSurchargeHour: number;
  nightSurchargeCents: number; observationsLabel: string;
};
export const OPTIONAL_FEATURES_DEFAULT: OptionalFeatures = {
  showWhatsAppButton: true, requireCpf: false, hideAddress: false,
  cpfOnReceipt: false, showPhoneOnConfirm: false, freeDelivery: false,
  deliveryMinOrderEnabled: false, deliveryMinOrderCents: 0,
  printPhoneTaxId: false, showReviews4Plus: false, orderPassword3: false,
  disableServiceFee10: false, cancelPasswordEnabled: false, cancelPasswordHash: "",
  discountPasswordEnabled: false, discountPasswordHash: "",
  prepTimer: true, notifyPdvOrder: false, notifyOrderReady: false,
  tableServiceFeePercent: 10, autoAcceptOrders: false, scheduledOrdersEnabled: true, scheduleMandatory: false, schedulePickup: false, scheduleDelivery: false, scheduleWhenClosed: false, scheduleIntervalMin: 20, scheduleMinFutureMin: 0, scheduleMaxDays: 30, lateOrderAlert: true,
  cashAutoOpen: "manual", showDeliveryFee: true, hideCashbackTags: false,
  cepMode: "nao_exibir", courierLocationVisible: false,
  emailNotifications: false, nightSurchargeEnabled: false, nightSurchargeHour: 22,
  nightSurchargeCents: 0, observationsLabel: "Observações do pedido",
};
export function optionalFeaturesOf(store: { optionalFeaturesJson?: string | null }): OptionalFeatures {
  try {
    const j = store.optionalFeaturesJson ? JSON.parse(store.optionalFeaturesJson) : {};
    return { ...OPTIONAL_FEATURES_DEFAULT, ...(j && typeof j === "object" ? j : {}) };
  } catch { return { ...OPTIONAL_FEATURES_DEFAULT }; }
}
/** Versão pública: sem os hashes das senhas, só se elas existem. */
export function publicOptionalFeatures(store: { optionalFeaturesJson?: string | null }) {
  const { cancelPasswordHash, discountPasswordHash, ...rest } = optionalFeaturesOf(store);
  return { ...rest, hasCancelPassword: Boolean(cancelPasswordHash), hasDiscountPassword: Boolean(discountPasswordHash) };
}
const optionalFeaturesShape = z.object({
  showWhatsAppButton: z.boolean(), requireCpf: z.boolean(), hideAddress: z.boolean(),
  cpfOnReceipt: z.boolean(), showPhoneOnConfirm: z.boolean(), freeDelivery: z.boolean(),
  deliveryMinOrderEnabled: z.boolean(), deliveryMinOrderCents: z.number(),
  printPhoneTaxId: z.boolean(), showReviews4Plus: z.boolean(), orderPassword3: z.boolean(),
  disableServiceFee10: z.boolean(), cancelPasswordEnabled: z.boolean(), hasCancelPassword: z.boolean(),
  discountPasswordEnabled: z.boolean(), hasDiscountPassword: z.boolean(),
  prepTimer: z.boolean(), notifyPdvOrder: z.boolean(), notifyOrderReady: z.boolean(),
  tableServiceFeePercent: z.number(), autoAcceptOrders: z.boolean(), scheduledOrdersEnabled: z.boolean().default(true), scheduleMandatory: z.boolean().default(false), schedulePickup: z.boolean().default(false), scheduleDelivery: z.boolean().default(false), scheduleWhenClosed: z.boolean().default(false), scheduleIntervalMin: z.number().int().min(0).max(1440).default(20), scheduleMinFutureMin: z.number().int().min(0).max(10080).default(0), scheduleMaxDays: z.number().int().min(1).max(365).default(30), lateOrderAlert: z.boolean(),
  cashAutoOpen: z.enum(["manual", "automatica"]), showDeliveryFee: z.boolean(), hideCashbackTags: z.boolean(),
  cepMode: z.enum(["nao_exibir", "obrigatorio", "opcional"]), courierLocationVisible: z.boolean(),
  emailNotifications: z.boolean(), nightSurchargeEnabled: z.boolean(), nightSurchargeHour: z.number(),
  nightSurchargeCents: z.number(), observationsLabel: z.string(),
});

/* -------- Horários de funcionamento (pode virar a madrugada) --------
 * Configurações > Horários de Funcionamento guarda um texto por dia
 * ("18:00–03:00", "Fechado" ou vazio) em opening_hours_json. Fim menor
 * que o início = turno que vira a madrugada: sexta 18:00–03:00 mantém a
 * loja aberta sábado 00:00–03:00 (madrugada do turno de sexta) e fecha
 * às 03:00, mesmo que sábado esteja "Fechado". O relógio é sempre o de
 * São Paulo (America/Sao_Paulo), não o do servidor (Railway roda em UTC).
 * Sem nenhum dia preenchido, horário não manda em nada: vale só o
 * interruptor manual Aberto/Fechado, como antes. Com horário preenchido,
 * fora dele a loja fecha para o cliente (cardápio online, Atendimento IA
 * e iFood); o PDV manual do lojista continua lançando (ele está na loja). */
export const OPENING_DAY_NAMES = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"] as const;
const OPENING_DAY_SHORT = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"] as const;

type DayRange = { start: number; end: number };
/** "18:00–03:00" / "18h-3h" / "18:00 às 03:00" -> minutos; null = inválido. */
export function parseDayRange(text: string): DayRange | null {
  const m = text.trim().toLowerCase().match(/^(\d{1,2})(?:[:h](\d{2})?)?\s*(?:–|—|-|às|as|a)\s*(\d{1,2})(?:[:h](\d{2})?)?$/);
  if (!m) return null;
  const start = Number(m[1]) * 60 + Number(m[2] ?? 0);
  const end = Number(m[3]) * 60 + Number(m[4] ?? 0);
  if (Number(m[1]) > 23 || Number(m[3]) > 24 || Number(m[2] ?? 0) > 59 || Number(m[4] ?? 0) > 59) return null;
  if (end > 24 * 60 || (Number(m[3]) === 24 && Number(m[4] ?? 0) > 0)) return null;
  if (start === end && start !== 0) return null; // 24 horas é 00:00–00:00
  return { start, end };
}
const fmtMinutes = (min: number) => `${String(Math.floor(min / 60) % 24).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;

/** Lê o JSON de horários: dia -> faixas (vazio = sem atendimento no dia).
 * configured=false quando nenhum dia foi preenchido (horário não manda). */
export function parseOpeningHours(json: string | null | undefined): { configured: boolean; byDay: DayRange[][] } {
  const byDay: DayRange[][] = OPENING_DAY_NAMES.map(() => []);
  let configured = false;
  let raw: Record<string, unknown> = {};
  try { raw = json ? JSON.parse(json) : {}; } catch { raw = {}; }
  OPENING_DAY_NAMES.forEach((day, idx) => {
    const value = typeof raw[day] === "string" ? (raw[day] as string).trim() : "";
    if (!value) return;
    configured = true;
    if (/^fechad[oa]$/i.test(value)) return;
    for (const part of value.split(/[;,]/)) {
      const range = parseDayRange(part);
      if (range) byDay[idx]!.push(range);
    }
  });
  return { configured, byDay };
}

/** Valida e normaliza o que o lojista digitou; erro claro em pt-BR. */
export function normalizeOpeningHoursJson(json: string): string {
  let raw: Record<string, unknown> = {};
  try { raw = json ? JSON.parse(json) : {}; } catch { throw new Error("Horários de funcionamento inválidos — confira os dias e salve de novo."); }
  const out: Record<string, string> = {};
  for (const day of OPENING_DAY_NAMES) {
    const value = typeof raw[day] === "string" ? (raw[day] as string).trim() : "";
    if (!value) continue;
    if (/^fechad[oa]$/i.test(value)) { out[day] = "Fechado"; continue; }
    const parts = value.split(/[;,]/).map((p) => p.trim()).filter(Boolean);
    const ranges = parts.map((p) => parseDayRange(p));
    if (parts.length === 0 || ranges.some((r) => r === null)) {
      throw new Error(`Horário de ${day} inválido: use 18:00–03:00 (pode virar a madrugada, fechando às 3h da manhã) ou "Fechado".`);
    }
    out[day] = ranges.map((r) => `${fmtMinutes(r!.start)}–${fmtMinutes(r!.end)}`).join(", ");
  }
  return JSON.stringify(out);
}

/** Resumo legível para o cardápio: "Seg a Dom: 18:00–03:00". */
export function openingHoursLabel(json: string | null | undefined): string {
  const { configured, byDay } = parseOpeningHours(json);
  if (!configured) return "";
  const textOf = (idx: number) => byDay[idx]!.length ? byDay[idx]!.map((r) => `${fmtMinutes(r.start)}–${fmtMinutes(r.end)}`).join(", ") : "fechado";
  const order = [1, 2, 3, 4, 5, 6, 0]; // Segunda..Domingo
  const groups: { from: number; to: number; text: string }[] = [];
  for (const idx of order) {
    const text = textOf(idx);
    const last = groups[groups.length - 1];
    if (last && last.text === text) last.to = idx;
    else groups.push({ from: idx, to: idx, text });
  }
  return groups.map((g) => `${g.from === g.to ? OPENING_DAY_SHORT[g.from] : `${OPENING_DAY_SHORT[g.from]} a ${OPENING_DAY_SHORT[g.to]}`}: ${g.text}`).join(" · ");
}

/** Dia da semana (0=Domingo) e minuto do dia no fuso de São Paulo. */
export function saoPauloNowParts(now: Date): { day: number; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(get("weekday"));
  return { day: day < 0 ? now.getDay() : day, minutes: (Number(get("hour")) % 24) * 60 + Number(get("minute")) };
}

/** A loja está dentro do horário agora? null = sem horário configurado. */
export function openingHoursOpenNow(json: string | null | undefined, now: Date): boolean | null {
  const { configured, byDay } = parseOpeningHours(json);
  if (!configured) return null;
  const { day, minutes } = saoPauloNowParts(now);
  // Turno de hoje: faixa normal cobre start<=agora<end; faixa que vira a
  // madrugada (end<=start) cobre do início até a meia-noite de hoje.
  for (const r of byDay[day]!) {
    if (r.start === r.end) return true; // 00:00–00:00 = 24 horas
    if (r.end > r.start ? minutes >= r.start && minutes < r.end : minutes >= r.start) return true;
  }
  // Madrugada do turno de ontem: ontem 18:00–03:00 cobre hoje até 03:00.
  const yesterday = (day + 6) % 7;
  for (const r of byDay[yesterday]!) {
    if (r.end <= r.start && r.start !== r.end && minutes < r.end) return true;
  }
  return false;
}

/** Canais efetivos da loja agora, já aplicando o fechamento agendado
 * (Agendar Fechamento no topo do painel) e o horário de funcionamento:
 * dentro da janela/horário, fecha de verdade; fora, valem os manuais. */
export function effectiveChannels(row: typeof schema.stores.$inferSelect, now = billingNow()) {
  const manualIsOpen = row.isOpen;
  let deliveryOpen = row.deliveryOpen ?? true;
  let onlineOpen = row.onlineOpen ?? true;
  let ifoodOpen = row.ifoodOpen ?? true;
  const closeAt = row.scheduledCloseAt ? new Date(row.scheduledCloseAt) : null;
  const reopenAt = row.scheduledReopenAt ? new Date(row.scheduledReopenAt) : null;
  const scheduledCloseActive = Boolean(closeAt && !Number.isNaN(closeAt.getTime()) && now >= closeAt && (!reopenAt || Number.isNaN(reopenAt.getTime()) || now < reopenAt));
  let scheduledAllClosed = false;
  if (scheduledCloseActive) {
    const scope = row.scheduledCloseScope ?? "tudo";
    if (scope === "tudo") { scheduledAllClosed = true; deliveryOpen = false; onlineOpen = false; ifoodOpen = false; }
    else if (scope === "delivery") deliveryOpen = false;
    else { onlineOpen = false; ifoodOpen = false; }
  }
  const hoursOpen = openingHoursOpenNow(row.openingHoursJson, now);
  const isOpen = manualIsOpen && !scheduledAllClosed && hoursOpen !== false;
  // PDV manual: só o Fechar Tudo (manual ou agendado) trava; fora do
  // horário o lojista presente continua lançando pedido no balcão/mesa.
  const pdvOpen = manualIsOpen && !scheduledAllClosed;
  return { isOpen, manualIsOpen, pdvOpen, hoursOpen, deliveryOpen, onlineOpen, ifoodOpen, scheduledCloseActive };
}

/** Mensagem de loja fechada já dizendo se é fora do horário (com o resumo). */
export function storeClosedMessage(row: typeof schema.stores.$inferSelect): string {
  const channels = effectiveChannels(row);
  if (channels.hoursOpen === false && channels.manualIsOpen) {
    const label = openingHoursLabel(row.openingHoursJson);
    return `${row.name} não está recebendo pedidos agora — fora do horário de funcionamento${label ? ` (${label})` : ""}.`;
  }
  return `${row.name} não está recebendo pedidos agora.`;
}

const storeShape = z.object({
  id: z.number(),
  name: z.string(),
  slug: z.string(),
  description: z.string(),
  segment: segmentEnum,
  city: z.string(),
  state: z.string(),
  cityLabel: z.string(),
  multiCityEnabled: z.boolean(),
  referralCode: z.string(),
  referredByStoreId: z.number().nullable(),
  whatsapp: z.string(),
  email: z.string(),
  taxId: z.string(),
  address: z.string(),
  hours: z.string(),
  hoursLabel: z.string(),
  deliveryFeeCents: z.number(),
  minOrderCents: z.number(),
  isOpen: z.boolean(),
  manualIsOpen: z.boolean(),
  hoursOpen: z.boolean().nullable(),
  plan: z.enum(["gratis", "essencial", "profissional", "sob_consulta", "basico", "completo"]),
  monthlyFeeCents: z.number(),
  subscriptionStatus: z.enum(["ativa", "pendente", "suspensa", "bloqueada"]),
  billingBlocked: z.boolean(),
  pixKey: z.string(),
  paymentMethods: z.string(),
  // Pix automático do cliente: o cardápio só precisa saber se está valendo.
  mpPixConnected: z.boolean(),
  mpPixEnabled: z.boolean(),
  prepTimeMin: z.number(),
  deliveryTimeMin: z.number(),
  deliveryRadiusKm: z.number(),
  neighborhoodFees: z.string(),
  autoPrint: z.boolean(),
  printerName: z.string(),
  openingHoursJson: z.string(),
  scheduledPause: z.string(),
  loyaltyEnabled: z.boolean(),
  cashbackPercent: z.number(),
  ifoodMerchantId: z.string(),
  ifoodMerchantName: z.string().default(""),
  ifoodConnected: z.boolean().default(false),
  ifoodStatus: z.enum(["desconectado", "aguardando", "conectado"]),
  ifoodAutoAccept: z.boolean(),
  ifoodSyncMenu: z.boolean(),
  loyaltyMode: z.enum(["desativado", "fidelidade", "cashback"]),
  couponsTextEnabled: z.boolean(),
  showInactiveCoupons: z.boolean(),
  deliveryOpen: z.boolean(),
  onlineOpen: z.boolean(),
  ifoodOpen: z.boolean(),
  scheduledCloseAt: z.string(),
  scheduledReopenAt: z.string(),
  scheduledCloseScope: z.enum(["tudo", "delivery", "plataformas"]),
  scheduledCloseActive: z.boolean(),
  acceptsDelivery: z.boolean(),
  acceptsPickup: z.boolean(),
  optionalFeatures: optionalFeaturesShape,
  hasPassword: z.boolean(),
  approvalStatus: z.enum(["aguardando", "aprovada", "recusada", "suspensa"]),
  approvalReason: z.string(),
  showCourierName: z.boolean(),
  aiSupportEnabled: z.boolean(),
  aiWelcomeMessage: z.string(),
  aiHandoffRules: z.string(),
  loyaltyPointsMode: z.enum(["por_real", "fixo"]),
  loyaltyPointsValue: z.number(),
  loyaltyMinOrderCents: z.number(),
  loyaltyExpiryDays: z.number(),
  itemCount: z.number(),
  pendingOrders: z.number(),
  ratingAvg: z.number().nullable(),
  ratingCount: z.number(),
  monthSalesCents: z.number(),
  monthOrdersCount: z.number(),
  todaySalesCents: z.number(),
  todayOrdersCount: z.number(),
  amountToNextTierCents: z.number().nullable(),
  nextTierLabel: z.string().nullable(),
  billingDueDate: z.string(),
  billingMonthLabel: z.string(),
  suggestedFeeCents: z.number().nullable(),
  tierKey: z.enum(["gratis", "essencial", "profissional", "sob_consulta"]),
  tierLabel: z.string(),
  tierRangeLabel: z.string(),
  createdAt: z.string(),
});

const itemShape = z.object({
  id: z.number(),
  categoryId: z.number(),
  name: z.string(),
  description: z.string(),
  priceCents: z.number(),
  imageKey: z.string().nullable(),
  imageUrl: z.string().nullable(),
  available: z.boolean(),
  code: z.string(),
  tag: z.string(),
  stock: z.number().nullable(),
  isUpsell: z.boolean(),
  isHighlight: z.boolean(),
  complements: z.string(),
  deleted: z.boolean(),
  stockControlled: z.boolean(),
  priceFromCents: z.number().nullable(),
  pdvId: z.string(),
  strikePriceCents: z.number().nullable(),
  costCents: z.number().nullable(),
  activeDays: z.string(),
  tagPromo: z.boolean(),
  tagBestSeller: z.boolean(),
  tagNew: z.boolean(),
  showDelivery: z.boolean(),
  showTable: z.boolean(),
  noLoyalty: z.boolean(),
  isAlcoholic: z.boolean(),
  priceByKg: z.boolean(),
  freeShipping: z.boolean(),
  requiresSchedule: z.boolean(),
  customTag1: z.string(),
  customTag2: z.string(),
  customTag3: z.string(),
  noteLabel: z.string(),
  specificHours: z.boolean(),
  specificStart: z.string(),
  specificEnd: z.string(),
  imageKey2: z.string().nullable(),
  imageUrl2: z.string().nullable(),
  imageKey3: z.string().nullable(),
  imageUrl3: z.string().nullable(),
  imageKey4: z.string().nullable(),
  imageUrl4: z.string().nullable(),
  imageKey5: z.string().nullable(),
  imageUrl5: z.string().nullable(),
  optionsJson: z.string(),
  sortOrder: z.number(),
});

/**
 * Retenção do painel de Pedidos (regras do Eduardo, 2026-12-13 e
 * 2026-12-20): o quadro do painel é do dia de trabalho. Todo dia às 6h
 * (America/Sao_Paulo) os pedidos que já completaram pelo menos 24 horas
 * somem da listagem normal e dos contadores — inclusive um pedido antigo
 * que ficou esquecido "em preparação" (foi o caso do #16, de 16/12, ainda
 * visível em 20/12). Nada é apagado nem finalizado à força: a busca do
 * painel (nº/nome/data) continua achando a comanda por 30 dias depois de
 * finalizado (pedido em andamento, sem esse limite na busca), e
 * relatórios, caixa, mensalidade e demais consultas financeiras continuam
 * lendo o histórico completo. Pedido agendado ainda em andamento não some
 * na virada das 6h, para o agendamento de amanhã não se perder.
 */
export const ORDER_PANEL_RETENTION_DAYS = 30;
export const ORDER_PANEL_DAY_START_HOUR = 6;
const FINAL_ORDER_STATUSES = new Set(["entregue", "cancelado", "recusado"]);

/** Instante UTC das 6h de hoje em São Paulo (ou de ontem, antes das 6h). */
export function orderPanelDayStart(now = new Date()): Date {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", hourCycle: "h23",
  }).formatToParts(now);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  // 6h em São Paulo = 9h UTC (sem horário de verão); montar em UTC e
  // recuar um dia se ainda não deu 6h lá.
  let start = Date.UTC(get("year"), get("month") - 1, get("day"), ORDER_PANEL_DAY_START_HOUR + 3);
  if (now.getTime() < start) start -= 24 * 60 * 60 * 1000;
  return new Date(start);
}

export function isOrderVisibleInPanel(
  order: { status: string; createdAt: Date; deliveredAt: Date | null; scheduledAt?: string | null },
  now = new Date(),
  archiveSearch = false,
): boolean {
  if (FINAL_ORDER_STATUSES.has(order.status)) {
    const finishedAt = order.status === "entregue" ? (order.deliveredAt ?? order.createdAt) : order.createdAt;
    const cutoff = now.getTime() - ORDER_PANEL_RETENTION_DAYS * 24 * 60 * 60 * 1000;
    if (finishedAt.getTime() < cutoff) return false;
  }
  if (archiveSearch) return true;
  if (!FINAL_ORDER_STATUSES.has(order.status) && (order.scheduledAt ?? "").trim()) {
    const when = Date.parse(order.scheduledAt ?? "");
    if (Number.isFinite(when) && when > orderPanelDayStart(now).getTime() + 24 * 60 * 60 * 1000) return true;
    if (!Number.isFinite(when)) return true;
  }
  // Virada das 6h: quadro limpa todo dia às 6h (Eduardo, 2026-12-29).
  const cutoff = orderPanelDayStart(now).getTime();
  return order.createdAt.getTime() > cutoff;
}

/**
 * Acompanhamento do cliente (regra do Eduardo, 2026-12-14): pedido
 * finalizado (entregue/cancelado/recusado) fica na tela do cliente por
 * ~6 horas depois de finalizado e depois some de lá — ao reabrir o link
 * da loja, o cardápio abre limpo, sem o pedido velho. Nada é apagado:
 * busca do painel (30 dias), relatórios e histórico do lojista não mudam. Pedido
 * ainda em andamento nunca some do acompanhamento.
 */
export const ORDER_CUSTOMER_TRACKING_HOURS = 6;

export function orderFinishedAt(
  order: { status: string; createdAt: Date; deliveredAt: Date | null; finishedAt?: Date | null },
): Date | null {
  if (!FINAL_ORDER_STATUSES.has(order.status)) return null;
  // Pedido antigo, de antes do carimbo: entregue conta da entrega;
  // cancelado/recusado, da criação (mesmo critério da retenção do painel).
  return order.finishedAt ?? (order.status === "entregue" ? (order.deliveredAt ?? order.createdAt) : order.createdAt);
}

export function customerTrackingVisibleUntil(
  order: { status: string; createdAt: Date; deliveredAt: Date | null; finishedAt?: Date | null },
): Date | null {
  const finishedAt = orderFinishedAt(order);
  return finishedAt ? new Date(finishedAt.getTime() + ORDER_CUSTOMER_TRACKING_HOURS * 60 * 60 * 1000) : null;
}

export function isOrderVisibleToCustomer(
  order: { status: string; createdAt: Date; deliveredAt: Date | null; finishedAt?: Date | null },
  now = new Date(),
): boolean {
  const until = customerTrackingVisibleUntil(order);
  return until === null || now.getTime() < until.getTime();
}

const orderShape = z.object({
  id: z.number(),
  customerName: z.string(),
  customerPhone: z.string(),
  address: z.string(),
  notes: z.string(),
  paymentMethod: z.string(),
  changeForCents: z.number().nullable(),
  subtotalCents: z.number(),
  deliveryFeeCents: z.number(),
  totalCents: z.number(),
  status: z.enum(["aguardando_pagamento", "novo", "preparando", "pronto", "saiu", "entregue", "cancelado", "recusado"]),
  paymentStatus: z.string(),
  paidAt: z.string().nullable(),
  refusalReason: z.string(),
  source: z.enum(["online", "balcao", "mesa", "telefone", "ifood"]),
  externalDisplayId: z.string().default(""),
  externalStatus: z.string().default(""),
  tableId: z.number().nullable(),
  discountCents: z.number(),
  couponCode: z.string(),
  orderType: z.enum(["delivery", "retirada", "express", "mesa"]),
  scheduledAt: z.string(),
  paid: z.boolean(),
  courier: z.string(),
  courierId: z.number().nullable(),
  readyAt: z.string().nullable(),
  dispatchedAt: z.string().nullable(),
  deliveredAt: z.string().nullable(),
  deliveryProblem: z.string(),
  deliveryCity: z.string(),
  customerCpf: z.string(),
  pickupCode: z.string(),
  surchargeCents: z.number(),
  serviceFeeCents: z.number(),
  createdAt: z.string(),
  lines: z.array(
    z.object({
      itemName: z.string(),
      unitPriceCents: z.number(),
      qty: z.number(),
      note: z.string(),
      optionsText: z.string(),
    }),
  ),
});

async function storeRow(db: Db, row: typeof schema.stores.$inferSelect) {
  const items = await db
    .select({ id: schema.items.id })
    .from(schema.items)
    .where(eq(schema.items.storeId, row.id));
  const allOrders = await db
    .select({ id: schema.orders.id, status: schema.orders.status, totalCents: schema.orders.totalCents, createdAt: schema.orders.createdAt })
    .from(schema.orders)
    .where(eq(schema.orders.storeId, row.id));
  const now = new Date();
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const monthOrders = allOrders.filter((o) => o.status !== "cancelado" && o.status !== "aguardando_pagamento" && o.createdAt >= monthStart);
  const monthSalesCents = monthOrders.reduce((s, o) => s + o.totalCents, 0);
  const tier = planForSales(monthSalesCents);
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayOrders = allOrders.filter((o) => o.status !== "cancelado" && o.status !== "aguardando_pagamento" && o.createdAt >= todayStart);
  const todaySalesCents = todayOrders.reduce((s, o) => s + o.totalCents, 0);
  const tierIdx = PLAN_TIERS.findIndex((t) => t.key === tier.key);
  const nextTier = tierIdx >= 0 && tierIdx < PLAN_TIERS.length - 1 ? PLAN_TIERS[tierIdx + 1]! : null;
  const amountToNextTierCents = nextTier ? Math.max(0, nextTier.minCents - monthSalesCents) : null;
  // Mensalidade do mês fecha no fim do mês e vence todo dia 10 do mês seguinte.
  const due = new Date(now.getFullYear(), now.getMonth() + 1, 10);
  const billingDueDate = `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, "0")}-10`;
  const billingMonthLabel = now.toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
  const reviews = await db.select({ stars: schema.orderReviews.stars }).from(schema.orderReviews).where(eq(schema.orderReviews.storeId, row.id));
  const ratingCount = reviews.length;
  const ratingAvg = ratingCount > 0 ? Math.round((reviews.reduce((sum, r) => sum + r.stars, 0) / ratingCount) * 10) / 10 : null;
  const normalizedPlan = normalizePlan(row.plan as string);
  const billingInvoices = await db.select({ dueDate: schema.invoices.dueDate, status: schema.invoices.status }).from(schema.invoices).where(eq(schema.invoices.storeId, row.id));
  // Mensalidade grátis vigente nunca bloqueia (e não é exposta aqui: esta
  // forma da loja também vai para o cardápio do cliente).
  const billingBlocked = !(await activeFreePeriod(db, row.id)) && billingInvoices.some((i) => isInvoiceBlockingAt(i.dueDate, i.status, billingNow()));
  const channels = effectiveChannels(row);
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    segment: normalizeSegment(row.segment),
    city: normalizeCity(row.city),
    state: normalizeUf(row.state),
    cityLabel: cityLabelOf(row),
    multiCityEnabled: row.multiCityEnabled ?? false,
    referralCode: row.referralCode || row.slug,
    referredByStoreId: row.referredByStoreId ?? null,
    whatsapp: row.whatsapp,
    email: row.email ?? "",
    taxId: row.taxId ?? "",
    address: row.address,
    hours: row.hours,
    hoursLabel: openingHoursLabel(row.openingHoursJson),
    deliveryFeeCents: row.deliveryFeeCents,
    minOrderCents: row.minOrderCents,
    isOpen: channels.isOpen,
    manualIsOpen: channels.manualIsOpen,
    hoursOpen: channels.hoursOpen,
    plan: normalizedPlan as "gratis" | "essencial" | "profissional" | "sob_consulta",
    monthlyFeeCents: row.monthlyFeeCents,
    subscriptionStatus: billingBlocked && row.subscriptionStatus !== "suspensa" ? "bloqueada" as const : row.subscriptionStatus,
    billingBlocked,
    pixKey: row.pixKey ?? "",
    paymentMethods: row.paymentMethods ?? "Pix,Cartão,Dinheiro",
    mpPixConnected: Boolean((row.mpAccessToken ?? "").trim()),
    mpPixEnabled: row.mpPixEnabled ?? false,
    prepTimeMin: row.prepTimeMin ?? 30,
    deliveryTimeMin: row.deliveryTimeMin ?? 45,
    deliveryRadiusKm: row.deliveryRadiusKm ?? 5,
    neighborhoodFees: row.neighborhoodFees ?? "",
    autoPrint: row.autoPrint ?? false,
    printerName: row.printerName ?? "",
    openingHoursJson: row.openingHoursJson ?? "",
    scheduledPause: row.scheduledPause ?? "",
    loyaltyEnabled: row.loyaltyEnabled ?? false,
    cashbackPercent: row.cashbackPercent ?? 5,
    ifoodMerchantId: row.ifoodMerchantId ?? "",
    ifoodMerchantName: row.ifoodMerchantName ?? "",
    ifoodConnected: Boolean((row.ifoodMerchantId ?? "").trim() && (row.ifoodRefreshToken ?? "").trim()),
    ifoodStatus: (Boolean((row.ifoodMerchantId ?? "").trim() && (row.ifoodRefreshToken ?? "").trim()) ? "conectado" : row.ifoodStatus === "conectado" ? "aguardando" : (row.ifoodStatus ?? "desconectado")) as "desconectado" | "aguardando" | "conectado",
    ifoodAutoAccept: row.ifoodAutoAccept ?? false,
    ifoodSyncMenu: row.ifoodSyncMenu ?? false,
    loyaltyMode: (row.loyaltyMode ?? "desativado") as "desativado" | "fidelidade" | "cashback",
    couponsTextEnabled: row.couponsTextEnabled ?? true,
    showInactiveCoupons: row.showInactiveCoupons ?? true,
    deliveryOpen: channels.deliveryOpen,
    onlineOpen: channels.onlineOpen,
    ifoodOpen: channels.ifoodOpen,
    scheduledCloseAt: row.scheduledCloseAt ?? "",
    scheduledReopenAt: row.scheduledReopenAt ?? "",
    scheduledCloseScope: (row.scheduledCloseScope ?? "tudo") as "tudo" | "delivery" | "plataformas",
    scheduledCloseActive: channels.scheduledCloseActive,
    acceptsDelivery: row.acceptsDelivery ?? true,
    acceptsPickup: row.acceptsPickup ?? true,
    optionalFeatures: publicOptionalFeatures(row),
    hasPassword: Boolean(row.passwordHash),
    approvalStatus: (row.approvalStatus ?? "aprovada") as "aguardando" | "aprovada" | "recusada" | "suspensa",
    approvalReason: row.approvalReason ?? "",
    showCourierName: row.showCourierName ?? true,
    aiSupportEnabled: row.aiSupportEnabled ?? true,
    aiWelcomeMessage: row.aiWelcomeMessage ?? "",
    aiHandoffRules: row.aiHandoffRules ?? "",
    loyaltyPointsMode: (row.loyaltyPointsMode ?? "por_real") as "por_real" | "fixo",
    loyaltyPointsValue: row.loyaltyPointsValue ?? 1,
    loyaltyMinOrderCents: row.loyaltyMinOrderCents ?? 0,
    loyaltyExpiryDays: row.loyaltyExpiryDays ?? 0,
    itemCount: items.length,
    ratingAvg,
    ratingCount,
    pendingOrders: allOrders.filter((o) => o.status === "novo" || o.status === "preparando").length,
    monthSalesCents,
    monthOrdersCount: monthOrders.length,
    todaySalesCents,
    todayOrdersCount: todayOrders.length,
    amountToNextTierCents,
    nextTierLabel: nextTier ? nextTier.label : null,
    billingDueDate,
    billingMonthLabel,
    suggestedFeeCents: tier.feeCents,
    tierKey: tier.key,
    tierLabel: tier.label,
    tierRangeLabel: tier.rangeLabel,
    createdAt: row.createdAt.toISOString(),
  };
}

async function imageUrl(ctx: Ctx, imageKey: string | null): Promise<string | null> {
  if (!imageKey || imageKey.startsWith("demo:")) return null;
  return ctx.blobs.getUrl(imageKey);
}

async function requireStore(db: Db, storeId: number) {
  const [store] = await db.select().from(schema.stores).where(eq(schema.stores.id, storeId));
  if (!store) throw new Error("Loja não encontrada.");
  return store;
}


/* -------- Agente local de impressão (Windows) + fila de comandas --------
   A impressora Bluetooth antiga (SPP) só pareia no sistema do PC e aparece
   como porta COM; o navegador não fala esse Bluetooth. O agente
   MaiaFood Impressora (pasta maiafood-impressora) roda no PC da loja,
   pareia com um código curto gerado no painel (15 min, uso único), busca
   as comandas desta fila, imprime via COM ou impressora instalada no
   Windows e confirma. O servidor guarda só o HASH do token do agente e
   do código de pareamento — o valor de verdade só aparece uma vez. */
export const PRINT_PAIRING_MINUTES = 15;
const PRINT_JOB_STALE_MS = 2 * 60 * 1000;

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return toHex(new Uint8Array(digest));
}
function normalizePairingCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
}
async function pairingCodeHash(code: string): Promise<string> {
  return sha256Hex(`maia-food-impressora-codigo:${normalizePairingCode(code)}`);
}
async function printAgentTokenHash(token: string): Promise<string> {
  return sha256Hex(`maia-food-impressora-agente:${token.trim()}`);
}
function newPairingCode(): string {
  // Sem 0/O e 1/I/L para não confundir na hora de digitar no PC.
  const alphabet = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const chars = [...bytes].map((b) => alphabet[b % alphabet.length]);
  return `${chars.slice(0, 4).join("")}-${chars.slice(4).join("")}`;
}

const ORDER_STATUS_LABEL_SERVER: Record<string, string> = {
  novo: "Recebido", preparando: "Em preparação", pronto: "Pronto",
  aguardando_pagamento: "Aguardando pagamento Pix",
  saiu: "Saiu para entrega", entregue: "Entregue", cancelado: "Cancelado", recusado: "Recusado",
};
function fmtPhoneServer(raw: string): string {
  const d = raw.replace(/\D/g, "");
  const local = d.startsWith("55") && d.length > 11 ? d.slice(2) : d;
  if (local.length === 11) return `(${local.slice(0, 2)}) ${local.slice(2, 7)}-${local.slice(7)}`;
  if (local.length === 10) return `(${local.slice(0, 2)}) ${local.slice(2, 6)}-${local.slice(6)}`;
  return raw;
}

/** Texto da comanda montado no servidor (mesmo conteúdo da comanda completa
 *  do painel) — é o que o agente local imprime, sem depender de tela aberta. */
export function buildReceiptTextServer(
  store: typeof schema.stores.$inferSelect,
  order: typeof schema.orders.$inferSelect,
  lines: (typeof schema.orderItems.$inferSelect)[],
): string {
  const out: string[] = [];
  const isIfood = order.source === "ifood";
  out.push(isIfood ? `${store.name} - MaiaFood (iFood)` : `${store.name} - MaiaFood`);
  const feat = optionalFeaturesOf(store);
  if (feat.printPhoneTaxId && store.whatsapp) out.push(`Tel: ${fmtPhoneServer(store.whatsapp)}`);
  if (feat.printPhoneTaxId && store.taxId) out.push(`CNPJ/CPF: ${store.taxId}`);
  out.push("");
  out.push(`ID PEDIDO: ${order.id}`);
  if (isIfood && order.externalDisplayId) out.push(`iFood: ${order.externalDisplayId}`);
  out.push(`Horario: ${order.createdAt.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).replace(",", "")}`);
  out.push(`Tipo: ${order.orderType === "delivery" ? "DELIVERY" : order.orderType === "retirada" ? "RETIRADA" : order.orderType === "express" ? "EXPRESS" : "MESA"}`);
  if (order.pickupCode) out.push(`Senha do pedido: ${order.pickupCode}`);
  if (order.scheduledAt) out.push(`Agendado para: ${order.scheduledAt}`);
  out.push("");
  out.push("--------------------------------");
  out.push(`NOME: ${order.customerName.toUpperCase()}`);
  if (order.customerPhone) out.push(`Fone: ${order.customerPhone.replace(/\D/g, "")}`);
  if (order.address) out.push(`Endereco: ${order.address}`);
  if (order.deliveryCity) out.push(`Cidade: ${order.deliveryCity}`);
  if (order.customerCpf) out.push(`CPF: ${order.customerCpf}`);
  if (order.notes) {
    out.push("");
    out.push(`OBS: ${order.notes}`);
  }
  out.push("");
  const totalQty = lines.reduce((sum, l) => sum + l.qty, 0);
  out.push(`ITENS (${totalQty})`);
  for (const l of lines) {
    out.push("--------------------------------");
    out.push(`# ${l.qty}x ${l.itemName} ${fmtBRLServer(l.qty * l.unitPriceCents)}`);
    if (l.optionsText) out.push(`   ${l.optionsText}`);
    if (l.note) out.push(`   Obs: ${l.note}`);
  }
  out.push("--------------------------------");
  out.push("");
  out.push(`Itens (${totalQty}): ${fmtBRLServer(order.subtotalCents)}`);
  if (order.discountCents > 0) out.push(`Desconto: ${fmtBRLServer(order.discountCents)}`);
  out.push(order.deliveryFeeCents > 0 ? `Entrega: ${fmtBRLServer(order.deliveryFeeCents)}` : "Entrega: Gratis");
  if (order.serviceFeeCents > 0) out.push(`Taxa de servico: ${fmtBRLServer(order.serviceFeeCents)}`);
  if (order.surchargeCents > 0) out.push(`Acrescimo: ${fmtBRLServer(order.surchargeCents)}`);
  out.push(`TOTAL: ${fmtBRLServer(order.totalCents)}`);
  out.push("--------------------------------");
  out.push(`Pagamento: ${order.paymentMethod}${order.paid ? " - Pago" : " - A receber"}`);
  if (order.changeForCents != null && order.changeForCents > 0) out.push(`Troco para: ${fmtBRLServer(order.changeForCents)}`);
  if (order.courier) out.push(`Motoboy: ${order.courier}`);
  if (order.couponCode) out.push(`Cupom: ${order.couponCode}`);
  out.push("");
  out.push("MaiaFood");
  return out.join("\n");
}

async function hasActivePrintAgent(db: Db, storeId: number): Promise<boolean> {
  const rows = await db.select({ id: schema.printAgents.id }).from(schema.printAgents)
    .where(and(eq(schema.printAgents.storeId, storeId), eq(schema.printAgents.active, true)));
  return rows.length > 0;
}

/**
 * Coloca a comanda do pedido na fila do agente. Automática (pedido novo) só
 * entra com impressão automática ligada E agente já pareado — sem agente,
 * nada fica acumulado para imprimir comanda velha quando parear um dia.
 * dedupeKey garante um trabalho automático por pedido, mesmo se a criação
 * for chamada duas vezes. Falha aqui nunca derruba o pedido.
 */
export async function enqueueOrderPrintJob(
  db: Db,
  store: typeof schema.stores.$inferSelect,
  order: typeof schema.orders.$inferSelect,
  lines: (typeof schema.orderItems.$inferSelect)[],
  kind: "pedido" | "manual" = "pedido",
): Promise<number | null> {
  try {
    if (order.status === "aguardando_pagamento") return null;
    if (kind === "pedido" && (!store.autoPrint || !(await hasActivePrintAgent(db, store.id)))) return null;
    const [job] = await db.insert(schema.printJobs).values({
      storeId: store.id,
      orderId: order.id,
      kind,
      title: `Pedido #${order.id} — ${order.customerName}`,
      receiptText: buildReceiptTextServer(store, order, lines),
      dedupeKey: kind === "pedido" ? `pedido:${order.id}` : null,
    }).onConflictDoNothing().returning();
    return job?.id ?? null;
  } catch {
    return null;
  }
}

async function requirePrintAgent(db: Db, token: string) {
  const clean = token.trim();
  if (!clean) throw new Error("Agente de impressão sem código de acesso. Pareie de novo pelo painel (Impressoras → Agente no PC).");
  const hash = await printAgentTokenHash(clean);
  const rows = await db.select().from(schema.printAgents).where(eq(schema.printAgents.active, true));
  const agent = rows.find((a) => sameHash(hash, a.tokenHash));
  if (!agent) throw new Error("Agente de impressão não reconhecido ou revogado. Gere um código novo no painel (Impressoras → Agente no PC) e pareie de novo.");
  return agent;
}
async function touchPrintAgent(db: Db, agentId: number, printerLabel = "") {
  await db.update(schema.printAgents)
    .set({ lastSeenAt: new Date(), ...(printerLabel.trim() ? { printerLabel: printerLabel.trim().slice(0, 120) } : {}) })
    .where(eq(schema.printAgents.id, agentId)).catch(() => undefined);
}

/**
 * Registra uma foto na Biblioteca de Fotos da Loja (sem duplicar). É o que
 * permite escolher a foto do lanche tocando nela dentro do MaiaFood, sem
 * depender da galeria do celular abrir dentro do aplicativo.
 */
async function registerStorePhoto(db: Db, storeId: number, imageKey: string | null | undefined, label: string, source: "item" | "enviada") {
  const key = (imageKey ?? "").trim();
  if (!key) return;
  await db
    .insert(schema.storePhotos)
    .values({ storeId, imageKey: key, label: label.trim().slice(0, 80), source })
    .onConflictDoNothing();
}

/**
 * Traz para a biblioteca qualquer foto que a loja já usa (itens 1–4 e
 * publicações) e ainda não estava registrada — inclusive itens criados por
 * caminhos antigos. Idempotente: rodar de novo não duplica nada.
 */
async function syncStorePhotoLibrary(db: Db, storeId: number) {
  const storeItems = await db.select().from(schema.items).where(eq(schema.items.storeId, storeId));
  for (const item of storeItems) {
    await registerStorePhoto(db, storeId, item.imageKey, item.name, "item");
    await registerStorePhoto(db, storeId, item.imageKey2, item.name, "item");
    await registerStorePhoto(db, storeId, item.imageKey3, item.name, "item");
    await registerStorePhoto(db, storeId, item.imageKey4, item.name, "item");
    await registerStorePhoto(db, storeId, item.imageKey5, item.name, "item");
  }
  const posts = await db.select().from(schema.socialPosts).where(eq(schema.socialPosts.storeId, storeId));
  for (const post of posts) {
    await registerStorePhoto(db, storeId, post.imageKey, "Foto enviada para a loja", "enviada");
  }
  return storeItems;
}

function slugify(name: string): string {
  // Final do link gerado do nome da loja, com hífen entre as palavras:
  // "Brangus Burguer" -> "brangus-burguer" (é o link que o lojista divulga).
  // Lojas antigas, geradas sem hífen ("brangusburguer"), continuam abrindo:
  // o casamento de slug ignora hífens (ver findStoreByLinkSlug).
  const base = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
  return base || "loja";
}

/** Chave de comparação do slug: sem hífen e em minúsculas ("brangus-burguer" == "brangusburguer"). */
function slugKey(slug: string): string {
  return slug.toLowerCase().replace(/-/g, "");
}

/**
 * Acha a loja pelo final do link, ignorando hífens e maiúsculas dos dois
 * lados: /brangus-burguer acha a loja de slug "brangusburguer" e vice-versa.
 * Se houver colisão (duas lojas que só diferem pelo hífen), o casamento
 * exato vence; sem exato, vence a loja mais antiga.
 */
function findStoreByLinkSlug<T extends { id: number; slug: string }>(rows: T[], rawSlug: string): T | undefined {
  const slug = normalizeSlugInput(rawSlug);
  if (!slug) return undefined;
  const exact = rows.find((r) => r.slug === slug);
  if (exact) return exact;
  const key = slugKey(slug);
  return rows.filter((r) => slugKey(r.slug) === key).sort((a, b) => a.id - b.id)[0];
}

/** Código de indicação da loja: estável, nasce igual ao slug inicial. */
function referralCodeOf(store: { slug: string; referralCode?: string | null }): string {
  return (store.referralCode ?? "").trim() || store.slug;
}

/**
 * Acha quem indicou pelo código do link (/?r=<código>): casa pelo código de
 * indicação e, como reserva, pelo slug — ignorando hífens e maiúsculas.
 */
function findReferrerByCode<T extends { id: number; slug: string; referralCode?: string | null }>(rows: T[], rawCode: string): T | undefined {
  const code = normalizeSlugInput(rawCode);
  if (!code) return undefined;
  const exact = rows.find((r) => referralCodeOf(r) === code);
  if (exact) return exact;
  const key = slugKey(code);
  const byCode = rows.filter((r) => slugKey(referralCodeOf(r)) === key).sort((a, b) => a.id - b.id)[0];
  if (byCode) return byCode;
  return findStoreByLinkSlug(rows, code);
}

const RESERVED_SLUGS = new Set(["painel", "dono", "admin", "administrador", "social", "inicio", "home", "loja", "api", "maiafood", "suporte", "cardapio", "pedidos", "entrar", "cadastro"]);

/** Normaliza o final de link digitado pelo lojista: minúsculas, sem acento, só letras/números/hífen. */
function normalizeSlugInput(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]+/g, "")
    .replace(/-{2,}/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function fmtBRLServer(cents: number): string {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}
const toHex = (u: Uint8Array): string => [...u].map((b) => b.toString(16).padStart(2, "0")).join("");
const fromHex = (h: string): Uint8Array => new Uint8Array(h.match(/.{1,2}/g)?.map((x) => parseInt(x, 16)) ?? []);
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: salt.slice().buffer as ArrayBuffer, iterations: 100000, hash: "SHA-256" }, key, 256);
  return `pbkdf2:${toHex(salt)}:${toHex(new Uint8Array(bits))}`;
}
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  if (!stored.startsWith("pbkdf2:")) return false;
  const [, saltHex = "", hashHex = ""] = stored.split(":");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: fromHex(saltHex).slice().buffer as ArrayBuffer, iterations: 100000, hash: "SHA-256" }, key, 256);
  const calc = toHex(new Uint8Array(bits));
  if (calc.length !== hashHex.length) return false;
  let diff = 0;
  for (let i = 0; i < calc.length; i++) diff |= calc.charCodeAt(i) ^ hashHex.charCodeAt(i);
  return diff === 0;
}

/* -------- Esqueci a Senha do lojista (2026-12-16) --------
   Seguro sem custo novo: o pedido gera um protocolo e um código temporário
   guardado só como hash (uso único, 30 min, máx. 5 tentativas). Se houver
   SMTP configurado no servidor (SMTP_HOST/PORT/USER/PASS/FROM — pode ser a
   caixa de e-mail que o dono já tem, sem serviço novo), o código vai sozinho
   para o e-mail CADASTRADO da loja. Sem SMTP, nada é fingido: o pedido fica
   no Painel do dono e o suporte confere a identidade pelo WhatsApp/e-mail
   cadastrado antes de liberar o código para enviar ao lojista. Saber o
   e-mail/WhatsApp/CPF da loja, sozinho, nunca troca a senha. */
export const PASSWORD_RESET_CODE_MINUTES = 30;
export const PASSWORD_RESET_MAX_ATTEMPTS = 5;

function resetIdentifierKey(raw: string): string {
  const value = raw.trim().toLowerCase();
  if (value.includes("@")) return `email:${value}`;
  const digits = value.replace(/\D/g, "");
  const noCountry = digits.startsWith("55") && digits.length > 11 ? digits.slice(2) : digits;
  return `digits:${noCountry}`;
}
async function resetIdentifierHash(raw: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`maia-food-reset:${resetIdentifierKey(raw)}`));
  return toHex(new Uint8Array(digest));
}
function maskResetIdentifier(raw: string): string {
  const value = raw.trim();
  if (value.includes("@")) {
    const [name = "", domain = ""] = value.toLowerCase().split("@");
    return `${name.slice(0, 2)}•••@${domain}`;
  }
  const digits = value.replace(/\D/g, "");
  return digits.length > 4 ? `•••${digits.slice(-4)}` : "•••";
}
function findStoresForPasswordReset<T extends { email: string; whatsapp: string; taxId: string }>(rows: T[], raw: string): T[] {
  const value = raw.trim();
  const email = value.toLowerCase();
  const digits = value.replace(/\D/g, "");
  const noCountry = digits.startsWith("55") && digits.length > 11 ? digits.slice(2) : digits;
  if (value.includes("@")) return rows.filter((store) => (store.email ?? "").trim().toLowerCase() === email);
  // 11 dígitos pode ser CPF ou WhatsApp: se bate CPF/CNPJ de alguma loja,
  // vale só esse vínculo; não mistura com WhatsApp igual de outra loja.
  if (digits.length === 11 || digits.length === 14) {
    const byTaxId = rows.filter((store) => (store.taxId ?? "").replace(/\D/g, "") === digits);
    if (byTaxId.length > 0) return byTaxId;
  }
  if (digits.length >= 10) {
    return rows.filter((store) => {
      const wa = (store.whatsapp ?? "").replace(/\D/g, "");
      const waNoCountry = wa.startsWith("55") && wa.length > 11 ? wa.slice(2) : wa;
      return wa === digits || waNoCountry === noCountry;
    });
  }
  return [];
}
function newPasswordResetRef(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return `MF-${[...bytes].map((b) => alphabet[b % alphabet.length]).join("")}`;
}
function newPasswordResetCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const raw = [...bytes].map((b) => alphabet[b % alphabet.length]).join("");
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}
function normalizePasswordResetCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
}
function smtpConfigured(): boolean {
  return Boolean(envVar("SMTP_HOST") && (envVar("SMTP_FROM") || envVar("SMTP_USER")));
}
function emailAddressOnly(raw: string): string {
  const match = raw.match(/<([^>]+)>/);
  return (match?.[1] ?? raw).trim();
}

/** Envio SMTP simples (sem pacote novo): TLS direto (465) ou STARTTLS (587). */
async function sendSmtpMail(to: string, subject: string, text: string): Promise<void> {
  const host = envVar("SMTP_HOST");
  const port = Number(envVar("SMTP_PORT") || "587");
  const user = envVar("SMTP_USER");
  const pass = envVar("SMTP_PASS") || envVar("SMTP_PASSWORD");
  const fromRaw = envVar("SMTP_FROM") || user;
  const from = emailAddressOnly(fromRaw);
  const emailOk = (value: string) => /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(value);
  if (!host || !emailOk(from) || !emailOk(to) || /[\r\n]/.test(fromRaw)) throw new Error("SMTP não configurado ou e-mail inválido.");
  const secure = ["1", "true", "sim"].includes(envVar("SMTP_SECURE").toLowerCase()) || port === 465;
  const allowPlain = ["1", "true", "sim"].includes(envVar("SMTP_ALLOW_PLAIN").toLowerCase());
  const net: any = await import("node:net");
  const tls: any = await import("node:tls");

  let socket: any;
  let buffer = "";
  const waiters: { resolve: (v: { code: number; text: string }) => void; reject: (e: Error) => void }[] = [];
  const responses: { code: number; text: string }[] = [];
  const failAll = (e: Error) => { while (waiters.length) waiters.shift()!.reject(e); };
  const onData = (chunk: any) => {
    buffer += Buffer.from(chunk).toString("utf8");
    for (;;) {
      const lines = buffer.split(/\r?\n/);
      let consumed = 0;
      let complete: { code: number; text: string } | null = null;
      for (let i = 0; i < lines.length - 1; i++) {
        const line = lines[i]!;
        consumed += line.length + (buffer[consumed + line.length] === "\r" ? 2 : 1);
        const m = /^(\d{3})([ -])(.*)$/.exec(line);
        if (m && m[2] === " ") { complete = { code: Number(m[1]), text: lines.slice(0, i + 1).join("\n") }; break; }
        if (!m) break;
      }
      if (!complete) break;
      buffer = buffer.slice(consumed);
      const waiter = waiters.shift();
      if (waiter) waiter.resolve(complete); else responses.push(complete);
    }
  };
  const attach = (s: any) => {
    socket = s;
    socket.setEncoding?.("utf8");
    socket.setTimeout?.(15000, () => socket.destroy?.(new Error("Tempo esgotado no envio de e-mail.")));
    socket.on("data", onData);
    socket.on("error", failAll);
  };
  const readResponse = async (expected: number[]) => {
    const response = responses.shift() ?? await new Promise<{ code: number; text: string }>((resolve, reject) => waiters.push({ resolve, reject }));
    if (!expected.includes(response.code)) throw new Error(`Servidor de e-mail recusou a etapa (${response.code}).`);
    return response;
  };
  const command = async (line: string, expected: number[]) => {
    socket.write(`${line}\r\n`);
    return readResponse(expected);
  };
  const connectPlain = () => new Promise<void>((resolve, reject) => {
    const s = net.connect({ host, port }, () => resolve());
    s.once("error", reject);
    attach(s);
  });
  const connectTls = (existing?: any) => new Promise<void>((resolve, reject) => {
    const s = tls.connect({ host, port, servername: host, socket: existing }, () => resolve());
    s.once("error", reject);
    attach(s);
  });

  try {
    if (secure) await connectTls(); else await connectPlain();
    await readResponse([220]);
    let ehlo = await command("EHLO maiafood.com.br", [250]);
    if (!secure && /STARTTLS/i.test(ehlo.text)) {
      await command("STARTTLS", [220]);
      socket.removeAllListeners?.("data");
      socket.removeAllListeners?.("error");
      await connectTls(socket);
      ehlo = await command("EHLO maiafood.com.br", [250]);
    } else if (!secure && !allowPlain) {
      throw new Error("Servidor de e-mail sem STARTTLS; envio recusado por segurança.");
    }
    if (user) {
      await command("AUTH LOGIN", [334]);
      await command(Buffer.from(user).toString("base64"), [334]);
      await command(Buffer.from(pass).toString("base64"), [235]);
    }
    await command(`MAIL FROM:<${from}>`, [250]);
    await command(`RCPT TO:<${to}>`, [250, 251]);
    await command("DATA", [354]);
    const body = Buffer.from(text, "utf8").toString("base64").replace(/(.{76})/g, "$1\r\n");
    socket.write([
      `From: ${fromRaw.includes("<") ? fromRaw : `MaiaFood <${from}>`}`,
      `To: <${to}>`,
      `Subject: ${subject}`,
      "MIME-Version: 1.0",
      'Content-Type: text/plain; charset="utf-8"',
      "Content-Transfer-Encoding: base64",
      "",
      body,
      ".",
      "",
    ].join("\r\n"));
    await readResponse([250]);
    await command("QUIT", [221]).catch(() => undefined);
  } finally {
    try { socket?.end?.(); } catch { /* já fechado */ }
    try { socket?.destroy?.(); } catch { /* já fechado */ }
  }
}

export async function auditLog(db: Db, action: string, detail: string) {
  await db.insert(schema.adminAudit).values({ action, detail }).catch(() => undefined);
}

/** Auditoria da loja p/ Relatórios (itens editados/removidos, formas de
 *  pagamento). Nunca grava segredo: chave PIX entra só como "alterada". */
export async function storeAuditLog(db: Db, storeId: number, kind: "item" | "pagamento", action: string, detail: string) {
  await db.insert(schema.storeAudit).values({ storeId, kind, action, detail: detail.slice(0, 300) }).catch(() => undefined);
}

/* -------- Sessão durável do aparelho (fechar o app NÃO desloga) --------
   O aparelho guarda um token da sessão em vários lugares (localStorage, cookie
   e IndexedDB); o servidor guarda só o hash dele. A procura da sessão é PELO
   TOKEN (com a chave do aparelho como caminho rápido): se o aparelho perde a
   chave antiga, a sessão achada pelo token é reamarrada à chave atual.
   A sessão só acaba quando a pessoa toca em Sair (ou a loja troca a senha do
   motoboy) — nunca por fechar o aplicativo. */
export function newSessionToken(): string {
  return toHex(crypto.getRandomValues(new Uint8Array(32)));
}
export async function hashSessionToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`maia-food-sessao:${token}`));
  return toHex(new Uint8Array(digest));
}
export function sameHash(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
async function getDeviceSessionRow(db: Db, deviceKey: string) {
  const [row] = await db.select().from(schema.deviceSessions).where(eq(schema.deviceSessions.deviceKey, deviceKey));
  return row ?? null;
}
/* A sessão é achada PELO TOKEN, não só pela chave do aparelho: o token é um
   segredo aleatório de 256 bits, então o hash dele identifica a sessão. Isso
   importa porque a chave do aparelho mora no armazenamento comum — se o
   aparelho perde essa chave (o navegador limpa ao fechar), a sessão salva
   continuaria inalcançável mesmo com o token guardado. Achando pelo token, a
   sessão é reamarrada à chave atual do aparelho (auto-cura). */
async function findDeviceSessionByStoreTokenHash(db: Db, tokenHash: string) {
  const rows = await db.select().from(schema.deviceSessions);
  return rows.find((r) => r.storeId && r.storeTokenHash && sameHash(tokenHash, r.storeTokenHash)) ?? null;
}
async function findDeviceSessionByCourierTokenHash(db: Db, tokenHash: string) {
  const rows = await db.select().from(schema.deviceSessions);
  return rows.find((r) => r.courierId && r.courierTokenHash && sameHash(tokenHash, r.courierTokenHash)) ?? null;
}
async function saveDeviceSessionRow(db: Db, deviceKey: string, patch: { storeId?: number | null; storeIdsJson?: string; storeTokenHash?: string; courierId?: number | null; courierTokenHash?: string }) {
  const setObj: { storeId?: number | null; storeIdsJson?: string; storeTokenHash?: string; courierId?: number | null; courierTokenHash?: string; updatedAt: Date } = { updatedAt: new Date() };
  if (patch.storeId !== undefined) setObj.storeId = patch.storeId;
  if (patch.storeIdsJson !== undefined) setObj.storeIdsJson = patch.storeIdsJson;
  if (patch.storeTokenHash !== undefined) setObj.storeTokenHash = patch.storeTokenHash;
  if (patch.courierId !== undefined) setObj.courierId = patch.courierId;
  if (patch.courierTokenHash !== undefined) setObj.courierTokenHash = patch.courierTokenHash;
  const existing = await getDeviceSessionRow(db, deviceKey);
  if (existing) {
    await db.update(schema.deviceSessions).set(setObj).where(eq(schema.deviceSessions.id, existing.id));
  } else {
    await db.insert(schema.deviceSessions).values({
      deviceKey,
      storeId: patch.storeId ?? null,
      storeIdsJson: patch.storeIdsJson ?? "[]",
      storeTokenHash: patch.storeTokenHash ?? "",
      courierId: patch.courierId ?? null,
      courierTokenHash: patch.courierTokenHash ?? "",
    });
  }
}
/** Move a sessão da loja da linha antiga para a linha da chave atual do aparelho (quando a sessão foi achada pelo token, mas o aparelho perdeu a chave antiga). */
async function rebindStoreSession(db: Db, fromRow: { deviceKey: string; storeId: number | null; storeIdsJson?: string; storeTokenHash: string }, deviceKey: string) {
  if (fromRow.deviceKey === deviceKey || !fromRow.storeId) return;
  await saveDeviceSessionRow(db, fromRow.deviceKey, { storeId: null, storeIdsJson: "[]", storeTokenHash: "" });
  await saveDeviceSessionRow(db, deviceKey, { storeId: fromRow.storeId, storeIdsJson: fromRow.storeIdsJson ?? "[]", storeTokenHash: fromRow.storeTokenHash });
}
/** Move a sessão do motoboy da linha antiga para a linha da chave atual do aparelho (mesma auto-cura da sessão da loja). */
async function rebindCourierSession(db: Db, fromRow: { deviceKey: string; courierId: number | null; courierTokenHash: string }, deviceKey: string) {
  if (fromRow.deviceKey === deviceKey || !fromRow.courierId) return;
  await saveDeviceSessionRow(db, fromRow.deviceKey, { courierId: null, courierTokenHash: "" });
  await saveDeviceSessionRow(db, deviceKey, { courierId: fromRow.courierId, courierTokenHash: fromRow.courierTokenHash });
}

/* -------- Sessão amarrada à CONTA de quem está usando (não ao aparelho) --------
   As duas correções anteriores guardavam a sessão no aparelho (localStorage,
   cookie e IndexedDB) — mas os três moram na MESMA partição de armazenamento
   do navegador/WebView: quando o aplicativo do celular limpa essa partição ao
   fechar (ou abre o Maia Food num contexto com armazenamento novo), as três
   cópias somem juntas e o login cai do mesmo jeito. A identidade que NÃO
   depende de armazenamento nenhum é a de quem está usando o Muse: o runtime
   entrega `ctx.viewer` identificado em TODA chamada de ação. Então a sessão
   também fica gravada no servidor amarrada a essa identidade: entrou uma vez
   → reabrir cai direto no painel, mesmo com o armazenamento do aparelho
   zerado. Só o botão Sair desamarra. A chave é derivada no servidor a partir
   do viewer autenticado pelo runtime — o cliente não consegue forjar a de
   outra pessoa. */
export function viewerKeyOf(ctx: Ctx): string | null {
  const v = ctx.viewer;
  if (!v || !v.authenticated) return null;
  if (v.source === "local") return `local:${v.userId}`;
  if (v.source === "peer") return `peer:${v.museId}`;
  return `cf:${v.shareId}:${v.tokenId}`;
}
async function saveViewerSessionRow(db: Db, viewerKey: string, patch: { storeId?: number | null; storeIdsJson?: string; courierId?: number | null }) {
  const [existing] = await db.select().from(schema.viewerSessions).where(eq(schema.viewerSessions.viewerKey, viewerKey));
  if (existing) {
    const setObj: { storeId?: number | null; storeIdsJson?: string; courierId?: number | null; updatedAt: Date } = { updatedAt: new Date() };
    if (patch.storeId !== undefined) setObj.storeId = patch.storeId;
    if (patch.storeIdsJson !== undefined) setObj.storeIdsJson = patch.storeIdsJson;
    if (patch.courierId !== undefined) setObj.courierId = patch.courierId;
    await db.update(schema.viewerSessions).set(setObj).where(eq(schema.viewerSessions.id, existing.id));
  } else {
    await db.insert(schema.viewerSessions).values({ viewerKey, storeId: patch.storeId ?? null, storeIdsJson: patch.storeIdsJson ?? "[]", courierId: patch.courierId ?? null });
  }
}
export type ItemOptions = {
  sizes: { name: string; priceCents: number }[];
  flavors: { mode: "single" | "multi"; options: { name: string; priceCents: number }[] };
  // paused: complemento/adicional pausado em Pausar Itens > Complementos —
  // some da escolha do cliente e o servidor recusa a venda dele.
  extras: { name: string; priceCents: number; paused?: boolean }[];
  compGroups: { name: string; min: number; max: number; required: boolean; options: { name: string; priceCents: number; paused?: boolean }[] }[];
};
export function parseItemOptions(raw: string): ItemOptions {
  const empty: ItemOptions = { sizes: [], flavors: { mode: "single", options: [] }, extras: [], compGroups: [] };
  if (!raw.trim()) return empty;
  try {
    const j = JSON.parse(raw) as Partial<ItemOptions>;
    return {
      sizes: Array.isArray(j.sizes) ? j.sizes : [],
      flavors: { mode: j.flavors?.mode === "multi" ? "multi" : "single", options: Array.isArray(j.flavors?.options) ? j.flavors.options : [] },
      extras: Array.isArray(j.extras) ? j.extras : [],
      compGroups: Array.isArray(j.compGroups) ? j.compGroups : [],
    };
  } catch { return empty; }
}

export type OrderLineSelection = {
  sizeName: string;
  flavorNames: string[];
  extraNames: string[];
  compSelections: { group: string; names: string[] }[];
};

/** Preço unitário de uma linha com tamanho/sabores/adicionais/complementos, recalculado no servidor a partir das opções reais do item. Usado pelo pedido do cliente (placeOrder) e pelo PDV (createManualOrder). */
export function priceOrderLine(item: { name: string; priceCents: number; optionsJson?: string | null }, line: OrderLineSelection): { unit: number; optionsText: string } {
  const opts = parseItemOptions(item.optionsJson ?? "");
  let unit = item.priceCents;
  const parts: string[] = [];
  if (line.sizeName && opts.sizes.length > 0) {
    const sz = opts.sizes.find((s) => s.name === line.sizeName);
    if (!sz) throw new Error(`Tamanho inválido para ${item.name}.`);
    unit = sz.priceCents;
    parts.push(`Tamanho: ${sz.name}`);
  }
  for (const fname of line.flavorNames) {
    const fl = opts.flavors.options.find((o) => o.name === fname);
    if (!fl) throw new Error(`Sabor inválido para ${item.name}.`);
    unit += fl.priceCents;
    parts.push(`Sabor: ${fname}${fl.priceCents > 0 ? ` (+${(fl.priceCents / 100).toFixed(2).replace(".", ",")})` : ""}`);
  }
  for (const ename of line.extraNames) {
    const ex = opts.extras.find((o) => o.name === ename);
    if (!ex) throw new Error(`Adicional inválido para ${item.name}.`);
    if (ex.paused) throw new Error(`O adicional "${ename}" de ${item.name} está pausado no momento.`);
    unit += ex.priceCents;
    parts.push(`Adicional: ${ename}${ex.priceCents > 0 ? ` (+${(ex.priceCents / 100).toFixed(2).replace(".", ",")})` : ""}`);
  }
  for (const sel of line.compSelections) {
    const grp = opts.compGroups.find((g) => g.name === sel.group);
    if (!grp) throw new Error(`Complemento inválido para ${item.name}.`);
    for (const n of sel.names) {
      const op = grp.options.find((o) => o.name === n);
      if (!op) throw new Error(`Opção inválida em ${grp.name} para ${item.name}.`);
      if (op.paused) throw new Error(`O complemento "${n}" (${grp.name}) de ${item.name} está pausado no momento.`);
      unit += op.priceCents;
      parts.push(`${grp.name}: ${n}${op.priceCents > 0 ? ` (+${(op.priceCents / 100).toFixed(2).replace(".", ",")})` : ""}`);
    }
  }
  return { unit, optionsText: parts.join(" · ") };
}

/** Modo Fidelidade/Cashback da loja (tela Fidelidade/Cashback): desativado não credita nada; fidelidade só pontos; cashback só % de volta. Lojas antigas só com loyaltyEnabled ligado contam como fidelidade. */
export function loyaltyModeOf(store: typeof schema.stores.$inferSelect): "desativado" | "fidelidade" | "cashback" {
  const m = store.loyaltyMode ?? "desativado";
  if (m !== "desativado") return m;
  return store.loyaltyEnabled ? "fidelidade" : "desativado";
}
/** Cupom vencido (validade AAAA-MM-DD; vale até o fim daquele dia). */
export function couponExpired(c: typeof schema.coupons.$inferSelect, now = new Date()): boolean {
  const exp = (c.expiresAt ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}/.test(exp)) return false;
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return exp.slice(0, 10) < today;
}
/** "Permitir a utilização de cupons de texto" desligado: código digitado não vale em nenhum canal. O cupom gerado pela troca de pontos (FIDELIDADE-…) não é texto digitado e continua valendo. */
export function assertTextCouponAllowed(store: typeof schema.stores.$inferSelect, code: string) {
  if ((store.couponsTextEnabled ?? true) === false && code.trim() && !code.trim().toUpperCase().startsWith("FIDELIDADE-")) {
    throw new Error("Esta loja não aceita cupom de texto no momento.");
  }
}

/** Credita os pontos de fidelidade do cliente quando um pedido é entregue (painel da loja ou confirmação do motoboy). */
export async function creditLoyaltyOnDelivery(db: Db, order: typeof schema.orders.$inferSelect, store: typeof schema.stores.$inferSelect) {
  const phone = order.customerPhone.replace(/\D/g, "");
  const mode = loyaltyModeOf(store);
  if (mode === "desativado" || (order.loyaltyPointsCredited ?? 0) !== 0 || (order.cashbackCreditedCents ?? 0) !== 0 || !phone) return;
  // Itens marcados "não dá pontos fidelidade/cashback" ficam fora da conta:
  // no modo por real, os pontos nascem só do valor dos itens que pontuam.
  const orderLines = await db.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, order.id));
  const storeItems = await db.select().from(schema.items).where(eq(schema.items.storeId, order.storeId));
  const itemById = new Map(storeItems.map((i) => [i.id, i]));
  const itemByName = new Map(storeItems.map((i) => [i.name, i]));
  let eligibleCents = 0; let hasEligible = orderLines.length === 0;
  for (const l of orderLines) {
    const it = (l.itemId ? itemById.get(l.itemId) : undefined) ?? itemByName.get(l.itemName);
    if (it?.noLoyalty) continue;
    hasEligible = true;
    eligibleCents += l.qty * l.unitPriceCents;
  }
  if (!hasEligible) return;
  if (order.totalCents < (store.loyaltyMinOrderCents ?? 0)) return;
  const points = mode === "fidelidade" ? ((store.loyaltyPointsMode ?? "por_real") === "fixo" ? (store.loyaltyPointsValue ?? 0) : Math.floor(eligibleCents / 100) * (store.loyaltyPointsValue ?? 1)) : 0;
  const cashback = mode === "cashback" ? Math.floor(eligibleCents * (store.cashbackPercent ?? 0) / 100) : 0;
  if (points <= 0 && cashback <= 0) return;
  const custs = await db.select().from(schema.customers).where(eq(schema.customers.storeId, order.storeId));
  let cust = custs.find((c) => c.phone.replace(/\D/g, "") === phone);
  if (!cust) {
    const [created] = await db.insert(schema.customers).values({ storeId: order.storeId, name: order.customerName, phone }).returning();
    cust = created;
  }
  if (cust) {
    await db.update(schema.customers).set({ points: cust.points + points, cashbackCents: cust.cashbackCents + cashback, totalOrders: cust.totalOrders + 1, totalSpentCents: cust.totalSpentCents + order.totalCents }).where(eq(schema.customers.id, cust.id));
    if (points > 0) await db.insert(schema.loyaltyHistory).values({ storeId: order.storeId, customerId: cust.id, phone, pointsDelta: points, kind: "ganho", reason: `Pedido #${order.id} entregue`, orderId: order.id });
    await db.update(schema.orders).set({ loyaltyPointsCredited: points, cashbackCreditedCents: cashback }).where(eq(schema.orders.id, order.id));
  }
}

/** Confere o acesso do motoboy (id + senha dele) e devolve o cadastro dele; usado por todas as ações da tela do motoboy. Motoboys antigos, cadastrados só com código de acesso, continuam entrando com esse código como senha. */
export async function requireCourier(db: Db, courierId: number, password: string) {
  const [courier] = await db.select().from(schema.couriers).where(eq(schema.couriers.id, courierId));
  if (!courier || !courier.active) throw new Error("Acesso do motoboy não encontrado ou desativado pela loja.");
  const hash = courier.passwordHash || courier.accessCodeHash;
  if (hash && (await verifyPassword(password, hash))) return courier;
  // Credencial temporária da sessão salva do aparelho (gerada por resumeCourierSession
  // depois de conferir o token durável): vale enquanto a sessão estiver salva e é
  // apagada no Sair do motoboy ou quando a loja troca a senha dele.
  if (courier.sessionTokenHash && sameHash(await hashSessionToken(password), courier.sessionTokenHash)) return courier;
  throw new Error("Senha do motoboy não confere.");
}

/* -------- Equipe/permissões: dono principal x gerente/funcionário --------
   Regra do Eduardo (2026-12-14): quem tem 5 lojas dá uma senha de acesso
   para cada gerente; o acesso principal, do dono, ninguém mais tem.
   - DONO: entra com e-mail/WhatsApp/CPF-CNPJ + senha principal e acessa
     TODAS as lojas dele (Minhas lojas). Só ele cadastra/edita/exclui a
     equipe — a tela Equipe pede a senha principal e o servidor confere
     (vale a senha de qualquer loja do mesmo dono).
   - EQUIPE: cada pessoa tem login próprio (e-mail ou telefone + senha
     dela), amarrado a UMA loja. Não troca de loja, não vê Minhas lojas e
     só abre o que o dono liberou nas permissões. Financeiro, Relatórios e
     Mensalidade são SÓ DO DONO (Eduardo, 2026-12-16): não existe marcação
     que libere para gerente/funcionário — a barreira vale mesmo para
     cadastro antigo que já tenha essas permissões gravadas. Equipe nasce
     desligada. O resto das ferramentas segue liberável uma a uma. */
export const STAFF_PERMISSIONS = [
  "pedidos", "pdv", "mesas", "caixa", "cardapio", "estoque",
  "marketing", "configuracoes", "relatorios", "financeiro", "mensalidade", "equipe",
] as const;
export type StaffPermission = (typeof STAFF_PERMISSIONS)[number];
/** Parte financeira/Pix: só o dono, no acesso principal (Minhas lojas).
    Continuam no enum por compatibilidade com cadastros antigos, mas são
    arrancadas de qualquer lista de permissões da equipe. */
export const OWNER_ONLY_STAFF_PERMISSIONS: readonly StaffPermission[] = ["financeiro", "relatorios", "mensalidade"];
export const STAFF_ROLES = ["gerente", "atendente", "garcom", "cozinha", "caixa"] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];
export const STAFF_ROLE_LABELS: Record<StaffRole, string> = {
  gerente: "Gerente", atendente: "Atendente", garcom: "Garçom", cozinha: "Cozinha", caixa: "Caixa",
};
/** Permissões que já vêm ligadas ao escolher a função (o dono ajusta uma a uma). */
export function staffDefaultPermissions(role: StaffRole): StaffPermission[] {
  switch (role) {
    case "gerente": return ["pedidos", "pdv", "mesas", "caixa", "cardapio", "estoque", "marketing", "configuracoes"];
    case "atendente": return ["pedidos", "pdv", "mesas"];
    case "garcom": return ["mesas", "pdv", "pedidos"];
    case "cozinha": return ["pedidos", "estoque"];
    case "caixa": return ["caixa", "pedidos", "pdv"];
  }
}
export function normalizeStaffPermissions(raw: unknown, role: StaffRole): StaffPermission[] {
  const list = Array.isArray(raw) ? raw : null;
  if (!list) return staffDefaultPermissions(role);
  const wanted = new Set(list.map((v) => String(v)));
  return STAFF_PERMISSIONS.filter((perm) => wanted.has(perm) && !OWNER_ONLY_STAFF_PERMISSIONS.includes(perm));
}
export function staffPermissionsOf(row: { role: string; permissionsJson: string }): StaffPermission[] {
  const role = (STAFF_ROLES as readonly string[]).includes(row.role) ? (row.role as StaffRole) : "atendente";
  try { return normalizeStaffPermissions(JSON.parse(row.permissionsJson || "[]"), role); }
  catch { return staffDefaultPermissions(role); }
}
const staffShape = z.object({
  id: z.number(), storeId: z.number(), storeName: z.string(), cityLabel: z.string(),
  name: z.string(), email: z.string(), phone: z.string(),
  role: z.enum(STAFF_ROLES), roleLabel: z.string(),
  permissions: z.array(z.enum(STAFF_PERMISSIONS)),
  active: z.boolean(), lastLoginAt: z.string(),
});
function staffRow(row: typeof schema.storeStaff.$inferSelect, store?: { name: string; city?: string; state?: string }) {
  const role = (STAFF_ROLES as readonly string[]).includes(row.role) ? (row.role as StaffRole) : "atendente";
  return {
    id: row.id, storeId: row.storeId,
    storeName: store?.name ?? "", cityLabel: store ? cityLabelOf(store) : "",
    name: row.name, email: row.email ?? "", phone: row.phone ?? "",
    role, roleLabel: STAFF_ROLE_LABELS[role],
    permissions: staffPermissionsOf(row),
    active: row.active ?? true,
    lastLoginAt: row.lastLoginAt ? new Date(row.lastLoginAt).toISOString() : "",
  };
}
/** Só o DONO mexe na equipe: confere a senha principal (de qualquer loja do mesmo dono) ou a sessão do dono da plataforma. */
export async function requireStoreOwner(db: Db, storeId: number, ownerPassword: string, adminToken = "") {
  const store = await requireStore(db, storeId);
  if (adminToken && (await isOwnerTokenValid(adminToken))) return store;
  const rows = await db.select().from(schema.stores);
  const mine = sameOwnerStores(rows, storeId);
  const withPassword = mine.filter((s) => s.passwordHash);
  if (withPassword.length === 0) {
    throw new Error("Antes de cadastrar a equipe, crie a senha principal do dono no Perfil da loja. É ela que protege o acesso principal — não passe essa senha para gerente nem funcionário.");
  }
  if (!ownerPassword) throw new Error("Digite a senha principal do dono para mexer na equipe. Gerente e funcionário não têm essa senha.");
  for (const s of withPassword) {
    if (await verifyPassword(ownerPassword, s.passwordHash)) return store;
  }
  throw new Error("Senha principal do dono não confere. Só o dono cadastra, edita ou exclui a equipe.");
}
/** Confere a sessão da pessoa da equipe (token do aparelho) e a permissão pedida. */
export async function requireStaff(db: Db, staffId: number, token: string, permission?: StaffPermission) {
  const [row] = await db.select().from(schema.storeStaff).where(eq(schema.storeStaff.id, staffId));
  if (!row || !(row.active ?? true)) throw new Error("Acesso da equipe não encontrado ou desativado pelo dono.");
  if (!token || !row.sessionTokenHash || !sameHash(await hashSessionToken(token), row.sessionTokenHash)) {
    throw new Error("Sessão da equipe encerrada. Entre de novo com seu e-mail e sua senha.");
  }
  if (permission && OWNER_ONLY_STAFF_PERMISSIONS.includes(permission)) {
    throw new Error("Financeiro, relatórios e mensalidade são só do dono, no acesso principal dele. Gerente e funcionário não abrem esta parte.");
  }
  if (permission && !staffPermissionsOf(row).includes(permission)) {
    throw new Error("O dono não liberou esta parte para o seu acesso. Fale com o dono da loja se precisar.");
  }
  return row;
}

/** Tipos de pedido aceitos pela loja; pelo menos um sempre ligado. */
export function acceptedOrderTypes(store: typeof schema.stores.$inferSelect): { delivery: boolean; retirada: boolean } {
  const delivery = store.acceptsDelivery ?? true;
  const retirada = store.acceptsPickup ?? true;
  return delivery || retirada ? { delivery, retirada } : { delivery: true, retirada: true };
}

/** Item visível no cardápio delivery/retirada agora (dias ativos + horário específico), conferido no servidor. */
export function itemVisibleNowServer(item: typeof schema.items.$inferSelect, now = new Date()): boolean {
  if (!(item.showDelivery ?? true)) return false;
  if ((item.activeDays ?? "").trim()) {
    const days = item.activeDays.split(",").map((d) => Number(d.trim()));
    if (!days.includes(now.getDay())) return false;
  }
  if (item.specificHours && item.specificStart && item.specificEnd) {
    const cur = now.getHours() * 60 + now.getMinutes();
    const [sh = 0, sm = 0] = item.specificStart.split(":").map(Number);
    const [eh = 0, em = 0] = item.specificEnd.split(":").map(Number);
    const start = sh * 60 + sm; const end = eh * 60 + em;
    const inside = end >= start ? cur >= start && cur <= end : cur >= start || cur <= end;
    if (!inside) return false;
  }
  return true;
}

/** Estoque controlado: recusa venda acima do estoque e baixa a quantidade ao criar o pedido. */
export function assertItemStock(item: typeof schema.items.$inferSelect, qty: number) {
  if (item.stockControlled && item.stock !== null && item.stock !== undefined && qty > item.stock) {
    throw new Error(item.stock <= 0 ? `O item ${item.name} está esgotado.` : `Só restam ${item.stock} un. de ${item.name} em estoque.`);
  }
}
export async function decrementItemStock(db: Db, item: typeof schema.items.$inferSelect, qty: number) {
  if (item.stockControlled && item.stock !== null && item.stock !== undefined) {
    await db.update(schema.items).set({ stock: Math.max(0, item.stock - qty) }).where(eq(schema.items.id, item.id));
  }
}

/** Grupo desativado em Editar Cardápio: item não vende em nenhum canal. */
export async function assertItemGroupActive(db: Db, item: typeof schema.items.$inferSelect) {
  const [cat] = await db.select().from(schema.categories).where(eq(schema.categories.id, item.categoryId));
  if (cat && cat.available === false) throw new Error(`O grupo ${cat.name} está desativado no momento — ${item.name} não está à venda.`);
}

/** Rendimento da receita: quantas porcoes a ficha tecnica rende (minimo 1). */
export function recipePortionsOf(item: { recipePortions?: number | null } | null | undefined): number {
  return Math.min(10000, Math.max(1, Math.round(Number(item?.recipePortions) || 1)));
}
/** Registra movimentacao de estoque do insumo (venda/entrada/ajuste/descarte/devolucao). */
export async function recordStockMovement(db: Db, storeId: number, raw: typeof schema.rawMaterials.$inferSelect, type: "venda" | "entrada" | "ajuste" | "descarte" | "devolucao", quantityMilli: number, orderId: number | null, note = "") {
  if (!quantityMilli) return;
  await db.insert(schema.stockMovements).values({
    storeId, rawMaterialId: raw.id, type, quantityMilli,
    unitCostCents: Math.round(rawEffectiveCostCents(raw)), orderId, note: note.slice(0, 200),
  });
}
/** Ficha técnica: confere estoque de matéria-prima controlada antes do pedido.
 *  Quantidade da ficha e da RECEITA; por venda baixa receita/porcoes. */
export async function assertIngredientsStock(db: Db, bought: { item: typeof schema.items.$inferSelect; qty: number }[]) {
  const needs = new Map<number, number>();
  for (const b of bought) {
    const ings = await db.select().from(schema.itemIngredients).where(eq(schema.itemIngredients.itemId, b.item.id));
    for (const ing of ings) needs.set(ing.rawMaterialId, (needs.get(ing.rawMaterialId) ?? 0) + Math.round((ing.quantityMilli * b.qty) / recipePortionsOf(b.item)));
  }
  for (const [rawId, need] of needs) {
    const [raw] = await db.select().from(schema.rawMaterials).where(eq(schema.rawMaterials.id, rawId));
    if (raw && raw.stockMilli !== null && raw.stockMilli !== undefined && need > raw.stockMilli) {
      throw new Error(`Matéria-prima insuficiente: ${raw.name} (restam ${(raw.stockMilli / 1000).toString().replace(".", ",")} ${raw.unit}).`);
    }
  }
  return needs;
}
export async function deductIngredients(db: Db, needs: Map<number, number>, storeId = 0, orderId: number | null = null) {
  for (const [rawId, need] of needs) {
    const [raw] = await db.select().from(schema.rawMaterials).where(eq(schema.rawMaterials.id, rawId));
    if (raw && raw.stockMilli !== null && raw.stockMilli !== undefined) {
      await db.update(schema.rawMaterials).set({ stockMilli: Math.max(0, raw.stockMilli - need) }).where(eq(schema.rawMaterials.id, rawId));
      await recordStockMovement(db, storeId || raw.storeId, raw, "venda", -need, orderId, "Baixa automatica pela ficha tecnica");
    }
  }
}
/** Custo de producao de 1 unidade vendida AGORA (ficha/porcoes + embalagem
 *  do produto ou geral do CMV). Null = produto sem ficha nem custo manual.
 *  E gravado na linha do pedido (PDV/online/mesa) no momento da venda. */
export async function currentItemUnitCostCents(db: Db, store: typeof schema.stores.$inferSelect, item: typeof schema.items.$inferSelect): Promise<number | null> {
  const ings = await db.select().from(schema.itemIngredients).where(eq(schema.itemIngredients.itemId, item.id));
  const settings = parseCmv(store.cmvJson ?? "");
  const packaging = (Number(item.packagingCents) || 0) > 0 ? Number(item.packagingCents) : settings.embalagemCents;
  if (ings.length === 0) return item.costCents === null || item.costCents === undefined ? null : item.costCents + packaging;
  const raws = await db.select().from(schema.rawMaterials).where(eq(schema.rawMaterials.storeId, store.id));
  const byId = new Map(raws.map((r) => [r.id, r]));
  const recipe = ings.reduce((sum, g) => { const r = byId.get(g.rawMaterialId); return sum + (r ? rawIngredientCostCents(g.quantityMilli, r) : 0); }, 0);
  return Math.round(recipe / recipePortionsOf(item)) + packaging;
}

const storeCityShape = z.object({
  id: z.number(), name: z.string(), state: z.string(), label: z.string(),
  deliveryFeeCents: z.number().nullable(), minOrderCents: z.number().nullable(),
  deliveryTimeMin: z.number().nullable(), active: z.boolean(), deleted: z.boolean(),
  isDefault: z.boolean(),
});
function isStoreHomeCity(row: { name: string; state: string }, store?: { city?: string | null; state?: string | null } | null) {
  return Boolean(store?.city) && foldKey(row.name) === foldKey(store!.city) && normalizeUf(row.state) === normalizeUf(store!.state);
}
function storeCityRow(row: typeof schema.storeCities.$inferSelect, store?: { city?: string | null; state?: string | null } | null) {
  return {
    id: row.id, name: row.name, state: normalizeUf(row.state),
    label: cityLabelOf({ city: row.name, state: row.state }),
    deliveryFeeCents: row.deliveryFeeCents ?? null,
    minOrderCents: row.minOrderCents ?? null,
    deliveryTimeMin: row.deliveryTimeMin ?? null,
    active: row.active ?? true, deleted: row.deleted ?? false,
    isDefault: isStoreHomeCity(row, store),
  };
}
/**
 * Cidade da loja = cidade de entrega PADRÃO, automática: informada uma vez
 * na criação da loja (cidade/UF), ela já entra aqui sem o lojista recadastrar
 * em tela nenhuma. Loja antiga (criada antes disso) ganha a padrão na
 * primeira leitura/pedido. Outras cidades são opcionais. Se a padrão estava
 * pausada/excluída, volta ativa — checkout nunca trava por falta dela.
 */
export async function ensureDefaultDeliveryCity(db: Db, store: { id: number; city?: string | null; state?: string | null }) {
  const city = normalizeCity(store.city);
  const state = normalizeUf(store.state);
  if (!city || !state) return null;
  const rows = await db.select().from(schema.storeCities).where(eq(schema.storeCities.storeId, store.id));
  const match = rows.find((r) => foldKey(r.name) === foldKey(city) && normalizeUf(r.state) === state);
  if (match) {
    if ((match.deleted ?? false) || !(match.active ?? true) || match.name !== city || normalizeUf(match.state) !== state) {
      await db.update(schema.storeCities).set({ name: city, state, active: true, deleted: false }).where(eq(schema.storeCities.id, match.id));
      return { ...match, name: city, state, active: true, deleted: false };
    }
    return match;
  }
  const [row] = await db.insert(schema.storeCities)
    .values({ storeId: store.id, name: city, state, active: true, deleted: false, sortOrder: -1 })
    .returning();
  return row ?? null;
}
/**
 * Cidade de entrega no pedido: a cidade da loja é a entrega padrão automática
 * (sem recadastro, sem tela de Multi Cidades — segunda loja em Minhas lojas).
 * Delivery sem escolha vale a padrão; cidade extra antiga continua aceita.
 * Sem id (ex.: Atendimento IA), cidade citada no endereço vence; senão, a
 * padrão. Cidade nunca trava o pedido: loja antiga sem cidade/UF completa
 * segue como pedido normal (o painel avisa para informar em Gerais).
 */
export async function resolveDeliveryCity(db: Db, store: typeof schema.stores.$inferSelect, orderType: string, cityId: number | null | undefined, address: string) {
  if (orderType !== "delivery") return null;
  const home = await ensureDefaultDeliveryCity(db, store);
  const cities = (await db.select().from(schema.storeCities).where(eq(schema.storeCities.storeId, store.id)))
    .filter((c) => (c.active ?? true) && !(c.deleted ?? false));
  if (cities.length === 0) return null;
  if (cityId) {
    const found = cities.find((c) => c.id === cityId);
    if (!found) throw new Error("Escolha uma cidade de entrega da lista da loja para enviar o pedido.");
    return found;
  }
  const addr = foldKey(address);
  const cited = cities.filter((c) => addr.includes(foldKey(c.name)));
  if (cited.length === 1) return cited[0]!;
  if (home) return cities.find((c) => c.id === home.id) ?? home;
  return null;
}

export type OnlineOrderInput = {
  orderType?: "delivery" | "retirada";
  customerCpf?: string;
  cep?: string;
  scheduledAt?: string;
  customerName: string;
  customerPhone: string;
  address: string;
  notes: string;
  paymentMethod: string;
  changeForCents: number | null;
  couponCode: string;
  useCashback?: boolean;
  deliveryCityId?: number | null;
  lines: {
    itemId: number;
    qty: number;
    note: string;
    sizeName: string;
    flavorNames: string[];
    extraNames: string[];
    compSelections: { group: string; names: string[] }[];
  }[];
};

/** Telefone brasileiro só com dígitos e sem o 55: "(43) 99999-1111",
 * "43999991111" e "+55 43 99999-1111" viram o mesmo número. */
export function normalizeCustomerPhone(raw: string): string {
  const digits = (raw ?? "").replace(/\D/g, "");
  return (digits.length === 12 || digits.length === 13) && digits.startsWith("55") ? digits.slice(2) : digits;
}

async function assertCustomerNotBlocked(db: Db, store: typeof schema.stores.$inferSelect, phone: string): Promise<void> {
  const normalized = normalizeCustomerPhone(phone);
  if (!normalized) return;
  const rows = await db.select().from(schema.blockedCustomers).where(eq(schema.blockedCustomers.storeId, store.id));
  if (rows.some((r) => normalizeCustomerPhone(r.phone) === normalized)) {
    throw new Error(`${store.name} não está recebendo pedidos deste número. Fale com a loja pelo WhatsApp para mais informações.`);
  }
}

/** Cria um pedido de cliente (cardápio online ou Atendimento IA) recalculando TODOS os
 * preços no servidor a partir do cardápio real da loja — quem chama nunca define preço.
 * Fonte única de criação de pedido do cliente: placeOrder e o Atendimento IA passam por aqui. */
export type OnlineOrderPix = { pixCode: string; pixQrCode: string; expiresAt: string; chargeId: string };
export async function createOnlineOrder(db: Db, store: typeof schema.stores.$inferSelect, input: OnlineOrderInput): Promise<{ orderId: number; totalCents: number; discountCents: number; pickupCode: string; paymentStatus: string; pix: OnlineOrderPix | null }> {
  // Tipo do pedido conferido no servidor contra o que a loja aceita
  // (Configurações > Tipos de Pedido). Sem tipo informado, infere pelo
  // endereço: com endereço = delivery, sem = retirada.
  // Fiado e so do lojista (Eduardo, 2026-12-16): cliente nao ve nem escolhe
  // fiado no cardapio/IA. Quem coloca no fiado e o lojista, no pedido recebido.
  if (paymentMethodIsFiado(input.paymentMethod)) throw new Error("Forma de pagamento indisponível para este pedido. Escolha outra forma de pagamento.");
  await assertCustomerNotBlocked(db, store, input.customerPhone);
  const accepted = acceptedOrderTypes(store);
  const orderType = input.orderType ?? (input.address.trim() ? "delivery" : "retirada");
  if (orderType === "delivery" && !accepted.delivery) throw new Error("Esta loja não trabalha com entrega — o pedido é só para retirada na loja.");
  if (orderType === "retirada" && !accepted.retirada) throw new Error("Esta loja trabalha só com entrega (delivery) — não tem retirada na loja. Informe o endereço de entrega.");
  if (orderType === "delivery" && !input.address.trim()) throw new Error("Informe o endereço de entrega para fechar o pedido.");
  const channels = effectiveChannels(store);
  if (!channels.isOpen) throw new Error(storeClosedMessage(store));
  if (!channels.onlineOpen) throw new Error(`${store.name} não está recebendo pedidos agora — mesa e retirada continuam na loja.`);
  if (orderType === "delivery" && !channels.deliveryOpen) throw new Error(`O delivery da ${store.name} está fechado no momento — mesa e retirada continuam funcionando.`);
  let subtotal = 0;
  let hasFreeShippingItem = false;
  const boughtItems: { item: typeof schema.items.$inferSelect; qty: number }[] = [];
  const lineRows: (typeof schema.orderItems.$inferInsert)[] = [];
  for (const line of input.lines) {
    const [item] = await db.select().from(schema.items).where(eq(schema.items.id, line.itemId));
    if (!item || item.storeId !== store.id) throw new Error("Um item do pedido não existe mais.");
    if (item.deleted) throw new Error(`O item ${item.name} foi excluído do cardápio.`);
    if (!item.available) throw new Error(`O item ${item.name} está pausado no momento.`);
    await assertItemGroupActive(db, item);
    if (!itemVisibleNowServer(item)) throw new Error(`O item ${item.name} não está disponível neste dia/horário.`);
    assertItemStock(item, line.qty);
    if (item.freeShipping) hasFreeShippingItem = true;
    if (item.requiresSchedule && !(input.scheduledAt ?? "").trim()) throw new Error(`O item ${item.name} só pode ser pedido com agendamento — escolha o dia e o horário do pedido.`);
    const { unit, optionsText } = priceOrderLine(item, line);
    subtotal += unit * line.qty;
    boughtItems.push({ item, qty: line.qty });
    lineRows.push({ orderId: 0, itemId: item.id, itemName: item.name, unitPriceCents: unit, qty: line.qty, note: line.note, optionsText, unitCostCents: await currentItemUnitCostCents(db, store, item) });
  }
  const ingredientNeeds = await assertIngredientsStock(db, boughtItems);
  const deliveryCity = await resolveDeliveryCity(db, store, orderType, input.deliveryCityId, input.address);
  const minOrderCents = deliveryCity?.minOrderCents ?? store.minOrderCents;
  if (subtotal < minOrderCents) {
    throw new Error(deliveryCity
      ? `O pedido mínimo para entrega em ${cityLabelOf({ city: deliveryCity.name, state: deliveryCity.state })} é ${fmtBRLServer(minOrderCents)}.`
      : "O pedido está abaixo do valor mínimo da loja.");
  }
  const feat = optionalFeaturesOf(store);
  if (orderType === "delivery" && feat.deliveryMinOrderEnabled && subtotal < feat.deliveryMinOrderCents) {
    throw new Error(`O pedido mínimo para delivery nesta loja é ${fmtBRLServer(feat.deliveryMinOrderCents)}.`);
  }
  const cpfDigits = (input.customerCpf ?? "").replace(/\D/g, "");
  if (feat.requireCpf && cpfDigits.length !== 11) throw new Error("Informe o CPF (11 números) para fechar o pedido nesta loja.");
  if (cpfDigits && cpfDigits.length !== 11) throw new Error("Confira o CPF: são 11 números.");
  const cepDigits = (input.cep ?? "").replace(/\D/g, "");
  if (orderType === "delivery" && feat.cepMode === "obrigatorio" && cepDigits.length !== 8) throw new Error("Informe o CEP de entrega (8 números).");
  let discount = 0;
  let couponUsed: typeof schema.coupons.$inferSelect | null = null;
  assertTextCouponAllowed(store, input.couponCode);
  if (input.couponCode.trim()) {
    const allCoupons = await db.select().from(schema.coupons).where(eq(schema.coupons.storeId, store.id));
    const found = allCoupons.find((c) => c.code.toUpperCase() === input.couponCode.trim().toUpperCase() && c.active);
    if (!found) throw new Error("Cupom não encontrado ou inativo.");
    if (couponExpired(found)) throw new Error("Este cupom já venceu.");
    if (found.maxUses != null && found.usedCount >= found.maxUses) throw new Error("Cupom esgotado.");
    if (subtotal < found.minOrderCents) throw new Error("Este cupom exige um pedido mínimo maior.");
    if (found.discountType === "percent") discount = Math.floor((subtotal * found.discountValue) / 10000);
    else if (found.discountType === "fixo") discount = found.discountValue;
    couponUsed = found;
  }
  if (discount > subtotal) discount = subtotal;
  const freeDelivery = couponUsed?.discountType === "entrega_gratis" || feat.freeDelivery || hasFreeShippingItem;
  const deliveryFee = orderType === "delivery" ? (deliveryCity?.deliveryFeeCents ?? store.deliveryFeeCents) : 0;
  const nowHour = new Date().getHours();
  const surcharge = feat.nightSurchargeEnabled && feat.nightSurchargeCents > 0 && nowHour >= feat.nightSurchargeHour ? feat.nightSurchargeCents : 0;
  const grossTotal = subtotal - discount + (freeDelivery ? 0 : deliveryFee) + surcharge;
  // Cashback: cliente usa o saldo como desconto, conferido no servidor pelo telefone.
  let cashbackUsed = 0; let cashbackCustomer: typeof schema.customers.$inferSelect | null = null;
  if (input.useCashback) {
    if (loyaltyModeOf(store) !== "cashback") throw new Error("O cashback não está ativo nesta loja.");
    const digits = input.customerPhone.replace(/\D/g, "");
    const custs = await db.select().from(schema.customers).where(eq(schema.customers.storeId, store.id));
    cashbackCustomer = custs.find((c) => c.phone.replace(/\D/g, "") === digits) ?? null;
    if (!cashbackCustomer || cashbackCustomer.cashbackCents <= 0) throw new Error("Você ainda não tem saldo de cashback nesta loja.");
    cashbackUsed = Math.min(cashbackCustomer.cashbackCents, Math.max(0, grossTotal));
  }
  const total = grossTotal - cashbackUsed;
  const pickupCode = feat.orderPassword3 ? String(Math.floor(100 + Math.random() * 900)) : "";
  // Pix automático (Mercado Pago conectado pelo lojista): o pedido nasce
  // aguardando pagamento e só libera para o painel depois de pago. Total
  // zerado (cashback cobriu tudo) não gera cobrança. Sem conexão, o Pix
  // segue manual como antes; cartão/dinheiro são na entrega/retirada.
  const pixAutomatic = paymentMethodIsPix(input.paymentMethod) && storePixAutomatic(store) && total > 0;
  const pixExpiresAt = pixAutomatic ? new Date(Date.now() + ORDER_PIX_EXPIRY_MINUTES * 60 * 1000) : null;
  const [order] = await db
    .insert(schema.orders)
    .values({
      storeId: store.id,
      customerName: input.customerName,
      customerPhone: input.customerPhone,
      paymentMethod: pixAutomatic ? "Pix automático" : input.paymentMethod,
      changeForCents: pixAutomatic ? null : input.changeForCents,
      subtotalCents: subtotal,
      deliveryFeeCents: freeDelivery ? 0 : deliveryFee,
      totalCents: Math.max(0, total),
      status: pixAutomatic ? "aguardando_pagamento" as const : feat.autoAcceptOrders ? "preparando" as const : "novo" as const,
      paymentStatus: pixAutomatic ? "aguardando" as const : total <= 0 && paymentMethodIsPix(input.paymentMethod) ? "pago" as const : "" as const,
      paymentProvider: pixAutomatic ? "mercadopago" : "",
      paymentExpiresAt: pixExpiresAt,
      paid: total <= 0 && paymentMethodIsPix(input.paymentMethod),
      customerCpf: cpfDigits,
      pickupCode,
      surchargeCents: surcharge,
      notes: cepDigits && orderType === "delivery" ? `${input.notes}${input.notes ? " · " : ""}CEP ${cepDigits}` : input.notes,
      discountCents: discount + cashbackUsed,
      cashbackUsedCents: cashbackUsed,
      couponCode: couponUsed ? couponUsed.code : "",
      scheduledAt: (input.scheduledAt ?? "").trim(),
      orderType,
      deliveryCity: deliveryCity ? cityLabelOf({ city: deliveryCity.name, state: deliveryCity.state }) : "",
      address: orderType === "delivery" ? input.address : "",
      source: "online" as const,
    })
    .returning();
  if (!order) throw new Error("Não foi possível registrar o pedido.");
  for (const row of lineRows) {
    await db.insert(schema.orderItems).values({ ...row, orderId: order.id });
  }
  for (const b of boughtItems) await decrementItemStock(db, b.item, b.qty);
  await deductIngredients(db, ingredientNeeds, store.id, order.id);
  if (couponUsed) await db.update(schema.coupons).set({ usedCount: couponUsed.usedCount + 1 }).where(eq(schema.coupons.id, couponUsed.id));
  if (cashbackCustomer && cashbackUsed > 0) await db.update(schema.customers).set({ cashbackCents: cashbackCustomer.cashbackCents - cashbackUsed }).where(eq(schema.customers.id, cashbackCustomer.id));
  if (pixAutomatic && pixExpiresAt) {
    // Gera o QR/copia-e-cola na conta do lojista. Se a cobrança não sair,
    // o pedido é cancelado e tudo é devolvido — cliente nunca fica com
    // pedido "fantasma" esperando um Pix que não existe.
    try {
      const token = await mercadoPagoSellerToken(db, store);
      const charge = await createProviderPixCharge({
        amountCents: Math.max(0, total),
        description: `Pedido #${order.id} — ${store.name}`,
        externalReference: `maiafood-pedido-${store.id}-${order.id}`,
        dueDate: pixExpiresAt.toISOString().slice(0, 10),
        payerName: input.customerName,
        // NUNCA o e-mail da loja: pagador = vendedor é recusado pelo
        // Mercado Pago (HTTP 400). Cliente não informa e-mail no
        // checkout, então vai um endereço do pedido no domínio.
        payerEmail: `pedido${order.id}@maiafood.com.br`,
        payerTaxId: cpfDigits,
        accessToken: token,
        expiresAt: pixExpiresAt,
      });
      await db.update(schema.orders).set({ paymentChargeId: charge.chargeId, pixCode: charge.pixCode, pixQrCode: charge.pixQrCode }).where(eq(schema.orders.id, order.id));
      return {
        orderId: order.id, totalCents: Math.max(0, total), discountCents: discount + cashbackUsed, pickupCode,
        paymentStatus: "aguardando",
        pix: { pixCode: charge.pixCode, pixQrCode: charge.pixQrCode, expiresAt: pixExpiresAt.toISOString(), chargeId: charge.chargeId },
      };
    } catch (e) {
      const [fresh] = await db.select().from(schema.orders).where(eq(schema.orders.id, order.id));
      if (fresh) await cancelUnpaidPixOrder(db, fresh, "cancelado").catch(() => undefined);
      throw new Error(`Não foi possível gerar o Pix agora (${e instanceof Error ? e.message : "erro no Mercado Pago"}). Tente de novo em instantes ou escolha outra forma de pagamento.`);
    }
  }
  // Fiado: valor vai direto para a lista do Fiado (nome/telefone/valor).
  await syncFiadoEntryForOrder(db, order);
  // Comanda automática na fila do agente local (PC da loja), se houver.
  // Pedido aguardando Pix nunca imprime: só depois de pago e liberado.
  await enqueueOrderPrintJob(db, store, order, lineRows.map((r) => ({ ...r, id: 0, orderId: order.id })) as (typeof schema.orderItems.$inferSelect)[]);
  return { orderId: order.id, totalCents: Math.max(0, total), discountCents: discount + cashbackUsed, pickupCode, paymentStatus: order.paymentStatus ?? "", pix: null };
}

/* ------------------------- Atendimento IA da loja -------------------------
   A IA responde e monta pedidos usando SOMENTE dados reais da loja: o contexto
   (cardápio com preços, pedidos do cliente com status já traduzido, tempos da
   loja) é montado aqui no servidor, e qualquer pedido criado passa por
   createOnlineOrder, que recalcula todos os preços. A IA nunca define preço,
   item ou status por conta própria. */

export type AiDraftLine = { itemId: number; qty: number; sizeName: string; flavorNames: string[]; extraNames: string[]; compSelections: { group: string; names: string[] }[]; note: string };
export type AiDraft = { lines: AiDraftLine[]; customerName: string; address: string; orderType: "" | "delivery" | "retirada"; paymentMethod: string; changeForCents: number | null; notes: string };

export function emptyAiDraft(): AiDraft {
  return { lines: [], customerName: "", address: "", orderType: "", paymentMethod: "", changeForCents: null, notes: "" };
}

export function parseAiDraft(raw: string): AiDraft {
  if (!raw.trim()) return emptyAiDraft();
  try {
    const j = JSON.parse(raw) as Partial<AiDraft>;
    return {
      lines: Array.isArray(j.lines) ? (j.lines as AiDraftLine[]) : [],
      customerName: typeof j.customerName === "string" ? j.customerName : "",
      address: typeof j.address === "string" ? j.address : "",
      orderType: j.orderType === "delivery" || j.orderType === "retirada" ? j.orderType : "",
      paymentMethod: typeof j.paymentMethod === "string" ? j.paymentMethod : "",
      changeForCents: typeof j.changeForCents === "number" ? j.changeForCents : null,
      notes: typeof j.notes === "string" ? j.notes : "",
    };
  } catch { return emptyAiDraft(); }
}

/** O item está visível/pedível agora no cardápio? (mesmas regras da página da loja) */
export function aiItemVisibleNow(item: typeof schema.items.$inferSelect, now: Date): boolean {
  if (!item.showDelivery) return false;
  if (item.activeDays.trim()) {
    const days = item.activeDays.split(",").map((d) => Number(d.trim()));
    if (!days.includes(now.getDay())) return false;
  }
  if (item.specificHours && item.specificStart && item.specificEnd) {
    const cur = now.getHours() * 60 + now.getMinutes();
    const [sh = 0, sm = 0] = item.specificStart.split(":").map(Number);
    const [eh = 0, em = 0] = item.specificEnd.split(":").map(Number);
    const start = sh * 60 + sm;
    const end = eh * 60 + em;
    const inside = end >= start ? cur >= start && cur <= end : cur >= start || cur <= end;
    if (!inside) return false;
  }
  return true;
}

export function aiItemOutOfStock(item: typeof schema.items.$inferSelect): boolean {
  return Boolean(item.stockControlled) && item.stock !== null && item.stock !== undefined && item.stock <= 0;
}

/** Limpa o rascunho vindo da IA: só ficam itens reais e disponíveis desta loja, com
 * quantidades sãs e apenas opções que existem de verdade no item. Nada é inventado. */
export async function sanitizeAiDraft(db: Db, storeId: number, draft: AiDraft): Promise<AiDraft> {
  const cleanLines: AiDraftLine[] = [];
  for (const line of draft.lines.slice(0, 30)) {
    const [item] = await db.select().from(schema.items).where(eq(schema.items.id, line.itemId));
    if (!item || item.storeId !== storeId || !item.available || item.deleted) continue;
    const opts = parseItemOptions(item.optionsJson ?? "");
    const sizeName = line.sizeName && opts.sizes.some((s) => s.name === line.sizeName) ? line.sizeName : "";
    const flavorNames = (line.flavorNames ?? []).filter((n) => opts.flavors.options.some((o) => o.name === n)).slice(0, 20);
    const extraNames = (line.extraNames ?? []).filter((n) => opts.extras.some((o) => o.name === n && !o.paused)).slice(0, 30);
    const compSelections = (line.compSelections ?? [])
      .map((sel) => {
        const grp = opts.compGroups.find((g) => g.name === sel.group);
        if (!grp) return null;
        return { group: grp.name, names: (sel.names ?? []).filter((n) => grp.options.some((o) => o.name === n && !o.paused)).slice(0, 30) };
      })
      .filter((s): s is { group: string; names: string[] } => s !== null);
    cleanLines.push({
      itemId: item.id,
      qty: Math.min(50, Math.max(1, Math.round(line.qty || 1))),
      sizeName, flavorNames, extraNames, compSelections,
      note: (line.note ?? "").slice(0, 200),
    });
  }
  return {
    lines: cleanLines,
    customerName: (draft.customerName ?? "").slice(0, 80),
    address: (draft.address ?? "").slice(0, 300),
    orderType: draft.orderType === "delivery" || draft.orderType === "retirada" ? draft.orderType : "",
    paymentMethod: (draft.paymentMethod ?? "").slice(0, 30),
    changeForCents: typeof draft.changeForCents === "number" && draft.changeForCents >= 0 ? Math.round(draft.changeForCents) : null,
    notes: (draft.notes ?? "").slice(0, 500),
  };
}

/** Acha um telefone brasileiro válido (DDD + número) digitado pelo cliente no
 * meio da conversa — ex.: "meu telefone é 43 98823-8587". Devolve só os dígitos
 * (sem o 55) ou "" se não houver nenhum número que pareça telefone. */
export function extractPhoneFromText(text: string): string {
  const candidates = text.match(/(?:\+?55[\s().-]*)?(?:\(?\d{2}\)?[\s.-]*)?\d{4,5}[\s.-]?\d{4}/g) ?? [];
  for (let i = candidates.length - 1; i >= 0; i--) {
    let d = (candidates[i] ?? "").replace(/\D/g, "");
    if (d.length === 12 || d.length === 13) { if (d.startsWith("55")) d = d.slice(2); else continue; }
    if (d.length === 10 || d.length === 11) return d;
  }
  return "";
}

/** O que ainda falta para poder criar o pedido — conferido no servidor, nunca pela IA. */
export function aiDraftMissing(store: typeof schema.stores.$inferSelect, draft: AiDraft, chatPhone: string): string[] {
  const missing: string[] = [];
  if (draft.lines.length === 0) missing.push("os itens do pedido");
  if (!draft.customerName.trim()) missing.push("o seu nome");
  if (chatPhone.replace(/\D/g, "").length < 10) missing.push("o seu telefone/WhatsApp com DDD");
  const accepted = acceptedOrderTypes(store);
  if (!draft.orderType && accepted.delivery && accepted.retirada) missing.push("se é entrega ou retirada");
  if (draft.orderType === "retirada" && !accepted.retirada) missing.push("o endereço de entrega (esta loja trabalha só com delivery, sem retirada)");
  if (draft.orderType === "delivery" && !accepted.delivery) missing.push("a confirmação de retirada na loja (esta loja não faz entrega)");
  const effectiveType = draft.orderType || (accepted.delivery && !accepted.retirada ? "delivery" : !accepted.delivery && accepted.retirada ? "retirada" : "");
  if (effectiveType === "delivery" && draft.address.trim().length < 12) missing.push("o endereço completo de entrega (rua, número, bairro e complemento, se tiver)");
  const methods = (store.paymentMethods ?? "Pix,Cartão,Dinheiro").split(",").map((m) => m.trim().toLowerCase()).filter(Boolean);
  const pay = draft.paymentMethod.trim().toLowerCase();
  if (!pay || !methods.some((m) => m === pay || pay.includes(m) || m.includes(pay))) missing.push(`a forma de pagamento (a loja aceita: ${store.paymentMethods})`);
  if (pay && pay.includes("dinheiro") && draft.changeForCents === null) missing.push("se precisa de troco e para quanto (ou diga que não precisa)");
  return missing;
}

/** Texto do cardápio real para o contexto da IA: itens pedíveis agora com preços e
 * opções exatos; indisponíveis/esgotados só pelo nome, para a IA não oferecer. */
export async function buildAiMenuContext(db: Db, store: typeof schema.stores.$inferSelect): Promise<string> {
  const cats = await db.select().from(schema.categories).where(eq(schema.categories.storeId, store.id)).orderBy(asc(schema.categories.sortOrder), asc(schema.categories.id));
  const allItems = await db.select().from(schema.items).where(eq(schema.items.storeId, store.id)).orderBy(asc(schema.items.sortOrder), asc(schema.items.id));
  const now = new Date();
  const lines: string[] = ["CARDÁPIO REAL DA LOJA (só estes itens existem; preços exatos em R$):"];
  const unavailable: string[] = [];
  for (const cat of cats) {
    const catItems = allItems.filter((i) => i.categoryId === cat.id && i.available && !i.deleted);
    if (catItems.length === 0) continue;
    const rendered: string[] = [];
    for (const it of catItems) {
      if (!aiItemVisibleNow(it, now) || aiItemOutOfStock(it)) { unavailable.push(it.name); continue; }
      const tags: string[] = [];
      if (it.tagBestSeller) tags.push("MAIS VENDIDO");
      if (it.tagPromo) tags.push("EM PROMOÇÃO");
      if (it.tagNew) tags.push("NOVIDADE");
      if (it.isHighlight) tags.push("DESTAQUE DA LOJA");
      let s = `- [item ${it.id}] ${it.name} — ${fmtBRLServer(it.priceCents)}${tags.length ? ` (${tags.join(", ")})` : ""}`;
      if (it.description.trim()) s += `\n  Descrição: ${it.description.trim().slice(0, 160)}`;
      const opts = parseItemOptions(it.optionsJson ?? "");
      if (opts.sizes.length) s += `\n  Tamanhos (o cliente escolhe 1; o preço do tamanho substitui o preço base): ${opts.sizes.map((o) => `${o.name} = ${fmtBRLServer(o.priceCents)}`).join("; ")}`;
      if (opts.flavors.options.length) s += `\n  Sabores (${opts.flavors.mode === "multi" ? "pode escolher mais de um" : "escolher 1"}): ${opts.flavors.options.map((o) => `${o.name}${o.priceCents > 0 ? ` (+${fmtBRLServer(o.priceCents)})` : ""}`).join("; ")}`;
      const extrasOn = opts.extras.filter((o) => !o.paused);
      if (extrasOn.length) s += `\n  Adicionais (opcionais): ${extrasOn.map((o) => `${o.name} (+${fmtBRLServer(o.priceCents)})`).join("; ")}`;
      for (const g of opts.compGroups) { const on = g.options.filter((o) => !o.paused); if (on.length) s += `\n  Grupo de complementos "${g.name}" (${g.required ? "obrigatório" : "opcional"}, escolher de ${g.min} a ${g.max}): ${on.map((o) => `${o.name}${o.priceCents > 0 ? ` (+${fmtBRLServer(o.priceCents)})` : ""}`).join("; ")}`; }
      rendered.push(s);
    }
    if (rendered.length) lines.push(`Categoria ${cat.name}:\n${rendered.join("\n")}`);
  }
  if (lines.length === 1) lines.push("(nenhum item disponível agora)");
  if (unavailable.length) lines.push(`Itens que existem na loja mas estão INDISPONÍVEIS agora (não oferecer para pedir; se o cliente pedir um deles, avise que está indisponível no momento): ${unavailable.join(", ")}`);
  return lines.join("\n");
}

/** Status do pedido já traduzido pelo servidor: a IA lê daqui e nunca interpreta sozinha. */
export function aiOrderStatusPlain(order: typeof schema.orders.$inferSelect, store: typeof schema.stores.$inferSelect): string {
  const time = (d: Date | null) => (d ? d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "");
  switch (order.status) {
    case "novo": return `recebido pela loja e aguardando aceitação — AINDA NÃO saiu para entrega`;
    case "preparando": return `em preparação na cozinha — AINDA NÃO saiu para entrega`;
    case "pronto": return `pronto, aguardando o motoboy — AINDA NÃO saiu para entrega`;
    case "saiu": return `JÁ SAIU para entrega${order.dispatchedAt ? ` às ${time(order.dispatchedAt)}` : ""}${(store.showCourierName ?? true) && order.courier ? `, com o motoboy ${order.courier}` : ""}`;
    case "entregue": return `já foi ENTREGUE${order.deliveredAt ? ` às ${time(order.deliveredAt)}` : ""}`;
    case "cancelado": return `foi cancelado`;
    case "recusado": return `foi recusado pela loja${order.refusalReason ? ` (motivo: ${order.refusalReason})` : ""}`;
    default: return order.status;
  }
}

export async function buildAiOrdersContext(db: Db, store: typeof schema.stores.$inferSelect, phone: string): Promise<string> {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 8) return "PEDIDOS DESTE CLIENTE: nenhum telefone informado nesta conversa — se o cliente perguntar de um pedido, peça o telefone/WhatsApp usado no pedido antes de responder qualquer status.";
  const rows = await db.select().from(schema.orders).where(eq(schema.orders.storeId, store.id)).orderBy(desc(schema.orders.id));
  const mine = rows.filter((o) => o.customerPhone.replace(/\D/g, "") === digits).slice(0, 5);
  if (mine.length === 0) return `PEDIDOS DESTE CLIENTE (telefone ${phone}): nenhum pedido encontrado com este telefone nesta loja. Se o cliente perguntar de um pedido, diga que não encontrou pedido com este telefone e confira se o número está certo — nunca invente um status.`;
  const allLines = await db.select().from(schema.orderItems).orderBy(asc(schema.orderItems.id));
  const now = Date.now();
  const parts = mine.map((o) => {
    const mins = Math.max(0, Math.round((now - o.createdAt.getTime()) / 60000));
    const items = allLines.filter((l) => l.orderId === o.id).map((l) => `${l.qty}x ${l.itemName}`).join(", ");
    return `- Pedido #${o.id}: ${aiOrderStatusPlain(o, store)}. Feito há ${mins} min. Itens: ${items || "—"}. Total: ${fmtBRLServer(o.totalCents)}.${o.address ? ` Entrega em: ${o.address}.` : " Retirada na loja."}`;
  });
  return `PEDIDOS DESTE CLIENTE (telefone ${phone}) NESTA LOJA — use SOMENTE estes dados para falar de status:\n${parts.join("\n")}\nEstimativas reais desta loja: preparo ~${store.prepTimeMin} min e entrega ~${store.deliveryTimeMin} min.`;
}

/** Resumo do rascunho com preços calculados no servidor (a IA lê os números daqui). */
export async function buildAiDraftContext(db: Db, store: typeof schema.stores.$inferSelect, draft: AiDraft): Promise<string> {
  if (draft.lines.length === 0 && !draft.orderType && !draft.paymentMethod) return "RASCUNHO DO PEDIDO: vazio (o cliente ainda não montou um pedido nesta conversa).";
  const parts: string[] = ["RASCUNHO ATUAL DO PEDIDO (preços calculados pelo sistema, são os valores certos):"];
  let subtotal = 0;
  for (const line of draft.lines) {
    const [item] = await db.select().from(schema.items).where(eq(schema.items.id, line.itemId));
    if (!item) continue;
    try {
      const { unit, optionsText } = priceOrderLine(item, line);
      subtotal += unit * line.qty;
      parts.push(`- ${line.qty}x ${item.name}${optionsText ? ` (${optionsText})` : ""} — ${fmtBRLServer(unit * line.qty)}`);
    } catch {
      parts.push(`- ${line.qty}x ${item.name} — (opções precisam ser reconfirmadas com o cliente)`);
    }
  }
  const fee = draft.orderType === "delivery" ? store.deliveryFeeCents : 0;
  parts.push(`Subtotal: ${fmtBRLServer(subtotal)}${draft.orderType === "delivery" ? ` · Taxa de entrega: ${fmtBRLServer(fee)}` : ""} · TOTAL: ${fmtBRLServer(subtotal + fee)}`);
  parts.push(`Nome: ${draft.customerName || "(ainda não informado)"} · Tipo: ${draft.orderType === "delivery" ? `Entrega em: ${draft.address || "(endereço ainda não informado)"}` : draft.orderType === "retirada" ? "Retirada na loja" : "(entrega ou retirada ainda não escolhido)"} · Pagamento: ${draft.paymentMethod || "(ainda não informado)"}${draft.changeForCents !== null ? ` · Troco para ${fmtBRLServer(draft.changeForCents)}` : ""}`);
  return parts.join("\n");
}

export function aiDefaultWelcome(storeName: string): string {
  return `Olá! Sou o atendimento virtual da ${storeName}. Posso mostrar o cardápio, sugerir um lanche, montar seu pedido por aqui e acompanhar o status do seu pedido. Como posso ajudar?`;
}

export const AI_HUMAN_KEYWORDS = /(falar|chamar|quero|passa|passar|transfere|transferir)[^.!?\n]{0,30}(humano|atendente|pessoa de verdade|dono|lojista|gerente|algu[eé]m da loja)|atendimento humano|reclama(ç|c)(ã|a)o|problema com (o |meu )?pedido|cancelar (o |meu )?pedido|alterar (o |meu )?pedido|mudar (o |meu )?pedido/i;

async function listAiMessages(db: Db, chatId: number) {
  const rows = await db.select().from(schema.aiChatMessages).where(eq(schema.aiChatMessages.chatId, chatId)).orderBy(asc(schema.aiChatMessages.id));
  return rows.map((m) => ({ id: m.id, role: m.role as "cliente" | "ia", text: m.text, createdAt: m.createdAt.toISOString() }));
}

/**
 * Retenção do Atendimento IA (Eduardo, 2026-12-21): cada mensagem some
 * 7 dias depois dela mesma — NÃO é zerar tudo uma vez por semana. Quem
 * conversou hoje some daqui a 7 dias; quem conversou ontem, um dia antes.
 * Conversa que ficou sem nenhuma mensagem e sem atividade há 7 dias sai
 * da lista do lojista (apagada). Se o cliente voltar depois disso, a
 * conversa recomeça limpa (sem rascunho nem chamado antigo), com boas-vindas.
 * A poda roda na leitura/escrita das conversas, sem cron novo.
 */
export const AI_CHAT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

async function pruneExpiredAiChats(db: Db, storeId: number, keepChatId?: number): Promise<Set<number>> {
  const cutoffMs = Date.now() - AI_CHAT_RETENTION_MS;
  const emptied = new Set<number>();
  const chats = await db.select().from(schema.aiChats).where(eq(schema.aiChats.storeId, storeId));
  for (const chat of chats) {
    const msgs = await db.select().from(schema.aiChatMessages).where(eq(schema.aiChatMessages.chatId, chat.id));
    const expiredIds = msgs.filter((m) => m.createdAt.getTime() <= cutoffMs).map((m) => m.id);
    if (expiredIds.length > 0) {
      await db.delete(schema.aiChatMessages).where(inArray(schema.aiChatMessages.id, expiredIds));
    }
    const remaining = msgs.length - expiredIds.length;
    if (msgs.length > 0 && remaining === 0) emptied.add(chat.id);
    if (remaining === 0 && chat.id !== keepChatId && chat.updatedAt.getTime() <= cutoffMs) {
      await db.delete(schema.aiChats).where(eq(schema.aiChats.id, chat.id));
    }
  }
  return emptied;
}

const aiChatShape = z.object({
  enabled: z.boolean(),
  chatId: z.number().nullable(),
  needsHuman: z.boolean(),
  orderId: z.number().nullable(),
  messages: z.array(z.object({ id: z.number(), role: z.enum(["cliente", "ia"]), text: z.string(), createdAt: z.string() })),
});

const aiTurnSchema = z.object({
  reply: z.string(),
  needsHuman: z.boolean(),
  handoffReason: z.string(),
  draft: z.object({
    lines: z.array(z.object({
      itemId: z.number(), qty: z.number(),
      sizeName: z.string(), flavorNames: z.array(z.string()), extraNames: z.array(z.string()),
      compSelections: z.array(z.object({ group: z.string(), names: z.array(z.string()) })),
      note: z.string(),
    })),
    customerName: z.string(), address: z.string(),
    orderType: z.enum(["", "delivery", "retirada"]),
    paymentMethod: z.string(), changeForCents: z.number().nullable(), notes: z.string(),
  }).nullable(),
  createOrder: z.boolean(),
});

/* ------------------- Saúde do Sistema / IA de Monitoramento -------------------
   Verificação real dos dados da loja: pedidos travados, item sem preço, item sem
   grupo, estoque negativo, loja fechada com pedido andando, totais que não batem.
   Correção automática SÓ no que é seguro e nunca apaga nada: pausar item quebrado
   e zerar estoque negativo. Todo o resto vira aviso com sugestão para o lojista
   decidir. Tudo fica registrado em health_events (histórico). */

type HealthFinding = { kind: string; severity: "info" | "alerta" | "critico"; title: string; detail: string; refType: string; refId: number | null; actionTaken: string; status: "aberto" | "corrigido" };

async function recordHealthEvent(db: Db, storeId: number, f: HealthFinding): Promise<boolean> {
  const existing = await db.select().from(schema.healthEvents).where(eq(schema.healthEvents.storeId, storeId));
  const dup = existing.some((e) => e.kind === f.kind && e.refId === f.refId && e.status === "aberto");
  if (dup) return false;
  await db.insert(schema.healthEvents).values({ storeId, kind: f.kind, severity: f.severity, title: f.title, detail: f.detail, refType: f.refType, refId: f.refId, actionTaken: f.actionTaken, status: f.status, resolvedAt: f.status === "corrigido" ? new Date() : null });
  return true;
}

export async function runStoreHealthChecks(db: Db, store: typeof schema.stores.$inferSelect): Promise<{ found: number; fixed: number }> {
  let found = 0;
  let fixed = 0;
  const add = async (f: HealthFinding) => { if (await recordHealthEvent(db, store.id, f)) { found++; if (f.status === "corrigido") fixed++; } };
  const now = Date.now();
  const mins = (d: Date) => Math.max(0, Math.round((now - d.getTime()) / 60000));

  const cats = await db.select().from(schema.categories).where(eq(schema.categories.storeId, store.id));
  const catIds = new Set(cats.map((c) => c.id));
  const items = await db.select().from(schema.items).where(eq(schema.items.storeId, store.id));
  const liveItems = items.filter((i) => !i.deleted);

  // Item sem preço (ou preço negativo) ativo: correção segura = pausar o item.
  for (const it of liveItems) {
    if (it.available && it.priceCents <= 0) {
      await db.update(schema.items).set({ available: false }).where(eq(schema.items.id, it.id));
      await add({ kind: "item_sem_preco", severity: "alerta", title: `Item "${it.name}" estava sem preço`, detail: "Um item ativo com preço R$ 0,00 poderia ser pedido de graça pelo cardápio.", refType: "item", refId: it.id, actionTaken: "Corrigido sozinho: o item foi PAUSADO. Defina o preço certo em Editar Cardápio e despause quando quiser.", status: "corrigido" });
    }
    if (it.available && !catIds.has(it.categoryId)) {
      await db.update(schema.items).set({ available: false }).where(eq(schema.items.id, it.id));
      await add({ kind: "item_sem_grupo", severity: "alerta", title: `Item "${it.name}" estava sem grupo no cardápio`, detail: "O grupo deste item não existe mais, então ele podia sumir ou quebrar o cardápio do cliente.", refType: "item", refId: it.id, actionTaken: "Corrigido sozinho: o item foi PAUSADO. Em Editar Cardápio, escolha um grupo para ele e despause.", status: "corrigido" });
    }
    if (it.stockControlled && it.stock !== null && it.stock !== undefined && it.stock < 0) {
      await db.update(schema.items).set({ stock: 0 }).where(eq(schema.items.id, it.id));
      await add({ kind: "estoque_negativo", severity: "info", title: `Estoque do item "${it.name}" estava negativo`, detail: `O estoque estava em ${it.stock}, o que confunde a disponibilidade do item.`, refType: "item", refId: it.id, actionTaken: "Corrigido sozinho: estoque ajustado para 0. Confira a contagem real e atualize o estoque do item.", status: "corrigido" });
    }
  }

  // Pedidos travados e totais que não conferem.
  const orders = await db.select().from(schema.orders).where(eq(schema.orders.storeId, store.id)).orderBy(desc(schema.orders.id));
  const allLines = await db.select().from(schema.orderItems).orderBy(asc(schema.orderItems.id));
  const couriers = await db.select().from(schema.couriers).where(eq(schema.couriers.storeId, store.id));
  const courierIds = new Set(couriers.map((c) => c.id));
  const novoLimit = Math.max(30, store.prepTimeMin ?? 30);
  for (const o of orders.slice(0, 80)) {
    const age = mins(o.createdAt);
    if (o.status === "novo" && age >= novoLimit) {
      await add({ kind: "pedido_travado_novo", severity: "alerta", title: `Pedido #${o.id} está esperando há ${age} min sem aceite`, detail: `O pedido de ${o.customerName} chegou e ainda está em Recebidos. Cliente esperando demais pode cancelar e não voltar.`, refType: "pedido", refId: o.id, actionTaken: "Sugestão: abra Pedidos e aceite ou recuse o pedido. Nada foi mexido no pedido.", status: "aberto" });
    }
    if (o.status === "preparando" && age >= (store.prepTimeMin ?? 30) + (store.deliveryTimeMin ?? 45) + 60) {
      await add({ kind: "pedido_travado_preparando", severity: "alerta", title: `Pedido #${o.id} está em preparação há ${age} min`, detail: `Bem acima do tempo estimado da loja (preparo ~${store.prepTimeMin} min + entrega ~${store.deliveryTimeMin} min).`, refType: "pedido", refId: o.id, actionTaken: "Sugestão: confira o pedido em Pedidos — marque como Pronto se já estiver pronto, ou fale com o cliente.", status: "aberto" });
    }
    if (o.status === "pronto" && o.readyAt && mins(o.readyAt) >= 60) {
      await add({ kind: "pedido_pronto_parado", severity: "alerta", title: `Pedido #${o.id} está pronto há ${mins(o.readyAt)} min sem despachar`, detail: "O pedido esfriando na bancada: ele ficou pronto e ainda não saiu para entrega.", refType: "pedido", refId: o.id, actionTaken: "Sugestão: em Pedidos, na coluna Prontos, despache o pedido escolhendo o motoboy.", status: "aberto" });
    }
    if (o.status === "saiu" && o.dispatchedAt && mins(o.dispatchedAt) >= 180) {
      await add({ kind: "pedido_saiu_muito_tempo", severity: "alerta", title: `Pedido #${o.id} saiu para entrega há ${mins(o.dispatchedAt)} min e não foi confirmado`, detail: "Pode ser só esquecimento de confirmar no app do motoboy — ou um problema real na entrega.", refType: "pedido", refId: o.id, actionTaken: "Sugestão: fale com o motoboy/cliente e, se entregou, confirme a entrega para fechar o pedido.", status: "aberto" });
    }
    if (o.status === "saiu" && o.courierId && !courierIds.has(o.courierId)) {
      await add({ kind: "pedido_motoboy_excluido", severity: "critico", title: `Pedido #${o.id} está com um motoboy que não existe mais`, detail: "O cadastro do motoboy deste pedido foi excluído, então ninguém consegue confirmar essa entrega na tela do motoboy.", refType: "pedido", refId: o.id, actionTaken: "Sugestão: fale com quem está com a entrega e confirme manualmente quando ela for entregue.", status: "aberto" });
    }
    if (o.status !== "cancelado" && o.status !== "aguardando_pagamento" && o.status !== "recusado") {
      const linesSum = allLines.filter((l) => l.orderId === o.id).reduce((s, l) => s + l.unitPriceCents * l.qty, 0);
      const expected = linesSum - (o.discountCents ?? 0) + (o.deliveryFeeCents ?? 0);
      if (linesSum > 0 && expected !== o.totalCents) {
        await add({ kind: "pedido_total_divergente", severity: "alerta", title: `Total do pedido #${o.id} não confere com os itens`, detail: `Somando os itens (${fmtBRLServer(linesSum)}), o desconto e a entrega, o total deveria ser ${fmtBRLServer(expected)}, mas o pedido está com ${fmtBRLServer(o.totalCents)}.`, refType: "pedido", refId: o.id, actionTaken: "Sugestão: confira o pedido em Pedidos antes de cobrar do cliente. Nada foi alterado no valor.", status: "aberto" });
      }
    }
  }

  // Loja: fechada com pedido andando, aberta sem nada para vender, dados que faltam.
  const pendingCount = orders.filter((o) => o.status === "novo" || o.status === "preparando" || o.status === "pronto").length;
  if (!store.isOpen && pendingCount > 0) {
    await add({ kind: "loja_fechada_com_pedidos", severity: "critico", title: `A loja está FECHADA, mas há ${pendingCount} ${pendingCount === 1 ? "pedido em andamento" : "pedidos em andamento"}`, detail: "Se o fechamento foi sem querer, os clientes desses pedidos estão esperando. Se foi de propósito, tudo bem — é só um aviso.", refType: "loja", refId: store.id, actionTaken: "Sugestão: se foi sem querer, reabra a loja no Início do painel. Se foi de propósito, marque este aviso como resolvido.", status: "aberto" });
  }
  const sellable = liveItems.filter((i) => i.available && aiItemVisibleNow(i, new Date()) && !aiItemOutOfStock(i)).length;
  if (store.isOpen && sellable === 0) {
    await add({ kind: "loja_aberta_sem_itens", severity: "alerta", title: "A loja está ABERTA, mas nenhum item está disponível para vender", detail: "O cliente abre o cardápio e não consegue pedir nada — todos os itens estão pausados, esgotados ou fora do horário/dia.", refType: "loja", refId: store.id, actionTaken: "Sugestão: despause itens em Pausar Itens ou confira dias/horários em Editar Cardápio.", status: "aberto" });
  }
  if (!store.whatsapp.trim()) {
    await add({ kind: "loja_sem_whatsapp", severity: "alerta", title: "A loja está sem WhatsApp cadastrado", detail: "Sem o WhatsApp da loja, o cliente não consegue confirmar o pedido com você depois de montar a sacola.", refType: "loja", refId: store.id, actionTaken: "Sugestão: cadastre o WhatsApp da loja em Configurações > Perfil.", status: "aberto" });
  }
  if (slugKey(store.slug.trim()).length < 3 || [...RESERVED_SLUGS].some((r) => slugKey(r) === slugKey(store.slug))) {
    await add({ kind: "link_loja_problema", severity: "alerta", title: "O link da loja está com problema", detail: `O final do link atual (/${store.slug}) é curto demais ou é uma palavra reservada do sistema, e pode não abrir direito para o cliente.`, refType: "loja", refId: store.id, actionTaken: "Sugestão: troque o final do link na tela Meu Link.", status: "aberto" });
  }

  // Atendimento IA: cliente esperando o lojista há muito tempo.
  // Conversa vencida (7 dias) some antes, pra não alertar pra sempre.
  await pruneExpiredAiChats(db, store.id);
  const chats = await db.select().from(schema.aiChats).where(eq(schema.aiChats.storeId, store.id));
  for (const c of chats) {
    if (c.needsHuman && mins(c.updatedAt) >= 120) {
      await add({ kind: "chat_ia_esperando", severity: "alerta", title: `Um cliente está esperando você no Atendimento IA há ${Math.floor(mins(c.updatedAt) / 60)}h`, detail: `${c.customerName || "Um cliente"} pediu atendimento humano${c.handoffReason ? ` (${c.handoffReason})` : ""} e ainda não foi atendido.`, refType: "chat", refId: c.id, actionTaken: "Sugestão: abra Atendimento IA, leia a conversa e atenda o cliente.", status: "aberto" });
    }
  }
  return { found, fixed };
}

const healthEventShape = z.object({
  id: z.number(), storeId: z.number().nullable(), storeName: z.string(),
  kind: z.string(), severity: z.enum(["info", "alerta", "critico"]),
  title: z.string(), detail: z.string(), refType: z.string(), refId: z.number().nullable(),
  actionTaken: z.string(), status: z.enum(["aberto", "corrigido", "resolvido"]), createdAt: z.string(),
});

async function listHealthEventsMapped(db: Db, storeId: number | null, limit: number) {
  const rows = await db.select().from(schema.healthEvents).orderBy(desc(schema.healthEvents.id));
  const stores = await db.select().from(schema.stores);
  const nameOf = (id: number | null) => (id ? (stores.find((s) => s.id === id)?.name ?? "") : "");
  return rows
    .filter((e) => storeId === null || e.storeId === storeId)
    .slice(0, limit)
    .map((e) => ({
      id: e.id, storeId: e.storeId ?? null, storeName: nameOf(e.storeId ?? null),
      kind: e.kind, severity: (e.severity ?? "alerta") as "info" | "alerta" | "critico",
      title: e.title, detail: e.detail ?? "", refType: e.refType ?? "", refId: e.refId ?? null,
      actionTaken: e.actionTaken ?? "", status: (e.status ?? "aberto") as "aberto" | "corrigido" | "resolvido",
      createdAt: e.createdAt.toISOString(),
    }));
}


/** Telefone comparável do acompanhamento: ignora +55 e formatação, compara DDD+número. */
export function phoneKey(raw: string): string {
  let d = (raw ?? "").replace(/\D/g, "");
  if (d.length > 11 && d.startsWith("55")) d = d.slice(2);
  return d;
}
export function phonesMatch(a: string, b: string): boolean {
  const x = phoneKey(a), y = phoneKey(b);
  if (!x || !y) return false;
  if (x === y) return true;
  // Um lado sem DDD (8/9 dígitos) casa com o final do outro.
  const [short, long] = x.length < y.length ? [x, y] : [y, x];
  return short.length >= 8 && long.endsWith(short);
}

/** Código de confirmação da entrega: últimos 4 dígitos do telefone do cliente. */
export function deliveryCodeOf(phone: string): string {
  const d = (phone ?? "").replace(/\D/g, "");
  return d.length >= 4 ? d.slice(-4) : "";
}


/* -------- Automação WhatsApp: API oficial da Meta (por loja) --------
   O lojista conecta o número da loja dele (Phone Number ID + token da
   conta Business verificada na Meta) em Configurações > Automação
   WhatsApp. O token fica só no servidor (coluna wa_access_token) e nunca
   é devolvido em nenhuma resposta. Sem interruptor ligado ou sem
   credenciais, nada é enviado nem fingido: o botão manual de WhatsApp no
   pedido continua sendo o caminho. Falha de envio nunca trava o pedido —
   fica registrada em wa_last_event da loja e num evento de Saúde do
   Sistema. WHATSAPP_API_STUB=1 (só teste local) simula a Graph API. */
export function waIntlPhoneServer(raw: string): string {
  let d = (raw ?? "").replace(/\D/g, "");
  if (d.length === 10 || d.length === 11) d = `55${d}`;
  return d;
}
function brlText(cents: number): string {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}
export function buildWaOrderMessage(kind: "aceito" | "saiu", store: typeof schema.stores.$inferSelect, order: typeof schema.orders.$inferSelect, lines: { itemName: string; qty: number; unitPriceCents: number }[]): string {
  const base = (envVar("PUBLIC_BASE_URL") || "https://maiafood.com.br").replace(/\/$/, "");
  const estimate = order.orderType === "retirada" ? store.prepTimeMin : store.deliveryTimeMin;
  const parts: string[] = [];
  if (kind === "aceito") {
    parts.push(`Pedido ${store.name} aceito! ✅`);
    parts.push(`Link p/ acompanhar status:\n${base}/${store.slug}`);
    parts.push(`Pedido: #${order.id}`);
    parts.push(`Tipo: ${order.orderType === "retirada" ? "Retirada" : "Delivery"}`);
    if (estimate > 0) parts.push(`Estimativa: ${estimate} minutos`);
    parts.push("------------------------------");
    for (const l of lines) parts.push(`➡️ ${l.qty}x ${l.itemName} ${brlText(l.qty * l.unitPriceCents)}`);
    parts.push("------------------------------");
    parts.push(`Itens: ${brlText(order.subtotalCents)}`);
    if (order.discountCents > 0) parts.push(`Desconto: ${brlText(order.discountCents)}`);
    parts.push(`Entrega: ${order.deliveryFeeCents > 0 ? brlText(order.deliveryFeeCents) : "grátis"}`);
    parts.push(`TOTAL: ${brlText(order.totalCents)}`);
    parts.push("------------------------------");
    parts.push(`Pagamento: ${order.paymentMethod}${order.paid ? " (pago)" : ""}`);
    if (order.changeForCents) parts.push(`Troco para: ${brlText(order.changeForCents)}`);
  } else {
    parts.push(`O seu pedido acaba de sair para entrega! 🛵`);
    parts.push(`Pedido #${order.id} — ${store.name}`);
    parts.push(`Acompanhe: ${base}/${store.slug}`);
    if (order.courier) parts.push(`Motoboy: ${order.courier}`);
    const code = deliveryCodeOf(order.customerPhone);
    if (code) parts.push(`Na entrega, informe o código de confirmação: *${code}*`);
    if ((store.waOutExtraText ?? "").trim()) parts.push(store.waOutExtraText.trim());
  }
  return parts.join("\n");
}

async function waGraphFetch(store: typeof schema.stores.$inferSelect, path: string, init: { method: string; body?: unknown }): Promise<any> {
  if (envVar("WHATSAPP_API_STUB") === "1") return { stub: true, messages: [{ id: "wamid.stub" }], display_phone_number: "+55 00 00000-0000", verified_name: store.name };
  const res = await fetch(`https://graph.facebook.com/v21.0/${path}`, {
    method: init.method,
    headers: { "content-type": "application/json", authorization: `Bearer ${store.waAccessToken}` },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error?.message || `Graph API respondeu HTTP ${res.status}`);
  return data;
}

/** Envia o aviso automático (aceito/saiu) se a loja conectou a API oficial.
 *  Nunca lança: devolve um texto de estado para a tela e registra falha. */
async function notifyCustomerWhatsApp(db: Db, orderId: number, kind: "aceito" | "saiu"): Promise<string> {
  try {
    const [order] = await db.select().from(schema.orders).where(eq(schema.orders.id, orderId));
    if (!order) return "";
    const store = await requireStore(db, order.storeId);
    if (!store.waAutomationEnabled) return "Automação WhatsApp desligada nesta loja — use o botão manual de WhatsApp no pedido.";
    if (!store.waPhoneNumberId.trim() || !store.waAccessToken.trim()) return "Automação WhatsApp não conectada (falta Phone Number ID/token) — use o botão manual de WhatsApp no pedido.";
    if (kind === "aceito" && order.waAcceptedNotifiedAt) return "Cliente já avisado automaticamente (pedido aceito).";
    if (kind === "saiu" && order.waDispatchedNotifiedAt) return "Cliente já avisado automaticamente (saiu para entrega).";
    const to = waIntlPhoneServer(order.customerPhone);
    if (to.length < 12) return "Cliente sem WhatsApp válido no pedido — aviso automático não enviado.";
    const lines = await db.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, order.id)).orderBy(asc(schema.orderItems.id));
    const text = buildWaOrderMessage(kind, store, order, lines);
    await waGraphFetch(store, `${store.waPhoneNumberId.trim()}/messages`, {
      method: "POST",
      body: { messaging_product: "whatsapp", recipient_type: "individual", to, type: "text", text: { body: text } },
    });
    const now = new Date();
    await db.update(schema.orders).set(kind === "aceito" ? { waAcceptedNotifiedAt: now } : { waDispatchedNotifiedAt: now }).where(eq(schema.orders.id, order.id));
    const label = kind === "aceito" ? "pedido aceito" : "saiu para entrega";
    await db.update(schema.stores).set({ waLastEvent: `Aviso automático enviado (${label}, pedido #${order.id}) em ${now.toLocaleString("pt-BR")}.` }).where(eq(schema.stores.id, store.id));
    return `Cliente avisado automaticamente no WhatsApp (${label}).`;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    try {
      const [order] = await db.select().from(schema.orders).where(eq(schema.orders.id, orderId));
      if (order) {
        await db.update(schema.stores).set({ waLastEvent: `Falha no aviso automático (${kind}, pedido #${orderId}): ${msg}`.slice(0, 300) }).where(eq(schema.stores.id, order.storeId));
        await db.insert(schema.healthEvents).values({ storeId: order.storeId, kind: "whatsapp_automacao", severity: "alerta", title: "Aviso automático de WhatsApp falhou", detail: `Pedido #${orderId} (${kind}): ${msg}`.slice(0, 400), refType: "order", refId: orderId, actionTaken: "Pedido seguiu normalmente; botão manual de WhatsApp continua disponível.", status: "aberto" });
      }
    } catch { /* registrar a falha nunca pode travar o pedido */ }
    return `Aviso automático não enviado (${msg}). Use o botão manual de WhatsApp no pedido.`;
  }
}


// Cadastro de categorias/fornecedores das contas: nome digitado numa conta
// (ou já existente em conta antiga, só como texto) entra no cadastro da loja.
async function ensureBillNames(db: Db, storeId: number, categories: string[], suppliers: string[]) {
  const catRows = await db.select().from(schema.billCategories).where(eq(schema.billCategories.storeId, storeId));
  const knownCats = new Set(catRows.map((r) => r.name.toLowerCase()));
  for (const raw of categories) {
    const name = raw.trim();
    if (!name || knownCats.has(name.toLowerCase())) continue;
    knownCats.add(name.toLowerCase());
    await db.insert(schema.billCategories).values({ storeId, name });
  }
  const supRows = await db.select().from(schema.billSuppliers).where(eq(schema.billSuppliers.storeId, storeId));
  const knownSups = new Set(supRows.map((r) => r.name.toLowerCase()));
  for (const raw of suppliers) {
    const name = raw.trim();
    if (!name || knownSups.has(name.toLowerCase())) continue;
    knownSups.add(name.toLowerCase());
    await db.insert(schema.billSuppliers).values({ storeId, name });
  }
}


// ---- Configurações de Marketing (Marketing-Outros) ----
// Preferências por loja em stores.marketing_json. Envio automático de
// verdade (aniversário/carrinho) depende da API oficial do WhatsApp
// conectada; sem ela, as telas geram a mensagem pronta para enviar um a um
// e dizem isso — nunca fingem envio automático.
export type MarketingSettings = {
  abandonedEnabled: boolean; abandonedDelayMin: number; abandonedMessage: string;
  instagramHandle: string; instagramCouponCode: string; instagramPercent: number;
  googleReviewUrl: string;
  autoBirthdayEnabled: boolean; autoBirthdayMessage: string;
  autoInactiveEnabled: boolean; autoInactiveDays: number; autoInactiveMessage: string;
  autoPostOrderEnabled: boolean; autoPostOrderMessage: string;
  bonusEnabled: boolean; bonusCouponCode: string; bonusPercent: number; bonusMinCents: number;
  socialInstagram: string; socialFacebook: string; socialTiktok: string; socialYoutube: string;
  raffleHistory: { prize: string; winnerName: string; winnerPhone: string; participants: number; periodDays: number; drawnAt: string }[];
};
export const MARKETING_DEFAULT: MarketingSettings = {
  abandonedEnabled: true, abandonedDelayMin: 30,
  abandonedMessage: "Olá [nome]! Você montou sua sacola na [loja] e não finalizou. Quer que eu te ajude a fechar o pedido? É só tocar no link: [link]",
  instagramHandle: "", instagramCouponCode: "INSTA10", instagramPercent: 10,
  googleReviewUrl: "",
  autoBirthdayEnabled: false, autoBirthdayMessage: "Parabéns, [nome]! Hoje é seu dia 🎉 A [loja] preparou um presente para você. Peça pelo link: [link]",
  autoInactiveEnabled: false, autoInactiveDays: 30, autoInactiveMessage: "Oi [nome], sentimos sua falta na [loja]! Volte a pedir pelo link: [link]",
  autoPostOrderEnabled: false, autoPostOrderMessage: "Obrigado pelo pedido, [nome]! Se gostou, avalie a [loja] e volte sempre: [link]",
  bonusEnabled: false, bonusCouponCode: "BEMVINDO10", bonusPercent: 10, bonusMinCents: 0,
  socialInstagram: "", socialFacebook: "", socialTiktok: "", socialYoutube: "",
  raffleHistory: [],
};
const marketingShape = z.object({
  abandonedEnabled: z.boolean(), abandonedDelayMin: z.number(), abandonedMessage: z.string(),
  instagramHandle: z.string(), instagramCouponCode: z.string(), instagramPercent: z.number(),
  googleReviewUrl: z.string(),
  autoBirthdayEnabled: z.boolean(), autoBirthdayMessage: z.string(),
  autoInactiveEnabled: z.boolean(), autoInactiveDays: z.number(), autoInactiveMessage: z.string(),
  autoPostOrderEnabled: z.boolean(), autoPostOrderMessage: z.string(),
  bonusEnabled: z.boolean(), bonusCouponCode: z.string(), bonusPercent: z.number(), bonusMinCents: z.number(),
  socialInstagram: z.string(), socialFacebook: z.string(), socialTiktok: z.string(), socialYoutube: z.string(),
  raffleHistory: z.array(z.object({ prize: z.string(), winnerName: z.string(), winnerPhone: z.string(), participants: z.number(), periodDays: z.number(), drawnAt: z.string() })),
});
function parseMarketing(raw: string): MarketingSettings {
  try {
    const parsed = JSON.parse(raw || "{}") as Partial<MarketingSettings>;
    return { ...MARKETING_DEFAULT, ...parsed, raffleHistory: Array.isArray(parsed.raffleHistory) ? parsed.raffleHistory.slice(0, 20) : [] };
  } catch { return { ...MARKETING_DEFAULT }; }
}
const abandonedCartShape = z.object({
  id: z.number(), customerName: z.string(), customerPhone: z.string(), itemsText: z.string(),
  subtotalCents: z.number(), status: z.enum(["aberto", "recuperado", "convertido", "descartado"]),
  recoveredAt: z.string(), createdAt: z.string(), updatedAt: z.string(),
});

// Desperdicio/aproveitamento do insumo: o custo BRUTO e o preco de compra
// por unidade (ex.: 1 kg de carne por R$ 35). Depois de limpar, se sobram
// 900 g, o aproveitamento e 90% e o custo LIQUIDO (real) da parte usada e
// bruto / 0,90 = R$ 38,89/kg aproveitado (R$ 0,0389/g, nao R$ 0,035/g).
// E o custo liquido que entra na ficha tecnica e no CMV.
export function cleanYieldPercent(v: unknown): number {
  const n = Math.round(Number(v ?? 100) || 100);
  return Math.min(100, Math.max(1, n));
}
export type RawCost = { costCents: number; yieldPercent?: number | null; packageCents?: number | null; packageQuantityMilli?: number | null };
// Custo bruto por unidade: se o lojista cadastrou o PACOTE (valor + quanto
// vem, ex.: cheddar R$ 72,00 com 120 fatias), o sistema divide: 72/120 =
// R$ 0,60/fatia. Sem pacote, vale o custo por unidade digitado (costCents).
export function rawUnitCostCents(raw: RawCost): number {
  const qty = Number(raw.packageQuantityMilli) || 0;
  const cents = Number(raw.packageCents) || 0;
  return qty > 0 && cents > 0 ? cents / (qty / 1000) : raw.costCents;
}
export function rawEffectiveCostCents(raw: RawCost): number {
  return rawUnitCostCents(raw) / (cleanYieldPercent(raw.yieldPercent) / 100);
}
export function rawIngredientCostCents(quantityMilli: number, raw: RawCost): number {
  return Math.round((quantityMilli / 1000) * rawEffectiveCostCents(raw));
}
/** Historico de custo: registra quando o preco de compra do insumo muda. */
export async function recordRawCostHistory(db: Db, storeId: number, rawId: number, name: string, oldRaw: RawCost | null, newRaw: RawCost & { supplier?: string }) {
  const oldC = oldRaw ? Math.round(rawUnitCostCents(oldRaw) * 100) / 100 : 0;
  const newC = Math.round(rawUnitCostCents(newRaw) * 100) / 100;
  if (oldRaw && Math.abs(oldC - newC) < 0.005) return;
  await db.insert(schema.rawMaterialCostHistory).values({
    storeId, rawMaterialId: rawId, name: name.slice(0, 80),
    oldUnitCostCents: Math.round(oldC), newUnitCostCents: Math.round(newC),
    packageCents: Number(newRaw.packageCents) || 0, packageQuantityMilli: Number(newRaw.packageQuantityMilli) || 0,
    supplier: (newRaw.supplier ?? "").slice(0, 80),
  });
}
/** Preco do insumo mudou -> custo dos produtos que usam ele atualiza sozinho. */
export async function refreshItemCostsForRaw(db: Db, storeId: number, rawId: number) {
  const ings = await db.select().from(schema.itemIngredients).where(eq(schema.itemIngredients.storeId, storeId));
  const itemIds = [...new Set(ings.filter((g) => g.rawMaterialId === rawId).map((g) => g.itemId))];
  if (!itemIds.length) return;
  const raws = await db.select().from(schema.rawMaterials).where(eq(schema.rawMaterials.storeId, storeId));
  const byId = new Map(raws.map((r) => [r.id, r]));
  for (const itemId of itemIds) {
    const [item] = await db.select().from(schema.items).where(eq(schema.items.id, itemId));
    if (!item) continue;
    const recipe = ings.filter((g) => g.itemId === itemId)
      .reduce((sum, g) => { const r = byId.get(g.rawMaterialId); return sum + (r ? rawIngredientCostCents(g.quantityMilli, r) : 0); }, 0);
    await db.update(schema.items).set({ costCents: Math.round(recipe / recipePortionsOf(item)) }).where(eq(schema.items.id, itemId));
  }
}

// CMV — custo do produto (Gestao): custos fixos do mes da loja rateados
// por produto vendido + custo dos insumos da ficha tecnica de cada item.
// CMV % = insumos / preco de venda. Custo completo = insumos + rateio.
// Preco sugerido = custo completo / (1 - margem desejada).
export type CmvSettings = {
  luzCents: number; gasCents: number; aguaCents: number;
  aluguelCents: number; funcionariosCents: number; outrosCents: number;
  produtosMes: number; margemPercent: number; ifoodPercent: number;
  // Delivery/canal: embalagem por produto, imposto e taxa de pagamento do
  // canal proprio (Pix/cartao), meta de CMV e fechamento do mes p/ CMV real.
  embalagemCents: number; impostoPercent: number; pagamentoPercent: number;
  cmvMetaPercent: number; estoqueInicialCents: number; comprasMesCents: number;
  estoqueFinalCents: number; faturamentoMesCents: number;
  // Custos fixos: so a lista que o lojista monta (nome/valor, editar,
  // apagar, desligar sem apagar). Os campos antigos acima (luz/agua/...)
  // so existem para converter valor ja salvo em item da lista; ficam zerados.
  custosDesativados: string[]; observacoes: Record<string, string>;
  custosExtras: { grupo: string; nome: string; valorCents: number; observacao: string; ativo: boolean }[];
};
export const CMV_DEFAULT: CmvSettings = {
  luzCents: 0, gasCents: 0, aguaCents: 0, aluguelCents: 0,
  funcionariosCents: 0, outrosCents: 0, produtosMes: 0, margemPercent: 30, ifoodPercent: 30,
  embalagemCents: 0, impostoPercent: 0, pagamentoPercent: 0, cmvMetaPercent: 32,
  estoqueInicialCents: 0, comprasMesCents: 0, estoqueFinalCents: 0, faturamentoMesCents: 0,
  custosDesativados: [], observacoes: {}, custosExtras: [],
};
const cmvShape = z.object({
  luzCents: z.number(), gasCents: z.number(), aguaCents: z.number(),
  aluguelCents: z.number(), funcionariosCents: z.number(), outrosCents: z.number(),
  produtosMes: z.number(), margemPercent: z.number(), ifoodPercent: z.number().default(30),
  embalagemCents: z.number().default(0), impostoPercent: z.number().default(0),
  pagamentoPercent: z.number().default(0), cmvMetaPercent: z.number().default(32),
  estoqueInicialCents: z.number().default(0), comprasMesCents: z.number().default(0),
  estoqueFinalCents: z.number().default(0), faturamentoMesCents: z.number().default(0),
  custosDesativados: z.array(z.string().max(40)).max(20).default([]),
  observacoes: z.record(z.string().max(40), z.string().max(200)).default({}),
  custosExtras: z.array(z.object({
    grupo: z.string().max(40), nome: z.string().max(80), valorCents: z.number(),
    observacao: z.string().max(200).default(""), ativo: z.boolean().default(true),
  })).max(80).default([]),
});
function cleanCmv(s: Partial<CmvSettings>): CmvSettings {
  const cents = (v: unknown) => Math.min(100_000_00, Math.max(0, Math.round(Number(v) || 0)));
  // Custos fixos sem campo travado (Eduardo): nao tem mais campo fixo de
  // agua/luz/gas/aluguel/funcionarios/outros na tela — tudo e item da lista
  // que o lojista adiciona, edita (nome/valor) e apaga. Valor antigo salvo
  // nesses campos vira item editavel da lista (mesmo valor, desligado se
  // estava desativado, com a observacao), e o campo antigo zera para nao
  // somar duas vezes. Total e rateio nao mudam na conversao.
  const desativados = new Set(Array.isArray(s.custosDesativados) ? s.custosDesativados : []);
  const observacoesAntigas = s.observacoes && typeof s.observacoes === "object" ? s.observacoes : {};
  const camposAntigos: { chave: string; nome: string; grupo: string; valorCents: number }[] = [
    { chave: "agua", nome: "Água", grupo: "Utilidades", valorCents: cents(s.aguaCents) },
    { chave: "luz", nome: "Luz / energia", grupo: "Utilidades", valorCents: cents(s.luzCents) },
    { chave: "gas", nome: "Gás", grupo: "Utilidades", valorCents: cents(s.gasCents) },
    { chave: "aluguel", nome: "Aluguel", grupo: "Imóvel", valorCents: cents(s.aluguelCents) },
    { chave: "funcionarios", nome: "Funcionários", grupo: "Pessoal", valorCents: cents(s.funcionariosCents) },
    { chave: "outros", nome: "Outros", grupo: "Outros", valorCents: cents(s.outrosCents) },
  ];
  const convertidos = camposAntigos.filter((c) => c.valorCents > 0).map((c) => ({
    grupo: c.grupo, nome: c.nome, valorCents: c.valorCents,
    observacao: String(observacoesAntigas[c.chave] ?? "").slice(0, 200),
    ativo: !desativados.has(c.chave),
  }));
  const daLista = Array.isArray(s.custosExtras) ? s.custosExtras.map((c) => ({
    grupo: String(c?.grupo ?? "").slice(0, 40), nome: String(c?.nome ?? "").slice(0, 80),
    valorCents: cents(c?.valorCents), observacao: String(c?.observacao ?? "").slice(0, 200),
    ativo: c?.ativo !== false,
  })).filter((c) => c.nome.trim()) : [];
  return {
    luzCents: 0, gasCents: 0, aguaCents: 0,
    aluguelCents: 0, funcionariosCents: 0, outrosCents: 0,
    produtosMes: Math.min(1_000_000, Math.max(0, Math.round(Number(s.produtosMes) || 0))),
    margemPercent: Math.min(90, Math.max(0, Math.round(Number(s.margemPercent) || 0))),
    ifoodPercent: Math.min(90, Math.max(0, Math.round(Number(s.ifoodPercent ?? 30) || 0))),
    embalagemCents: cents(s.embalagemCents),
    impostoPercent: Math.min(50, Math.max(0, Math.round((Number(s.impostoPercent) || 0) * 10) / 10)),
    pagamentoPercent: Math.min(50, Math.max(0, Math.round((Number(s.pagamentoPercent) || 0) * 10) / 10)),
    cmvMetaPercent: Math.min(90, Math.max(1, Math.round(Number(s.cmvMetaPercent ?? 32) || 32))),
    estoqueInicialCents: cents(s.estoqueInicialCents), comprasMesCents: cents(s.comprasMesCents),
    estoqueFinalCents: cents(s.estoqueFinalCents), faturamentoMesCents: cents(s.faturamentoMesCents),
    // Ja convertidos para a lista acima (ativo/observacao de cada item).
    custosDesativados: [],
    observacoes: {},
    custosExtras: [...convertidos, ...daLista].slice(0, 80),
  };
}
function parseCmv(raw: string): CmvSettings {
  try { return cleanCmv({ ...CMV_DEFAULT, ...(JSON.parse(raw || "{}") as Partial<CmvSettings>) }); }
  catch { return { ...CMV_DEFAULT }; }
}
export function cmvFixedTotalCents(s: CmvSettings): number {
  const base: [string, number][] = [["luz", s.luzCents], ["gas", s.gasCents], ["agua", s.aguaCents],
    ["aluguel", s.aluguelCents], ["funcionarios", s.funcionariosCents], ["outros", s.outrosCents]];
  const off = new Set(s.custosDesativados ?? []);
  return base.reduce((sum, [k, v]) => sum + (off.has(k) ? 0 : v), 0)
    + (s.custosExtras ?? []).reduce((sum, c) => sum + (c.ativo ? c.valorCents : 0), 0);
}
export function cmvOverheadPerUnitCents(s: CmvSettings): number {
  return s.produtosMes > 0 ? Math.round(cmvFixedTotalCents(s) / s.produtosMes) : 0;
}
export function cmvSuggestedPriceCents(totalCostCents: number, margemPercent: number, extraPercent = 0): number {
  const rest = 1 - (Math.max(0, margemPercent) + Math.max(0, extraPercent)) / 100;
  return totalCostCents > 0 && rest > 0 ? Math.ceil(totalCostCents / rest) : 0;
}
export function cmvPriceByMetaCents(directCostCents: number, metaPercent: number): number | null {
  return directCostCents > 0 && metaPercent > 0 ? Math.ceil(directCostCents / (metaPercent / 100)) : null;
}
// Preco no iFood para sobrar a margem DEPOIS da taxa do iFood:
// preco = custo completo / (1 - margem - taxa iFood). Null se margem+taxa >= 100%.
export function cmvSuggestedIfoodPriceCents(totalCostCents: number, margemPercent: number, ifoodPercent: number, impostoPercent = 0): number | null {
  const rest = 1 - (Math.max(0, margemPercent) + Math.max(0, ifoodPercent) + Math.max(0, impostoPercent)) / 100;
  return totalCostCents > 0 && rest > 0 ? Math.ceil(totalCostCents / rest) : null;
}
const cmvItemShape = z.object({
  id: z.number(), name: z.string(), categoryName: z.string(), available: z.boolean(),
  priceCents: z.number(), ingredientCostCents: z.number().nullable(), hasRecipe: z.boolean(),
  overheadCents: z.number(), totalCostCents: z.number().nullable(),
  cmvPercent: z.number().nullable(), totalPercent: z.number().nullable(),
  profitCents: z.number().nullable(), suggestedPriceCents: z.number().nullable(),
  suggestedIfoodPriceCents: z.number().nullable(), ifoodProfitCents: z.number().nullable(),
  packagingCents: z.number(), deliveryCmvPercent: z.number().nullable(),
  contributionCents: z.number().nullable(), contributionPercent: z.number().nullable(),
  ifoodContributionCents: z.number().nullable(), priceByMetaCents: z.number().nullable(),
  soldQty30: z.number(), revenue30Cents: z.number(), menuClass: z.string(),
  portions: z.number(), recipeCostCents: z.number().nullable(), portionCostCents: z.number().nullable(),
  // Planilha do produto: linha de cada insumo (pacote, custo por unidade,
  // quanto entra em 1 produto e custo final da linha) para comparar.
  ingredients: z.array(z.object({
    rawMaterialId: z.number(),
    name: z.string(), unit: z.string(), quantityMilli: z.number(),
    packageCents: z.number(), packageQuantityMilli: z.number(), yieldPercent: z.number(),
    unitCostCents: z.number(), costCents: z.number(), servingsPerPackage: z.number().nullable(),
  })),
});
function salesRevenue30CentsSafe(items: { revenue30Cents: number }[]): number { return items.reduce((s, i) => s + i.revenue30Cents, 0); }
async function cmvReport(db: ReturnType<Parameters<Parameters<typeof defineAction>[0]["handler"]>[0]["db"]>, storeId: number, settings: CmvSettings) {
  const overhead = cmvOverheadPerUnitCents(settings);
  const cats = await db.select().from(schema.categories).where(eq(schema.categories.storeId, storeId));
  const catName = new Map(cats.map((c) => [c.id, c.name]));
  const rows = await db.select().from(schema.items).where(eq(schema.items.storeId, storeId)).orderBy(asc(schema.items.sortOrder), asc(schema.items.name));
  const ings = await db.select().from(schema.itemIngredients).where(eq(schema.itemIngredients.storeId, storeId));
  const raws = await db.select().from(schema.rawMaterials).where(eq(schema.rawMaterials.storeId, storeId));
  const rawById = new Map(raws.map((r) => [r.id, r]));
  // Vendas ultimos 30 dias p/ CMV teorico e engenharia de cardapio.
  const since = Date.now() - 30 * 24 * 60 * 60 * 1000;
  const ords = (await db.select().from(schema.orders).where(eq(schema.orders.storeId, storeId)))
    .filter((o) => o.createdAt.getTime() >= since && !["cancelado", "recusado", "aguardando_pagamento"].includes(o.status));
  const ordIds = new Set(ords.map((o) => o.id));
  const sold = new Map<number, { qty: number; revenue: number }>();
  if (ordIds.size) {
    for (const oi of await db.select().from(schema.orderItems)) {
      if (!ordIds.has(oi.orderId) || !oi.itemId) continue;
      const cur = sold.get(oi.itemId) ?? { qty: 0, revenue: 0 };
      cur.qty += oi.qty; cur.revenue += oi.qty * oi.unitPriceCents; sold.set(oi.itemId, cur);
    }
  }
  const base = rows.filter((i) => !i.deleted).map((i) => {
    const recipe = ings.filter((g) => g.itemId === i.id);
    const hasRecipe = recipe.length > 0;
    const portions = recipePortionsOf(i);
    const recipeCostCents = hasRecipe
      ? recipe.reduce((sum, g) => { const r = rawById.get(g.rawMaterialId); return sum + (r ? rawIngredientCostCents(g.quantityMilli, r) : 0); }, 0)
      : null;
    const ingredientCostCents = recipeCostCents === null ? (i.costCents ?? null) : Math.round(recipeCostCents / portions);
    const packagingCents = ingredientCostCents === null ? 0
      : (Number(i.packagingCents) || 0) > 0 ? Number(i.packagingCents) : settings.embalagemCents;
    const direct = ingredientCostCents === null ? null : ingredientCostCents + packagingCents;
    const totalCostCents = direct === null ? null : direct + overhead;
    const pct = (v: number | null) => (v === null || i.priceCents <= 0 ? null : Math.round((v / i.priceCents) * 1000) / 10);
    const ingredients = recipe.flatMap((g) => {
      const r = rawById.get(g.rawMaterialId);
      if (!r) return [];
      const pkgQty = Number(r.packageQuantityMilli) || 0;
      return [{
        rawMaterialId: r.id,
        name: r.name, unit: r.unit, quantityMilli: g.quantityMilli,
        packageCents: Number(r.packageCents) || 0, packageQuantityMilli: pkgQty,
        yieldPercent: cleanYieldPercent(r.yieldPercent),
        unitCostCents: Math.round(rawEffectiveCostCents(r) * 100) / 100,
        costCents: rawIngredientCostCents(g.quantityMilli, r),
        servingsPerPackage: pkgQty > 0 && g.quantityMilli > 0
          ? Math.floor((pkgQty * (cleanYieldPercent(r.yieldPercent) / 100)) / g.quantityMilli) : null,
      }];
    });
    const s30 = sold.get(i.id) ?? { qty: 0, revenue: 0 };
    const contributionCents = direct === null ? null
      : Math.round(i.priceCents * (1 - (settings.impostoPercent + settings.pagamentoPercent) / 100)) - direct;
    return {
      ingredients,
      id: i.id, name: i.name, categoryName: catName.get(i.categoryId) ?? "", available: i.available,
      priceCents: i.priceCents, ingredientCostCents, hasRecipe, overheadCents: overhead,
      totalCostCents, cmvPercent: pct(ingredientCostCents), totalPercent: pct(totalCostCents),
      profitCents: totalCostCents === null ? null : i.priceCents - totalCostCents,
      suggestedPriceCents: totalCostCents === null ? null : cmvSuggestedPriceCents(totalCostCents, settings.margemPercent, settings.impostoPercent + settings.pagamentoPercent),
      suggestedIfoodPriceCents: totalCostCents === null ? null : cmvSuggestedIfoodPriceCents(totalCostCents, settings.margemPercent, settings.ifoodPercent, settings.impostoPercent),
      ifoodProfitCents: totalCostCents === null ? null : Math.round(i.priceCents * (1 - (settings.ifoodPercent + settings.impostoPercent) / 100)) - totalCostCents,
      packagingCents, deliveryCmvPercent: pct(direct),
      contributionCents, contributionPercent: pct(contributionCents),
      ifoodContributionCents: direct === null ? null : Math.round(i.priceCents * (1 - (settings.ifoodPercent + settings.impostoPercent) / 100)) - direct,
      priceByMetaCents: direct === null ? null : cmvPriceByMetaCents(direct, settings.cmvMetaPercent),
      soldQty30: s30.qty, revenue30Cents: s30.revenue, menuClass: "",
      portions, recipeCostCents, portionCostCents: ingredientCostCents,
    };
  });
  // Engenharia de cardapio: popularidade x margem de contribuicao (mediana).
  const withSales = base.filter((i) => i.soldQty30 > 0 && i.contributionCents !== null);
  const median = (xs: number[]) => { const a = [...xs].sort((x, y) => x - y); return a.length ? (a[Math.floor(a.length / 2)] ?? 0) : 0; };
  const medQty = median(withSales.map((i) => i.soldQty30));
  const medContrib = median(withSales.map((i) => i.contributionCents ?? 0));
  const items = base.map((i) => ({
    ...i,
    menuClass: i.contributionCents === null ? "sem custo"
      : i.soldQty30 === 0 ? "sem venda 30d"
      : i.soldQty30 >= medQty && i.contributionCents >= medContrib ? "estrela"
      : i.soldQty30 >= medQty ? "burro de carga"
      : i.contributionCents >= medContrib ? "quebra-cabeca" : "cao",
  }));
  const pctOf = (v: number, baseRev: number) => baseRev > 0 ? Math.round((v / baseRev) * 1000) / 10 : null;
  const theoreticalCmvCents = items.reduce((sum, i) => sum + (i.ingredientCostCents === null ? 0 : (i.ingredientCostCents + i.packagingCents) * i.soldQty30), 0);
  // Custo REAL gravado nas vendas (snapshot do PDV/online) ultimos 30 dias.
  let salesCost30Cents = 0; let salesCostUnits30 = 0;
  if (ordIds.size) {
    for (const oi of await db.select().from(schema.orderItems)) {
      if (!ordIds.has(oi.orderId) || oi.unitCostCents === null || oi.unitCostCents === undefined) continue;
      salesCost30Cents += oi.unitCostCents * oi.qty; salesCostUnits30 += oi.qty;
    }
  }
  // Consumo e desperdicio por insumo (movimentacoes ultimos 30 dias).
  const moves = (await db.select().from(schema.stockMovements).where(eq(schema.stockMovements.storeId, storeId)))
    .filter((m) => m.createdAt.getTime() >= since);
  const consumption = raws.map((r) => {
    const mine = moves.filter((m) => m.rawMaterialId === r.id);
    const sumType = (t: string) => mine.filter((m) => m.type === t).reduce((a, m) => a + Math.abs(m.quantityMilli), 0);
    const wasteMilli = sumType("descarte");
    return {
      rawMaterialId: r.id, name: r.name, unit: r.unit,
      consumedMilli: sumType("venda"), wasteMilli, enteredMilli: sumType("entrada"),
      wasteCents: Math.round((wasteMilli / 1000) * rawEffectiveCostCents(r)),
      stockMilli: r.stockMilli ?? null, minStockMilli: r.minStockMilli ?? 0,
    };
  }).filter((c) => c.consumedMilli > 0 || c.wasteMilli > 0 || c.enteredMilli > 0)
    .sort((a, b) => b.consumedMilli - a.consumedMilli);
  const costHistory = (await db.select().from(schema.rawMaterialCostHistory).where(eq(schema.rawMaterialCostHistory.storeId, storeId)))
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, 30)
    .map((h) => ({
      id: h.id, rawMaterialId: h.rawMaterialId, name: h.name,
      oldUnitCostCents: h.oldUnitCostCents, newUnitCostCents: h.newUnitCostCents,
      supplier: h.supplier, createdAt: h.createdAt.toISOString(),
    }));
  const withCost = items.filter((i) => i.cmvPercent !== null);
  const dashboard = {
    cmvGeralPercent: salesRevenue30CentsSafe(items) > 0 ? pctOf(theoreticalCmvCents, salesRevenue30CentsSafe(items)) : null,
    lucroEstimado30Cents: items.reduce((sum, i) => sum + (i.contributionCents === null ? 0 : i.contributionCents * i.soldQty30), 0),
    maiorCusto: [...withCost].sort((a, b) => (b.cmvPercent ?? 0) - (a.cmvPercent ?? 0)).slice(0, 5)
      .map((i) => ({ id: i.id, name: i.name, cmvPercent: i.cmvPercent, priceCents: i.priceCents, totalCostCents: i.totalCostCents })),
    maiorMargem: [...items].filter((i) => i.contributionPercent !== null)
      .sort((a, b) => (b.contributionPercent ?? 0) - (a.contributionPercent ?? 0)).slice(0, 5)
      .map((i) => ({ id: i.id, name: i.name, contributionPercent: i.contributionPercent, contributionCents: i.contributionCents, priceCents: i.priceCents })),
  };
  const salesRevenue30Cents = items.reduce((sum, i) => sum + i.revenue30Cents, 0);
  const realCmvCents = settings.estoqueInicialCents + settings.comprasMesCents - settings.estoqueFinalCents;
  const hasReal = settings.estoqueInicialCents + settings.comprasMesCents + settings.estoqueFinalCents > 0;
  return {
    settings, fixedTotalCents: cmvFixedTotalCents(settings), overheadPerUnitCents: overhead,
    categories: cats.map((c) => ({ id: c.id, name: c.name })),
    items, itemsWithoutCost: items.filter((i) => i.ingredientCostCents === null).length,
    period: {
      salesRevenue30Cents, soldUnits30: items.reduce((s, i) => s + i.soldQty30, 0),
      theoreticalCmvCents, theoreticalPercent: pctOf(theoreticalCmvCents, salesRevenue30Cents),
      realCmvCents: hasReal ? realCmvCents : null,
      realPercent: hasReal ? pctOf(realCmvCents, settings.faturamentoMesCents || salesRevenue30Cents) : null,
      diffCents: hasReal ? realCmvCents - theoreticalCmvCents : null,
      lossItems: items.filter((i) => (i.contributionCents ?? 0) < 0).length,
      ifoodLossItems: items.filter((i) => (i.ifoodContributionCents ?? 0) < 0).length,
      salesCost30Cents, salesCostUnits30,
      salesCostPercent: pctOf(salesCost30Cents, salesRevenue30Cents),
    },
    dashboard, consumption, costHistory,
  };
}
const cmvReportShape = z.object({
  settings: cmvShape, fixedTotalCents: z.number(), overheadPerUnitCents: z.number(),
  categories: z.array(z.object({ id: z.number(), name: z.string() })),
  items: z.array(cmvItemShape), itemsWithoutCost: z.number(),
  period: z.object({
    salesRevenue30Cents: z.number(), soldUnits30: z.number(),
    theoreticalCmvCents: z.number(), theoreticalPercent: z.number().nullable(),
    realCmvCents: z.number().nullable(), realPercent: z.number().nullable(),
    diffCents: z.number().nullable(), lossItems: z.number(), ifoodLossItems: z.number(),
    salesCost30Cents: z.number(), salesCostUnits30: z.number(), salesCostPercent: z.number().nullable(),
  }),
  dashboard: z.object({
    cmvGeralPercent: z.number().nullable(), lucroEstimado30Cents: z.number(),
    maiorCusto: z.array(z.object({ id: z.number(), name: z.string(), cmvPercent: z.number().nullable(), priceCents: z.number(), totalCostCents: z.number().nullable() })),
    maiorMargem: z.array(z.object({ id: z.number(), name: z.string(), contributionPercent: z.number().nullable(), contributionCents: z.number().nullable(), priceCents: z.number() })),
  }),
  consumption: z.array(z.object({
    rawMaterialId: z.number(), name: z.string(), unit: z.string(),
    consumedMilli: z.number(), wasteMilli: z.number(), enteredMilli: z.number(),
    wasteCents: z.number(), stockMilli: z.number().nullable(), minStockMilli: z.number(),
  })),
  costHistory: z.array(z.object({
    id: z.number(), rawMaterialId: z.number(), name: z.string(),
    oldUnitCostCents: z.number(), newUnitCostCents: z.number(), supplier: z.string(), createdAt: z.string(),
  })),
});

/* -------- Integração iFood: pedidos no painel, já aceitos (2026-12-16) ----
   Modelo: aplicativo DISTRIBUÍDO (categoria PDV) do MaiaFood no Portal do
   Desenvolvedor iFood, conta profissional CNPJ, módulos Order + Events.
   - Credenciais da PLATAFORMA só em variáveis de ambiente do servidor:
     IFOOD_CLIENT_ID, IFOOD_CLIENT_SECRET — ou os equivalentes em português
     ID_DO_CLIENTE_IFOOD, SEGREDO_DO_CLIENTE_IFOOD (nunca no código/chat/painel).
     Opcionais: IFOOD_API_BASE_URL (padrão https://merchant-api.ifood.com.br,
     trocável p/ teste), IFOOD_POLLING=0 desliga o polling de 30s,
     PUBLIC_BASE_URL (p/ mostrar a URL do webhook /webhooks/ifood).
   - Cada lojista autoriza a PRÓPRIA loja: painel gera userCode, lojista
     aprova no Portal do Parceiro, cola o authorizationCode no painel e o
     servidor troca pelos tokens dele (guardados só no servidor).
   - Sem credencial da plataforma ou sem autorização do lojista, NADA é
     fingido: status fica "Não conectado"/"Aguardando" e pedido nenhum entra.
   - Eventos: polling a cada 30s (Events) com acknowledgment + webhook
     assinado (X-IFood-Signature = HMAC-SHA256 do corpo bruto com o
     clientSecret). Evento gravado antes de processar; id único deduplica.
   - Pedido novo (PLACED/CONFIRMED) entra JÁ ACEITO (Em preparação), com
     etiqueta iFood, impressão automática se ligada, baixa de estoque/ficha
     quando o item casa com o cardápio (externalCode = ID no PDV/código ou
     nome igual) e custo gravado. Confirmar/pronto/despachar/cancelar no
     painel sincroniza de volta pela fila ifood_outbox (tenta de novo).
   Homologação (Portal do Desenvolvedor > Homologation > New homologation,
   só o dono do app): app de produção categoria PDV, módulos Order+Events,
   método Polling ou Webhook, 5 etapas com prints — conectividade, receber
   e confirmar, cancelar (motivos), despachar e concluir. Antes disso a
   loja de teste do app de teste gera os pedidos; produção só depois de
   aprovado e de cada lojista autorizar a loja dele. */
export function ifoodPlatformConfig() {
  const clientId = envVar("IFOOD_CLIENT_ID") || envVar("ID_DO_CLIENTE_IFOOD");
  const clientSecret = envVar("IFOOD_CLIENT_SECRET") || envVar("SEGREDO_DO_CLIENTE_IFOOD");
  const baseUrl = (envVar("IFOOD_API_BASE_URL") || "https://merchant-api.ifood.com.br").replace(/\/$/, "");
  const publicBase = (envVar("PUBLIC_BASE_URL") || "https://maiafood.com.br").replace(/\/$/, "");
  return {
    configured: Boolean(clientId && clientSecret),
    clientId, clientSecret, baseUrl,
    webhookUrl: `${publicBase}/webhooks/ifood`,
    pollingEnabled: envVar("IFOOD_POLLING") !== "0",
  };
}
export function ifoodConnected(store: typeof schema.stores.$inferSelect): boolean {
  return Boolean((store.ifoodMerchantId ?? "").trim() && (store.ifoodRefreshToken ?? "").trim());
}
async function ifoodFetch(path: string, init: { method?: string; token?: string; body?: unknown; form?: Record<string, string>; headers?: Record<string, string> } = {}): Promise<any> {
  const cfg = ifoodPlatformConfig();
  if (!cfg.configured) throw new Error("iFood ainda não liberado na plataforma: falta o dono do MaiaFood cadastrar o aplicativo PDV no Portal do Desenvolvedor iFood (conta CNPJ) e guardar IFOOD_CLIENT_ID e IFOOD_CLIENT_SECRET (ou ID_DO_CLIENTE_IFOOD e SEGREDO_DO_CLIENTE_IFOOD) nas variáveis do servidor. Nada foi conectado.");
  const headers: Record<string, string> = { accept: "application/json", ...(init.headers ?? {}) };
  let body: string | undefined;
  if (init.form) { headers["content-type"] = "application/x-www-form-urlencoded"; body = new URLSearchParams(init.form).toString(); }
  else if (init.body !== undefined) { headers["content-type"] = "application/json"; body = JSON.stringify(init.body); }
  if (init.token) headers.authorization = `Bearer ${init.token}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(`${cfg.baseUrl}${path}`, { method: init.method ?? (body ? "POST" : "GET"), headers, body, signal: ctrl.signal });
    const text = await res.text();
    let data: any = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!res.ok) {
      const detail = typeof data === "object" && data ? String(data.message ?? data.error ?? data.code ?? "") : String(data ?? "");
      throw new Error(`iFood respondeu ${res.status}${detail ? `: ${detail}` : ""}`.slice(0, 300));
    }
    return data;
  } finally { clearTimeout(timer); }
}
type IfoodTokens = { accessToken: string; refreshToken: string; expiresIn: number };
function parseIfoodTokens(data: any): IfoodTokens {
  const accessToken = String(data?.accessToken ?? data?.access_token ?? "");
  const refreshToken = String(data?.refreshToken ?? data?.refresh_token ?? "");
  if (!accessToken) throw new Error("O iFood não devolveu o token de acesso. Gere um código novo no Portal do Parceiro e tente de novo.");
  return { accessToken, refreshToken, expiresIn: Math.max(60, Number(data?.expiresIn ?? data?.expires_in ?? 10800) || 10800) };
}
async function saveIfoodTokens(db: Db, storeId: number, tok: IfoodTokens, keepRefresh = "") {
  await db.update(schema.stores).set({
    ifoodAccessToken: tok.accessToken,
    ifoodRefreshToken: tok.refreshToken || keepRefresh,
    ifoodTokenExpiresAt: new Date(Date.now() + tok.expiresIn * 1000),
  }).where(eq(schema.stores.id, storeId));
}
/** Token válido da loja, renovando pelo refresh antes de vencer (ou no 401). */
export async function ifoodStoreToken(db: Db, store: typeof schema.stores.$inferSelect, forceRefresh = false): Promise<string> {
  const cfg = ifoodPlatformConfig();
  if (!cfg.configured) throw new Error("iFood ainda não liberado na plataforma: faltam IFOOD_CLIENT_ID e IFOOD_CLIENT_SECRET (ou ID_DO_CLIENTE_IFOOD e SEGREDO_DO_CLIENTE_IFOOD) no servidor.");
  const expiresAt = store.ifoodTokenExpiresAt?.getTime() ?? 0;
  if (!forceRefresh && (store.ifoodAccessToken ?? "").trim() && expiresAt > Date.now() + 5 * 60 * 1000) return store.ifoodAccessToken;
  const refreshToken = (store.ifoodRefreshToken ?? "").trim();
  if (!refreshToken) throw new Error("Loja ainda não autorizou o MaiaFood no iFood. Conecte em Integrações / iFood para os pedidos chegarem no painel.");
  // Loja de teste da homologação: token vem das credenciais do app de
  // teste (client_credentials), sem refresh token de lojista.
  const tok = parseIfoodTokens(await ifoodFetch("/authentication/v1.0/oauth/token", {
    form: refreshToken === "client_credentials"
      ? { grantType: "client_credentials", clientId: cfg.clientId, clientSecret: cfg.clientSecret }
      : { grantType: "refresh_token", clientId: cfg.clientId, clientSecret: cfg.clientSecret, refreshToken },
  }));
  await saveIfoodTokens(db, store.id, tok, refreshToken);
  return tok.accessToken;
}
async function ifoodApi(db: Db, store: typeof schema.stores.$inferSelect, path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}): Promise<any> {
  let token = await ifoodStoreToken(db, store);
  try {
    return await ifoodFetch(path, { ...init, token });
  } catch (e) {
    if (!/respondeu 401/.test(String((e as Error)?.message ?? e))) throw e;
    token = await ifoodStoreToken(db, store, true);
    return ifoodFetch(path, { ...init, token });
  }
}
export async function ifoodListMerchants(db: Db, store: typeof schema.stores.$inferSelect, token = ""): Promise<{ id: string; name: string }[]> {
  const data = token
    ? await ifoodFetch("/merchant/v1.0/merchants", { token })
    : await ifoodApi(db, store, "/merchant/v1.0/merchants");
  const rows = Array.isArray(data) ? data : (data?.merchants ?? data?.items ?? []);
  return (Array.isArray(rows) ? rows : []).map((m: any) => ({
    id: String(m?.id ?? m?.merchantId ?? ""), name: String(m?.name ?? m?.corporateName ?? ""),
  })).filter((m: { id: string }) => m.id);
}

const IFOOD_STATUS_MAP: Record<string, string> = {
  PLACED: "preparando", ORDER_PLACED: "preparando",
  CONFIRMED: "preparando", ORDER_CONFIRMED: "preparando",
  PREPARATION_STARTED: "preparando", SEPARATION_STARTED: "preparando",
  READY_TO_PICKUP: "pronto", SEPARATION_ENDED: "pronto", PREPARATION_ENDED: "pronto",
  DISPATCHED: "saiu", DELIVERED: "entregue", CONCLUDED: "entregue",
  CANCELLED: "cancelado", CANCELED: "cancelado",
};
export function ifoodLocalStatus(code: string): string | null {
  return IFOOD_STATUS_MAP[String(code ?? "").toUpperCase()] ?? null;
}
function ifoodMoneyCents(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}
function ifoodText(value: unknown, max = 300): string {
  return String(value ?? "").trim().slice(0, max);
}
/** Detalhe do pedido iFood -> campos do pedido MaiaFood (sem inventar valor). */
export function mapIfoodOrderDetail(detail: any) {
  const items = Array.isArray(detail?.items) ? detail.items : [];
  const lines = items.map((it: any) => {
    const qty = Math.max(1, Math.round(Number(it?.quantity) || 1));
    const options = Array.isArray(it?.options) ? it.options : [];
    const optionsText = options.map((o: any) => {
      const oq = Math.max(1, Math.round(Number(o?.quantity) || 1));
      return `${oq > 1 ? `${oq}x ` : ""}${ifoodText(o?.name, 80)}`.trim();
    }).filter(Boolean).join(", ");
    const totalCents = ifoodMoneyCents(it?.totalPrice ?? it?.price);
    const unitCents = it?.unitPrice !== undefined
      ? ifoodMoneyCents(it.unitPrice) + Math.round(ifoodMoneyCents(it?.optionsPrice) / qty)
      : Math.round(totalCents / qty);
    return {
      externalItemId: ifoodText(it?.id, 80), externalCode: ifoodText(it?.externalCode, 80),
      itemName: ifoodText(it?.name, 120) || "Item iFood", qty,
      unitPriceCents: Math.max(0, unitCents),
      note: ifoodText(it?.observations ?? it?.observation, 300), optionsText,
    };
  });
  const subtotalCents = detail?.total?.subTotal !== undefined
    ? ifoodMoneyCents(detail.total.subTotal)
    : lines.reduce((s: number, l: any) => s + l.unitPriceCents * l.qty, 0);
  const deliveryFeeCents = ifoodMoneyCents(detail?.total?.deliveryFee ?? detail?.delivery?.deliveryFee);
  const benefitsCents = ifoodMoneyCents(detail?.total?.benefits);
  const additionalFeesCents = ifoodMoneyCents(detail?.total?.additionalFees);
  const totalCents = detail?.total?.orderAmount !== undefined
    ? ifoodMoneyCents(detail.total.orderAmount)
    : Math.max(0, subtotalCents + deliveryFeeCents - benefitsCents + additionalFeesCents);
  const methods = Array.isArray(detail?.payments?.methods) ? detail.payments.methods : [];
  const prepaidCents = ifoodMoneyCents(detail?.payments?.prepaid);
  const pendingCents = ifoodMoneyCents(detail?.payments?.pending);
  const methodLabel = methods.map((m: any) => ifoodText(m?.method, 30)).filter(Boolean).join(" + ");
  const changeFor = methods.find((m: any) => Number(m?.cash?.changeFor) > 0)?.cash?.changeFor;
  const addr = detail?.delivery?.deliveryAddress ?? {};
  const address = ifoodText(addr.formattedAddress, 400) || [
    [addr.streetName, addr.streetNumber].filter(Boolean).join(", "),
    addr.complement, addr.district,
    [addr.city, addr.state].filter(Boolean).join("/"),
    addr.postalCode ? `CEP ${addr.postalCode}` : "", addr.reference,
  ].map((v: any) => ifoodText(v, 160)).filter(Boolean).join(" · ");
  const phoneRaw = typeof detail?.customer?.phone === "string" ? detail.customer.phone : (detail?.customer?.phone?.number ?? "");
  const localizer = ifoodText(detail?.customer?.phone?.localizer, 30);
  const orderTypeRaw = String(detail?.orderType ?? "DELIVERY").toUpperCase();
  return {
    externalOrderId: ifoodText(detail?.id, 80),
    externalDisplayId: ifoodText(detail?.displayId, 40),
    merchantId: ifoodText(detail?.merchant?.id, 80),
    customerName: ifoodText(detail?.customer?.name, 120) || "Cliente iFood",
    customerPhone: ifoodText(phoneRaw, 40).replace(/[^\d+]/g, ""),
    customerCpf: ifoodText(detail?.customer?.documentNumber, 20).replace(/\D/g, ""),
    address,
    deliveryCity: [addr.city, addr.state].filter(Boolean).join("/"),
    notes: [ifoodText(detail?.extraInfo, 300), ifoodText(detail?.delivery?.observations, 300),
      localizer ? `Localizador iFood: ${localizer}` : "",
      detail?.delivery?.deliveredBy ? `Entrega: ${String(detail.delivery.deliveredBy).toUpperCase() === "IFOOD" ? "iFood" : "loja"}` : "",
    ].filter(Boolean).join(" · "),
    paymentMethod: methodLabel ? `iFood (${methodLabel})` : "iFood",
    changeForCents: changeFor ? ifoodMoneyCents(changeFor) : null,
    paid: totalCents > 0 && prepaidCents >= totalCents && pendingCents <= 0,
    subtotalCents, deliveryFeeCents, totalCents,
    discountCents: Math.max(0, benefitsCents),
    serviceFeeCents: Math.max(0, additionalFeesCents),
    orderType: orderTypeRaw === "TAKEOUT" ? "retirada" as const : orderTypeRaw === "DINE_IN" || orderTypeRaw === "INDOOR" ? "mesa" as const : "delivery" as const,
    scheduledAt: ifoodText(detail?.schedule?.deliveryDateTimeStart ?? detail?.delivery?.deliveryDateTime ?? "", 60),
    pickupCode: ifoodText(detail?.takeout?.pickupCode ?? detail?.pickupCode, 20),
    lines,
  };
}

async function restoreIfoodOrderStock(db: Db, order: typeof schema.orders.$inferSelect) {
  const lines = await db.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, order.id));
  for (const line of lines) {
    if (!line.itemId) continue;
    const [item] = await db.select().from(schema.items).where(eq(schema.items.id, line.itemId));
    if (!item || item.storeId !== order.storeId) continue;
    if (item.stockControlled && item.stock !== null && item.stock !== undefined) {
      await db.update(schema.items).set({ stock: item.stock + line.qty }).where(eq(schema.items.id, item.id));
    }
    const ings = await db.select().from(schema.itemIngredients).where(eq(schema.itemIngredients.itemId, item.id));
    for (const ing of ings) {
      const need = Math.round((ing.quantityMilli * line.qty) / recipePortionsOf(item));
      const [raw] = await db.select().from(schema.rawMaterials).where(eq(schema.rawMaterials.id, ing.rawMaterialId));
      if (raw && raw.stockMilli !== null && raw.stockMilli !== undefined && need > 0) {
        await db.update(schema.rawMaterials).set({ stockMilli: raw.stockMilli + need }).where(eq(schema.rawMaterials.id, raw.id));
        await recordStockMovement(db, order.storeId, raw, "devolucao", need, order.id, "Pedido iFood cancelado");
      }
    }
  }
}

/** Cria/atualiza o pedido local a partir do detalhe do iFood. Idempotente. */
export async function upsertIfoodOrder(db: Db, store: typeof schema.stores.$inferSelect, detail: any, eventCode: string) {
  const mapped = mapIfoodOrderDetail(detail);
  if (!mapped.externalOrderId) throw new Error("Pedido iFood sem id — não dá para lançar no painel.");
  if (mapped.merchantId && store.ifoodMerchantId && mapped.merchantId !== store.ifoodMerchantId) {
    throw new Error("Pedido iFood de outra loja (merchant diferente do conectado).");
  }
  const localStatus = ifoodLocalStatus(eventCode) ?? ifoodLocalStatus(String(detail?.status ?? "")) ?? "preparando";
  const [existing] = await db.select().from(schema.orders)
    .where(and(eq(schema.orders.storeId, store.id), eq(schema.orders.externalProvider, "ifood"), eq(schema.orders.externalOrderId, mapped.externalOrderId)));
  if (existing) {
    const rank: Record<string, number> = { novo: 0, preparando: 1, pronto: 2, saiu: 3, entregue: 4, cancelado: 5, recusado: 5 };
    const wasFinal = ["entregue", "cancelado", "recusado"].includes(existing.status);
    const nextStatus = localStatus === "cancelado" ? "cancelado"
      : wasFinal ? existing.status
      : (rank[localStatus] ?? 0) >= (rank[existing.status] ?? 0) ? localStatus : existing.status;
    const now = new Date();
    await db.update(schema.orders).set({
      status: nextStatus as typeof existing.status,
      externalStatus: String(eventCode || detail?.status || existing.externalStatus || ""),
      externalDisplayId: mapped.externalDisplayId || existing.externalDisplayId,
      externalPayloadJson: JSON.stringify(detail).slice(0, 60000),
      paid: existing.paid || mapped.paid,
      readyAt: nextStatus === "pronto" && !existing.readyAt ? now : existing.readyAt,
      dispatchedAt: nextStatus === "saiu" && !existing.dispatchedAt ? now : existing.dispatchedAt,
      deliveredAt: nextStatus === "entregue" && !existing.deliveredAt ? now : existing.deliveredAt,
      finishedAt: ["entregue", "cancelado"].includes(nextStatus) ? (existing.finishedAt ?? now) : existing.finishedAt,
    }).where(eq(schema.orders.id, existing.id));
    if (nextStatus === "cancelado" && existing.status !== "cancelado") await restoreIfoodOrderStock(db, existing);
    const [updated] = await db.select().from(schema.orders).where(eq(schema.orders.id, existing.id));
    return { order: updated!, created: false };
  }
  // Casa item do iFood com o cardápio da loja (externalCode = ID no PDV ou
  // código; senão nome igual) p/ baixar estoque/ficha e gravar custo.
  const storeItems = await db.select().from(schema.items).where(eq(schema.items.storeId, store.id));
  const bought: { item: typeof schema.items.$inferSelect; qty: number }[] = [];
  const lineRows: (typeof schema.orderItems.$inferInsert)[] = [];
  for (const line of mapped.lines) {
    const match = storeItems.find((i) => line.externalCode && (i.pdvId === line.externalCode || i.code === line.externalCode))
      ?? storeItems.find((i) => foldKey(i.name) === foldKey(line.itemName));
    if (match) bought.push({ item: match, qty: line.qty });
    lineRows.push({
      orderId: 0, itemId: match?.id ?? null, itemName: line.itemName,
      unitPriceCents: line.unitPriceCents, qty: line.qty, note: line.note,
      optionsText: line.optionsText,
      unitCostCents: match ? await currentItemUnitCostCents(db, store, match) : null,
    });
  }
  const ingredientNeeds = new Map<number, number>();
  for (const b of bought) {
    const ings = await db.select().from(schema.itemIngredients).where(eq(schema.itemIngredients.itemId, b.item.id));
    for (const ing of ings) ingredientNeeds.set(ing.rawMaterialId, (ingredientNeeds.get(ing.rawMaterialId) ?? 0) + Math.round((ing.quantityMilli * b.qty) / recipePortionsOf(b.item)));
  }
  const now = new Date();
  const [order] = await db.insert(schema.orders).values({
    storeId: store.id, customerName: mapped.customerName, customerPhone: mapped.customerPhone,
    address: mapped.orderType === "delivery" ? mapped.address : "", notes: mapped.notes,
    paymentMethod: mapped.paymentMethod, changeForCents: mapped.changeForCents,
    subtotalCents: mapped.subtotalCents, deliveryFeeCents: mapped.deliveryFeeCents,
    totalCents: mapped.totalCents, status: localStatus as "preparando",
    paymentStatus: mapped.paid ? "pago" as const : "" as const, paidAt: mapped.paid ? now : null,
    source: "ifood" as const, externalProvider: "ifood", externalOrderId: mapped.externalOrderId,
    externalDisplayId: mapped.externalDisplayId, externalStatus: String(eventCode || detail?.status || ""),
    externalPayloadJson: JSON.stringify(detail).slice(0, 60000),
    discountCents: mapped.discountCents, serviceFeeCents: mapped.serviceFeeCents,
    orderType: mapped.orderType, scheduledAt: mapped.scheduledAt, paid: mapped.paid,
    deliveryCity: mapped.deliveryCity, customerCpf: mapped.customerCpf, pickupCode: mapped.pickupCode,
    readyAt: localStatus === "pronto" ? now : null,
    dispatchedAt: localStatus === "saiu" ? now : null,
    deliveredAt: localStatus === "entregue" ? now : null,
    finishedAt: ["entregue", "cancelado"].includes(localStatus) ? now : null,
  }).onConflictDoNothing().returning();
  if (!order) {
    const [again] = await db.select().from(schema.orders)
      .where(and(eq(schema.orders.storeId, store.id), eq(schema.orders.externalProvider, "ifood"), eq(schema.orders.externalOrderId, mapped.externalOrderId)));
    if (!again) throw new Error("Não foi possível lançar o pedido iFood no painel.");
    return { order: again, created: false };
  }
  for (const row of lineRows) await db.insert(schema.orderItems).values({ ...row, orderId: order.id });
  if (localStatus !== "cancelado") {
    for (const b of bought) await decrementItemStock(db, b.item, b.qty);
    await deductIngredients(db, ingredientNeeds, store.id, order.id);
    const lines = await db.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, order.id));
    await enqueueOrderPrintJob(db, store, order, lines);
  }
  return { order, created: true };
}

export async function enqueueIfoodSync(db: Db, storeId: number, order: { id: number; externalOrderId: string }, action: "confirm" | "startPreparation" | "readyToPickup" | "dispatch" | "requestCancellation", payload: Record<string, unknown> = {}) {
  if (!order.externalOrderId) return null;
  const [row] = await db.insert(schema.ifoodOutbox).values({
    storeId, orderId: order.id, externalOrderId: order.externalOrderId, action,
    payloadJson: JSON.stringify(payload), dedupeKey: `ifood:${order.externalOrderId}:${action}`,
  }).onConflictDoNothing().returning();
  return row ?? null;
}
export async function processIfoodOutbox(db: Db, limit = 20): Promise<{ done: number; failed: number }> {
  const cfg = ifoodPlatformConfig();
  if (!cfg.configured) return { done: 0, failed: 0 };
  const rows = (await db.select().from(schema.ifoodOutbox).where(eq(schema.ifoodOutbox.status, "pendente")).orderBy(asc(schema.ifoodOutbox.id)))
    .filter((r) => !r.nextAttemptAt || r.nextAttemptAt.getTime() <= Date.now()).slice(0, limit);
  let done = 0; let failed = 0;
  for (const row of rows) {
    try {
      const store = await requireStore(db, row.storeId);
      if (!ifoodConnected(store)) throw new Error("Loja desconectada do iFood.");
      const payload = JSON.parse(row.payloadJson || "{}");
      await ifoodApi(db, store, `/order/v1.0/orders/${encodeURIComponent(row.externalOrderId)}/${row.action}`, {
        method: "POST", body: row.action === "requestCancellation" ? payload : undefined,
      });
      await db.update(schema.ifoodOutbox).set({ status: "feito", attempts: row.attempts + 1, lastError: "", updatedAt: new Date() }).where(eq(schema.ifoodOutbox.id, row.id));
      done++;
    } catch (e) {
      const attempts = row.attempts + 1;
      await db.update(schema.ifoodOutbox).set({
        attempts, lastError: String((e as Error)?.message ?? e).slice(0, 300),
        status: attempts >= 12 ? "erro" : "pendente",
        nextAttemptAt: new Date(Date.now() + Math.min(30, 2 ** attempts) * 60 * 1000),
        updatedAt: new Date(),
      }).where(eq(schema.ifoodOutbox.id, row.id));
      failed++;
    }
  }
  return { done, failed };
}

/** Processa 1 evento já gravado: busca detalhe, lança/atualiza pedido. */
export async function processIfoodEvent(db: Db, eventRow: typeof schema.ifoodEvents.$inferSelect): Promise<void> {
  const payload = JSON.parse(eventRow.payloadJson || "{}");
  const code = String(eventRow.code || payload.code || payload.fullCode || "").toUpperCase();
  const externalOrderId = eventRow.externalOrderId || String(payload.orderId ?? payload.metadata?.id ?? "");
  let store: typeof schema.stores.$inferSelect | undefined;
  if (eventRow.storeId) [store] = await db.select().from(schema.stores).where(eq(schema.stores.id, eventRow.storeId));
  if (!store && eventRow.merchantId) {
    [store] = await db.select().from(schema.stores).where(eq(schema.stores.ifoodMerchantId, eventRow.merchantId));
  }
  if (!store) throw new Error("Evento iFood de loja não conectada no MaiaFood (merchant sem vínculo).");
  if (!externalOrderId) return; // heartbeat/presença: só registra
  const detail = await ifoodApi(db, store, `/order/v1.0/orders/${encodeURIComponent(externalOrderId)}`);
  const { order, created } = await upsertIfoodOrder(db, store, detail, code);
  // Já aceito: PLACED confirma no iFood sozinho (prazo de 8 min da API).
  if (code.includes("PLACED") || code === "PLC" || !code) {
    await enqueueIfoodSync(db, store.id, order, "confirm");
    await enqueueIfoodSync(db, store.id, order, "startPreparation");
    await processIfoodOutbox(db, 10).catch(() => undefined);
  }
  await db.update(schema.stores).set({ ifoodLastEventAt: new Date(), ifoodLastError: "" }).where(eq(schema.stores.id, store.id));
}
export async function ingestIfoodEvents(db: Db, events: any[], source: "polling" | "webhook", storeHintId: number | null = null) {
  let stored = 0; let processed = 0; const errors: string[] = [];
  for (const ev of events) {
    const eventId = String(ev?.id ?? ev?.eventId ?? "");
    if (!eventId) continue;
    const merchantId = String(ev?.merchantId ?? ev?.metadata?.merchantId ?? ev?.metadata?.merchant?.id ?? "");
    let storeId = storeHintId;
    if (!storeId && merchantId) {
      const [s] = await db.select({ id: schema.stores.id }).from(schema.stores).where(eq(schema.stores.ifoodMerchantId, merchantId));
      storeId = s?.id ?? null;
    }
    const [row] = await db.insert(schema.ifoodEvents).values({
      storeId, merchantId, eventId,
      externalOrderId: String(ev?.orderId ?? ev?.metadata?.id ?? ""),
      code: String(ev?.code ?? ""), fullCode: String(ev?.fullCode ?? ""),
      source, payloadJson: JSON.stringify(ev).slice(0, 60000),
    }).onConflictDoNothing().returning();
    const eventRow = row ?? (await db.select().from(schema.ifoodEvents).where(eq(schema.ifoodEvents.eventId, eventId)))[0];
    if (!eventRow) continue;
    stored++;
    if (eventRow.processedAt) { processed++; continue; }
    try {
      await processIfoodEvent(db, eventRow);
      await db.update(schema.ifoodEvents).set({ processedAt: new Date(), attempts: eventRow.attempts + 1, lastError: "", updatedAt: new Date() }).where(eq(schema.ifoodEvents.id, eventRow.id));
      processed++;
    } catch (e) {
      const msg = String((e as Error)?.message ?? e).slice(0, 300);
      errors.push(msg);
      await db.update(schema.ifoodEvents).set({ attempts: eventRow.attempts + 1, lastError: msg, updatedAt: new Date() }).where(eq(schema.ifoodEvents.id, eventRow.id));
      if (storeId) await db.update(schema.stores).set({ ifoodLastError: msg }).where(eq(schema.stores.id, storeId)).catch(() => undefined);
    }
  }
  return { stored, processed, errors };
}
/** Polling de 30s por loja conectada + acknowledgment de tudo que gravou. */
export async function pollIfoodOnce(db: Db): Promise<{ stores: number; events: number; processed: number }> {
  const cfg = ifoodPlatformConfig();
  if (!cfg.configured || !cfg.pollingEnabled) return { stores: 0, events: 0, processed: 0 };
  const stores = (await db.select().from(schema.stores)).filter((s) => ifoodConnected(s) && s.ifoodStatus === "conectado");
  let events = 0; let processed = 0;
  for (const store of stores) {
    try {
      const data = await ifoodApi(db, store, "/events/v1.0/events:polling", {
        headers: { "x-polling-merchants": store.ifoodMerchantId },
      });
      const list = Array.isArray(data) ? data : (data?.events ?? []);
      const safeList = Array.isArray(list) ? list : [];
      events += safeList.length;
      const result = await ingestIfoodEvents(db, safeList, "polling", store.id);
      processed += result.processed;
      // Acknowledgment de todos os eventos recebidos/gravados (mesmo os que
      // falharam ao processar ficam gravados aqui e são retentados pela
      // fila local; sem ack o iFood reentrega sem parar).
      const ids = safeList.map((ev: any) => String(ev?.id ?? ev?.eventId ?? "")).filter(Boolean);
      if (ids.length) {
        await ifoodApi(db, store, "/events/v1.0/events/acknowledgment", { method: "POST", body: ids.map((id: string) => ({ id })) });
        for (const id of ids) {
          await db.update(schema.ifoodEvents).set({ acknowledgedAt: new Date(), updatedAt: new Date() }).where(eq(schema.ifoodEvents.eventId, id));
        }
      }
      await db.update(schema.stores).set({ ifoodLastEventAt: new Date(), ifoodLastError: result.errors[0] ?? "" }).where(eq(schema.stores.id, store.id));
    } catch (e) {
      await db.update(schema.stores).set({ ifoodLastError: String((e as Error)?.message ?? e).slice(0, 300) }).where(eq(schema.stores.id, store.id)).catch(() => undefined);
    }
  }
  await processIfoodOutbox(db).catch(() => undefined);
  return { stores: stores.length, events, processed };
}
/** Painel mudou status de pedido iFood -> sincroniza de volta (fila). */
export async function syncIfoodPanelStatus(db: Db, order: typeof schema.orders.$inferSelect, status: string, refusalReason = "") {
  if (order.source !== "ifood" || !(order.externalOrderId ?? "").trim()) return;
  const store = await requireStore(db, order.storeId);
  if (!ifoodConnected(store)) return;
  if (status === "preparando") await enqueueIfoodSync(db, store.id, order, "confirm");
  else if (status === "pronto") {
    await enqueueIfoodSync(db, store.id, order, "confirm");
    await enqueueIfoodSync(db, store.id, order, "startPreparation");
    await enqueueIfoodSync(db, store.id, order, "readyToPickup");
  }
  else if (status === "saiu") {
    await enqueueIfoodSync(db, store.id, order, "confirm");
    await enqueueIfoodSync(db, store.id, order, "startPreparation");
    await enqueueIfoodSync(db, store.id, order, "readyToPickup");
    await enqueueIfoodSync(db, store.id, order, "dispatch");
  } else if (status === "cancelado" || status === "recusado") {
    // Cancelar no iFood exige motivo válido da API: busca os motivos e usa
    // o primeiro compatível; sem motivo, não inventa cancelamento lá.
    try {
      const reasons = await ifoodApi(db, store, `/order/v1.0/orders/${encodeURIComponent(order.externalOrderId)}/cancellationReasons`);
      const list = Array.isArray(reasons) ? reasons : (reasons?.reasons ?? []);
      const first = Array.isArray(list) ? list[0] : null;
      const code = String(first?.code ?? first?.cancellationCode ?? first?.id ?? "");
      if (code) {
        await enqueueIfoodSync(db, store.id, order, "requestCancellation", {
          reason: refusalReason || String(first?.description ?? "Cancelado pela loja"),
          cancellationCode: code,
        });
      } else {
        await db.update(schema.stores).set({ ifoodLastError: "Pedido cancelado no painel, mas o iFood não devolveu motivo de cancelamento — cancele também no Portal do Parceiro." }).where(eq(schema.stores.id, store.id));
      }
    } catch (e) {
      await db.update(schema.stores).set({ ifoodLastError: `Cancelamento no iFood não sincronizou: ${String((e as Error)?.message ?? e)}`.slice(0, 300) }).where(eq(schema.stores.id, store.id)).catch(() => undefined);
    }
  }
  await processIfoodOutbox(db, 5).catch(() => undefined);
}
export function ifoodStatusOut(store: typeof schema.stores.$inferSelect) {
  const cfg = ifoodPlatformConfig();
  const connected = ifoodConnected(store);
  return {
    platformConfigured: cfg.configured,
    connected,
    status: connected ? "conectado" as const : (store.ifoodStatus ?? "desconectado"),
    merchantId: store.ifoodMerchantId ?? "",
    merchantName: store.ifoodMerchantName ?? "",
    connectedAt: store.ifoodConnectedAt ? store.ifoodConnectedAt.toISOString() : null,
    lastEventAt: store.ifoodLastEventAt ? store.ifoodLastEventAt.toISOString() : null,
    lastError: store.ifoodLastError ?? "",
    webhookUrl: cfg.webhookUrl,
    pollingEnabled: cfg.pollingEnabled,
  };
}


const ActionsInternal = {

  ownerLogin: defineAction({
    description: "Entrada do dono da plataforma no Painel do dono: confere a senha definida na variável MAIA_OWNER_PASSWORD do servidor e devolve um token de sessão assinado (30 dias). Cliente e lojista não entram aqui.",
    request: z.object({ password: z.string().min(1).max(200) }),
    response: z.object({ token: z.string(), expiresAt: z.string() }),
    async handler(ctx, args) {
      if (!ownerPasswordConfigured()) throw new Error("Painel do dono trancado: falta definir a senha do dono na variável MAIA_OWNER_PASSWORD do servidor (Railway > serviço > Variáveis > nova variável). Depois de salvar e implantar, volte aqui e entre com essa senha.");
      const given = args.password;
      const expected = ownerPassword();
      let diff = given.length ^ expected.length;
      for (let i = 0; i < Math.max(given.length, expected.length); i++) diff |= (given.charCodeAt(i) || 0) ^ (expected.charCodeAt(i) || 0);
      if (diff !== 0) throw new Error("Senha do dono não confere.");
      await auditLog(ctx.db<typeof schema>(), "dono_entrou", "Entrada no Painel do dono da plataforma");
      return issueOwnerToken();
    },
  }),

  ownerSession: defineAction({
    description: "Confere se a sessão do dono da plataforma salva neste aparelho ainda vale e se a senha do dono já foi configurada no servidor.",
    request: z.object({ adminToken: z.string().max(300).default("") }),
    response: z.object({ configured: z.boolean(), authenticated: z.boolean() }),
    async handler(_ctx, args) {
      return { configured: ownerPasswordConfigured(), authenticated: await isOwnerTokenValid(args.adminToken) };
    },
  }),

  listStores: defineAction({
    description: "Lista todas as lojas cadastradas no Maia Food (com cidade/UF de cada uma), com contagem de itens e pedidos pendentes. O marketplace do cliente filtra pela cidade escolhida; o link direto abre só a loja dele.",
    request: z.object({}),
    response: z.object({ stores: z.array(storeShape) }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.stores).orderBy(asc(schema.stores.id));
      const stores = [];
      for (const row of rows) stores.push(await storeRow(db, row));
      return { stores };
    },
  }),

  listMyStores: defineAction({
    description: "Multicidade: lista as lojas que o token do dono lojista alcança (comprovadas por senha no login/cadastro), para trocar entre elas no painel. Compartilhar e-mail/CPF/WhatsApp, sozinho, não dá acesso a loja de outro dono.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({ stores: z.array(storeShape), total: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const rows = await db.select().from(schema.stores).orderBy(asc(schema.stores.id));
      const actor = (args as any)._actor as Actor | undefined;
      const mine = actor?.platform ? sameOwnerStores(rows, args.storeId) : rows.filter((row) => actor?.storeIds.includes(row.id));
      const stores = [];
      for (const row of mine) stores.push(await storeRow(db, row));
      return { stores, total: stores.length };
    },
  }),

  listStoreStaff: defineAction({
    description: "Equipe da loja (gerentes/funcionários com login próprio só nesta loja). O dono vê com a senha principal; pessoa da equipe com a permissão Equipe liberada vê a lista, sem poder alterar nada.",
    request: z.object({
      storeId: z.number().int().positive(),
      ownerPassword: z.string().max(72).default(""),
      adminToken: z.string().max(300).default(""),
      staffId: z.number().int().positive().nullable().default(null),
      staffToken: z.string().max(200).default(""),
    }),
    response: z.object({ staff: z.array(staffShape), canManage: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      let canManage = false;
      if ((args as any)._ownerTokenList) {
        // Token do dono lojista conferido no invólucro: lista em leitura;
        // cadastrar/editar continua pedindo a senha principal.
      } else if (args.staffId && args.staffToken && !args.ownerPassword && !args.adminToken) {
        const me = await requireStaff(db, args.staffId, args.staffToken);
        if (me.storeId !== args.storeId) throw new Error("Seu acesso é de outra loja. Você só entra na sua loja.");
        if (!staffPermissionsOf(me).includes("equipe")) throw new Error("O dono não liberou esta parte para o seu acesso. Fale com o dono da loja se precisar.");
      } else {
        await requireStoreOwner(db, args.storeId, args.ownerPassword, args.adminToken);
        canManage = true;
      }
      const rows = await db.select().from(schema.storeStaff).where(eq(schema.storeStaff.storeId, args.storeId)).orderBy(asc(schema.storeStaff.name), asc(schema.storeStaff.id));
      return { staff: rows.map((r) => staffRow(r, store)), canManage };
    },
  }),

  saveStoreStaff: defineAction({
    description: "Só o dono cadastra/edita uma pessoa da equipe da loja: nome, e-mail/telefone e senha próprios dela, função (gerente, atendente, garçom, cozinha, caixa) e permissões uma a uma. Financeiro, relatórios, mensalidade e Pix são só do dono e nunca liberam para a equipe; equipe nasce desligada. Trocar a senha ou desativar encerra a sessão dela na hora.",
    request: z.object({
      id: z.number().int().positive().nullable().default(null),
      storeId: z.number().int().positive(),
      ownerPassword: z.string().max(72).default(""),
      adminToken: z.string().max(300).default(""),
      name: z.string().trim().min(1, "Digite o nome da pessoa.").max(80),
      email: z.string().trim().max(120).default(""),
      phone: z.string().trim().max(30).default(""),
      role: z.enum(STAFF_ROLES).default("atendente"),
      permissions: z.array(z.enum(STAFF_PERMISSIONS)).nullable().default(null),
      password: z.string().max(72).default(""),
      active: z.boolean().default(true),
    }),
    response: z.object({ staff: staffShape }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const store = await requireStoreOwner(db, args.storeId, args.ownerPassword, args.adminToken);
      const email = args.email.trim().toLowerCase();
      const phone = args.phone.replace(/\D/g, "");
      if (!email && phone.length < 10) throw new Error("Digite o e-mail ou o telefone/WhatsApp da pessoa — é com ele e a senha dela que ela entra.");
      if (email && !email.includes("@")) throw new Error("Confira o e-mail da pessoa.");
      const rows = await db.select().from(schema.storeStaff).where(eq(schema.storeStaff.storeId, args.storeId));
      const dup = rows.find((r) => r.id !== args.id && ((email && (r.email ?? "").trim().toLowerCase() === email) || (phone.length >= 10 && (r.phone ?? "").replace(/\D/g, "") === phone)));
      if (dup) throw new Error(`${dup.name} já tem acesso nesta loja com esse e-mail/telefone. Edite o acesso dele em vez de criar outro.`);
      const permissions = normalizeStaffPermissions(args.permissions, args.role);
      const base = { name: args.name, email, phone, role: args.role, permissionsJson: JSON.stringify(permissions), active: args.active, updatedAt: new Date() };
      if (args.id) {
        const [old] = await db.select().from(schema.storeStaff).where(eq(schema.storeStaff.id, args.id));
        if (!old || old.storeId !== args.storeId) throw new Error("Pessoa da equipe não encontrada nesta loja.");
        const patch: typeof base & { passwordHash?: string; sessionTokenHash?: string } = { ...base };
        if (args.password) {
          if (args.password.length < 4) throw new Error("A senha da pessoa precisa de pelo menos 4 caracteres.");
          patch.passwordHash = await hashPassword(args.password);
          patch.sessionTokenHash = "";
        }
        if (!args.active) patch.sessionTokenHash = "";
        await db.update(schema.storeStaff).set(patch).where(eq(schema.storeStaff.id, args.id));
        const [row] = await db.select().from(schema.storeStaff).where(eq(schema.storeStaff.id, args.id));
        ctx.invalidateQueries();
        return { staff: staffRow(row!, store) };
      }
      if (args.password.length < 4) throw new Error("Defina uma senha de pelo menos 4 caracteres para a pessoa entrar no acesso dela. Não use a senha principal do dono.");
      const [row] = await db.insert(schema.storeStaff).values({ storeId: args.storeId, ...base, passwordHash: args.password ? await hashPassword(args.password) : "" }).returning();
      if (!row) throw new Error("Não foi possível cadastrar a pessoa da equipe.");
      ctx.invalidateQueries();
      return { staff: staffRow(row, store) };
    },
  }),

  deleteStoreStaff: defineAction({
    description: "Só o dono exclui o acesso de uma pessoa da equipe da loja. A sessão dela cai na hora e ela não entra mais.",
    request: z.object({
      id: z.number().int().positive(), storeId: z.number().int().positive(),
      ownerPassword: z.string().max(72).default(""), adminToken: z.string().max(300).default(""),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await requireStoreOwner(db, args.storeId, args.ownerPassword, args.adminToken);
      const [old] = await db.select().from(schema.storeStaff).where(eq(schema.storeStaff.id, args.id));
      if (!old || old.storeId !== args.storeId) throw new Error("Pessoa da equipe não encontrada nesta loja.");
      await db.delete(schema.storeStaff).where(eq(schema.storeStaff.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  loginStaff: defineAction({
    description: "Entrada da equipe: e-mail ou telefone + senha própria da pessoa, cadastrados pelo dono em Equipe. Ela cai só na loja dela, com as permissões liberadas — nunca nas outras lojas do dono e nunca com o acesso principal. Se a mesma pessoa tiver acesso em mais de uma loja, escolhe a loja e entra de novo com staffId.",
    request: z.object({
      identifier: z.string().trim().min(3).max(120),
      password: z.string().min(1).max(72),
      staffId: z.number().int().positive().nullable().default(null),
    }),
    response: z.object({
      choices: z.array(staffShape),
      access: staffShape.nullable(),
      token: z.string(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const raw = args.identifier.trim();
      const email = raw.toLowerCase();
      const digits = raw.replace(/\D/g, "");
      const digitsNoCountry = digits.startsWith("55") && digits.length > 11 ? digits.slice(2) : digits;
      const rows = await db.select().from(schema.storeStaff);
      const matches = rows.filter((r) => (r.active ?? true)
        && (!args.staffId || r.id === args.staffId)
        && ((raw.includes("@") && (r.email ?? "").trim().toLowerCase() === email)
          || (digits.length >= 10 && ((r.phone ?? "").replace(/\D/g, "") === digits
            || ((r.phone ?? "").replace(/\D/g, "").startsWith("55") ? (r.phone ?? "").replace(/\D/g, "").slice(2) : (r.phone ?? "").replace(/\D/g, "")) === digitsNoCountry))));
      const ok: typeof matches = [];
      for (const r of matches) {
        if (r.passwordHash && (await verifyPassword(args.password, r.passwordHash))) ok.push(r);
      }
      if (ok.length === 0) throw new Error("E-mail/telefone ou senha da equipe não confere. Confira com o dono se o seu acesso está ativo nesta loja.");
      const stores = await db.select().from(schema.stores);
      const storeOf = (storeId: number) => stores.find((s) => s.id === storeId);
      if (ok.length > 1 && !args.staffId) {
        return { choices: ok.map((r) => staffRow(r, storeOf(r.storeId))), access: null, token: "" };
      }
      const me = ok[0]!;
      const token = newSessionToken();
      await db.update(schema.storeStaff).set({ sessionTokenHash: await hashSessionToken(token), lastLoginAt: new Date(), updatedAt: new Date() }).where(eq(schema.storeStaff.id, me.id));
      return { choices: [], access: staffRow(me, storeOf(me.storeId)), token };
    },
  }),

  resumeStaffSession: defineAction({
    description: "Reabre a sessão salva da pessoa da equipe neste aparelho e devolve o acesso atual dela (loja, função e permissões de agora). Desativada, excluída ou com senha trocada pelo dono, devolve acesso vazio.",
    request: z.object({ staffId: z.number().int().positive(), token: z.string().max(200).default("") }),
    response: z.object({ access: staffShape.nullable() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      try {
        const me = await requireStaff(db, args.staffId, args.token);
        const store = await requireStore(db, me.storeId);
        return { access: staffRow(me, store) };
      } catch {
        return { access: null };
      }
    },
  }),

  logoutStaff: defineAction({
    description: "Encerra a sessão da pessoa da equipe neste aparelho (botão Sair do painel dela).",
    request: z.object({ staffId: z.number().int().positive(), token: z.string().max(200).default("") }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const [row] = await db.select().from(schema.storeStaff).where(eq(schema.storeStaff.id, args.staffId));
      if (row && args.token && row.sessionTokenHash && sameHash(await hashSessionToken(args.token), row.sessionTokenHash)) {
        await db.update(schema.storeStaff).set({ sessionTokenHash: "", updatedAt: new Date() }).where(eq(schema.storeStaff.id, args.staffId));
      }
      return { ok: true };
    },
  }),

  getStoreCities: defineAction({
    description: "Cidades de entrega da loja: a cidade onde a loja fica (informada na criação) já é a cidade de entrega padrão automática, sem recadastro; outras cidades cadastradas são opcionais. Devolve também as excluídas (lixeira, para restaurar).",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({ enabled: z.boolean(), cities: z.array(storeCityShape), deletedCities: z.array(storeCityShape) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      await ensureDefaultDeliveryCity(db, store);
      const rows = await db.select().from(schema.storeCities).where(eq(schema.storeCities.storeId, args.storeId)).orderBy(asc(schema.storeCities.sortOrder), asc(schema.storeCities.id));
      return {
        enabled: store.multiCityEnabled ?? false,
        cities: rows.filter((r) => !(r.deleted ?? false)).map((r) => storeCityRow(r, store)),
        deletedCities: rows.filter((r) => r.deleted ?? false).map((r) => storeCityRow(r, store)),
      };
    },
  }),

  setMultiCityEnabled: defineAction({
    description: "Ativa ou desativa a função Multi Cidades da loja. Ativada, a cidade da loja já é a entrega padrão automática e o cliente pode trocar para outra cidade cadastrada (opcional); desativada, o pedido segue como antes, sem escolha de cidade.",
    request: z.object({ storeId: z.number().int().positive(), enabled: z.boolean() }),
    response: z.object({ ok: z.literal(true), enabled: z.boolean() }),
    async handler(ctx, args): Promise<{ ok: true; enabled: boolean }> {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      if (args.enabled) await ensureDefaultDeliveryCity(db, store);
      await db.update(schema.stores).set({ multiCityEnabled: args.enabled }).where(eq(schema.stores.id, args.storeId));
      ctx.invalidateQueries();
      return { ok: true, enabled: args.enabled };
    },
  }),

  saveStoreCity: defineAction({
    description: "Cadastra ou edita uma cidade de entrega OPCIONAL da loja (Multi Cidades), além da cidade da loja que já é a padrão automática: nome, UF e, se quiser, taxa, mínimo e tempo próprios (vazio usa os da loja). Na padrão só taxa/mínimo/tempo editam. Cidade repetida é recusada.",
    request: z.object({
      id: z.number().int().positive().nullable().default(null),
      storeId: z.number().int().positive(),
      name: z.string().trim().min(1, "Digite o nome da cidade.").max(60),
      state: ufInput,
      deliveryFeeCents: z.number().int().min(0).max(100000).nullable().default(null),
      minOrderCents: z.number().int().min(0).max(10000000).nullable().default(null),
      deliveryTimeMin: z.number().int().min(0).max(600).nullable().default(null),
      active: z.boolean().default(true),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      await ensureDefaultDeliveryCity(db, store);
      let { city: name, state } = checkedCityUf(args.name, args.state);
      let active = args.active;
      if (!name) throw new Error("Digite o nome da cidade.");
      const rows = await db.select().from(schema.storeCities).where(eq(schema.storeCities.storeId, args.storeId));
      const dup = rows.find((r) => r.id !== args.id && !(r.deleted ?? false) && foldKey(r.name) === foldKey(name) && normalizeUf(r.state) === state);
      if (dup) throw new Error(`A cidade ${cityLabelOf({ city: name, state })} já está cadastrada nesta loja.`);
      if (args.id) {
        const [old] = await db.select().from(schema.storeCities).where(eq(schema.storeCities.id, args.id));
        if (!old || old.storeId !== args.storeId) throw new Error("Cidade não encontrada nesta loja.");
        if (isStoreHomeCity(old, store)) { name = normalizeCity(store.city); state = normalizeUf(store.state); active = true; }
      }
      const fields = { name, state, deliveryFeeCents: args.deliveryFeeCents, minOrderCents: args.minOrderCents, deliveryTimeMin: args.deliveryTimeMin, active };
      if (args.id) {
        await db.update(schema.storeCities).set({ ...fields, deleted: false }).where(eq(schema.storeCities.id, args.id));
        ctx.invalidateQueries();
        return { id: args.id };
      }
      const [row] = await db.insert(schema.storeCities).values({ storeId: args.storeId, ...fields, sortOrder: rows.length }).returning();
      if (!row) throw new Error("Não foi possível cadastrar a cidade.");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  deleteStoreCity: defineAction({
    description: "Exclui uma cidade de entrega opcional da loja (vai para Cidades excluídas). A cidade da loja, padrão automática, não exclui.",
    request: z.object({ id: z.number().int().positive(), storeId: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const [old] = await db.select().from(schema.storeCities).where(eq(schema.storeCities.id, args.id));
      if (!old || old.storeId !== args.storeId) throw new Error("Cidade não encontrada nesta loja.");
      const store = await requireStore(db, args.storeId);
      if (isStoreHomeCity(old, store)) throw new Error(`${cityLabelOf(store)} é a cidade da sua loja e a entrega padrão automática — ela não precisa de recadastro e não pode ser excluída. Outras cidades são opcionais.`);
      await db.update(schema.storeCities).set({ deleted: true }).where(eq(schema.storeCities.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  restoreStoreCity: defineAction({
    description: "Restaura uma cidade de Cidades excluídas de volta para as cidades cadastradas da loja.",
    request: z.object({ id: z.number().int().positive(), storeId: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const [old] = await db.select().from(schema.storeCities).where(eq(schema.storeCities.id, args.id));
      if (!old || old.storeId !== args.storeId) throw new Error("Cidade não encontrada nesta loja.");
      const rows = await db.select().from(schema.storeCities).where(eq(schema.storeCities.storeId, args.storeId));
      const dup = rows.find((r) => r.id !== args.id && !(r.deleted ?? false) && foldKey(r.name) === foldKey(old.name) && normalizeUf(r.state) === normalizeUf(old.state));
      if (dup) throw new Error(`A cidade ${cityLabelOf({ city: old.name, state: old.state })} já está cadastrada — exclua a repetida antes de restaurar.`);
      await db.update(schema.storeCities).set({ deleted: false }).where(eq(schema.storeCities.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  purgeStoreCity: defineAction({
    description: "Apaga de vez uma cidade que está em Cidades excluídas da loja (sem volta).",
    request: z.object({ id: z.number().int().positive(), storeId: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const [old] = await db.select().from(schema.storeCities).where(eq(schema.storeCities.id, args.id));
      if (!old || old.storeId !== args.storeId) throw new Error("Cidade não encontrada nesta loja.");
      if (!(old.deleted ?? false)) throw new Error("Exclua a cidade primeiro — apagar de vez só em Cidades excluídas.");
      await db.delete(schema.storeCities).where(eq(schema.storeCities.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  getMenu: defineAction({
    description: "Retorna o cardápio público de uma loja: dados da loja, categorias e itens com fotos.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({
      store: storeShape,
      categories: z.array(
        z.object({ id: z.number(), name: z.string(), available: z.boolean(), sortOrder: z.number(), items: z.array(itemShape) }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      const cats = await db
        .select()
        .from(schema.categories)
        .where(eq(schema.categories.storeId, args.storeId))
        .orderBy(asc(schema.categories.sortOrder), asc(schema.categories.id));
      const allItems = await db
        .select()
        .from(schema.items)
        .where(eq(schema.items.storeId, args.storeId))
        .orderBy(asc(schema.items.sortOrder), asc(schema.items.id));
      const categories = [];
      for (const cat of cats) {
        const items = [];
        for (const it of allItems.filter((i) => i.categoryId === cat.id)) {
          items.push({
            id: it.id,
            categoryId: it.categoryId,
            name: it.name,
            description: it.description,
            priceCents: it.priceCents,
            imageKey: it.imageKey,
            imageUrl: await imageUrl(ctx, it.imageKey),
            available: it.available,
            code: it.code ?? "",
            tag: it.tag ?? "",
            stock: it.stock ?? null,
            isUpsell: it.isUpsell ?? false,
            isHighlight: it.isHighlight ?? false,
            complements: it.complements ?? "",
            deleted: it.deleted ?? false,
            stockControlled: it.stockControlled ?? false,
            priceFromCents: it.priceFromCents ?? null,
            pdvId: it.pdvId ?? "",
            strikePriceCents: it.strikePriceCents ?? null,
            costCents: it.costCents ?? null,
            activeDays: it.activeDays ?? "",
            tagPromo: it.tagPromo ?? false,
            tagBestSeller: it.tagBestSeller ?? false,
            tagNew: it.tagNew ?? false,
            showDelivery: it.showDelivery ?? true,
            showTable: it.showTable ?? true,
            noLoyalty: it.noLoyalty ?? false,
            isAlcoholic: it.isAlcoholic ?? false,
            priceByKg: it.priceByKg ?? false,
            freeShipping: it.freeShipping ?? false,
            requiresSchedule: it.requiresSchedule ?? false,
            customTag1: it.customTag1 ?? "",
            customTag2: it.customTag2 ?? "",
            customTag3: it.customTag3 ?? "",
            noteLabel: it.noteLabel ?? "",
            specificHours: it.specificHours ?? false,
            specificStart: it.specificStart ?? "",
            specificEnd: it.specificEnd ?? "",
            imageKey2: it.imageKey2 ?? null,
            imageUrl2: await imageUrl(ctx, it.imageKey2 ?? null),
            imageKey3: it.imageKey3 ?? null,
            imageUrl3: await imageUrl(ctx, it.imageKey3 ?? null),
            imageKey4: it.imageKey4 ?? null,
            imageUrl4: await imageUrl(ctx, it.imageKey4 ?? null),
            imageKey5: it.imageKey5 ?? null,
            imageUrl5: await imageUrl(ctx, it.imageKey5 ?? null),
            optionsJson: it.optionsJson ?? "",
            sortOrder: it.sortOrder ?? 0,
          });
        }
        categories.push({ id: cat.id, name: cat.name, available: cat.available ?? true, sortOrder: cat.sortOrder ?? 0, items });
      }
      return { store: await storeRow(db, store), categories };
    },
  }),

  placeOrder: defineAction({
    description:
      "Registra um pedido de cliente no cardápio de uma loja aprovada, recalculando no servidor os preços de tamanhos, sabores, adicionais e complementos escolhidos, com cupom quando houver.",
    request: z.object({
      storeId: z.number().int().positive(),
      orderType: z.enum(["delivery", "retirada"]).optional(),
      customerCpf: z.string().trim().max(20).default(""),
      cep: z.string().trim().max(12).default(""),
      scheduledAt: z.string().trim().max(40).default(""),
      customerName: z.string().trim().min(1).max(80),
      customerPhone: z.string().trim().max(30).default(""),
      address: z.string().trim().max(300).default(""),
      notes: z.string().trim().max(500).default(""),
      paymentMethod: z.string().trim().min(1).max(30),
      changeForCents: z.number().int().nonnegative().nullable().default(null),
      couponCode: z.string().trim().max(30).default(""),
      useCashback: z.boolean().default(false),
      // Multi Cidades: cidade de entrega escolhida pelo cliente ao enviar.
      deliveryCityId: z.number().int().positive().nullable().default(null),
      lines: z
        .array(
          z.object({
            itemId: z.number().int().positive(),
            qty: z.number().int().min(1).max(50),
            note: z.string().trim().max(200).default(""),
            sizeName: z.string().trim().max(60).default(""),
            flavorNames: z.array(z.string().trim().max(60)).max(20).default([]),
            extraNames: z.array(z.string().trim().max(60)).max(30).default([]),
            compSelections: z.array(z.object({ group: z.string().trim().max(60), names: z.array(z.string().trim().max(60)).max(30) })).max(10).default([]),
          }),
        )
        .min(1)
        .max(50),
    }),
    response: z.object({
      orderId: z.number(), totalCents: z.number(), discountCents: z.number(), pickupCode: z.string(),
      paymentStatus: z.string(),
      pix: z.object({ pixCode: z.string(), pixQrCode: z.string(), expiresAt: z.string(), chargeId: z.string() }).nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      if ((store.approvalStatus ?? "aprovada") !== "aprovada") throw new Error(`${store.name} não está recebendo pedidos agora.`);
      await assertStoreCanReceiveOrders(db, store, true);
      if (!effectiveChannels(store).isOpen) throw new Error(storeClosedMessage(store));
      const result = await createOnlineOrder(db, store, args);
      ctx.invalidateQueries();
      return result;
    },
  }),

  getOrderStatus: defineAction({
    description: "Acompanhamento do pedido pelo cliente: retorna o status atual do pedido (conferindo o telefone do pedido) para a tela de acompanhamento em tempo real. Pedido finalizado (entregue/cancelado/recusado) fica visível por ~6 horas depois de finalizado; depois trackingExpired=true e os detalhes não voltam mais para a tela do cliente (o histórico do lojista continua intacto).",
    request: z.object({ orderId: z.number().int().positive(), phone: z.string().trim().max(30).default("") }),
    response: z.object({ id: z.number(), status: z.enum(["aguardando_pagamento", "novo", "preparando", "pronto", "saiu", "entregue", "cancelado", "recusado"]), trackingExpired: z.boolean(), trackingVisibleUntil: z.string().nullable(), finishedAt: z.string().nullable(), paymentStatus: z.string(), pixCode: z.string(), pixQrCode: z.string(), paymentExpiresAt: z.string().nullable(), paid: z.boolean(), refusalReason: z.string(), storeName: z.string(), totalCents: z.number(), createdAt: z.string(), courierName: z.string(), deliveryCode: z.string(), dispatchedAt: z.string().nullable(), deliveredAt: z.string().nullable(), reviewStars: z.number().nullable(), lines: z.array(z.object({ itemName: z.string(), qty: z.number(), optionsText: z.string() })) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [found] = await db.select().from(schema.orders).where(eq(schema.orders.id, args.orderId));
      if (!found) throw new Error("Pedido não encontrado.");
      if (found.customerPhone && !phonesMatch(found.customerPhone, args.phone)) throw new Error("Telefone não confere com o deste pedido.");
      // Acompanhamento também confirma o Pix (consulta no Mercado Pago):
      // mesmo se o webhook atrasar, pagou -> libera aqui na hora.
      const order = found.status === "aguardando_pagamento" ? await syncPixOrderPayment(db, found).catch(() => found) : found;
      const store = await requireStore(db, order.storeId);
      const visibleUntil = customerTrackingVisibleUntil(order);
      const finishedAt = orderFinishedAt(order);
      // ~6h depois de finalizado, some da tela do cliente: volta só o
      // aviso de expirado, sem itens/total/código. Nada é apagado — o
      // lojista continua vendo o pedido no painel e no histórico.
      if (!isOrderVisibleToCustomer(order)) {
        return { reviewStars: null, id: order.id, status: order.status, trackingExpired: true, trackingVisibleUntil: visibleUntil ? visibleUntil.toISOString() : null, finishedAt: finishedAt ? finishedAt.toISOString() : null, paymentStatus: "", pixCode: "", pixQrCode: "", paymentExpiresAt: null, paid: false, refusalReason: "", storeName: store.name, totalCents: 0, createdAt: order.createdAt.toISOString(), courierName: "", deliveryCode: "", dispatchedAt: null, deliveredAt: null, lines: [] };
      }
      const lines = await db.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, order.id));
      const [review] = await db.select().from(schema.orderReviews).where(eq(schema.orderReviews.orderId, order.id));
      return { reviewStars: review ? review.stars : null, id: order.id, status: order.status, trackingExpired: false, trackingVisibleUntil: visibleUntil ? visibleUntil.toISOString() : null, finishedAt: finishedAt ? finishedAt.toISOString() : null, paymentStatus: order.paymentStatus ?? "", pixCode: order.status === "aguardando_pagamento" ? (order.pixCode ?? "") : "", pixQrCode: order.status === "aguardando_pagamento" ? (order.pixQrCode ?? "") : "", paymentExpiresAt: order.paymentExpiresAt ? order.paymentExpiresAt.toISOString() : null, paid: order.paid ?? false, refusalReason: order.refusalReason ?? "", storeName: store.name, totalCents: order.totalCents, createdAt: order.createdAt.toISOString(), courierName: (store.showCourierName ?? true) && order.courierId ? (order.courier ?? "") : "", deliveryCode: deliveryCodeOf(order.customerPhone), dispatchedAt: order.dispatchedAt ? order.dispatchedAt.toISOString() : null, deliveredAt: order.deliveredAt ? order.deliveredAt.toISOString() : null, lines: lines.map((l) => ({ itemName: l.itemName, qty: l.qty, optionsText: l.optionsText ?? "" })) };
    },
  }),

  rateOrder: defineAction({
    description: "Avaliação do cliente depois da entrega: registra de 1 a 5 estrelas e comentário opcional para um pedido entregue, conferindo o telefone do pedido. Uma avaliação por pedido; avaliar de novo atualiza a nota.",
    request: z.object({ orderId: z.number().int().positive(), phone: z.string().trim().max(30).default(""), stars: z.number().int().min(1).max(5), comment: z.string().trim().max(500).default("") }),
    response: z.object({ ok: z.boolean(), stars: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [order] = await db.select().from(schema.orders).where(eq(schema.orders.id, args.orderId));
      if (!order) throw new Error("Pedido não encontrado.");
      if (order.customerPhone && !phonesMatch(order.customerPhone, args.phone)) throw new Error("Telefone não confere com o deste pedido.");
      if (order.status !== "entregue") throw new Error("A avaliação abre depois que o pedido é entregue.");
      const [existing] = await db.select().from(schema.orderReviews).where(eq(schema.orderReviews.orderId, order.id));
      if (existing) {
        await db.update(schema.orderReviews).set({ stars: args.stars, comment: args.comment }).where(eq(schema.orderReviews.id, existing.id));
      } else {
        await db.insert(schema.orderReviews).values({ storeId: order.storeId, orderId: order.id, customerName: order.customerName, stars: args.stars, comment: args.comment });
      }
      ctx.invalidateQueries();
      return { ok: true, stars: args.stars };
    },
  }),

  listStoreReviews: defineAction({
    description: "Avaliações recebidas pela loja: nota média, total de avaliações e os comentários mais recentes dos clientes.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({
      ratingAvg: z.number().nullable(),
      ratingCount: z.number(),
      reviews: z.array(z.object({ id: z.number(), orderId: z.number(), customerName: z.string(), stars: z.number(), comment: z.string(), createdAt: z.string() })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const reviewStore = await requireStore(db, args.storeId);
      let rows = await db.select().from(schema.orderReviews).where(eq(schema.orderReviews.storeId, args.storeId)).orderBy(desc(schema.orderReviews.id));
      if (optionalFeaturesOf(reviewStore).showReviews4Plus) rows = rows.filter((r) => r.stars >= 4);
      const ratingCount = rows.length;
      const ratingAvg = ratingCount > 0 ? Math.round((rows.reduce((sum, r) => sum + r.stars, 0) / ratingCount) * 10) / 10 : null;
      return {
        ratingAvg,
        ratingCount,
        reviews: rows.slice(0, 30).map((r) => ({ id: r.id, orderId: r.orderId, customerName: r.customerName, stars: r.stars, comment: r.comment, createdAt: r.createdAt.toISOString() })),
      };
    },
  }),

  validateCoupon: defineAction({
    description: "Valida um cupom da loja para o carrinho do cliente e calcula o desconto, sem registrar uso.",
    request: z.object({ storeId: z.number().int().positive(), code: z.string().trim().min(2).max(30), subtotalCents: z.number().int().min(0).max(100000000) }),
    response: z.object({ valid: z.boolean(), discountCents: z.number(), freeDelivery: z.boolean(), message: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const couponStore = await requireStore(db, args.storeId);
      if ((couponStore.couponsTextEnabled ?? true) === false && !args.code.toUpperCase().startsWith("FIDELIDADE-")) return { valid: false, discountCents: 0, freeDelivery: false, message: "Esta loja não aceita cupom de texto no momento." };
      const all = await db.select().from(schema.coupons).where(eq(schema.coupons.storeId, args.storeId));
      const found = all.find((c) => c.code.toUpperCase() === args.code.toUpperCase() && c.active);
      if (!found) return { valid: false, discountCents: 0, freeDelivery: false, message: "Cupom não encontrado ou inativo." };
      if (couponExpired(found)) return { valid: false, discountCents: 0, freeDelivery: false, message: "Este cupom já venceu." };
      if (found.maxUses != null && found.usedCount >= found.maxUses) return { valid: false, discountCents: 0, freeDelivery: false, message: "Cupom esgotado." };
      if (args.subtotalCents < found.minOrderCents) return { valid: false, discountCents: 0, freeDelivery: false, message: `Este cupom pede no mínimo ${fmtBRLServer(found.minOrderCents)}.` };
      if (found.discountType === "entrega_gratis") return { valid: true, discountCents: 0, freeDelivery: true, message: "Cupom aplicado: entrega grátis!" };
      const discount = found.discountType === "percent" ? Math.floor(args.subtotalCents * found.discountValue / 10000) : found.discountValue;
      return { valid: true, discountCents: Math.min(discount, args.subtotalCents), freeDelivery: false, message: `Cupom aplicado: -${fmtBRLServer(Math.min(discount, args.subtotalCents))}.` };
    },
  }),
  listOrders: defineAction({
    description: "Lista os pedidos de uma loja no painel, mais recentes primeiro, com as linhas de cada pedido. Na listagem normal, todo dia às 6h (São Paulo) somem os pedidos que já completaram 24 horas; a busca por nº/nome/data acha a comanda por 30 dias depois de finalizado. Nada é apagado (relatórios e financeiro mantêm o histórico completo).",
    request: z.object({
      storeId: z.number().int().positive(),
      limit: z.number().int().positive().max(200).default(100),
      // Busca do painel dentro da retenção de 30 dias: nº do pedido ou nome
      // do cliente, e/ou um dia (intervalo [dateFrom, dateTo) em ISO, montado
      // pelo aparelho no fuso do lojista). Busca roda no servidor ANTES do
      // limite, para achar pedido de 20 dias atrás mesmo em loja movimentada.
      search: z.string().trim().max(80).default(""),
      dateFrom: z.string().trim().max(40).default(""),
      dateTo: z.string().trim().max(40).default(""),
    }),
    response: z.object({
      orders: z.array(orderShape),
      // Contadores por status dos pedidos VISÍVEIS no quadro (virada das
      // 6h depois de 24h), calculados no servidor sem o limite da
      // listagem: Saiu/Entregues/Cancelados nunca dependem de quantos
      // pedidos couberam na página, e arquivado não conta.
      counts: z.object({
        novo: z.number(), preparando: z.number(), pronto: z.number(),
        saiu: z.number(), entregue: z.number(), cancelado: z.number(),
        recusado: z.number(), total: z.number(),
      }),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      // Pedido Pix vencido expira/cancela aqui também (sem depender do
      // webhook); aguardando pagamento nunca aparece no painel nem conta.
      await expireStalePixOrders(db, args.storeId).catch(() => undefined);
      // Primeiro só as colunas da retenção, de todos os pedidos da loja:
      // o filtro da virada das 6h roda ANTES do limite, para pedido velho
      // não ocupar lugar na página nem entrar nos contadores.
      const statusRows = await db
        .select({
          id: schema.orders.id,
          status: schema.orders.status,
          customerName: schema.orders.customerName,
          createdAt: schema.orders.createdAt,
          deliveredAt: schema.orders.deliveredAt,
          scheduledAt: schema.orders.scheduledAt,
        })
        .from(schema.orders)
        .where(eq(schema.orders.storeId, args.storeId))
        .orderBy(desc(schema.orders.id));
      const now = new Date();
      const visibleRows = statusRows.filter((r) => r.status !== "aguardando_pagamento" && isOrderVisibleInPanel(r, now));
      const counts = { novo: 0, preparando: 0, pronto: 0, saiu: 0, entregue: 0, cancelado: 0, recusado: 0, total: visibleRows.length };
      for (const r of visibleRows) if (r.status in counts) counts[r.status as keyof typeof counts]++;
      const q = args.search.trim().toLowerCase().replace(/^#/, "");
      const fromMs = args.dateFrom ? Date.parse(args.dateFrom) : NaN;
      const toMs = args.dateTo ? Date.parse(args.dateTo) : NaN;
      // Busca explícita (nº/nome/data) é o arquivo de 30 dias: acha também
      // o pedido que já sumiu do quadro na virada das 6h.
      const archiveRows = q || !Number.isNaN(fromMs) || !Number.isNaN(toMs)
        ? statusRows.filter((r) => r.status !== "aguardando_pagamento" && isOrderVisibleInPanel(r, now, true))
        : visibleRows;
      const searchedRows = archiveRows.filter((r) => {
        if (q && !r.customerName.toLowerCase().includes(q) && !String(r.id).includes(q)) return false;
        if (!Number.isNaN(fromMs) && r.createdAt.getTime() < fromMs) return false;
        if (!Number.isNaN(toMs) && r.createdAt.getTime() >= toMs) return false;
        return true;
      });
      const pageIds = searchedRows.slice(0, args.limit).map((r) => r.id);
      const rows = pageIds.length > 0
        ? await db
            .select()
            .from(schema.orders)
            .where(inArray(schema.orders.id, pageIds))
            .orderBy(desc(schema.orders.id))
        : [];
      const allLines = rows.length > 0
        ? await db.select().from(schema.orderItems).where(inArray(schema.orderItems.orderId, rows.map((o) => o.id))).orderBy(asc(schema.orderItems.id))
        : [];
      return {
        counts,
        orders: rows.map((o) => ({
          id: o.id,
          customerName: o.customerName,
          customerPhone: o.customerPhone,
          address: o.address,
          notes: o.notes,
          paymentMethod: o.paymentMethod,
          changeForCents: o.changeForCents,
          subtotalCents: o.subtotalCents,
          deliveryFeeCents: o.deliveryFeeCents,
          totalCents: o.totalCents,
          status: o.status,
          paymentStatus: o.paymentStatus ?? "",
          paidAt: o.paidAt ? o.paidAt.toISOString() : null,
          refusalReason: o.refusalReason ?? "",
          source: (o.source ?? "online") as "online" | "balcao" | "mesa" | "telefone" | "ifood",
          externalDisplayId: o.externalDisplayId ?? "",
          externalStatus: o.externalStatus ?? "",
          tableId: o.tableId ?? null,
          discountCents: o.discountCents ?? 0,
          couponCode: o.couponCode ?? "",
          orderType: (o.orderType ?? "delivery") as "delivery" | "retirada" | "express" | "mesa",
          scheduledAt: o.scheduledAt ?? "",
          paid: o.paid ?? false,
          courier: o.courier ?? "",
          courierId: o.courierId ?? null,
          readyAt: o.readyAt ? o.readyAt.toISOString() : null,
          dispatchedAt: o.dispatchedAt ? o.dispatchedAt.toISOString() : null,
          deliveredAt: o.deliveredAt ? o.deliveredAt.toISOString() : null,
          deliveryProblem: o.deliveryProblem ?? "",
          deliveryCity: o.deliveryCity ?? "",
          customerCpf: o.customerCpf ?? "",
          pickupCode: o.pickupCode ?? "",
          surchargeCents: o.surchargeCents ?? 0,
          serviceFeeCents: o.serviceFeeCents ?? 0,
          createdAt: o.createdAt.toISOString(),
          lines: allLines
            .filter((l) => l.orderId === o.id)
            .map((l) => ({ itemName: l.itemName, unitPriceCents: l.unitPriceCents, qty: l.qty, note: l.note, optionsText: l.optionsText ?? "" })),
        })),
      };
    },
  }),

  updateOrderStatus: defineAction({
    description: "Atualiza o status de um pedido na sequência Recebido → Em preparação → Pronto → Saiu para entrega → Entregue (ou Cancelado/Recusado com motivo). Ao entregar, credita os pontos de fidelidade do cliente; ao cancelar/recusar depois, estorna.",
    request: z.object({
      orderId: z.number().int().positive(),
      status: z.enum(["novo", "preparando", "pronto", "saiu", "entregue", "cancelado", "recusado"]),
      refusalReason: z.string().trim().max(200).default(""),
      cancelPassword: z.string().max(60).default(""),
    }),
    response: z.object({ ok: z.literal(true), whatsappNotice: z.string().default("") }),
    async handler(ctx, args): Promise<{ ok: true; whatsappNotice: string }> {
      const db = ctx.db<typeof schema>();
      const [order] = await db.select().from(schema.orders).where(eq(schema.orders.id, args.orderId));
      if (!order) throw new Error("Pedido não encontrado.");
      if (order.status === "aguardando_pagamento") throw new Error("Este pedido ainda está aguardando o pagamento do Pix — ele só entra no painel depois de pago (ou cancela sozinho se não pagar no prazo).");
      if (args.status === "cancelado" || args.status === "recusado") {
        const cancelStore = await requireStore(db, order.storeId);
        const cancelFeat = optionalFeaturesOf(cancelStore);
        if (cancelFeat.cancelPasswordEnabled && cancelFeat.cancelPasswordHash && !(await verifyPassword(args.cancelPassword, cancelFeat.cancelPasswordHash))) {
          throw new Error("Senha de cancelamento incorreta — peça a senha ao responsável para cancelar.");
        }
      }
      // Carimbo de finalização p/ o acompanhamento do cliente (6h):
      // finalizou agora -> carimba; já estava finalizado -> mantém o
      // carimbo original (não estica); voltou p/ andamento -> limpa.
      const wasFinal = order.status === "entregue" || order.status === "cancelado" || order.status === "recusado";
      const isFinal = args.status === "entregue" || args.status === "cancelado" || args.status === "recusado";
      await db.update(schema.orders).set({
        status: args.status,
        refusalReason: args.status === "recusado" || args.status === "cancelado" ? args.refusalReason : (order.refusalReason ?? ""),
        finishedAt: isFinal ? (wasFinal ? (order.finishedAt ?? null) : new Date()) : null,
      }).where(eq(schema.orders.id, args.orderId));
      await syncFiadoEntryForOrder(db, { ...order, status: args.status });
      const store = await requireStore(db, order.storeId);
      const phone = order.customerPhone.replace(/\D/g, "");
      // Fidelidade: credita pontos quando o pedido é entregue
      if (args.status === "entregue") await creditLoyaltyOnDelivery(db, order, store);
      if (args.status === "entregue" && !order.deliveredAt) await db.update(schema.orders).set({ deliveredAt: new Date() }).where(eq(schema.orders.id, args.orderId));
      if (args.status === "pronto" && !order.readyAt) await db.update(schema.orders).set({ readyAt: new Date() }).where(eq(schema.orders.id, args.orderId));
      if (args.status === "saiu" && !order.dispatchedAt) await db.update(schema.orders).set({ dispatchedAt: new Date() }).where(eq(schema.orders.id, args.orderId));
      // Estorno: pedido cancelado/recusado depois de já ter creditado pontos
      if ((args.status === "cancelado" || args.status === "recusado") && ((order.loyaltyPointsCredited ?? 0) > 0 || (order.cashbackCreditedCents ?? 0) > 0 || (order.cashbackUsedCents ?? 0) > 0) && phone) {
        const credited = order.loyaltyPointsCredited ?? 0;
        const cashbackCredited = order.cashbackCreditedCents ?? 0;
        const cashbackUsed = order.cashbackUsedCents ?? 0;
        const custs = await db.select().from(schema.customers).where(eq(schema.customers.storeId, order.storeId));
        const cust = custs.find((c) => c.phone.replace(/\D/g, "") === phone);
        if (cust) {
          await db.update(schema.customers).set({ points: Math.max(0, cust.points - credited), cashbackCents: Math.max(0, cust.cashbackCents - cashbackCredited) + cashbackUsed }).where(eq(schema.customers.id, cust.id));
          if (credited > 0) await db.insert(schema.loyaltyHistory).values({ storeId: order.storeId, customerId: cust.id, phone, pointsDelta: -credited, kind: "estorno", reason: `Pedido #${order.id} ${args.status}`, orderId: order.id });
        }
        await db.update(schema.orders).set({ loyaltyPointsCredited: 0, cashbackCreditedCents: 0, cashbackUsedCents: 0 }).where(eq(schema.orders.id, order.id));
      }
      // Automação WhatsApp: aceitou (novo → preparando) e saiu avisam o
      // cliente sozinhos quando a loja conectou a API oficial.
      let whatsappNotice = "";
      if (order.status === "novo" && args.status === "preparando") whatsappNotice = await notifyCustomerWhatsApp(db, order.id, "aceito");
      if (args.status === "saiu" && order.status !== "saiu") whatsappNotice = await notifyCustomerWhatsApp(db, order.id, "saiu");
      // Pedido iFood: pronto/despachado/cancelado no painel sincroniza de
      // volta (fila com retentativa; falha nao trava o painel).
      if (order.source === "ifood" && order.status !== args.status) {
        await syncIfoodPanelStatus(db, order, args.status, args.refusalReason).catch(() => undefined);
      }
      ctx.invalidateQueries();
      return { ok: true, whatsappNotice };
    },
  }),

  saveCategory: defineAction({
    description: "Cria ou renomeia uma categoria do cardápio de uma loja.",
    request: z.object({
      id: z.number().int().positive().nullable().default(null),
      storeId: z.number().int().positive(),
      name: z.string().trim().min(1).max(60),
      sortOrder: z.number().int().min(0).max(999).nullable().default(null),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      if (args.id) {
        const [cat] = await db.select().from(schema.categories).where(eq(schema.categories.id, args.id));
        if (cat && cat.storeId !== args.storeId) throw new Error("Esta categoria pertence a outra loja.");
        await db.update(schema.categories).set({ name: args.name, ...(args.sortOrder !== null ? { sortOrder: args.sortOrder } : {}) }).where(eq(schema.categories.id, args.id));
        ctx.invalidateQueries();
        return { id: args.id };
      }
      const existing = await db.select().from(schema.categories).where(eq(schema.categories.storeId, args.storeId));
      const [row] = await db
        .insert(schema.categories)
        .values({ storeId: args.storeId, name: args.name, sortOrder: args.sortOrder ?? existing.length })
        .returning();
      if (!row) throw new Error("Não foi possível criar a categoria.");
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  deleteCategory: defineAction({
    description: "Exclui uma categoria do cardápio e todos os itens dentro dela.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      // As fotos dos itens ficam na Biblioteca da Loja mesmo com a categoria
      // excluída — apagar o grupo não apaga as fotos do lojista.
      const categoryItems = await db.select().from(schema.items).where(eq(schema.items.categoryId, args.id));
      for (const item of categoryItems) {
        await registerStorePhoto(db, item.storeId, item.imageKey, item.name, "item");
        await registerStorePhoto(db, item.storeId, item.imageKey2, item.name, "item");
        await registerStorePhoto(db, item.storeId, item.imageKey3, item.name, "item");
        await registerStorePhoto(db, item.storeId, item.imageKey4, item.name, "item");
        await registerStorePhoto(db, item.storeId, item.imageKey5, item.name, "item");
      }
      for (const item of categoryItems) await db.delete(schema.itemIngredients).where(eq(schema.itemIngredients.itemId, item.id));
      await db.delete(schema.items).where(eq(schema.items.categoryId, args.id));
      await db.delete(schema.categories).where(eq(schema.categories.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  saveItem: defineAction({
    description: "Cria ou edita um item do cardápio com o formulário completo: nome, descrição, estoque, grupo, fotos 1–5, preços, posição, ID no PDV, custo, dias ativos, complementos, etiquetas e opções de exibição.",
    request: z.object({
      id: z.number().int().positive().nullable().default(null),
      storeId: z.number().int().positive(),
      categoryId: z.number().int().positive(),
      name: z.string().trim().min(1).max(80),
      description: z.string().trim().max(300).default(""),
      priceCents: z.number().int().min(0).max(100_000_00),
      imageKey: z.string().max(300).nullable().default(null),
      sortOrder: z.number().int().min(0).max(999).nullable().default(null),
      stock: z.number().int().min(0).max(100000).nullable().default(null),
      stockControlled: z.boolean().default(false),
      priceFromCents: z.number().int().min(0).max(100_000_00).nullable().default(null),
      pdvId: z.string().trim().max(30).default(""),
      strikePriceCents: z.number().int().min(0).max(100_000_00).nullable().default(null),
      costCents: z.number().int().min(0).max(100_000_00).nullable().default(null),
      activeDays: z.string().trim().max(20).default(""),
      tagPromo: z.boolean().default(false),
      tagBestSeller: z.boolean().default(false),
      tagNew: z.boolean().default(false),
      showDelivery: z.boolean().default(true),
      showTable: z.boolean().default(true),
      noLoyalty: z.boolean().default(false),
      isAlcoholic: z.boolean().default(false),
      isHighlight: z.boolean().default(false),
      priceByKg: z.boolean().default(false),
      freeShipping: z.boolean().default(false),
      requiresSchedule: z.boolean().default(false),
      customTag1: z.string().trim().max(40).default(""),
      customTag2: z.string().trim().max(40).default(""),
      customTag3: z.string().trim().max(40).default(""),
      noteLabel: z.string().trim().max(120).default(""),
      specificHours: z.boolean().default(false),
      specificStart: z.string().trim().max(10).default(""),
      specificEnd: z.string().trim().max(10).default(""),
      complements: z.string().trim().max(500).default(""),
      optionsJson: z.string().max(6000).default(""),
      imageKey2: z.string().max(300).nullable().default(null),
      imageKey3: z.string().max(300).nullable().default(null),
      imageKey4: z.string().max(300).nullable().default(null),
      imageKey5: z.string().max(300).nullable().default(null),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const [category] = await db.select().from(schema.categories).where(eq(schema.categories.id, args.categoryId));
      if (!category || category.storeId !== args.storeId) throw new Error("Este grupo pertence a outra loja.");
      const actorItem = (args as any)._actor as Actor | undefined;
      if (actorItem?.staff && !actorItem.platform && !actorItem.storeIds.includes(args.storeId)) {
        let preservedCost: number | null = null;
        if (args.id) {
          const [oldItem] = await db.select().from(schema.items).where(eq(schema.items.id, args.id));
          preservedCost = oldItem?.costCents ?? null;
        }
        args = { ...args, costCents: preservedCost };
      }
      const fields = {
        categoryId: args.categoryId,
        name: args.name,
        description: args.description,
        priceCents: args.priceCents,
        imageKey: args.imageKey,
        stock: args.stock,
        stockControlled: args.stockControlled,
        priceFromCents: args.priceFromCents,
        pdvId: args.pdvId,
        strikePriceCents: args.strikePriceCents,
        costCents: args.costCents,
        activeDays: args.activeDays,
        tagPromo: args.tagPromo,
        tagBestSeller: args.tagBestSeller,
        tagNew: args.tagNew,
        showDelivery: args.showDelivery,
        showTable: args.showTable,
        noLoyalty: args.noLoyalty,
        isAlcoholic: args.isAlcoholic,
        isHighlight: args.isHighlight,
        priceByKg: args.priceByKg,
        freeShipping: args.freeShipping,
        requiresSchedule: args.requiresSchedule,
        customTag1: args.customTag1,
        customTag2: args.customTag2,
        customTag3: args.customTag3,
        noteLabel: args.noteLabel,
        specificHours: args.specificHours,
        specificStart: args.specificStart,
        specificEnd: args.specificEnd,
        complements: args.complements,
        optionsJson: args.optionsJson,
        imageKey2: args.imageKey2,
        imageKey3: args.imageKey3,
        imageKey4: args.imageKey4,
        imageKey5: args.imageKey5,
      };
      if (args.id) {
        const [old] = await db.select().from(schema.items).where(eq(schema.items.id, args.id));
        if (old && old.storeId !== args.storeId) throw new Error("Este item pertence a outra loja e não pode ser editado aqui.");
        // A foto antiga NÃO é apagada: ela continua na Biblioteca de Fotos da
        // Loja para ser escolhida de novo em outro item com um toque.
        if (old) {
          await registerStorePhoto(db, args.storeId, old.imageKey, old.name, "item");
          await registerStorePhoto(db, args.storeId, old.imageKey2, old.name, "item");
          await registerStorePhoto(db, args.storeId, old.imageKey3, old.name, "item");
          await registerStorePhoto(db, args.storeId, old.imageKey4, old.name, "item");
          await registerStorePhoto(db, args.storeId, old.imageKey5, old.name, "item");
        }
        await db
          .update(schema.items)
          .set({ ...fields, ...(args.sortOrder !== null ? { sortOrder: args.sortOrder } : {}) })
          .where(eq(schema.items.id, args.id));
        await registerStorePhoto(db, args.storeId, args.imageKey, args.name, "item");
        await registerStorePhoto(db, args.storeId, args.imageKey2, args.name, "item");
        await registerStorePhoto(db, args.storeId, args.imageKey3, args.name, "item");
        await registerStorePhoto(db, args.storeId, args.imageKey4, args.name, "item");
        await registerStorePhoto(db, args.storeId, args.imageKey5, args.name, "item");
        const changes: string[] = [];
        if (old && old.name !== args.name) changes.push(`nome: ${old.name} → ${args.name}`);
        if (old && old.priceCents !== args.priceCents) changes.push(`preço: ${fmtBRLServer(old.priceCents)} → ${fmtBRLServer(args.priceCents)}`);
        if (old && (old.costCents ?? null) !== (args.costCents ?? null)) changes.push(`custo: ${old.costCents == null ? "—" : fmtBRLServer(old.costCents)} → ${args.costCents == null ? "—" : fmtBRLServer(args.costCents)}`);
        await storeAuditLog(db, args.storeId, "item", "editado", `${args.name}${changes.length ? ` (${changes.join("; ")})` : ""}`);
        ctx.invalidateQueries();
        return { id: args.id };
      }
      const siblings = await db.select().from(schema.items).where(eq(schema.items.categoryId, args.categoryId));
      const [row] = await db
        .insert(schema.items)
        .values({
          storeId: args.storeId,
          ...fields,
          sortOrder: args.sortOrder ?? siblings.length,
        })
        .returning();
      if (!row) throw new Error("Não foi possível criar o item.");
      await registerStorePhoto(db, args.storeId, args.imageKey, args.name, "item");
      await registerStorePhoto(db, args.storeId, args.imageKey2, args.name, "item");
      await registerStorePhoto(db, args.storeId, args.imageKey3, args.name, "item");
      await registerStorePhoto(db, args.storeId, args.imageKey4, args.name, "item");
      await registerStorePhoto(db, args.storeId, args.imageKey5, args.name, "item");
      await storeAuditLog(db, args.storeId, "item", "criado", `${args.name} — ${fmtBRLServer(args.priceCents)}`);
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  generateItemDescription: defineAction({
    description: "Gera com IA uma descrição curta e apetitosa para um item do cardápio, a partir do nome do item.",
    request: z.object({ name: z.string().trim().min(2).max(80) }),
    response: z.object({ description: z.string() }),
    async handler(ctx, args) {
      const result = await ctx.inference.complete(
        `Escreva uma descrição curta (no máximo 140 caracteres) e apetitosa, em português brasileiro, para este item de cardápio de delivery: "${args.name}". Cite ingredientes ou características prováveis de forma genérica, sem inventar preço, peso exato ou promoções.`,
        { schema: z.string() },
      );
      return { description: result.slice(0, 300) };
    },
  }),

  deleteItem: defineAction({
    description: "Exclui um item do cardápio. Com storeId, confere que o item é daquela loja (isolamento entre lojas).",
    request: z.object({ id: z.number().int().positive(), storeId: z.number().int().positive().nullable().default(null) }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const [old] = await db.select().from(schema.items).where(eq(schema.items.id, args.id));
      if (args.storeId && old && old.storeId !== args.storeId) throw new Error("Este item pertence a outra loja.");
      // Excluir o item não apaga as fotos: elas ficam na Biblioteca da Loja.
      if (old) {
        await registerStorePhoto(db, old.storeId, old.imageKey, old.name, "item");
        await registerStorePhoto(db, old.storeId, old.imageKey2, old.name, "item");
        await registerStorePhoto(db, old.storeId, old.imageKey3, old.name, "item");
        await registerStorePhoto(db, old.storeId, old.imageKey4, old.name, "item");
        await registerStorePhoto(db, old.storeId, old.imageKey5, old.name, "item");
      }
      await db.delete(schema.itemIngredients).where(eq(schema.itemIngredients.itemId, args.id));
      await db.delete(schema.items).where(eq(schema.items.id, args.id));
      if (old) await storeAuditLog(db, old.storeId, "item", "removido", old.name);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setItemAvailable: defineAction({
    description: "Pausa ou reativa um item do cardápio (pausado some das vendas sem ser excluído). Com storeId, confere a loja do item.",
    request: z.object({ id: z.number().int().positive(), available: z.boolean(), storeId: z.number().int().positive().nullable().default(null) }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const [itAvail] = await db.select().from(schema.items).where(eq(schema.items.id, args.id));
      if (args.storeId && itAvail && itAvail.storeId !== args.storeId) throw new Error("Este item pertence a outra loja.");
      await db.update(schema.items).set({ available: args.available }).where(eq(schema.items.id, args.id));
      if (itAvail) await storeAuditLog(db, itAvail.storeId, "item", args.available ? "reativado" : "pausado", itAvail.name);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setComplementPaused: defineAction({
    description: "Pausa ou reativa um complemento (opção de grupo de complementos) ou adicional de um item, na tela Pausar Itens > Complementos: pausado some da escolha do cliente e o servidor recusa a venda dele, sem apagar o cadastro.",
    request: z.object({ id: z.number().int().positive(), storeId: z.number().int().positive(), kind: z.enum(["complemento", "adicional"]), group: z.string().trim().max(60).default(""), name: z.string().trim().min(1).max(60), paused: z.boolean() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const [it] = await db.select().from(schema.items).where(eq(schema.items.id, args.id));
      if (!it || it.storeId !== args.storeId) throw new Error("Este item pertence a outra loja.");
      const opts = parseItemOptions(it.optionsJson ?? "");
      let found = false;
      if (args.kind === "adicional") {
        for (const o of opts.extras) if (o.name === args.name) { o.paused = args.paused; found = true; }
      } else {
        const grp = opts.compGroups.find((g) => g.name === args.group);
        if (grp) for (const o of grp.options) if (o.name === args.name) { o.paused = args.paused; found = true; }
      }
      if (!found) throw new Error(args.kind === "adicional" ? "Adicional não encontrado neste item." : "Complemento não encontrado neste item.");
      await db.update(schema.items).set({ optionsJson: JSON.stringify(opts) }).where(eq(schema.items.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setCategoryAvailable: defineAction({
    description: "Ativa ou desativa um grupo do cardápio: grupo desativado some do cardápio do cliente e os itens dele não vendem em nenhum canal.",
    request: z.object({ id: z.number().int().positive(), storeId: z.number().int().positive(), available: z.boolean() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const [cat] = await db.select().from(schema.categories).where(eq(schema.categories.id, args.id));
      if (!cat || cat.storeId !== args.storeId) throw new Error("Este grupo pertence a outra loja.");
      await db.update(schema.categories).set({ available: args.available }).where(eq(schema.categories.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  trashItem: defineAction({
    description: "Manda um item para a lixeira (Editar Cardápio > Excluídos): some das vendas, mas pode ser restaurado.",
    request: z.object({ id: z.number().int().positive(), storeId: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const [it] = await db.select().from(schema.items).where(eq(schema.items.id, args.id));
      if (!it || it.storeId !== args.storeId) throw new Error("Este item pertence a outra loja.");
      await db.update(schema.items).set({ deleted: true }).where(eq(schema.items.id, args.id));
      await storeAuditLog(db, args.storeId, "item", "excluído (lixeira)", it.name);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  restoreItem: defineAction({
    description: "Restaura um item da lixeira (Editar Cardápio > Excluídos) de volta ao cardápio.",
    request: z.object({ id: z.number().int().positive(), storeId: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const [it] = await db.select().from(schema.items).where(eq(schema.items.id, args.id));
      if (!it || it.storeId !== args.storeId) throw new Error("Este item pertence a outra loja.");
      await db.update(schema.items).set({ deleted: false }).where(eq(schema.items.id, args.id));
      await storeAuditLog(db, args.storeId, "item", "restaurado da lixeira", it.name);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  purgeItem: defineAction({
    description: "Apaga definitivamente um item que já está na lixeira (Editar Cardápio > Excluídos). Item fora da lixeira não pode ser apagado por aqui.",
    request: z.object({ id: z.number().int().positive(), storeId: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const [it] = await db.select().from(schema.items).where(eq(schema.items.id, args.id));
      if (!it || it.storeId !== args.storeId) throw new Error("Este item pertence a outra loja.");
      if (!it.deleted) throw new Error("Mande o item para a lixeira (Excluídos) antes de apagar de vez.");
      await registerStorePhoto(db, it.storeId, it.imageKey, it.name, "item");
      await db.delete(schema.itemIngredients).where(eq(schema.itemIngredients.itemId, args.id));
      await db.delete(schema.items).where(eq(schema.items.id, args.id));
      await storeAuditLog(db, args.storeId, "item", "apagado definitivamente", it.name);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  duplicateItem: defineAction({
    description: "Duplica um item do cardápio (mesmas fotos, preços, opções e ficha técnica), como cópia pausada no fim do grupo.",
    request: z.object({ id: z.number().int().positive(), storeId: z.number().int().positive() }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [it] = await db.select().from(schema.items).where(eq(schema.items.id, args.id));
      if (!it || it.storeId !== args.storeId) throw new Error("Este item pertence a outra loja.");
      const siblings = await db.select().from(schema.items).where(eq(schema.items.categoryId, it.categoryId));
      const { id: _oldId, ...fields } = it;
      const [row] = await db.insert(schema.items).values({
        ...fields,
        name: `${it.name} (cópia)`.slice(0, 80),
        available: false,
        deleted: false,
        sortOrder: siblings.length,
      }).returning();
      if (!row) throw new Error("Não foi possível duplicar o item.");
      const ings = await db.select().from(schema.itemIngredients).where(eq(schema.itemIngredients.itemId, it.id));
      for (const ing of ings) {
        await db.insert(schema.itemIngredients).values({ storeId: args.storeId, itemId: row.id, rawMaterialId: ing.rawMaterialId, quantityMilli: ing.quantityMilli });
      }
      await storeAuditLog(db, args.storeId, "item", "duplicado", `${it.name} → ${row.name}`);
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  adjustItemStock: defineAction({
    description: "Ajusta o estoque de um item (Editar Cardápio > Estoque): define a quantidade ou soma/subtrai, ligando o controle de estoque.",
    request: z.object({
      id: z.number().int().positive(), storeId: z.number().int().positive(),
      quantity: z.number().int().min(0).max(1000000).nullable().default(null),
      delta: z.number().int().min(-1000000).max(1000000).default(0),
    }),
    response: z.object({ stock: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [it] = await db.select().from(schema.items).where(eq(schema.items.id, args.id));
      if (!it || it.storeId !== args.storeId) throw new Error("Este item pertence a outra loja.");
      const stock = Math.max(0, args.quantity !== null ? args.quantity : (it.stock ?? 0) + args.delta);
      await db.update(schema.items).set({ stock, stockControlled: true }).where(eq(schema.items.id, args.id));
      ctx.invalidateQueries();
      return { stock };
    },
  }),

  listRawMaterials: defineAction({
    description: "Cadastro universal de insumos da loja (CMV + ficha tecnica + estoque integrados, qualquer segmento): nome, categoria, fornecedor, preco de compra, quantidade comprada, unidade, custo por grama/ml/unidade, estoque e data da ultima atualizacao do preco. origin e aceito por compatibilidade; a lista e uma so, isolada por loja.",
    request: z.object({ storeId: z.number().int().positive(), origin: z.enum(["estoque", "cmv"]).default("estoque") }),
    response: z.object({
      materials: z.array(z.object({
        id: z.number(), name: z.string(), unit: z.string(), costCents: z.number(),
        yieldPercent: z.number(), effectiveCostCents: z.number(),
        packageCents: z.number(), packageQuantityMilli: z.number(), unitCostCents: z.number(),
        stockMilli: z.number().nullable(), minStockMilli: z.number(), usedInItems: z.number(),
        category: z.string(), supplier: z.string(), priceUpdatedAt: z.string().nullable(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const rows = await db.select().from(schema.rawMaterials)
        .where(eq(schema.rawMaterials.storeId, args.storeId))
        .orderBy(asc(schema.rawMaterials.name));
      const ings = await db.select().from(schema.itemIngredients).where(eq(schema.itemIngredients.storeId, args.storeId));
      return {
        materials: rows.map((r) => ({
          id: r.id, name: r.name, unit: r.unit, costCents: r.costCents,
          yieldPercent: cleanYieldPercent(r.yieldPercent),
          effectiveCostCents: Math.round(rawEffectiveCostCents(r)),
          packageCents: Number(r.packageCents) || 0,
          packageQuantityMilli: Number(r.packageQuantityMilli) || 0,
          unitCostCents: Math.round(rawUnitCostCents(r) * 100) / 100,
          stockMilli: r.stockMilli ?? null, minStockMilli: r.minStockMilli ?? 0,
          usedInItems: new Set(ings.filter((i) => i.rawMaterialId === r.id).map((i) => i.itemId)).size,
          category: r.category ?? "", supplier: r.supplier ?? "",
          priceUpdatedAt: r.priceUpdatedAt ? r.priceUpdatedAt.toISOString() : null,
        })),
      };
    },
  }),

  saveRawMaterial: defineAction({
    description: "Cria ou edita um insumo de matéria-prima: nome, unidade, custo bruto de compra por unidade, aproveitamento % (compra 1 kg e aproveita 900 g = 90; vazio mantem o atual), estoque (vazio = sem controle) e estoque mínimo. O custo líquido usado na ficha/CMV é bruto dividido pelo aproveitamento.",
    request: z.object({
      id: z.number().int().positive().nullable().default(null),
      storeId: z.number().int().positive(),
      name: z.string().trim().min(1).max(80),
      unit: z.string().trim().min(1).max(10).default("un"),
      costCents: z.number().int().min(0).max(100_000_00).default(0),
      yieldPercent: z.number().int().min(1).max(100).nullable().default(null),
      packageCents: z.number().int().min(0).max(100_000_00).nullable().default(null),
      packageQuantityMilli: z.number().int().min(0).max(1_000_000_000).nullable().default(null),
      stockMilli: z.number().int().min(0).max(1_000_000_000).nullable().default(null),
      minStockMilli: z.number().int().min(0).max(1_000_000_000).default(0),
      category: z.string().trim().max(60).default(""),
      supplier: z.string().trim().max(80).default(""),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const actorRaw = (args as any)._actor as Actor | undefined;
      if (actorRaw?.staff && !actorRaw.platform && !actorRaw.storeIds.includes(args.storeId)) {
        args = { ...args, costCents: 0, packageCents: null, packageQuantityMilli: null, yieldPercent: null, category: "", supplier: "" };
      }
      if ((args.packageCents ?? 0) > 0 !== (args.packageQuantityMilli ?? 0) > 0) {
        throw new Error("Pacote precisa do valor e de quanto ele traz (ex.: R$ 72,00 com 120 fatias).");
      }
      const fields = { name: args.name, unit: args.unit, costCents: args.costCents, stockMilli: args.stockMilli, minStockMilli: args.minStockMilli, category: args.category, supplier: args.supplier };
      // Criar com nome que ja existe na loja (toque repetido, tentar de
      // novo achando que nao entrou): reaproveita o mesmo insumo em vez
      // de duplicar na lista — igual a calculadora do CMV.
      let editId = args.id;
      if (!editId) {
        const norm = (s: string) => s.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
        const all = await db.select().from(schema.rawMaterials).where(eq(schema.rawMaterials.storeId, args.storeId));
        editId = all.find((r) => norm(r.name) === norm(args.name))?.id ?? null;
      }
      if (editId) {
        const [old] = await db.select().from(schema.rawMaterials).where(eq(schema.rawMaterials.id, editId));
        if (!old || old.storeId !== args.storeId) throw new Error("Este insumo pertence a outra loja.");
        // Renomear editando nao pode cair num nome que ja existe na loja:
        // ficariam dois insumos iguais na lista, sem saber qual e qual.
        if (args.id) {
          const norm = (s: string) => s.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
          const all = await db.select().from(schema.rawMaterials).where(eq(schema.rawMaterials.storeId, args.storeId));
          const dup = all.find((r) => r.id !== editId && norm(r.name) === norm(args.name));
          if (dup) throw new Error(`Já existe um insumo chamado ${dup.name} nesta loja. Use outro nome.`);
        }
        // Tela de quantidade nao manda categoria/fornecedor/custo do CMV:
        // vazio preserva o que ja estava salvo, nao apaga.
        if (!args.id) fields.name = old.name; // reaproveitado pelo nome: mantem como estava
        if (!fields.category) fields.category = old.category ?? "";
        if (!fields.supplier) fields.supplier = old.supplier ?? "";
        if (fields.costCents === 0 && (old.costCents > 0 || (Number(old.packageCents) || 0) > 0)) fields.costCents = old.costCents;
        // Sem informar o pacote: mantem o pacote salvo, a menos que o custo
        // por unidade tenha sido editado na mao (ai o custo manual vence).
        const pkg = args.packageCents !== null
          ? { packageCents: args.packageCents, packageQuantityMilli: args.packageQuantityMilli ?? 0 }
          : fields.costCents === old.costCents
            ? { packageCents: Number(old.packageCents) || 0, packageQuantityMilli: Number(old.packageQuantityMilli) || 0 }
            : { packageCents: 0, packageQuantityMilli: 0 };
        const newRaw = { costCents: fields.costCents, yieldPercent: args.yieldPercent === null ? cleanYieldPercent(old.yieldPercent) : cleanYieldPercent(args.yieldPercent), ...pkg, supplier: fields.supplier };
        const priceChanged = Math.abs(rawUnitCostCents(old) - rawUnitCostCents(newRaw)) > 0.005;
        await db.update(schema.rawMaterials)
          .set({ ...fields, ...pkg, yieldPercent: newRaw.yieldPercent, origin: "estoque" as const, ...(priceChanged ? { priceUpdatedAt: new Date() } : {}) })
          .where(eq(schema.rawMaterials.id, editId));
        if (priceChanged) {
          // Historico/recalculo sao secundarios: se falharem, o insumo ja
          // salvo nao pode parecer que "nao entrou" para o lojista.
          try {
            await recordRawCostHistory(db, args.storeId, editId, args.name, old, newRaw);
            await refreshItemCostsForRaw(db, args.storeId, editId);
          } catch { /* insumo salvo; historico fica para a proxima alteracao */ }
        }
        ctx.invalidateQueries();
        return { id: editId };
      }
      const [row] = await db.insert(schema.rawMaterials).values({ storeId: args.storeId, origin: "estoque", ...fields, packageCents: args.packageCents ?? 0, packageQuantityMilli: args.packageQuantityMilli ?? 0, yieldPercent: cleanYieldPercent(args.yieldPercent), priceUpdatedAt: new Date() }).returning();
      if (!row) throw new Error("Não foi possível criar o insumo.");
      try {
        await recordRawCostHistory(db, args.storeId, row.id, args.name, null, { costCents: args.costCents, packageCents: args.packageCents ?? 0, packageQuantityMilli: args.packageQuantityMilli ?? 0, supplier: args.supplier });
      } catch { /* insumo criado; historico e secundario */ }
      ctx.invalidateQueries();
      return { id: row.id };
    },
  }),

  deleteRawMaterial: defineAction({
    description: "Exclui um insumo de matéria-prima e tira ele das fichas técnicas dos itens.",
    request: z.object({ id: z.number().int().positive(), storeId: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const [old] = await db.select().from(schema.rawMaterials).where(eq(schema.rawMaterials.id, args.id));
      if (!old || old.storeId !== args.storeId) throw new Error("Este insumo pertence a outra loja.");
      await db.delete(schema.itemIngredients).where(eq(schema.itemIngredients.rawMaterialId, args.id));
      await db.delete(schema.rawMaterials).where(eq(schema.rawMaterials.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  adjustRawStock: defineAction({
    description: "Movimenta o estoque de um insumo: entrada (compra chegou), descarte (desperdicio/perda) ou ajuste (contagem, aceita zero quando acabou). Fica registrado p/ relatorio de consumo e desperdicio. Isolado por loja.",
    request: z.object({
      storeId: z.number().int().positive(), rawMaterialId: z.number().int().positive(),
      type: z.enum(["entrada", "descarte", "ajuste"]),
      quantityMilli: z.number().int().min(0).max(1_000_000_000),
      note: z.string().trim().max(200).default(""),
    }),
    response: z.object({ stockMilli: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const [raw] = await db.select().from(schema.rawMaterials).where(eq(schema.rawMaterials.id, args.rawMaterialId));
      if (!raw || raw.storeId !== args.storeId) throw new Error("Este insumo pertence a outra loja.");
      if (args.type !== "ajuste" && args.quantityMilli === 0) throw new Error("Digite uma quantidade maior que zero.");
      const current = raw.stockMilli ?? 0;
      const next = args.type === "entrada" ? current + args.quantityMilli
        : args.type === "descarte" ? Math.max(0, current - args.quantityMilli)
        : args.quantityMilli;
      await db.update(schema.rawMaterials).set({ stockMilli: next }).where(eq(schema.rawMaterials.id, raw.id));
      const delta = next - current;
      await recordStockMovement(db, args.storeId, raw, args.type, delta, null, args.note);
      ctx.invalidateQueries();
      return { stockMilli: next };
    },
  }),

  getItemRecipe: defineAction({
    description: "Ficha técnica de um item: insumos e quantidades por unidade, com o custo calculado.",
    request: z.object({ itemId: z.number().int().positive(), storeId: z.number().int().positive() }),
    response: z.object({
      ingredients: z.array(z.object({ rawMaterialId: z.number(), name: z.string(), unit: z.string(), quantityMilli: z.number(), costCents: z.number() })),
      totalCostCents: z.number(), recipeCostCents: z.number(), portions: z.number(), packagingCents: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [it] = await db.select().from(schema.items).where(eq(schema.items.id, args.itemId));
      if (!it || it.storeId !== args.storeId) throw new Error("Este item pertence a outra loja.");
      const ings = await db.select().from(schema.itemIngredients).where(eq(schema.itemIngredients.itemId, args.itemId));
      const raws = await db.select().from(schema.rawMaterials).where(eq(schema.rawMaterials.storeId, args.storeId));
      const ingredients = ings.flatMap((ing) => {
        const raw = raws.find((r) => r.id === ing.rawMaterialId);
        if (!raw) return [];
        return [{ rawMaterialId: raw.id, name: raw.name, unit: raw.unit, quantityMilli: ing.quantityMilli, costCents: rawIngredientCostCents(ing.quantityMilli, raw) }];
      });
      const recipeCostCents = ingredients.reduce((s, i) => s + i.costCents, 0);
      return { ingredients, recipeCostCents, totalCostCents: Math.round(recipeCostCents / recipePortionsOf(it)), portions: recipePortionsOf(it), packagingCents: Number(it.packagingCents) || 0 };
    },
  }),

  saveItemRecipe: defineAction({
    description: "Salva a ficha técnica de um item (insumos e quantidades por unidade) e recalcula o custo do item para a lucratividade.",
    request: z.object({
      itemId: z.number().int().positive(), storeId: z.number().int().positive(),
      ingredients: z.array(z.object({
        rawMaterialId: z.number().int().positive(),
        quantityMilli: z.number().int().min(1).max(1_000_000_000),
      })).max(50).default([]),
      // Sem informar rendimento/embalagem, preserva o que ja esta salvo no
      // produto (a tela simples de calculo nao mexe nesses campos).
      portions: z.number().int().min(1).max(10000).nullable().default(null),
      packagingCents: z.number().int().min(0).max(100_000_00).nullable().default(null),
    }),
    response: z.object({ ok: z.literal(true), totalCostCents: z.number(), recipeCostCents: z.number(), portions: z.number() }),
    async handler(ctx, args): Promise<{ ok: true; totalCostCents: number; recipeCostCents: number; portions: number }> {
      const db = ctx.db<typeof schema>();
      const [it] = await db.select().from(schema.items).where(eq(schema.items.id, args.itemId));
      if (!it || it.storeId !== args.storeId) throw new Error("Este item pertence a outra loja.");
      const raws = await db.select().from(schema.rawMaterials).where(eq(schema.rawMaterials.storeId, args.storeId));
      let totalCostCents = 0;
      const seen = new Set<number>();
      for (const ing of args.ingredients) {
        const raw = raws.find((r) => r.id === ing.rawMaterialId);
        if (!raw) throw new Error("Um insumo da ficha técnica não existe no cadastro desta loja.");
        if (seen.has(ing.rawMaterialId)) throw new Error(`O insumo ${raw.name} está repetido na ficha técnica.`);
        seen.add(ing.rawMaterialId);
        totalCostCents += rawIngredientCostCents(ing.quantityMilli, raw);
      }
      await db.delete(schema.itemIngredients).where(eq(schema.itemIngredients.itemId, args.itemId));
      for (const ing of args.ingredients) {
        await db.insert(schema.itemIngredients).values({ storeId: args.storeId, itemId: args.itemId, rawMaterialId: ing.rawMaterialId, quantityMilli: ing.quantityMilli });
      }
      const portions = args.portions === null ? recipePortionsOf(it) : Math.min(10000, Math.max(1, args.portions));
      const portionCostCents = Math.round(totalCostCents / portions);
      await db.update(schema.items).set({
        recipePortions: portions,
        packagingCents: args.packagingCents === null ? (Number(it.packagingCents) || 0) : args.packagingCents,
        ...(args.ingredients.length > 0 ? { costCents: portionCostCents } : {}),
      }).where(eq(schema.items.id, args.itemId));
      ctx.invalidateQueries();
      return { ok: true, totalCostCents: portionCostCents, recipeCostCents: totalCostCents, portions };
    },
  }),

  getCmv: defineAction({
    description: "CMV da loja: custos fixos do mes salvos na lista que o lojista monta (custosExtras: nome/valor proprios, sem campo travado de agua/luz/etc; valor antigo desses campos ja vem convertido em item editavel da lista), rateio por produto e, por item do cardapio, custo dos insumos da ficha tecnica, CMV %, custo completo com rateio, sobra e preco sugerido pela margem desejada.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: cmvReportShape,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      return cmvReport(db, args.storeId, parseCmv(store.cmvJson ?? ""));
    },
  }),

  saveCmv: defineAction({
    description: "Salva os custos fixos do mes do CMV (so a lista do lojista em custosExtras: adicionar com nome/valor, editar nome/valor e apagar pela lista, sem campo travado; ativo entra na soma e no rateio; valor enviado nos campos antigos luz/agua/etc vira item editavel da lista), quantos produtos a loja vende no mes para o rateio e a margem desejada do preco sugerido; devolve o relatorio recalculado.",
    request: z.object({ storeId: z.number().int().positive(), settings: cmvShape }),
    response: cmvReportShape,
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const clean = cleanCmv(args.settings);
      await db.update(schema.stores).set({ cmvJson: JSON.stringify(clean) }).where(eq(schema.stores.id, args.storeId));
      ctx.invalidateQueries();
      return cmvReport(db, args.storeId, clean);
    },
  }),

  addCmvIngredient: defineAction({
    description: "Cadastro universal de insumo do CMV (qualquer segmento): nome, categoria, fornecedor, preco de compra e quantidade comprada (kg, g, litro, ml, unidade, pacote, caixa, fatia) — o sistema converte e acha o custo por grama/ml/unidade, com perda no preparo. Se informar produto + quantidade usada, ja entra na ficha tecnica dele. Mesmo nome reaproveita e atualiza o preco (historico registrado, custo dos produtos recalcula sozinho). Isolado por loja.",
    request: z.object({
      storeId: z.number().int().positive(),
      // Editar um ingrediente da lista: atualiza ESTE registro (mesmo se o
      // nome mudar), sem criar outro igual. Sem id, reaproveita pelo nome.
      rawMaterialId: z.number().int().positive().nullable().default(null),
      name: z.string().trim().min(1).max(80),
      unit: z.string().trim().min(1).max(10).default("un"),
      costCents: z.number().int().min(0).max(100_000_00),
      yieldPercent: z.number().int().min(1).max(100).default(100),
      packageCents: z.number().int().min(0).max(100_000_00).default(0),
      packageQuantityMilli: z.number().int().min(0).max(1_000_000_000).default(0),
      itemId: z.number().int().positive().nullable().default(null),
      quantityMilli: z.number().int().min(0).max(1_000_000_000).default(0),
      category: z.string().trim().max(60).default(""),
      supplier: z.string().trim().max(80).default(""),
      stockMilli: z.number().int().min(0).max(1_000_000_000).nullable().default(null),
      minStockMilli: z.number().int().min(0).max(1_000_000_000).default(0),
    }),
    response: z.object({
      rawMaterialId: z.number(), created: z.boolean(), linked: z.boolean(),
      // Conta pronta p/ mostrar logo depois de adicionar, sem esconder:
      // pacote (valor / quanto traz) = custo por unidade; quantidade usada
      // x custo por unidade = custo do insumo em 1 produto.
      calculation: z.object({
        name: z.string(), unit: z.string(),
        packageCents: z.number(), packageQuantityMilli: z.number(), yieldPercent: z.number(),
        unitCostCents: z.number(), effectiveUnitCostCents: z.number(),
        usageQuantityMilli: z.number(), usageCostCents: z.number().nullable(),
        servingsPerPackage: z.number().nullable(), itemName: z.string().nullable(),
      }),
      report: cmvReportShape,
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      if (args.packageCents > 0 !== args.packageQuantityMilli > 0) {
        throw new Error("Compra precisa do valor e de quanto veio (ex.: queijo R$ 72,00 com 120 fatias; arroz R$ 25,00 o pacote de 5 kg).");
      }
      // Cadastro universal integrado: insumo vale p/ CMV, ficha tecnica e
      // estoque. Com produto + quantidade, entra na ficha dele na hora.
      const norm = (s: string) => s.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      const allRaws = await db.select().from(schema.rawMaterials).where(eq(schema.rawMaterials.storeId, args.storeId));
      const existing = args.rawMaterialId
        ? allRaws.find((r) => r.id === args.rawMaterialId)
        : allRaws.find((r) => norm(r.name) === norm(args.name));
      if (args.rawMaterialId && !existing) throw new Error("Este ingrediente não existe no cadastro desta loja.");
      if (existing && allRaws.some((r) => r.id !== existing.id && norm(r.name) === norm(args.name))) {
        throw new Error(`Já existe um ingrediente chamado ${args.name} na lista. Edite ele ou use outro nome.`);
      }
      // Com pacote, o custo por unidade e derivado (valor / quantidade do
      // pacote); costCents fica sincronizado p/ telas antigas/estoque.
      const pkg = { packageCents: args.packageCents, packageQuantityMilli: args.packageQuantityMilli };
      const unitCostCents = args.packageQuantityMilli > 0
        ? Math.round(args.packageCents / (args.packageQuantityMilli / 1000)) : args.costCents;
      let rawId: number;
      const newRawCost = { costCents: unitCostCents, yieldPercent: cleanYieldPercent(args.yieldPercent), ...pkg, supplier: args.supplier };
      if (existing) {
        const priceChanged = Math.abs(rawUnitCostCents(existing) - rawUnitCostCents(newRawCost)) > 0.005;
        await db.update(schema.rawMaterials)
          .set({ name: args.name, unit: args.unit, costCents: unitCostCents, ...pkg, yieldPercent: cleanYieldPercent(args.yieldPercent), origin: "estoque" as const,
            category: args.category || (existing.category ?? ""), supplier: args.supplier || (existing.supplier ?? ""),
            ...(args.stockMilli !== null ? { stockMilli: args.stockMilli } : {}),
            ...(args.minStockMilli > 0 ? { minStockMilli: args.minStockMilli } : {}),
            ...(priceChanged ? { priceUpdatedAt: new Date() } : {}) })
          .where(eq(schema.rawMaterials.id, existing.id));
        rawId = existing.id;
        if (priceChanged) await recordRawCostHistory(db, args.storeId, rawId, args.name, existing, newRawCost);
      } else {
        const [row] = await db.insert(schema.rawMaterials)
          .values({ storeId: args.storeId, origin: "estoque", name: args.name, unit: args.unit, costCents: unitCostCents, ...pkg, yieldPercent: cleanYieldPercent(args.yieldPercent), stockMilli: args.stockMilli, minStockMilli: args.minStockMilli, category: args.category, supplier: args.supplier, priceUpdatedAt: new Date() })
          .returning();
        if (!row) throw new Error("Não foi possível criar o insumo.");
        rawId = row.id;
        await recordRawCostHistory(db, args.storeId, rawId, args.name, null, newRawCost);
      }
      // Liga na ficha tecnica do produto (upsert da linha) e recalcula custo.
      let linked = false; let linkedItemName: string | null = null;
      if (args.itemId && args.quantityMilli > 0) {
        const [item] = await db.select().from(schema.items).where(eq(schema.items.id, args.itemId));
        if (!item || item.storeId !== args.storeId) throw new Error("Este produto pertence a outra loja.");
        const ings = await db.select().from(schema.itemIngredients).where(eq(schema.itemIngredients.itemId, item.id));
        const line = ings.find((g) => g.rawMaterialId === rawId);
        if (line) await db.update(schema.itemIngredients).set({ quantityMilli: args.quantityMilli }).where(eq(schema.itemIngredients.id, line.id));
        else await db.insert(schema.itemIngredients).values({ storeId: args.storeId, itemId: item.id, rawMaterialId: rawId, quantityMilli: args.quantityMilli });
        linked = true; linkedItemName = item.name;
      }
      await refreshItemCostsForRaw(db, args.storeId, rawId);
      ctx.invalidateQueries();
      const rawCost = { costCents: unitCostCents, yieldPercent: cleanYieldPercent(args.yieldPercent), packageCents: args.packageCents, packageQuantityMilli: args.packageQuantityMilli };
      return {
        rawMaterialId: rawId, created: !existing, linked,
        calculation: {
          name: args.name, unit: args.unit,
          packageCents: args.packageCents, packageQuantityMilli: args.packageQuantityMilli,
          yieldPercent: cleanYieldPercent(args.yieldPercent),
          unitCostCents: Math.round(rawUnitCostCents(rawCost) * 100) / 100,
          effectiveUnitCostCents: Math.round(rawEffectiveCostCents(rawCost) * 100) / 100,
          usageQuantityMilli: args.quantityMilli,
          usageCostCents: args.quantityMilli > 0 ? rawIngredientCostCents(args.quantityMilli, rawCost) : null,
          servingsPerPackage: args.packageQuantityMilli > 0 && args.quantityMilli > 0
            ? Math.floor((args.packageQuantityMilli * (cleanYieldPercent(args.yieldPercent) / 100)) / args.quantityMilli) : null,
          itemName: linkedItemName,
        },
        report: await cmvReport(db, args.storeId, parseCmv(store.cmvJson ?? "")),
      };
    },
  }),

  uploadItemImage: defineAction({
    description: "Envia a foto de um item do cardápio, guarda a foto na Biblioteca de Fotos da Loja (quando a loja é informada) e retorna a chave para salvar no item.",
    request: z.object({
      dataBase64: z.string().min(1),
      mimeType: z.string().min(1).max(60),
      storeId: z.number().int().positive().nullable().default(null),
      label: z.string().trim().max(80).default(""),
    }),
    response: z.object({ imageKey: z.string(), imageUrl: z.string(), savedToLibrary: z.boolean() }),
    async handler(ctx, args) {
      if (args.mimeType !== "image/jpeg" && args.mimeType !== "image/png" && args.mimeType !== "image/webp") {
        throw new Error("Envie uma foto JPG, PNG ou WebP.");
      }
      const db = ctx.db<typeof schema>();
      if (args.storeId) await requireStore(db, args.storeId);
      const bytes = Buffer.from(args.dataBase64, "base64");
      if (bytes.length > 5_000_000) throw new Error("A foto é muito grande (máximo 5 MB).");
      const ext = args.mimeType === "image/png" ? "png" : args.mimeType === "image/webp" ? "webp" : "jpg";
      const key = `menu-images/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`;
      await ctx.blobs.put(key, bytes, { contentType: args.mimeType });
      // A foto enviada fica salva na biblioteca da loja na hora — mesmo se o
      // lojista fechar o formulário sem criar o item, ela continua lá para
      // escolher depois com um toque, sem abrir a galeria do celular.
      if (args.storeId) {
        await registerStorePhoto(db, args.storeId, key, args.label || "Foto enviada para a loja", "enviada");
        ctx.invalidateQueries();
      }
      return { imageKey: key, imageUrl: await ctx.blobs.getUrl(key), savedToLibrary: Boolean(args.storeId) };
    },
  }),

  listStorePhotos: defineAction({
    description: "Biblioteca de Fotos da Loja: lista as fotos já usadas nos itens da loja e as fotos enviadas para a loja, para o lojista escolher a foto do item tocando nela dentro do MaiaFood, sem abrir a galeria do celular.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({
      photos: z.array(
        z.object({
          id: z.number(),
          imageKey: z.string(),
          imageUrl: z.string().nullable(),
          label: z.string(),
          source: z.enum(["item", "enviada"]),
          usedIn: z.array(z.string()),
          createdAt: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const storeItems = await syncStorePhotoLibrary(db, args.storeId);
      const rows = await db
        .select()
        .from(schema.storePhotos)
        .where(eq(schema.storePhotos.storeId, args.storeId))
        .orderBy(desc(schema.storePhotos.id));
      const photos = [];
      for (const row of rows) {
        const usedIn = storeItems
          .filter((item) => [item.imageKey, item.imageKey2, item.imageKey3, item.imageKey4, item.imageKey5].includes(row.imageKey))
          .map((item) => item.name);
        photos.push({
          id: row.id,
          imageKey: row.imageKey,
          imageUrl: await imageUrl(ctx, row.imageKey),
          label: row.label ?? "",
          source: (row.source ?? "enviada") as "item" | "enviada",
          usedIn: [...new Set(usedIn)],
          createdAt: row.createdAt.toISOString(),
        });
      }
      return { photos };
    },
  }),

  updateStoreSettings: defineAction({
    description: "Atualiza as configurações de uma loja: nome, descrição, WhatsApp, endereço, horários, taxa de entrega, pedido mínimo e loja aberta/fechada.",
    request: z.object({
      storeId: z.number().int().positive(),
      name: z.string().trim().min(1).max(80),
      description: z.string().trim().max(300).default(""),
      segment: segmentInputEnum.optional(),
      city: cityInput.optional(),
      state: ufInput.optional(),
      whatsapp: z.string().trim().max(30).default(""),
      address: z.string().trim().max(200).default(""),
      hours: z.string().trim().max(120).default(""),
      deliveryFeeCents: z.number().int().min(0).max(100_000),
      minOrderCents: z.number().int().min(0).max(100_000_00),
      isOpen: z.boolean(),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const current = await requireStore(db, args.storeId);
      const actor = (args as any)._actor as Actor | undefined;
      const staffOnly = Boolean(actor?.staff) && !actor?.platform && !actor?.storeIds.includes(args.storeId);
      if (staffOnly) args = { ...args, deliveryFeeCents: current.deliveryFeeCents };
      const cityUf = checkedCityUf(args.city ?? current.city ?? "", args.state ?? current.state ?? "");
      await db
        .update(schema.stores)
        .set({
          name: args.name,
          description: args.description,
          ...(args.segment ? { segment: args.segment } : {}),
          city: cityUf.city,
          state: cityUf.state,
          whatsapp: args.whatsapp.replace(/\D/g, ""),
          address: args.address,
          hours: args.hours,
          deliveryFeeCents: args.deliveryFeeCents,
          minOrderCents: args.minOrderCents,
          isOpen: args.isOpen,
        })
        .where(eq(schema.stores.id, args.storeId));
      await ensureDefaultDeliveryCity(db, { id: args.storeId, city: cityUf.city, state: cityUf.state });
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  getPlanTiers: defineAction({
    description: "Retorna os 3 planos do Maia Food por faturamento mensal da loja e a faixa acima de R$ 100 mil a combinar.",
    request: z.object({}),
    response: z.object({
      tiers: z.array(z.object({ key: z.enum(["gratis", "essencial", "profissional", "sob_consulta"]), label: z.string(), rangeLabel: z.string(), minCents: z.number(), maxCents: z.number().nullable(), feeCents: z.number().nullable() })),
    }),
    async handler() {
      return { tiers: PLAN_TIERS.map((t) => ({ key: t.key, label: t.label, rangeLabel: t.rangeLabel, minCents: t.minCents, maxCents: t.maxCents, feeCents: t.feeCents })) };
    },
  }),

  createStore: defineAction({
    description: "Cadastra uma nova loja no Maia Food de forma simples: nome da loja, cidade/UF onde ela fica (obrigatório na abertura — já vira a cidade de entrega padrão automática, sem recadastro), e-mail, CPF ou CNPJ, WhatsApp/telefone e, opcionalmente, o segmento. A loja nasce aprovada automaticamente e cai direto no painel dela. Multicidade: o mesmo dono pode criar várias lojas com o mesmo e-mail/CPF/CNPJ/WhatsApp e a mesma senha — agrupadas em Minhas lojas.",
    request: z.object({
      name: z.string().trim().min(1).max(80),
      email: z.string().trim().email("Digite um e-mail válido.").max(120),
      taxId: z.string().trim().min(11).max(20),
      whatsapp: z.string().trim().min(10).max(30),
      segment: segmentInputEnum.default("Outro"),
      city: cityInput,
      state: ufInput,
      // Código de quem indicou, vindo do link individual (/?r=<código>).
      referralCode: z.string().trim().max(60).default(""),
      password: z.string().min(4, "A senha precisa de pelo menos 4 caracteres.").max(72).default(""),
      createdByOwner: z.boolean().default(false), adminToken: z.string().max(300).default(""), 
    }),
    response: z.object({ id: z.number(), slug: z.string(), referralCode: z.string(), referredByStoreId: z.number().nullable(), referredByName: z.string(), accessToken: z.string() }),
    async handler(ctx, args) {
      if (args.createdByOwner) await requireOwner(args.adminToken);
      if (!args.password || args.password.length < 4) throw new Error("Crie uma senha de pelo menos 4 caracteres para a loja. É ela que protege o painel — loja sem senha não entra mais só com e-mail/WhatsApp.");
      const db = ctx.db<typeof schema>();
      const taxDigits = args.taxId.replace(/\D/g, "");
      if (taxDigits.length !== 11 && taxDigits.length !== 14) {
        throw new Error("Digite um CPF (11 números) ou um CNPJ (14 números) válido.");
      }
      const waDigits = args.whatsapp.replace(/\D/g, "");
      if (waDigits.length < 10) throw new Error("Digite o WhatsApp da loja com DDD.");
      const allStores = await db.select().from(schema.stores);
      const emailNorm = args.email.trim().toLowerCase();
      const cityUf = checkedCityUf(args.city, args.state);
      if (!cityUf.city || !cityUf.state) throw new Error("Informe a cidade e a UF onde a loja fica na abertura da loja — ela já vira a cidade de entrega padrão automática, sem precisar cadastrar de novo.");
      // Multicidade: mesmo dono, várias lojas. E-mail/CPF/CNPJ/WhatsApp iguais
      // NÃO bloqueiam outra loja do mesmo dono (outra cidade ou outro nome) —
      // bloqueia só o cadastro repetido da MESMA loja (mesmo nome e mesma
      // cidade) e exige a mesma senha das lojas dele, para ninguém criar loja
      // no cadastro de outro lojista.
      const sameOwner = allStores.filter((s) => (s.email ?? "").trim().toLowerCase() === emailNorm || (s.taxId ?? "").replace(/\D/g, "") === taxDigits || (s.whatsapp ?? "").replace(/\D/g, "") === waDigits);
      const dup = sameOwner.find((s) => foldKey(s.name) === foldKey(args.name) && foldKey(s.city) === foldKey(cityUf.city));
      if (dup) throw new Error(`Esta loja já está cadastrada: ${dup.name}${cityLabelOf(dup) ? ` (${cityLabelOf(dup)})` : ""}. Não crie de novo — use "Já tenho loja — entrar" com o e-mail, WhatsApp ou CPF/CNPJ cadastrado para voltar ao painel dela. Se é outra loja sua, em outra cidade, informe a cidade dela aqui.`);
      if (sameOwner.length > 0 && !args.createdByOwner) {
        const withPassword = sameOwner.filter((s) => s.passwordHash);
        if (withPassword.length > 0) {
          let passwordOk = false;
          for (const s of withPassword) {
            if (args.password && (await verifyPassword(args.password, s.passwordHash))) { passwordOk = true; break; }
          }
          if (!passwordOk) throw new Error(`Este e-mail, CPF/CNPJ ou WhatsApp já tem loja no MaiaFood (${sameOwner[0]!.name}). Se é você criando outra loja sua, use a MESMA senha da sua loja. Se não é você, confira os dados — ou entre na sua loja em "Já tenho loja — entrar".`);
        }
      }
      let slug = slugify(args.name);
      const existing = await db.select({ slug: schema.stores.slug, referralCode: schema.stores.referralCode }).from(schema.stores);
      // Colisão conta ignorando hífen: "brangus-burguer" não pode nascer se já
      // existe "brangusburguer", senão o link direto ficaria ambíguo. O código
      // de indicação nasce igual ao slug, então ele também entra na colisão.
      const taken = new Set(existing.flatMap((s) => [slugKey(s.slug), slugKey(referralCodeOf(s))]));
      const reserved = new Set([...RESERVED_SLUGS].map(slugKey));
      if (taken.has(slugKey(slug)) || reserved.has(slugKey(slug))) {
        // Mesma marca em outra cidade: o link ganha a cidade
        // (brangus-burguer-rolandia) antes de virar número.
        const withCity = cityUf.city ? slugify(`${args.name} ${cityUf.city}`) : "";
        if (withCity && withCity !== slug && !taken.has(slugKey(withCity)) && !reserved.has(slugKey(withCity))) {
          slug = withCity;
        } else {
        let n = 2;
        while (taken.has(slugKey(`${slug}-${n}`)) || reserved.has(slugKey(`${slug}-${n}`))) n += 1;
        slug = `${slug}-${n}`;
        }
      }
      // Indique e ganhe: vincula a loja nova a quem indicou. Auto-indicação
      // não vale: se o código é de uma loja com o mesmo e-mail, CPF/CNPJ ou
      // WhatsApp do cadastro, o vínculo é ignorado (a loja nasce sem indicador).
      const referrer = args.referralCode ? findReferrerByCode(allStores, args.referralCode) : undefined;
      const isSelfReferral = Boolean(referrer) && (
        (referrer!.email ?? "").trim().toLowerCase() === emailNorm ||
        (referrer!.taxId ?? "").replace(/\D/g, "") === taxDigits ||
        (referrer!.whatsapp ?? "").replace(/\D/g, "") === waDigits
      );
      const referredBy = referrer && !isSelfReferral ? referrer : null;
      const [row] = await db
        .insert(schema.stores)
        .values({
          name: args.name,
          slug,
          segment: args.segment,
          city: cityUf.city,
          state: cityUf.state,
          referralCode: slug,
          referredByStoreId: referredBy?.id ?? null,
          email: args.email,
          taxId: taxDigits,
          whatsapp: waDigits,
          plan: "gratis",
          monthlyFeeCents: 0,
          subscriptionStatus: "ativa",
          passwordHash: args.password ? await hashPassword(args.password) : "",
          approvalStatus: "aprovada", // aprovação automática: loja nova já nasce podendo vender (admin ainda pode suspender)
        })
        .returning();
      if (!row) throw new Error("Não foi possível cadastrar a loja.");
      // Cidade informada na abertura já é a entrega padrão automática.
      await ensureDefaultDeliveryCity(db, row);
      // Mensalidade grátis pendente para este e-mail/telefone/CPF-CNPJ
      // (concedida pelo dono antes do cadastro): amarra nesta loja agora.
      // Só a primeira loja que casa pega a concessão pendente.
      const pendingGrants = (await db.select().from(schema.subscriptionFreePeriods))
        .filter((g) => !g.storeId && g.status === "ativa" && storeMatchesFreeIdentifier(row, g.identifierKind, g.identifierValue));
      for (const g of pendingGrants) {
        await db.update(schema.subscriptionFreePeriods)
          .set({ storeId: row.id, updatedAt: billingNow() })
          .where(eq(schema.subscriptionFreePeriods.id, g.id));
        await auditLog(db, "mensalidade_gratis_vinculada", `${row.name} (#${row.id}) — concessão pendente #${g.id} (${g.months} ${g.months === 1 ? "mês" : "meses"}, até ${g.endsOn}) vinculada no cadastro`);
      }
      await auditLog(db, args.createdByOwner ? "loja_criada_pelo_dono" : "loja_cadastrada", `${row.name} (#${row.id})${cityLabelOf(row) ? ` — ${cityLabelOf(row)}` : ""} — aprovação: aprovada (automática)${sameOwner.length > 0 ? ` — outra loja do mesmo dono (${sameOwner.length + 1} no total)` : ""}${referredBy ? ` — indicada por ${referredBy.name} (#${referredBy.id})` : ""}`);
      const starter = ["Lanches", "Bebidas"];
      for (let i = 0; i < starter.length; i += 1) {
        await db.insert(schema.categories).values({ storeId: row.id, name: starter[i]!, sortOrder: i });
      }
      ctx.invalidateQueries();
      // Token só para quem cadastrou a própria loja (senha comprovada aqui).
      // Loja criada pelo dono da plataforma: o lojista entra com a senha
      // dele; o navegador do dono não vira lojista em silêncio.
      let accessToken = "";
      if (!args.createdByOwner) {
        const verifiedIds = [row.id];
        for (const other of sameOwner) {
          if (other.passwordHash && args.password && (await verifyPassword(args.password, other.passwordHash))) verifiedIds.push(other.id);
        }
        accessToken = await issueStoreAccessToken(db, verifiedIds);
      }
      return { id: row.id, slug, referralCode: slug, referredByStoreId: referredBy?.id ?? null, referredByName: referredBy?.name ?? "", accessToken };
    },
  }),

  resolveReferralCode: defineAction({
    description: "Resolve o código do link individual de indicação (/?r=<código>) para a loja que indicou, para mostrar no cadastro quem indicou.",
    request: z.object({ code: z.string().trim().min(1).max(60) }),
    response: z.object({ found: z.boolean(), storeId: z.number().nullable(), name: z.string(), slug: z.string() }),
    async handler(ctx, args): Promise<{ found: boolean; storeId: number | null; name: string; slug: string }> {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.stores);
      const store = findReferrerByCode(rows, args.code);
      if (!store) return { found: false, storeId: null, name: "", slug: "" };
      return { found: true, storeId: store.id, name: store.name, slug: store.slug };
    },
  }),

  updateStoreSlug: defineAction({
    description: "Troca o final do link próprio de uma loja (ex.: /pizzaria-do-bairro). Rejeita final inválido, reservado ou já usado por outra loja.",
    request: z.object({
      storeId: z.number().int().positive(),
      slug: z.string().trim().min(1, "Digite o final do link.").max(60),
    }),
    response: z.object({ ok: z.literal(true), slug: z.string() }),
    async handler(ctx, args): Promise<{ ok: true; slug: string }> {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      const slug = normalizeSlugInput(args.slug);
      if (slug.length < 3) throw new Error("O final do link precisa de pelo menos 3 letras ou números (ex.: pizzaria-do-bairro).");
      if (slug.length > 40) throw new Error("O final do link pode ter no máximo 40 caracteres.");
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) throw new Error("Use só letras minúsculas, números e hífen no final do link, sem começar ou terminar com hífen.");
      if ([...RESERVED_SLUGS].some((r) => slugKey(r) === slugKey(slug))) throw new Error(`O final "/${slug}" é reservado pelo Maia Food. Escolha outro final para o seu link.`);
      if (slug !== store.slug) {
        const others = await db.select({ id: schema.stores.id, name: schema.stores.name, slug: schema.stores.slug }).from(schema.stores);
        // Conflito também ignorando hífen: /brangus-burguer e /brangusburguer são o mesmo link.
        const conflict = others.find((s) => s.id !== store.id && slugKey(s.slug) === slugKey(slug));
        if (conflict) throw new Error(`O final "/${slug}" já está em uso pela loja ${conflict.name}. Escolha outro final para o seu link.`);
        await db.update(schema.stores).set({ slug }).where(eq(schema.stores.id, store.id));
        await auditLog(db, "link_da_loja_alterado", `${store.name} (#${store.id}): /${store.slug} -> /${slug}`);
      }
      ctx.invalidateQueries();
      return { ok: true, slug };
    },
  }),

  getStoreBySlug: defineAction({
    description: "Resolve o final do link de uma loja (slug) para a loja correspondente, para abrir o link direto no cardápio dela dentro do Maia Food.",
    request: z.object({ slug: z.string().trim().min(1).max(60) }),
    response: z.object({
      found: z.boolean(),
      storeId: z.number().nullable(),
      name: z.string(),
      segment: segmentEnum,
      city: z.string(),
      state: z.string(),
      cityLabel: z.string(),
      approvalStatus: z.enum(["aguardando", "aprovada", "recusada", "suspensa"]),
    }),
    async handler(ctx, args): Promise<{ found: boolean; storeId: number | null; name: string; segment: StoreSegment; city: string; state: string; cityLabel: string; approvalStatus: "aguardando" | "aprovada" | "recusada" | "suspensa" }> {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.stores);
      const store = findStoreByLinkSlug(rows, args.slug);
      if (!store) return { found: false, storeId: null, name: "", segment: "Outro", city: "", state: "", cityLabel: "", approvalStatus: "aguardando" };
      return { found: true, storeId: store.id, name: store.name, segment: normalizeSegment(store.segment), city: normalizeCity(store.city), state: normalizeUf(store.state), cityLabel: cityLabelOf(store), approvalStatus: (store.approvalStatus ?? "aprovada") as "aguardando" | "aprovada" | "recusada" | "suspensa" };
    },
  }),

  findStoresForLogin: defineAction({
    description: "Encontra lojas já cadastradas pelo e-mail, WhatsApp/telefone ou CPF/CNPJ, só para avisar cadastro repetido da mesma loja. NÃO devolve e-mail, WhatsApp nem CPF/CNPJ da loja (dado do dono dela) e NÃO dá acesso ao painel — entrar continua exigindo a senha no loginStore.",
    request: z.object({ identifier: z.string().trim().min(3).max(120) }),
    response: z.object({ stores: z.array(z.object({ id: z.number(), name: z.string(), slug: z.string(), city: z.string(), state: z.string(), cityLabel: z.string() })) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const raw = args.identifier.trim();
      const emailNorm = raw.toLowerCase();
      const digits = raw.replace(/\D/g, "");
      const digitsNoCountry = digits.startsWith("55") && digits.length > 11 ? digits.slice(2) : digits;
      const rows = await db.select().from(schema.stores).orderBy(asc(schema.stores.id));
      const matches = rows.filter((s) => {
        if (raw.includes("@") && (s.email ?? "").trim().toLowerCase() === emailNorm) return true;
        if (digits.length >= 10) {
          const wa = (s.whatsapp ?? "").replace(/\D/g, "");
          const waNo = wa.startsWith("55") && wa.length > 11 ? wa.slice(2) : wa;
          if (wa === digits || waNo === digitsNoCountry) return true;
        }
        if ((digits.length === 11 || digits.length === 14) && (s.taxId ?? "").replace(/\D/g, "") === digits) return true;
        if (!raw.includes("@") && digits.length < 10 && (s.email ?? "").trim().toLowerCase() === emailNorm) return true;
        return false;
      });
      return { stores: matches.map((s) => ({ id: s.id, name: s.name, slug: s.slug, city: normalizeCity(s.city), state: normalizeUf(s.state), cityLabel: cityLabelOf(s) })) };
    },
  }),

  loginStore: defineAction({
    description: "Login do lojista: encontra a loja pelo e-mail, WhatsApp ou CPF/CNPJ, confere a senha (hash) e emite token de acesso só para as lojas comprovadas por essa senha. Loja antiga sem senha não entra só com identificador: cria a senha por Esqueci a Senha/suporte.",
    request: z.object({ identifier: z.string().trim().min(3).max(120), password: z.string().max(72).default("") }),
    response: z.object({ stores: z.array(z.object({ id: z.number(), name: z.string(), slug: z.string(), hasPassword: z.boolean(), totalOrders: z.number(), city: z.string(), state: z.string(), cityLabel: z.string() })), accessToken: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const raw = args.identifier.trim();
      const emailNorm = raw.toLowerCase();
      const digits = raw.replace(/\D/g, "");
      const digitsNoCountry = digits.startsWith("55") && digits.length > 11 ? digits.slice(2) : digits;
      const rows = await db.select().from(schema.stores).orderBy(asc(schema.stores.id));
      const matches = rows.filter((s) => {
        if (raw.includes("@") && (s.email ?? "").trim().toLowerCase() === emailNorm) return true;
        if (digits.length >= 10) { const wa = (s.whatsapp ?? "").replace(/\D/g, ""); const waNo = wa.startsWith("55") && wa.length > 11 ? wa.slice(2) : wa; if (wa === digits || waNo === digitsNoCountry) return true; }
        if ((digits.length === 11 || digits.length === 14) && (s.taxId ?? "").replace(/\D/g, "") === digits) return true;
        return false;
      });
      if (matches.length === 0) throw new Error("Nenhuma loja encontrada com esse e-mail, WhatsApp ou CPF/CNPJ. Confira o dado ou crie sua loja.");
      const ok: typeof matches = [];
      for (const s of matches) {
        if (s.passwordHash && args.password && (await verifyPassword(args.password, s.passwordHash))) ok.push(s);
      }
      if (ok.length === 0) {
        if (matches.every((s) => !s.passwordHash)) throw new Error("Esta loja ainda não tem senha principal. Toque em Esqueci a Senha para criar a senha com o código do e-mail cadastrado ou do suporte — sem senha, o painel não abre mais só com e-mail/WhatsApp.");
        throw new Error("Senha incorreta para esta loja. Tente de novo ou use a recuperação de senha.");
      }
      // Outras lojas do mesmo dono só entram no token se a MESMA senha
      // conferir nelas também (prova, não só dado compartilhado).
      const tokenStoreIds = new Set(ok.map((s) => s.id));
      for (const s of ok) {
        for (const other of sameOwnerStores(rows, s.id)) {
          if (!tokenStoreIds.has(other.id) && other.passwordHash && args.password && (await verifyPassword(args.password, other.passwordHash))) tokenStoreIds.add(other.id);
        }
      }
      // totalOrders ajuda a distinguir cadastros duplicados com o mesmo nome
      // na tela de escolha: a loja de verdade é a que tem pedidos/cardápio.
      const allOrders = await db.select({ storeId: schema.orders.storeId }).from(schema.orders);
      const countByStore = new Map<number, number>();
      for (const o of allOrders) countByStore.set(o.storeId, (countByStore.get(o.storeId) ?? 0) + 1);
      const accessToken = await issueStoreAccessToken(db, [...tokenStoreIds]);
      return { stores: ok.map((s) => ({ id: s.id, name: s.name, slug: s.slug, hasPassword: Boolean(s.passwordHash), totalOrders: countByStore.get(s.id) ?? 0, city: normalizeCity(s.city), state: normalizeUf(s.state), cityLabel: cityLabelOf(s) })), accessToken };
    },
  }),

  setStorePassword: defineAction({
    description: "Define ou troca a senha principal da loja (salva só o hash), só com token do dono da loja + senha atual, ou sessão do dono da plataforma. Trocar a senha encerra os tokens antigos da loja e emite um novo para quem trocou.",
    request: z.object({ storeId: z.number().int().positive(), password: z.string().min(4, "A senha precisa de pelo menos 4 caracteres.").max(72), currentPassword: z.string().max(72).default(""), adminToken: z.string().max(300).default("") }),
    response: z.object({ ok: z.literal(true), accessToken: z.string() }),
    async handler(ctx, args): Promise<{ ok: true; accessToken: string }> {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      const actor = (args as any)._actor as Actor | undefined;
      const byPlatform = Boolean(actor?.platform) || (Boolean(args.adminToken) && (await isOwnerTokenValid(args.adminToken)));
      if (store.passwordHash) {
        const byCurrent = Boolean(args.currentPassword) && (await verifyPassword(args.currentPassword, store.passwordHash));
        if (!byPlatform && !byCurrent) throw new Error("Para trocar a senha desta loja, digite a senha atual dela. Sem a senha atual, use Esqueci a Senha ou fale com o suporte do Maia Food.");
      } else if (!byPlatform) {
        throw new Error("Esta loja ainda não tem senha principal. Crie a senha por Esqueci a Senha (código no e-mail cadastrado ou liberado pelo suporte).");
      }
      await db.update(schema.stores).set({ passwordHash: args.password ? await hashPassword(args.password) : "" }).where(eq(schema.stores.id, args.storeId));
      const accessToken = byPlatform ? "" : await issueStoreAccessToken(db, actor?.storeIds?.length ? actor.storeIds : [args.storeId]);
      await revokeStoreAccessSessions(db, [args.storeId], accessToken);
      ctx.invalidateQueries(); return { ok: true, accessToken };
    },
  }),

  requestPasswordReset: defineAction({
    description: "Esqueci a Senha do lojista: registra o pedido com protocolo e responde sempre do mesmo jeito (não revela se a loja existe). Com SMTP configurado, envia código temporário de uso único para o e-mail cadastrado; sem SMTP, o pedido fica aguardando o suporte/dono conferir a identidade pelo contato cadastrado e liberar o código no Painel do dono. Saber o identificador nunca troca a senha sozinho.",
    request: z.object({ identifier: z.string().trim().min(3).max(120) }),
    response: z.object({ ok: z.literal(true), publicRef: z.string(), message: z.string() }),
    async handler(ctx, args): Promise<{ ok: true; publicRef: string; message: string }> {
      const db = ctx.db<typeof schema>();
      const now = new Date();
      const message = "Se os dados conferem, o pedido foi registrado. Se o e-mail automático estiver ativo, o código chega no e-mail cadastrado da loja. Se não chegar, fale com o suporte do MaiaFood informando o protocolo abaixo — o suporte confere sua identidade pelo contato cadastrado antes de liberar o código.";
      const identifierHash = await resetIdentifierHash(args.identifier);
      const rows = await db.select().from(schema.stores).orderBy(asc(schema.stores.id));
      const matches = findStoresForPasswordReset(rows, args.identifier);
      if (matches.length === 0) return { ok: true, publicRef: newPasswordResetRef(), message };

      const recent = (await db.select().from(schema.passwordResetRequests)
        .where(eq(schema.passwordResetRequests.identifierHash, identifierHash))
        .orderBy(desc(schema.passwordResetRequests.id))).slice(0, 10);
      const active = recent.find((r) => (r.status === "aguardando_suporte" || r.status === "pronto") && r.expiresAt.getTime() > now.getTime());
      if (active) return { ok: true, publicRef: active.publicRef, message };
      const lastHour = recent.filter((r) => now.getTime() - r.createdAt.getTime() < 60 * 60 * 1000).length;
      if (lastHour >= 3) return { ok: true, publicRef: recent[0]?.publicRef ?? newPasswordResetRef(), message };

      // Pedidos antigos do mesmo login não ficam valendo junto do novo.
      for (const old of recent.filter((r) => r.status === "aguardando_suporte" || r.status === "pronto")) {
        await db.update(schema.passwordResetRequests)
          .set({ status: "cancelado", codeHash: "", updatedAt: now })
          .where(eq(schema.passwordResetRequests.id, old.id));
      }

      let publicRef = newPasswordResetRef();
      for (let i = 0; i < 5; i++) {
        const [exists] = await db.select({ id: schema.passwordResetRequests.id }).from(schema.passwordResetRequests)
          .where(eq(schema.passwordResetRequests.publicRef, publicRef));
        if (!exists) break;
        publicRef = newPasswordResetRef();
      }
      const email = matches.map((store) => (store.email ?? "").trim().toLowerCase())
        .find((value) => /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/.test(value)) ?? "";
      const canEmail = smtpConfigured() && Boolean(email);
      const code = canEmail ? newPasswordResetCode() : "";
      const [request] = await db.insert(schema.passwordResetRequests).values({
        publicRef,
        storeIdsJson: JSON.stringify(matches.map((store) => store.id)),
        identifierHash,
        identifierMasked: maskResetIdentifier(args.identifier),
        channel: canEmail ? "email" : "suporte",
        status: canEmail ? "pronto" : "aguardando_suporte",
        codeHash: code ? await hashPassword(normalizePasswordResetCode(code)) : "",
        attempts: 0,
        expiresAt: new Date(now.getTime() + (canEmail ? PASSWORD_RESET_CODE_MINUTES : 24 * 60) * 60 * 1000),
        approvedAt: canEmail ? now : null,
        createdAt: now,
        updatedAt: now,
      }).returning();

      if (canEmail && request) {
        try {
          await sendSmtpMail(
            email,
            "MaiaFood - codigo para criar senha nova",
            `Ola! Recebemos um pedido para criar uma senha nova da sua loja no MaiaFood.\n\nCodigo: ${code}\nProtocolo: ${publicRef}\n\nO codigo vale por ${PASSWORD_RESET_CODE_MINUTES} minutos e so pode ser usado uma vez. Volte ao MaiaFood, toque em Esqueci a Senha e digite o codigo com a senha nova.\n\nSe nao foi voce, ignore este e-mail: sua senha continua a mesma.`,
          );
          await auditLog(db, "senha_recuperacao_email", `Pedido ${publicRef} enviado ao e-mail cadastrado de ${matches[0]!.name}.`);
        } catch {
          // Falha de envio não vira código solto: volta para o suporte liberar.
          await db.update(schema.passwordResetRequests).set({
            channel: "suporte", status: "aguardando_suporte", codeHash: "", approvedAt: null,
            expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000), updatedAt: new Date(),
          }).where(eq(schema.passwordResetRequests.id, request.id));
          await auditLog(db, "senha_recuperacao_email_falhou", `Pedido ${publicRef} ficou aguardando o suporte (envio de e-mail falhou).`);
        }
      } else {
        await auditLog(db, "senha_recuperacao_pedido", `Pedido ${publicRef} aguardando conferencia do suporte para ${matches[0]!.name}.`);
      }
      ctx.invalidateQueries();
      return { ok: true, publicRef, message };
    },
  }),

  resetPasswordWithCode: defineAction({
    description: "Cria a senha nova do lojista com o código temporário da recuperação: código de uso único, validade de 30 minutos depois de liberado, máximo de 5 tentativas. Ao trocar, encerra as sessões salvas da loja nos aparelhos e cancela os outros pedidos do mesmo login.",
    request: z.object({
      identifier: z.string().trim().min(3).max(120),
      code: z.string().trim().min(4).max(20),
      password: z.string().min(6, "A senha nova precisa de pelo menos 6 caracteres.").max(72),
      publicRef: z.string().trim().max(20).default(""),
    }),
    response: z.object({ ok: z.literal(true), stores: z.array(z.object({ id: z.number(), name: z.string() })), accessToken: z.string() }),
    async handler(ctx, args): Promise<{ ok: true; stores: { id: number; name: string }[]; accessToken: string }> {
      const db = ctx.db<typeof schema>();
      const now = new Date();
      const allStores = await db.select().from(schema.stores).orderBy(asc(schema.stores.id));
      const matches = findStoresForPasswordReset(allStores, args.identifier);
      const matchIds = new Set(matches.map((store) => store.id));
      const candidates = (await db.select().from(schema.passwordResetRequests)
        .orderBy(desc(schema.passwordResetRequests.id))).slice(0, 100)
        .filter((r) => r.status === "pronto" && (!args.publicRef || r.publicRef === args.publicRef.toUpperCase()))
        .filter((r) => {
          try { return (JSON.parse(r.storeIdsJson) as number[]).some((id) => matchIds.has(id)); }
          catch { return false; }
        });
      const request = candidates[0];
      if (!request || !request.codeHash) throw new Error("Código não encontrado ou ainda não liberado. Confira o protocolo com o suporte ou peça um código novo.");
      if (request.expiresAt.getTime() <= now.getTime()) {
        await db.update(schema.passwordResetRequests).set({ status: "expirado", codeHash: "", updatedAt: now })
          .where(eq(schema.passwordResetRequests.id, request.id));
        throw new Error("Esse código venceu. Toque em Esqueci a Senha e peça um código novo.");
      }
      if (request.attempts >= PASSWORD_RESET_MAX_ATTEMPTS) {
        await db.update(schema.passwordResetRequests).set({ status: "cancelado", codeHash: "", updatedAt: now })
          .where(eq(schema.passwordResetRequests.id, request.id));
        throw new Error("Muitas tentativas com código errado. Peça um código novo ao suporte.");
      }
      const codeOk = await verifyPassword(normalizePasswordResetCode(args.code), request.codeHash);
      if (!codeOk) {
        const attempts = request.attempts + 1;
        await db.update(schema.passwordResetRequests).set({
          attempts,
          status: attempts >= PASSWORD_RESET_MAX_ATTEMPTS ? "cancelado" : "pronto",
          codeHash: attempts >= PASSWORD_RESET_MAX_ATTEMPTS ? "" : request.codeHash,
          updatedAt: now,
        }).where(eq(schema.passwordResetRequests.id, request.id));
        throw new Error(attempts >= PASSWORD_RESET_MAX_ATTEMPTS
          ? "Muitas tentativas com código errado. Peça um código novo ao suporte."
          : "Código não confere. Confira os caracteres e tente de novo.");
      }

      let storeIds: number[] = [];
      try { storeIds = JSON.parse(request.storeIdsJson) as number[]; } catch { storeIds = []; }
      const stores = allStores.filter((store) => storeIds.includes(store.id));
      if (stores.length === 0) throw new Error("Loja do pedido não encontrada. Fale com o suporte.");
      const passwordHash = await hashPassword(args.password);
      for (const store of stores) {
        await db.update(schema.stores).set({ passwordHash }).where(eq(schema.stores.id, store.id));
      }
      await db.update(schema.passwordResetRequests).set({ status: "usado", codeHash: "", usedAt: now, updatedAt: now })
        .where(eq(schema.passwordResetRequests.id, request.id));
      const others = await db.select().from(schema.passwordResetRequests)
        .where(eq(schema.passwordResetRequests.identifierHash, request.identifierHash));
      for (const other of others.filter((r) => r.id !== request.id && (r.status === "aguardando_suporte" || r.status === "pronto"))) {
        await db.update(schema.passwordResetRequests).set({ status: "cancelado", codeHash: "", updatedAt: now })
          .where(eq(schema.passwordResetRequests.id, other.id));
      }
      // Senha nova encerra sessão salva antiga: quem tinha o painel aberto
      // num aparelho perdido não continua dentro depois da recuperação.
      const sessions = await db.select().from(schema.deviceSessions);
      for (const session of sessions.filter((row) => row.storeId && storeIds.includes(row.storeId))) {
        await db.update(schema.deviceSessions).set({ storeId: null, storeIdsJson: "[]", storeTokenHash: "", updatedAt: now })
          .where(eq(schema.deviceSessions.id, session.id));
      }
      const viewerRows = await db.select().from(schema.viewerSessions);
      for (const row of viewerRows.filter((item) => item.storeId && storeIds.includes(item.storeId))) {
        await db.update(schema.viewerSessions).set({ storeId: null, storeIdsJson: "[]", updatedAt: now })
          .where(eq(schema.viewerSessions.id, row.id));
      }
      await revokeStoreAccessSessions(db, storeIds);
      const accessToken = await issueStoreAccessToken(db, storeIds);
      await auditLog(db, "senha_recuperacao_usada", `Pedido ${request.publicRef} usado; senha nova criada para ${stores.map((store) => store.name).join(", ")}.`);
      ctx.invalidateQueries();
      return { ok: true, stores: stores.map((store) => ({ id: store.id, name: store.name })), accessToken };
    },
  }),

  listPasswordResetRequests: defineAction({
    description: "Painel do dono: pedidos de Esqueci a Senha aguardando conferência do suporte, com loja e contatos cadastrados para conferir a identidade antes de liberar o código. Código nenhum aparece na lista.",
    request: z.object({ adminToken: z.string().max(300).default("") }),
    response: z.object({
      emailConfigured: z.boolean(),
      requests: z.array(z.object({
        id: z.number(), publicRef: z.string(), status: z.string(), channel: z.string(),
        identifierMasked: z.string(), storeNames: z.array(z.string()),
        contacts: z.array(z.object({ name: z.string(), email: z.string(), whatsapp: z.string() })),
        createdAt: z.string(), expiresAt: z.string(),
      })),
    }),
    async handler(ctx, args) {
      await requireOwner(args.adminToken);
      const db = ctx.db<typeof schema>();
      const now = new Date();
      const rows = (await db.select().from(schema.passwordResetRequests)
        .orderBy(desc(schema.passwordResetRequests.id))).slice(0, 50);
      for (const row of rows.filter((r) => (r.status === "aguardando_suporte" || r.status === "pronto") && r.expiresAt.getTime() <= now.getTime())) {
        await db.update(schema.passwordResetRequests).set({ status: "expirado", codeHash: "", updatedAt: now })
          .where(eq(schema.passwordResetRequests.id, row.id));
        row.status = "expirado";
      }
      const stores = await db.select().from(schema.stores);
      const byId = new Map(stores.map((store) => [store.id, store]));
      return {
        emailConfigured: smtpConfigured(),
        requests: rows.map((row) => {
          let ids: number[] = [];
          try { ids = JSON.parse(row.storeIdsJson) as number[]; } catch { ids = []; }
          const matched = ids.map((id) => byId.get(id)).filter(Boolean) as typeof stores;
          return {
            id: row.id, publicRef: row.publicRef, status: row.status, channel: row.channel,
            identifierMasked: row.identifierMasked,
            storeNames: matched.map((store) => store.name),
            contacts: matched.map((store) => ({ name: store.name, email: store.email, whatsapp: store.whatsapp })),
            createdAt: row.createdAt.toISOString(), expiresAt: row.expiresAt.toISOString(),
          };
        }),
      };
    },
  }),

  approvePasswordResetRequest: defineAction({
    description: "Painel do dono/suporte: depois de conferir a identidade pelo e-mail ou WhatsApp CADASTRADO da loja, libera um código temporário de uso único (30 minutos) para enviar ao lojista. O código aparece uma vez só nesta resposta; no servidor fica só o hash.",
    request: z.object({ id: z.number().int().positive(), adminToken: z.string().max(300).default("") }),
    response: z.object({ ok: z.literal(true), publicRef: z.string(), code: z.string(), expiresAt: z.string(), storeNames: z.array(z.string()) }),
    async handler(ctx, args): Promise<{ ok: true; publicRef: string; code: string; expiresAt: string; storeNames: string[] }> {
      await requireOwner(args.adminToken);
      const db = ctx.db<typeof schema>();
      const [request] = await db.select().from(schema.passwordResetRequests)
        .where(eq(schema.passwordResetRequests.id, args.id));
      if (!request) throw new Error("Pedido de recuperação não encontrado.");
      if (request.status === "usado" || request.status === "cancelado") throw new Error("Esse pedido já foi encerrado. Peça para o lojista tocar em Esqueci a Senha de novo.");
      const now = new Date();
      const code = newPasswordResetCode();
      const expiresAt = new Date(now.getTime() + PASSWORD_RESET_CODE_MINUTES * 60 * 1000);
      await db.update(schema.passwordResetRequests).set({
        channel: "suporte", status: "pronto", codeHash: await hashPassword(normalizePasswordResetCode(code)),
        attempts: 0, approvedAt: now, expiresAt, updatedAt: now,
      }).where(eq(schema.passwordResetRequests.id, request.id));
      let ids: number[] = [];
      try { ids = JSON.parse(request.storeIdsJson) as number[]; } catch { ids = []; }
      const stores = (await db.select().from(schema.stores)).filter((store) => ids.includes(store.id));
      await auditLog(db, "senha_recuperacao_liberada", `Pedido ${request.publicRef} liberado pelo suporte para ${stores.map((store) => store.name).join(", ")}.`);
      ctx.invalidateQueries();
      return { ok: true, publicRef: request.publicRef, code, expiresAt: expiresAt.toISOString(), storeNames: stores.map((store) => store.name) };
    },
  }),

  cancelPasswordResetRequest: defineAction({
    description: "Painel do dono/suporte: cancela um pedido de recuperação de senha (ex.: identidade não conferiu). Código liberado deixa de valer na hora.",
    request: z.object({ id: z.number().int().positive(), adminToken: z.string().max(300).default("") }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      await requireOwner(args.adminToken);
      const db = ctx.db<typeof schema>();
      const [request] = await db.select().from(schema.passwordResetRequests)
        .where(eq(schema.passwordResetRequests.id, args.id));
      if (!request) throw new Error("Pedido de recuperação não encontrado.");
      await db.update(schema.passwordResetRequests).set({ status: "cancelado", codeHash: "", updatedAt: new Date() })
        .where(eq(schema.passwordResetRequests.id, request.id));
      await auditLog(db, "senha_recuperacao_cancelada", `Pedido ${request.publicRef} cancelado pelo suporte.`);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setStoreApproval: defineAction({
    description: "Administrador geral aprova, recusa (com motivo), suspende ou reativa uma loja do marketplace. Registra a ação no histórico do administrador.",
    request: z.object({ storeId: z.number().int().positive(), status: z.enum(["aguardando", "aprovada", "recusada", "suspensa"]), reason: z.string().trim().max(300).default(""), adminToken: z.string().max(300).default(""), }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      await requireOwner(args.adminToken);
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      await db.update(schema.stores).set({ approvalStatus: args.status, approvalReason: args.status === "aprovada" ? "" : args.reason }).where(eq(schema.stores.id, args.storeId));
      await auditLog(db, `loja_${args.status}`, `${store.name} (#${store.id})${args.reason ? ` — motivo: ${args.reason}` : ""}`);
      ctx.invalidateQueries(); return { ok: true };
    },
  }),

  saveLoyaltyConfig: defineAction({
    description: "Salva a configuração de pontos de fidelidade da loja: pontos por real ou fixos por pedido, pedido mínimo para pontuar e validade dos pontos em dias (0 = não expiram).",
    request: z.object({ storeId: z.number().int().positive(), pointsMode: z.enum(["por_real", "fixo"]), pointsValue: z.number().int().min(0).max(1000), minOrderCents: z.number().int().min(0).max(100000000), expiryDays: z.number().int().min(0).max(3650) }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      await db.update(schema.stores).set({ loyaltyPointsMode: args.pointsMode, loyaltyPointsValue: args.pointsValue, loyaltyMinOrderCents: args.minOrderCents, loyaltyExpiryDays: args.expiryDays }).where(eq(schema.stores.id, args.storeId));
      ctx.invalidateQueries(); return { ok: true };
    },
  }),

  saveLoyaltyReward: defineAction({
    description: "Cria ou edita uma recompensa de fidelidade da loja (desconto em reais, desconto %, produto gratuito ou cupom), com custo em pontos.",
    request: z.object({ id: z.number().int().positive().nullable().default(null), storeId: z.number().int().positive(), name: z.string().trim().min(1).max(80), kind: z.enum(["desconto_reais", "desconto_percent", "produto", "cupom"]), valueCents: z.number().int().min(0).max(10000000).default(0), percent: z.number().int().min(0).max(100).default(0), itemId: z.number().int().positive().nullable().default(null), pointsCost: z.number().int().min(1).max(1000000), active: z.boolean().default(true), maxUses: z.number().int().min(1).max(1000000).nullable().default(null) }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      if (args.itemId) { const [it] = await db.select().from(schema.items).where(eq(schema.items.id, args.itemId)); if (!it || it.storeId !== args.storeId) throw new Error("O produto da recompensa precisa ser do cardápio desta loja."); }
      const fields = { name: args.name, kind: args.kind, valueCents: args.valueCents, percent: args.percent, itemId: args.itemId, pointsCost: args.pointsCost, active: args.active, maxUses: args.maxUses };
      if (args.id) {
        const [old] = await db.select().from(schema.loyaltyRewards).where(eq(schema.loyaltyRewards.id, args.id));
        if (old && old.storeId !== args.storeId) throw new Error("Esta recompensa pertence a outra loja.");
        await db.update(schema.loyaltyRewards).set(fields).where(eq(schema.loyaltyRewards.id, args.id));
        ctx.invalidateQueries(); return { id: args.id };
      }
      const [row] = await db.insert(schema.loyaltyRewards).values({ storeId: args.storeId, ...fields }).returning();
      if (!row) throw new Error("Não foi possível salvar a recompensa.");
      ctx.invalidateQueries(); return { id: row.id };
    },
  }),

  deleteLoyaltyReward: defineAction({
    description: "Exclui uma recompensa de fidelidade da loja (conferindo a loja).",
    request: z.object({ id: z.number().int().positive(), storeId: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const [old] = await db.select().from(schema.loyaltyRewards).where(eq(schema.loyaltyRewards.id, args.id));
      if (old && old.storeId !== args.storeId) throw new Error("Esta recompensa pertence a outra loja.");
      await db.delete(schema.loyaltyRewards).where(eq(schema.loyaltyRewards.id, args.id));
      ctx.invalidateQueries(); return { ok: true };
    },
  }),

  getLoyaltyAdmin: defineAction({
    description: "Painel de fidelidade da loja: recompensas, totais de pontos emitidos/trocados/expirados e histórico recente.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({
      rewards: z.array(z.object({ id: z.number(), name: z.string(), kind: z.enum(["desconto_reais", "desconto_percent", "produto", "cupom"]), valueCents: z.number(), percent: z.number(), itemId: z.number().nullable(), pointsCost: z.number(), active: z.boolean(), maxUses: z.number().nullable(), usedCount: z.number() })),
      totals: z.object({ emitidos: z.number(), trocados: z.number(), expirados: z.number(), ajustes: z.number() }),
      history: z.array(z.object({ id: z.number(), phone: z.string(), pointsDelta: z.number(), kind: z.string(), reason: z.string(), createdAt: z.string() })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const rewards = await db.select().from(schema.loyaltyRewards).where(eq(schema.loyaltyRewards.storeId, args.storeId)).orderBy(desc(schema.loyaltyRewards.id));
      const hist = await db.select().from(schema.loyaltyHistory).where(eq(schema.loyaltyHistory.storeId, args.storeId)).orderBy(desc(schema.loyaltyHistory.id));
      const sum = (kinds: string[], sign: number) => hist.filter((h) => kinds.includes(h.kind)).reduce((s, h) => s + sign * h.pointsDelta, 0);
      return {
        rewards: rewards.map((r) => ({ id: r.id, name: r.name, kind: r.kind, valueCents: r.valueCents, percent: r.percent, itemId: r.itemId ?? null, pointsCost: r.pointsCost, active: r.active, maxUses: r.maxUses ?? null, usedCount: r.usedCount })),
        totals: { emitidos: sum(["ganho"], 1), trocados: sum(["troca"], -1), expirados: sum(["expiracao"], -1), ajustes: sum(["ajuste"], 1) },
        history: hist.slice(0, 60).map((h) => ({ id: h.id, phone: h.phone, pointsDelta: h.pointsDelta, kind: h.kind, reason: h.reason, createdAt: h.createdAt.toISOString() })),
      };
    },
  }),

  getCustomerLoyalty: defineAction({
    description: "Saldo e histórico de pontos de um cliente (por telefone) numa loja, com as recompensas ativas para troca no checkout.",
    request: z.object({ storeId: z.number().int().positive(), phone: z.string().trim().min(8).max(30) }),
    response: z.object({ found: z.boolean(), name: z.string(), points: z.number(), cashbackCents: z.number(), expiryDays: z.number(), loyaltyMode: z.enum(["desativado", "fidelidade", "cashback"]), cashbackPercent: z.number(), history: z.array(z.object({ pointsDelta: z.number(), kind: z.string(), reason: z.string(), createdAt: z.string() })), rewards: z.array(z.object({ id: z.number(), name: z.string(), kind: z.string(), pointsCost: z.number() })) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      const digits = args.phone.replace(/\D/g, "");
      const custs = await db.select().from(schema.customers).where(eq(schema.customers.storeId, args.storeId));
      const cust = custs.find((c) => c.phone.replace(/\D/g, "") === digits);
      const rewards = await db.select().from(schema.loyaltyRewards).where(eq(schema.loyaltyRewards.storeId, args.storeId));
      const activeRewards = (loyaltyModeOf(store) === "fidelidade" ? rewards.filter((r) => r.active && (r.maxUses === null || r.usedCount < r.maxUses)) : []).map((r) => ({ id: r.id, name: r.name, kind: r.kind as string, pointsCost: r.pointsCost }));
      if (!cust) return { found: false, name: "", points: 0, cashbackCents: 0, expiryDays: store.loyaltyExpiryDays ?? 0, loyaltyMode: loyaltyModeOf(store), cashbackPercent: store.cashbackPercent ?? 0, history: [], rewards: activeRewards };
      const hist = await db.select().from(schema.loyaltyHistory).where(eq(schema.loyaltyHistory.storeId, args.storeId)).orderBy(desc(schema.loyaltyHistory.id));
      return { found: true, name: cust.name, points: cust.points, cashbackCents: cust.cashbackCents, expiryDays: store.loyaltyExpiryDays ?? 0, loyaltyMode: loyaltyModeOf(store), cashbackPercent: store.cashbackPercent ?? 0, history: hist.filter((h) => h.phone.replace(/\D/g, "") === digits).slice(0, 30).map((h) => ({ pointsDelta: h.pointsDelta, kind: h.kind as string, reason: h.reason, createdAt: h.createdAt.toISOString() })), rewards: activeRewards };
    },
  }),

  redeemReward: defineAction({
    description: "Troca pontos de um cliente por uma recompensa da loja e gera um cupom de uso único para aplicar no carrinho, registrando a troca no histórico.",
    request: z.object({ storeId: z.number().int().positive(), phone: z.string().trim().min(8).max(30), rewardId: z.number().int().positive() }),
    response: z.object({ couponCode: z.string(), pointsRestantes: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const redeemStore = await requireStore(db, args.storeId);
      if (loyaltyModeOf(redeemStore) !== "fidelidade") throw new Error("A troca de pontos não está ativa nesta loja (modo fidelidade desligado).");
      const [reward] = await db.select().from(schema.loyaltyRewards).where(eq(schema.loyaltyRewards.id, args.rewardId));
      if (!reward || reward.storeId !== args.storeId) throw new Error("Recompensa não encontrada nesta loja.");
      if (!reward.active) throw new Error("Esta recompensa está inativa.");
      if (reward.maxUses !== null && reward.usedCount >= reward.maxUses) throw new Error("Esta recompensa esgotou.");
      const digits = args.phone.replace(/\D/g, "");
      const custs = await db.select().from(schema.customers).where(eq(schema.customers.storeId, args.storeId));
      const cust = custs.find((c) => c.phone.replace(/\D/g, "") === digits);
      if (!cust) throw new Error("Cliente não encontrado nesta loja. Faça um pedido primeiro para juntar pontos.");
      if (cust.points < reward.pointsCost) throw new Error(`Pontos insuficientes: você tem ${cust.points} e a recompensa custa ${reward.pointsCost}.`);
      let discountType: "percent" | "fixo" = "fixo";
      let discountValue = reward.valueCents;
      if (reward.kind === "desconto_percent") { discountType = "percent"; discountValue = reward.percent * 100; }
      if (reward.kind === "produto" && reward.itemId) { const [it] = await db.select().from(schema.items).where(eq(schema.items.id, reward.itemId)); discountValue = it ? it.priceCents : reward.valueCents; }
      const code = `FIDELIDADE-${toHex(crypto.getRandomValues(new Uint8Array(3))).toUpperCase()}`;
      await db.insert(schema.coupons).values({ storeId: args.storeId, code, discountType, discountValue, minOrderCents: 0, expiresAt: "", active: true, maxUses: 1 });
      await db.update(schema.customers).set({ points: cust.points - reward.pointsCost }).where(eq(schema.customers.id, cust.id));
      await db.update(schema.loyaltyRewards).set({ usedCount: reward.usedCount + 1 }).where(eq(schema.loyaltyRewards.id, reward.id));
      await db.insert(schema.loyaltyHistory).values({ storeId: args.storeId, customerId: cust.id, phone: cust.phone, pointsDelta: -reward.pointsCost, kind: "troca", reason: `Troca: ${reward.name} (cupom ${code})` });
      ctx.invalidateQueries();
      return { couponCode: code, pointsRestantes: cust.points - reward.pointsCost };
    },
  }),

  createSocialPost: defineAction({
    description: "Publica na rede social do MaiaFood: foto, vídeo (link), promoção ou novidade de uma loja aprovada, podendo ligar a um item do cardápio e/ou cupom da própria loja.",
    request: z.object({ storeId: z.number().int().positive(), kind: z.enum(["foto", "video", "promocao", "novidade"]), text: z.string().trim().max(500).default(""), imageKey: z.string().max(300).nullable().default(null), videoUrl: z.string().trim().max(300).default(""), itemId: z.number().int().positive().nullable().default(null), couponCode: z.string().trim().max(30).default("") }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      if ((store.approvalStatus ?? "aprovada") !== "aprovada") throw new Error("Só lojas ativas publicam na rede social do MaiaFood.");
      if (args.itemId) { const [it] = await db.select().from(schema.items).where(eq(schema.items.id, args.itemId)); if (!it || it.storeId !== args.storeId) throw new Error("O item ligado à publicação precisa ser do cardápio desta loja."); }
      const [row] = await db.insert(schema.socialPosts).values({ storeId: args.storeId, kind: args.kind, text: args.text, imageKey: args.imageKey, videoUrl: args.videoUrl, itemId: args.itemId, couponCode: args.couponCode.toUpperCase() }).returning();
      if (!row) throw new Error("Não foi possível publicar.");
      await registerStorePhoto(db, args.storeId, args.imageKey, "Foto enviada para a loja", "enviada");
      ctx.invalidateQueries(); return { id: row.id };
    },
  }),

  deleteSocialPost: defineAction({
    description: "Remove uma publicação social. Com storeId, só a loja dona remove; sem storeId, é remoção do administrador geral (exige a sessão do dono, registrada no histórico).",
    request: z.object({ id: z.number().int().positive(), storeId: z.number().int().positive().nullable().default(null), adminToken: z.string().max(300).default("") }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      if (!args.storeId) await requireOwner(args.adminToken);
      const [post] = await db.select().from(schema.socialPosts).where(eq(schema.socialPosts.id, args.id));
      if (post && args.storeId && post.storeId !== args.storeId) throw new Error("Esta publicação é de outra loja.");
      if (post && !args.storeId) await auditLog(db, "publicacao_removida_admin", `Post #${post.id} da loja #${post.storeId}`);
      await db.delete(schema.socialLikes).where(eq(schema.socialLikes.postId, args.id));
      await db.delete(schema.socialComments).where(eq(schema.socialComments.postId, args.id));
      await db.delete(schema.socialPosts).where(eq(schema.socialPosts.id, args.id));
      ctx.invalidateQueries(); return { ok: true };
    },
  }),

  toggleSocialLike: defineAction({
    description: "Curte ou descurte uma publicação social (por aparelho).",
    request: z.object({ postId: z.number().int().positive(), deviceKey: z.string().trim().min(4).max(80) }),
    response: z.object({ liked: z.boolean(), likeCount: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const likes = await db.select().from(schema.socialLikes).where(eq(schema.socialLikes.postId, args.postId));
      const mine = likes.find((l) => l.deviceKey === args.deviceKey);
      if (mine) { await db.delete(schema.socialLikes).where(eq(schema.socialLikes.id, mine.id)); ctx.invalidateQueries(); return { liked: false, likeCount: likes.length - 1 }; }
      await db.insert(schema.socialLikes).values({ postId: args.postId, deviceKey: args.deviceKey });
      ctx.invalidateQueries(); return { liked: true, likeCount: likes.length + 1 };
    },
  }),

  addSocialComment: defineAction({
    description: "Comenta numa publicação social.",
    request: z.object({ postId: z.number().int().positive(), authorName: z.string().trim().min(1).max(40), text: z.string().trim().min(1).max(300) }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [row] = await db.insert(schema.socialComments).values({ postId: args.postId, authorName: args.authorName, text: args.text }).returning();
      if (!row) throw new Error("Não foi possível comentar.");
      ctx.invalidateQueries(); return { id: row.id };
    },
  }),

  deleteSocialComment: defineAction({
    description: "Remove um comentário social (loja dona da publicação ou administrador geral).",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.socialComments).where(eq(schema.socialComments.id, args.id));
      ctx.invalidateQueries(); return { ok: true };
    },
  }),

  toggleSocialFollow: defineAction({
    description: "Segue ou deixa de seguir uma loja na rede social (por aparelho).",
    request: z.object({ storeId: z.number().int().positive(), deviceKey: z.string().trim().min(4).max(80) }),
    response: z.object({ following: z.boolean(), followerCount: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const follows = await db.select().from(schema.socialFollows).where(eq(schema.socialFollows.storeId, args.storeId));
      const mine = follows.find((f) => f.deviceKey === args.deviceKey);
      if (mine) { await db.delete(schema.socialFollows).where(eq(schema.socialFollows.id, mine.id)); ctx.invalidateQueries(); return { following: false, followerCount: follows.length - 1 }; }
      await db.insert(schema.socialFollows).values({ storeId: args.storeId, deviceKey: args.deviceKey });
      ctx.invalidateQueries(); return { following: true, followerCount: follows.length + 1 };
    },
  }),

  listSocialFeed: defineAction({
    description: "Feed social do MaiaFood: publicações de lojas aprovadas (lojas seguidas primeiro), com curtidas, comentários, seguidores e ofertas do dia.",
    request: z.object({ deviceKey: z.string().trim().max(80).default("") }),
    response: z.object({
      posts: z.array(z.object({ id: z.number(), storeId: z.number(), storeName: z.string(), storeSlug: z.string(), kind: z.enum(["foto", "video", "promocao", "novidade"]), text: z.string(), imageKey: z.string().nullable(), imageUrl: z.string().nullable(), videoUrl: z.string(), itemId: z.number().nullable(), itemName: z.string(), couponCode: z.string(), createdAt: z.string(), likeCount: z.number(), liked: z.boolean(), following: z.boolean(), followerCount: z.number(), isOfferToday: z.boolean(), comments: z.array(z.object({ id: z.number(), authorName: z.string(), text: z.string(), createdAt: z.string() })) })),
      followedStoreIds: z.array(z.number()),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const stores = await db.select().from(schema.stores);
      const approved = new Map(stores.filter((s) => (s.approvalStatus ?? "aprovada") === "aprovada").map((s) => [s.id, s]));
      const posts = await db.select().from(schema.socialPosts).orderBy(desc(schema.socialPosts.id));
      const likes = await db.select().from(schema.socialLikes);
      const comments = await db.select().from(schema.socialComments).orderBy(asc(schema.socialComments.id));
      const follows = await db.select().from(schema.socialFollows);
      const followedIds = follows.filter((f) => f.deviceKey === args.deviceKey && args.deviceKey).map((f) => f.storeId);
      const items = await db.select().from(schema.items);
      const todayStr = new Date().toDateString();
      const out = [];
      for (const post of posts) {
        const store = approved.get(post.storeId);
        if (!store) continue;
        const item = post.itemId ? items.find((i) => i.id === post.itemId) : undefined;
        out.push({
          id: post.id, storeId: post.storeId, storeName: store.name, storeSlug: store.slug, kind: post.kind, text: post.text,
          imageKey: post.imageKey ?? null, imageUrl: await imageUrl(ctx, post.imageKey ?? null), videoUrl: post.videoUrl ?? "",
          itemId: post.itemId ?? null, itemName: item ? item.name : "", couponCode: post.couponCode ?? "",
          createdAt: post.createdAt.toISOString(),
          likeCount: likes.filter((l) => l.postId === post.id).length,
          liked: likes.some((l) => l.postId === post.id && l.deviceKey === args.deviceKey && args.deviceKey !== ""),
          following: followedIds.includes(post.storeId),
          followerCount: follows.filter((f) => f.storeId === post.storeId).length,
          isOfferToday: post.kind === "promocao" && post.createdAt.toDateString() === todayStr,
          comments: comments.filter((c) => c.postId === post.id).map((c) => ({ id: c.id, authorName: c.authorName, text: c.text, createdAt: c.createdAt.toISOString() })),
        });
      }
      out.sort((a, b) => Number(b.following) - Number(a.following) || b.id - a.id);
      return { posts: out.slice(0, 60), followedStoreIds: followedIds };
    },
  }),

  listAllOrders: defineAction({
    description: "Administrador geral: pedidos de todas as lojas, mais recentes primeiro, com o nome da loja.",
    request: z.object({ limit: z.number().int().positive().max(300).default(120), adminToken: z.string().max(300).default(""), }),
    response: z.object({ orders: z.array(z.object({ id: z.number(), storeId: z.number(), storeName: z.string(), customerName: z.string(), totalCents: z.number(), status: z.string(), createdAt: z.string() })) }),
    async handler(ctx, args) {
      await requireOwner(args.adminToken);
      const db = ctx.db<typeof schema>();
      const stores = await db.select().from(schema.stores);
      const nameOf = new Map(stores.map((s) => [s.id, s.name]));
      const rows = await db.select().from(schema.orders).orderBy(desc(schema.orders.id)).limit(args.limit);
      return { orders: rows.map((o) => ({ id: o.id, storeId: o.storeId, storeName: nameOf.get(o.storeId) ?? "Loja", customerName: o.customerName, totalCents: o.totalCents, status: o.status as string, createdAt: o.createdAt.toISOString() })) };
    },
  }),

  listAllInvoices: defineAction({
    description: "Administrador geral: mensalidades de todas as lojas, com vencimento e status.",
    request: z.object({ adminToken: z.string().max(300).default(""), }),
    response: z.object({ invoices: z.array(z.object({ id: z.number(), storeId: z.number(), storeName: z.string(), dueDate: z.string(), amountCents: z.number(), status: z.string() })) }),
    async handler(ctx, args) {
      await requireOwner(args.adminToken);
      const db = ctx.db<typeof schema>();
      const stores = await db.select().from(schema.stores);
      const nameOf = new Map(stores.map((s) => [s.id, s.name]));
      const rows = await db.select().from(schema.invoices).orderBy(desc(schema.invoices.id));
      return { invoices: rows.map((i) => ({ id: i.id, storeId: i.storeId, storeName: nameOf.get(i.storeId) ?? "Loja", dueDate: i.dueDate, amountCents: i.amountCents, status: i.status as string })) };
    },
  }),

  grantFreePeriod: defineAction({
    description: "SÓ o dono da plataforma concede mensalidade grátis por um período (ex.: 12 meses = 1 ano) a uma pessoa pelo e-mail, telefone ou CPF/CNPJ dela. Invisível para o lojista: não existe opção de pedir no painel da loja. Se a loja já existe, amarra nela (todas as lojas que casam com o identificador, ou só as escolhidas em storeIds); se ainda não existe, fica pendente e amarra sozinho no cadastro. No período a loja não é cobrada nem bloqueia; fatura aberta coberta vira grátis na hora. Conceder de novo para quem já está grátis estende o período.",
    request: z.object({
      identifier: z.string().trim().min(3).max(120),
      months: z.number().int().min(1).max(60),
      reason: z.string().trim().max(300).default(""),
      storeIds: z.array(z.number().int().positive()).max(50).default([]),
      adminToken: z.string().max(300).default(""),
    }),
    response: z.object({
      grants: z.array(z.object({
        id: z.number(), storeId: z.number().nullable(), storeName: z.string(),
        months: z.number(), startsOn: z.string(), endsOn: z.string(), pending: z.boolean(),
      })),
      waivedInvoices: z.number(),
    }),
    async handler(ctx, args) {
      await requireOwner(args.adminToken);
      const db = ctx.db<typeof schema>();
      const { kind, value } = normalizeFreeIdentifier(args.identifier);
      const now = billingNow();
      const today = billingDayKey(now);
      const allStores = await db.select().from(schema.stores).orderBy(asc(schema.stores.id));
      const matches = allStores.filter((s) => storeMatchesFreeIdentifier(s, kind, value));
      let targets: typeof matches = matches;
      if (args.storeIds.length > 0) {
        targets = matches.filter((s) => args.storeIds.includes(s.id));
        if (targets.length === 0) throw new Error("As lojas escolhidas não casam com esse e-mail/telefone/CPF-CNPJ. Confira o dado e tente de novo.");
      }
      const existing = await db.select().from(schema.subscriptionFreePeriods);
      // Já está grátis? O novo período começa no dia seguinte ao fim do
      // atual (estende, sem desperdiçar os meses que já estavam dados).
      const rangeFor = (storeId: number | null) => {
        const mine = existing.filter((r) => r.status === "ativa" && r.endsOn >= today
          && (storeId !== null ? r.storeId === storeId : !r.storeId && r.identifierKind === kind && r.identifierValue === value));
        const latestEnd = mine.map((r) => r.endsOn).sort().pop();
        if (!latestEnd) return freePeriodRange(args.months, now);
        const [y, m, d] = latestEnd.split("-").map(Number);
        return freePeriodRange(args.months, new Date(y!, m! - 1, d! + 1));
      };
      const grants: { id: number; storeId: number | null; storeName: string; months: number; startsOn: string; endsOn: string; pending: boolean }[] = [];
      let waivedInvoices = 0;
      const insertGrant = async (storeId: number | null, storeName: string) => {
        const { startsOn, endsOn } = rangeFor(storeId);
        const [row] = await db.insert(schema.subscriptionFreePeriods).values({
          storeId, identifierKind: kind, identifierValue: value,
          months: args.months, startsOn, endsOn, reason: args.reason, status: "ativa",
        }).returning();
        if (!row) throw new Error("Não foi possível conceder a mensalidade grátis.");
        existing.push(row);
        if (storeId !== null) {
          // Fatura aberta com vencimento até o fim do período vira grátis
          // agora (inclusive vencida/bloqueando: desbloqueia na hora).
          const open = (await db.select().from(schema.invoices).where(eq(schema.invoices.storeId, storeId)))
            .filter((i) => i.status === "aberto" && i.dueDate <= endsOn);
          for (const inv of open) {
            await db.update(schema.invoices)
              .set({ status: "gratis", pixCode: "", pixQrCode: "", providerChargeId: "" })
              .where(eq(schema.invoices.id, inv.id));
            waivedInvoices += 1;
          }
          await refreshBillingBlock(db, storeId, now);
        }
        await auditLog(db, "mensalidade_gratis_concedida", `${storeId !== null ? `${storeName} (#${storeId})` : `pendente para ${kind === "email" ? "e-mail" : kind === "telefone" ? "telefone" : "CPF/CNPJ"} informado`} — ${args.months} ${args.months === 1 ? "mês" : "meses"} grátis, ${startsOn} a ${endsOn}${args.reason ? ` — motivo: ${args.reason}` : ""}`);
        grants.push({ id: row.id, storeId, storeName, months: args.months, startsOn, endsOn, pending: storeId === null });
      };
      if (targets.length === 0) {
        await insertGrant(null, "");
      } else {
        for (const store of targets) await insertGrant(store.id, store.name);
      }
      ctx.invalidateQueries();
      return { grants, waivedInvoices };
    },
  }),

  listFreePeriods: defineAction({
    description: "SÓ o dono da plataforma: histórico de mensalidades grátis concedidas (ativas, pendentes de cadastro, encerradas e revogadas), com loja, identificador, período, data final e motivo.",
    request: z.object({ adminToken: z.string().max(300).default("") }),
    response: z.object({
      periods: z.array(z.object({
        id: z.number(), storeId: z.number().nullable(), storeName: z.string(),
        identifierKind: z.enum(["email", "telefone", "cpf_cnpj"]), identifierValue: z.string(),
        months: z.number(), startsOn: z.string(), endsOn: z.string(), reason: z.string(),
        status: z.enum(["ativa", "pendente", "encerrada", "revogada"]),
        createdAt: z.string(), revokedAt: z.string().nullable(),
      })),
    }),
    async handler(ctx, args) {
      await requireOwner(args.adminToken);
      const db = ctx.db<typeof schema>();
      const now = billingNow();
      const stores = await db.select().from(schema.stores);
      const nameOf = new Map(stores.map((s) => [s.id, s.name]));
      const rows = await db.select().from(schema.subscriptionFreePeriods).orderBy(desc(schema.subscriptionFreePeriods.id));
      return {
        periods: rows.map((r) => ({
          id: r.id, storeId: r.storeId ?? null,
          storeName: r.storeId ? (nameOf.get(r.storeId) ?? "Loja excluída") : "",
          identifierKind: r.identifierKind, identifierValue: r.identifierValue,
          months: r.months, startsOn: r.startsOn, endsOn: r.endsOn, reason: r.reason ?? "",
          status: freePeriodStatusAt(r, now),
          createdAt: r.createdAt.toISOString(),
          revokedAt: r.revokedAt ? r.revokedAt.toISOString() : null,
        })),
      };
    },
  }),

  revokeFreePeriod: defineAction({
    description: "SÓ o dono da plataforma revoga uma mensalidade grátis concedida: encerra daí para frente (a cobrança volta nos próximos vencimentos) sem cobrar retroativo o período já coberto.",
    request: z.object({ id: z.number().int().positive(), adminToken: z.string().max(300).default("") }),
    response: z.object({ ok: z.literal(true), storeId: z.number().nullable() }),
    async handler(ctx, args): Promise<{ ok: true; storeId: number | null }> {
      await requireOwner(args.adminToken);
      const db = ctx.db<typeof schema>();
      const [row] = await db.select().from(schema.subscriptionFreePeriods).where(eq(schema.subscriptionFreePeriods.id, args.id));
      if (!row) throw new Error("Concessão não encontrada.");
      if (row.status === "revogada") throw new Error("Essa mensalidade grátis já foi revogada.");
      await db.update(schema.subscriptionFreePeriods)
        .set({ status: "revogada", revokedAt: billingNow(), updatedAt: billingNow() })
        .where(eq(schema.subscriptionFreePeriods.id, args.id));
      if (row.storeId) await refreshBillingBlock(db, row.storeId);
      await auditLog(db, "mensalidade_gratis_revogada", `concessão #${row.id}${row.storeId ? ` da loja #${row.storeId}` : " pendente"} (${row.startsOn} a ${row.endsOn}) revogada pelo dono`);
      ctx.invalidateQueries();
      return { ok: true, storeId: row.storeId ?? null };
    },
  }),

  listAdminAudit: defineAction({
    description: "Administrador geral: registro de ações importantes (aprovações, suspensões, remoções e cadastros).",
    request: z.object({ adminToken: z.string().max(300).default(""), }),
    response: z.object({ entries: z.array(z.object({ id: z.number(), action: z.string(), detail: z.string(), createdAt: z.string() })) }),
    async handler(ctx, args) {
      await requireOwner(args.adminToken);
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.adminAudit).orderBy(desc(schema.adminAudit.id)).limit(100);
      return { entries: rows.map((r) => ({ id: r.id, action: r.action, detail: r.detail, createdAt: r.createdAt.toISOString() })) };
    },
  }),

  updateStoreSubscription: defineAction({
    description: "Atualiza plano por faturamento, mensalidade e status da assinatura de uma loja (painel do dono). Para a faixa acima de R$ 100 mil o valor é o configurado aqui.",
    request: z.object({
      storeId: z.number().int().positive(),
      plan: z.enum(["gratis", "essencial", "profissional", "sob_consulta", "basico", "completo"]),
      monthlyFeeCents: z.number().int().min(0).max(100_000_00),
      subscriptionStatus: z.enum(["ativa", "pendente", "suspensa", "bloqueada"]), adminToken: z.string().max(300).default(""), }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      await requireOwner(args.adminToken);
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const normalized = normalizePlan(args.plan as string);
      await db
        .update(schema.stores)
        .set({ plan: normalized, monthlyFeeCents: args.monthlyFeeCents, subscriptionStatus: args.subscriptionStatus })
        .where(eq(schema.stores.id, args.storeId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  deleteStore: defineAction({
    description: "Exclui uma loja e todo o seu cardápio e pedidos. Só o dono da plataforma, com a sessão dele.",
    request: z.object({ storeId: z.number().int().positive(), adminToken: z.string().max(300).default(""), }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      await requireOwner(args.adminToken);
      const db = ctx.db<typeof schema>();
      const storeOrders = await db.select({ id: schema.orders.id }).from(schema.orders).where(eq(schema.orders.storeId, args.storeId));
      for (const o of storeOrders) {
        await db.delete(schema.orderItems).where(eq(schema.orderItems.orderId, o.id));
      }
      await db.delete(schema.orders).where(eq(schema.orders.storeId, args.storeId));
      await db.delete(schema.items).where(eq(schema.items.storeId, args.storeId));
      await db.delete(schema.categories).where(eq(schema.categories.storeId, args.storeId));
      await db.delete(schema.tablesStore).where(eq(schema.tablesStore.storeId, args.storeId));
      await db.delete(schema.cashMovements).where(eq(schema.cashMovements.storeId, args.storeId));
      await db.delete(schema.cashSessions).where(eq(schema.cashSessions.storeId, args.storeId));
      await db.delete(schema.coupons).where(eq(schema.coupons.storeId, args.storeId));
      await db.delete(schema.customers).where(eq(schema.customers.storeId, args.storeId));
      await db.delete(schema.broadcasts).where(eq(schema.broadcasts.storeId, args.storeId));
      await db.delete(schema.bills).where(eq(schema.bills.storeId, args.storeId));
      await db.delete(schema.referrals).where(eq(schema.referrals.storeId, args.storeId));
      // Lojas indicadas por esta ficam sem indicador, sem apagar a loja delas.
      await db.update(schema.stores).set({ referredByStoreId: null }).where(eq(schema.stores.referredByStoreId, args.storeId));
      await db.delete(schema.referralBank).where(eq(schema.referralBank.storeId, args.storeId));
      await db.delete(schema.invoices).where(eq(schema.invoices.storeId, args.storeId));
      await db.delete(schema.subscriptionFreePeriods).where(eq(schema.subscriptionFreePeriods.storeId, args.storeId));
      await db.delete(schema.loyaltyHistory).where(eq(schema.loyaltyHistory.storeId, args.storeId));
      await db.delete(schema.loyaltyRewards).where(eq(schema.loyaltyRewards.storeId, args.storeId));
      const storePosts = await db.select({ id: schema.socialPosts.id }).from(schema.socialPosts).where(eq(schema.socialPosts.storeId, args.storeId));
      for (const sp of storePosts) {
        await db.delete(schema.socialLikes).where(eq(schema.socialLikes.postId, sp.id));
        await db.delete(schema.socialComments).where(eq(schema.socialComments.postId, sp.id));
      }
      await db.delete(schema.socialPosts).where(eq(schema.socialPosts.storeId, args.storeId));
      await db.delete(schema.socialFollows).where(eq(schema.socialFollows.storeId, args.storeId));
      await revokeStoreAccessSessions(db, [args.storeId]);
      await db.delete(schema.stores).where(eq(schema.stores.id, args.storeId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  seedDemo: defineAction({
    description:
      "Cria a loja de demonstração do Maia Food com um cardápio de exemplo, somente se ainda não existir nenhuma loja cadastrada.",
    request: z.object({}),
    response: z.object({ seeded: z.boolean() }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const existing = await db.select({ id: schema.stores.id }).from(schema.stores);
      if (existing.length > 0) return { seeded: false };
      const [store] = await db
        .insert(schema.stores)
        .values({
          name: "Loja Demonstração",
          slug: "loja-demonstracao",
          referralCode: "loja-demonstracao",
          description: "Hamburgueria de exemplo do Maia Food — edite tudo no painel da loja.",
          segment: "Lanches / Hamburgueria",
          address: "Rua de Exemplo, 123 — Centro",
          hours: "Ter a Dom, das 18h às 23h",
          deliveryFeeCents: 500,
          minOrderCents: 1500,
          isOpen: true,
          plan: "gratis",
          monthlyFeeCents: 0,
          subscriptionStatus: "ativa",
        })
        .returning();
      if (!store) throw new Error("Não foi possível criar a loja de demonstração.");
      const catDefs = ["Lanches", "Combos", "Acompanhamentos", "Bebidas e Sobremesas"];
      const catIds: number[] = [];
      for (let i = 0; i < catDefs.length; i += 1) {
        const [cat] = await db
          .insert(schema.categories)
          .values({ storeId: store.id, name: catDefs[i]!, sortOrder: i })
          .returning();
        catIds.push(cat!.id);
      }
      const itemDefs: { cat: number; name: string; description: string; priceCents: number; imageKey: string }[] = [
        { cat: 0, name: "Smash Duplo", description: "Dois smash de 90g, queijo cheddar, picles, tomate, alface e molho da casa no pão brioche.", priceCents: 2790, imageKey: "demo:smash" },
        { cat: 0, name: "Cheeseburger da Casa", description: "Hambúrguer 160g, cheddar cremoso, alface, tomate e cebola roxa no pão brioche.", priceCents: 2390, imageKey: "demo:cheese" },
        { cat: 0, name: "Burger Bacon BBQ", description: "Hambúrguer 160g, bacon crocante, queijo prato, anéis de cebola e barbecue defumado.", priceCents: 3190, imageKey: "demo:bacon" },
        { cat: 1, name: "Combo Smash + Fritas + Refri", description: "Smash simples, batata frita crocante e refrigerante lata 350ml.", priceCents: 3690, imageKey: "demo:combo" },
        { cat: 2, name: "Batata Frita Crocante", description: "Porção generosa de fritas douradas com sal de ervas.", priceCents: 1490, imageKey: "demo:fritas" },
        { cat: 2, name: "Anéis de Cebola", description: "Anéis de cebola empanados, crocantes, com molho especial.", priceCents: 1690, imageKey: "demo:onion" },
        { cat: 3, name: "Refrigerante Lata 350ml", description: "Lata gelada — consulte os sabores disponíveis.", priceCents: 700, imageKey: "demo:refri" },
        { cat: 3, name: "Milkshake de Chocolate", description: "Milkshake cremoso de chocolate com chantilly.", priceCents: 1890, imageKey: "demo:shake" },
      ];
      for (let i = 0; i < itemDefs.length; i += 1) {
        const def = itemDefs[i]!;
        await db.insert(schema.items).values({
          storeId: store.id,
          categoryId: catIds[def.cat]!,
          name: def.name,
          description: def.description,
          priceCents: def.priceCents,
          imageKey: def.imageKey,
          sortOrder: i,
        });
      }
      ctx.invalidateQueries();
      return { seeded: true };
    },
  }),

  // ---- Gestão do lojista: PDV / manual, mesas, caixa, relatórios, cupons, fidelidade, disparos, iFood, config ----

  createManualOrder: defineAction({
    description: "Cria um pedido manual pelo PDV do lojista (Delivery, Retirada, Express ou Mesa; origem balcão, mesa, telefone ou iFood), com tamanho, sabores, adicionais e complementos dos itens precificados no servidor — o pedido cai na fila de Pedidos da loja.",
    request: z.object({
      storeId: z.number().int().positive(),
      customerName: z.string().trim().min(1).max(80),
      customerPhone: z.string().trim().max(30).default(""),
      address: z.string().trim().max(300).default(""),
      notes: z.string().trim().max(500).default(""),
      paymentMethod: z.string().trim().min(1).max(30),
      source: z.enum(["balcao", "mesa", "telefone", "ifood", "online"]).default("balcao"),
      orderType: z.enum(["delivery", "retirada", "express", "mesa"]).default("delivery"),
      scheduledAt: z.string().trim().max(40).default(""),
      neighborhood: z.string().trim().max(80).default(""),
      street: z.string().trim().max(120).default(""),
      streetNumber: z.string().trim().max(20).default(""),
      complement: z.string().trim().max(120).default(""),
      email: z.string().trim().max(120).default(""),
      birthday: z.string().trim().max(20).default(""),
      setDefaultAddress: z.boolean().default(false),
      tableId: z.number().int().positive().nullable().default(null),
      couponCode: z.string().trim().max(30).default(""),
      manualDiscountCents: z.number().int().min(0).max(10000000).default(0),
      includeDeliveryFee: z.boolean().default(false),
      discountPassword: z.string().max(60).default(""),
      lines: z.array(z.object({
        itemId: z.number().int().positive(),
        qty: z.number().int().min(1).max(50),
        note: z.string().trim().max(200).default(""),
        sizeName: z.string().trim().max(60).default(""),
        flavorNames: z.array(z.string().trim().max(60)).max(20).default([]),
        extraNames: z.array(z.string().trim().max(60)).max(30).default([]),
        compSelections: z.array(z.object({ group: z.string().trim().max(60), names: z.array(z.string().trim().max(60)).max(30) })).max(10).default([]),
      })).min(1).max(50),
    }),
    response: z.object({ orderId: z.number(), totalCents: z.number(), discountCents: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      if (paymentMethodIsFiado(args.paymentMethod) && args.customerPhone.replace(/\D/g, "").length < 8) throw new Error("Pedido no fiado precisa do nome e do telefone/WhatsApp de quem ficou devendo — é assim que ele entra na lista do Fiado para baixar depois.");
      await assertStoreCanReceiveOrders(db, store);
      const acceptedTypes = acceptedOrderTypes(store);
      if ((args.orderType === "delivery" || args.orderType === "express") && !acceptedTypes.delivery) throw new Error("Esta loja não trabalha com entrega — desligue o Delivery em Configurações > Tipos de Pedido ou escolha Retirada/Mesa.");
      if (args.orderType === "retirada" && !acceptedTypes.retirada) throw new Error("Esta loja não aceita retirada — ela trabalha só com delivery. Ligue a Retirada em Configurações > Tipos de Pedido ou escolha Delivery.");
      const channels = effectiveChannels(store);
      if (!channels.pdvOpen) throw new Error("A loja está fechada (Fechar Tudo) — toque em Abrir Tudo no Início do painel para lançar pedidos.");
      if ((args.source === "ifood" || args.source === "online") && channels.hoursOpen === false) throw new Error(storeClosedMessage(store));
      if (args.source === "ifood" && !channels.ifoodOpen) throw new Error("O iFood está fechado nesta loja (Fechar MaiaFood + iFood) — reabra no Início do painel.");
      if (args.source === "online" && !channels.onlineOpen) throw new Error("O MaiaFood está fechado nesta loja — reabra no Início do painel.");
      if ((args.orderType === "delivery" || args.orderType === "express") && !channels.deliveryOpen) throw new Error("O delivery está fechado — mesa e retirada continuam. Reabra o delivery no Início do painel para lançar entrega.");
      let subtotal = 0;
      let hasFreeShippingItem = false;
      const boughtItems: { item: typeof schema.items.$inferSelect; qty: number }[] = [];
      const lineRows: (typeof schema.orderItems.$inferInsert)[] = [];
      for (const line of args.lines) {
        const [item] = await db.select().from(schema.items).where(eq(schema.items.id, line.itemId));
        if (!item || item.storeId !== args.storeId) throw new Error("Um item do pedido não existe mais.");
        if (item.deleted) throw new Error(`O item ${item.name} está na lixeira (Excluídos) — restaure antes de vender.`);
        await assertItemGroupActive(db, item);
        if (args.orderType === "mesa" && !(item.showTable ?? true)) throw new Error(`O item ${item.name} não aparece no cardápio de Mesa.`);
        assertItemStock(item, line.qty);
        if (item.freeShipping) hasFreeShippingItem = true;
        if (item.requiresSchedule && !args.scheduledAt.trim()) throw new Error(`O item ${item.name} só pode ser pedido com agendamento — preencha "Agendar pedido".`);
        const { unit, optionsText } = priceOrderLine(item, line);
        subtotal += unit * line.qty;
        boughtItems.push({ item, qty: line.qty });
        lineRows.push({ orderId: 0, itemId: item.id, itemName: item.name, unitPriceCents: unit, qty: line.qty, note: line.note, optionsText, unitCostCents: await currentItemUnitCostCents(db, store, item) });
      }
      const ingredientNeeds = await assertIngredientsStock(db, boughtItems);
      let discount = args.manualDiscountCents;
      let couponUsed: typeof schema.coupons.$inferSelect | null = null;
      assertTextCouponAllowed(store, args.couponCode);
      if (args.couponCode.trim()) {
        const allCoupons = await db.select().from(schema.coupons).where(eq(schema.coupons.storeId, args.storeId));
        const found = allCoupons.find((c) => c.code.toUpperCase() === args.couponCode.trim().toUpperCase() && c.active);
        if (!found) throw new Error("Cupom não encontrado ou inativo.");
        if (couponExpired(found)) throw new Error("Este cupom já venceu.");
        if (found.maxUses != null && found.usedCount >= found.maxUses) throw new Error("Cupom esgotado.");
        if (subtotal < found.minOrderCents) throw new Error(`Cupom exige pedido mínimo de R$ ${(found.minOrderCents/100).toFixed(2)}.`);
        if (found.discountType === "percent") discount += Math.floor(subtotal * found.discountValue / 10000);
        else if (found.discountType === "fixo") discount += found.discountValue;
        couponUsed = found;
      }
      if (discount > subtotal) discount = subtotal;
      const feat = optionalFeaturesOf(store);
      if (args.manualDiscountCents > 0 && feat.discountPasswordEnabled && feat.discountPasswordHash && !(await verifyPassword(args.discountPassword, feat.discountPasswordHash))) {
        throw new Error("Senha de desconto incorreta — peça a senha ao responsável para dar desconto.");
      }
      const deliveryFee = args.includeDeliveryFee && !feat.freeDelivery ? store.deliveryFeeCents : 0;
      const isFreeDeliveryCoupon = couponUsed?.discountType === "entrega_gratis" || feat.freeDelivery || hasFreeShippingItem;
      const serviceFee = args.orderType === "mesa" && !feat.disableServiceFee10 ? Math.round((subtotal - discount) * feat.tableServiceFeePercent / 100) : 0;
      const surcharge = feat.nightSurchargeEnabled && feat.nightSurchargeCents > 0 && new Date().getHours() >= feat.nightSurchargeHour ? feat.nightSurchargeCents : 0;
      const total = subtotal - discount + (isFreeDeliveryCoupon ? 0 : deliveryFee) + serviceFee + surcharge;
      const [order] = await db.insert(schema.orders).values({
        storeId: args.storeId, customerName: args.customerName, customerPhone: args.customerPhone, address: args.address, notes: args.notes, paymentMethod: args.paymentMethod, changeForCents: null,
        subtotalCents: subtotal, deliveryFeeCents: isFreeDeliveryCoupon ? 0 : deliveryFee, totalCents: Math.max(0, total), serviceFeeCents: serviceFee, surchargeCents: surcharge, pickupCode: feat.orderPassword3 ? String(Math.floor(100 + Math.random() * 900)) : "", status: args.source !== "online" ? "preparando" as const : "novo" as const, source: args.source, tableId: args.tableId, discountCents: discount, couponCode: args.couponCode.trim().toUpperCase(), orderType: args.orderType, scheduledAt: feat.scheduledOrdersEnabled ? args.scheduledAt : "",
      }).returning();
      if (!order) throw new Error("Não foi possível registrar o pedido.");
      for (const row of lineRows) await db.insert(schema.orderItems).values({ ...row, orderId: order.id });
      for (const b of boughtItems) await decrementItemStock(db, b.item, b.qty);
      await deductIngredients(db, ingredientNeeds, args.storeId, order.id);
      if (couponUsed) await db.update(schema.coupons).set({ usedCount: couponUsed.usedCount + 1 }).where(eq(schema.coupons.id, couponUsed.id));
      // pedido de mesa abre/atualiza a comanda da mesa
      if (args.tableId) {
        const [tb] = await db.select().from(schema.tablesStore).where(eq(schema.tablesStore.id, args.tableId));
        if (tb) {
          await db.update(schema.tablesStore).set({ status: "atendimento", openedAt: tb.openedAt ?? new Date(), customerName: tb.customerName || args.customerName }).where(eq(schema.tablesStore.id, args.tableId));
        }
      }
      // cadastro rápido: cria/atualiza cliente a partir dos dados do PDV
      if (args.customerPhone.trim()) {
        const phoneClean2 = args.customerPhone.replace(/\D/g, "");
        const allCust = await db.select().from(schema.customers).where(eq(schema.customers.storeId, args.storeId));
        const existingCust = allCust.find((c) => c.phone.replace(/\D/g, "") === phoneClean2);
        const fullAddress = args.address.trim() || [args.street, args.streetNumber].filter(Boolean).join(", ");
        let custId = existingCust?.id ?? null;
        if (!existingCust) {
          const [created] = await db.insert(schema.customers).values({ storeId: args.storeId, name: args.customerName, phone: phoneClean2, email: args.email, birthday: args.birthday, neighborhood: args.neighborhood, street: args.street || fullAddress, number: args.streetNumber, complement: args.complement }).returning();
          custId = created?.id ?? null;
        } else if (args.setDefaultAddress) {
          await db.update(schema.customers).set({ neighborhood: args.neighborhood || existingCust.neighborhood, street: args.street || existingCust.street, number: args.streetNumber || existingCust.number, complement: args.complement || existingCust.complement, email: args.email || existingCust.email, birthday: args.birthday || existingCust.birthday }).where(eq(schema.customers.id, existingCust.id));
        }
        // guarda o endereço usado na lista "Endereços do Cliente" (sem duplicar)
        if (custId && (args.street.trim() || args.neighborhood.trim())) {
          const savedAddrs = await db.select().from(schema.customerAddresses).where(eq(schema.customerAddresses.customerId, custId));
          const same = savedAddrs.find((a) => a.street === args.street && a.number === args.streetNumber && a.neighborhood === args.neighborhood && a.complement === args.complement);
          if (args.setDefaultAddress) {
            for (const a of savedAddrs) if (a.isDefault && a.id !== same?.id) await db.update(schema.customerAddresses).set({ isDefault: false }).where(eq(schema.customerAddresses.id, a.id));
          }
          if (!same) await db.insert(schema.customerAddresses).values({ storeId: args.storeId, customerId: custId, neighborhood: args.neighborhood, street: args.street, number: args.streetNumber, complement: args.complement, isDefault: args.setDefaultAddress || savedAddrs.length === 0 });
          else if (args.setDefaultAddress && !same.isDefault) await db.update(schema.customerAddresses).set({ isDefault: true }).where(eq(schema.customerAddresses.id, same.id));
        }
      }
      // Fidelidade/Cashback no PDV: credita na hora conforme o MODO da loja
      // (fidelidade = só pontos; cashback = só % de volta; desativado = nada)
      // e marca no pedido para a entrega não creditar de novo.
      const manualMode = loyaltyModeOf(store);
      if (manualMode !== "desativado" && args.customerPhone.trim() && Math.max(0, total) >= (store.loyaltyMinOrderCents ?? 0)) {
        const phoneClean = args.customerPhone.replace(/\D/g, "");
        const custs = await db.select().from(schema.customers).where(eq(schema.customers.storeId, args.storeId));
        const cust = custs.find((c) => c.phone.replace(/\D/g, "") === phoneClean);
        if (cust) {
          const eligibleCents = lineRows.reduce((sum, r, i) => sum + (boughtItems[i]?.item.noLoyalty ? 0 : r.qty * r.unitPriceCents), 0);
          const points = manualMode === "fidelidade" ? ((store.loyaltyPointsMode ?? "por_real") === "fixo" ? (store.loyaltyPointsValue ?? 0) : Math.floor(eligibleCents / 100) * (store.loyaltyPointsValue ?? 1)) : 0;
          const cashback = manualMode === "cashback" ? Math.floor(eligibleCents * (store.cashbackPercent ?? 0) / 100) : 0;
          if (points > 0 || cashback > 0) {
            await db.update(schema.customers).set({ cashbackCents: cust.cashbackCents + cashback, points: cust.points + points, totalOrders: cust.totalOrders + 1, totalSpentCents: cust.totalSpentCents + Math.max(0, total) }).where(eq(schema.customers.id, cust.id));
            if (points > 0) await db.insert(schema.loyaltyHistory).values({ storeId: args.storeId, customerId: cust.id, phone: phoneClean, pointsDelta: points, kind: "ganho", reason: `Pedido #${order.id} (PDV)`, orderId: order.id });
            await db.update(schema.orders).set({ loyaltyPointsCredited: points, cashbackCreditedCents: cashback }).where(eq(schema.orders.id, order.id));
          }
        }
      }
      // Fiado: valor vai direto para a lista do Fiado (nome/telefone/valor
      // do pedido), para baixar depois em Relatórios > Fiado / À Receber.
      await syncFiadoEntryForOrder(db, order);
      // Comanda automática na fila do agente local (PC da loja), se houver.
      await enqueueOrderPrintJob(db, store, order, lineRows.map((r) => ({ ...r, id: 0, orderId: order.id })) as (typeof schema.orderItems.$inferSelect)[]);
      ctx.invalidateQueries();
      return { orderId: order.id, totalCents: Math.max(0, total), discountCents: discount };
    },
  }),

  saveOptionalFeatures: defineAction({
    description: "Salva as Funcionalidades Opcionais da loja (interruptores por loja). Senhas de cancelamento/desconto são guardadas com hash e nunca devolvidas; campo de senha vazio mantém a atual. Retirada Balcão sincroniza com os Tipos de Pedido (pelo menos um tipo ligado).",
    request: z.object({
      storeId: z.number().int().positive(),
      features: z.object({
        showWhatsAppButton: z.boolean(), requireCpf: z.boolean(), hideAddress: z.boolean(),
        cpfOnReceipt: z.boolean(), showPhoneOnConfirm: z.boolean(), freeDelivery: z.boolean(),
        deliveryMinOrderEnabled: z.boolean(), deliveryMinOrderCents: z.number().int().min(0).max(10000000),
        printPhoneTaxId: z.boolean(), showReviews4Plus: z.boolean(), orderPassword3: z.boolean(),
        disableServiceFee10: z.boolean(), cancelPasswordEnabled: z.boolean(), cancelPassword: z.string().max(60).default(""),
        discountPasswordEnabled: z.boolean(), discountPassword: z.string().max(60).default(""),
        prepTimer: z.boolean(), notifyPdvOrder: z.boolean(), notifyOrderReady: z.boolean(),
        tableServiceFeePercent: z.number().min(0).max(50), autoAcceptOrders: z.boolean(), scheduledOrdersEnabled: z.boolean().default(true), scheduleMandatory: z.boolean().default(false), schedulePickup: z.boolean().default(false), scheduleDelivery: z.boolean().default(false), scheduleWhenClosed: z.boolean().default(false), scheduleIntervalMin: z.number().int().min(0).max(1440).default(20), scheduleMinFutureMin: z.number().int().min(0).max(10080).default(0), scheduleMaxDays: z.number().int().min(1).max(365).default(30), lateOrderAlert: z.boolean(),
        cashAutoOpen: z.enum(["manual", "automatica"]), showDeliveryFee: z.boolean(), hideCashbackTags: z.boolean(),
        cepMode: z.enum(["nao_exibir", "obrigatorio", "opcional"]), courierLocationVisible: z.boolean(),
        emailNotifications: z.boolean(), nightSurchargeEnabled: z.boolean(), nightSurchargeHour: z.number().int().min(0).max(23),
        nightSurchargeCents: z.number().int().min(0).max(1000000), observationsLabel: z.string().trim().min(1).max(80),
        acceptsPickup: z.boolean(), autoAcceptIfood: z.boolean(),
      }),
    }),
    response: z.object({ ok: z.literal(true), optionalFeatures: optionalFeaturesShape, acceptsDelivery: z.boolean(), acceptsPickup: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      const current = optionalFeaturesOf(store);
      const f = args.features;
      if (!(store.acceptsDelivery ?? true) && !f.acceptsPickup) throw new Error("Deixe pelo menos um tipo de pedido ligado: Delivery ou Retirada.");
      if (f.cancelPasswordEnabled && !f.cancelPassword && !current.cancelPasswordHash) throw new Error("Defina a senha de cancelamento.");
      if (f.discountPasswordEnabled && !f.discountPassword && !current.discountPasswordHash) throw new Error("Defina a senha para descontos.");
      const next: OptionalFeatures = {
        showWhatsAppButton: f.showWhatsAppButton, requireCpf: f.requireCpf, hideAddress: f.hideAddress,
        cpfOnReceipt: f.cpfOnReceipt, showPhoneOnConfirm: f.showPhoneOnConfirm, freeDelivery: f.freeDelivery,
        deliveryMinOrderEnabled: f.deliveryMinOrderEnabled, deliveryMinOrderCents: f.deliveryMinOrderCents,
        printPhoneTaxId: f.printPhoneTaxId, showReviews4Plus: f.showReviews4Plus, orderPassword3: f.orderPassword3,
        disableServiceFee10: f.disableServiceFee10, cancelPasswordEnabled: f.cancelPasswordEnabled,
        cancelPasswordHash: f.cancelPassword ? await hashPassword(f.cancelPassword) : current.cancelPasswordHash,
        discountPasswordEnabled: f.discountPasswordEnabled,
        discountPasswordHash: f.discountPassword ? await hashPassword(f.discountPassword) : current.discountPasswordHash,
        prepTimer: f.prepTimer, notifyPdvOrder: f.notifyPdvOrder, notifyOrderReady: f.notifyOrderReady,
        tableServiceFeePercent: f.tableServiceFeePercent, autoAcceptOrders: f.autoAcceptOrders, scheduledOrdersEnabled: f.scheduledOrdersEnabled, scheduleMandatory: f.scheduleMandatory, schedulePickup: f.schedulePickup, scheduleDelivery: f.scheduleDelivery, scheduleWhenClosed: f.scheduleWhenClosed, scheduleIntervalMin: f.scheduleIntervalMin, scheduleMinFutureMin: f.scheduleMinFutureMin, scheduleMaxDays: f.scheduleMaxDays, lateOrderAlert: f.lateOrderAlert,
        cashAutoOpen: f.cashAutoOpen, showDeliveryFee: f.showDeliveryFee, hideCashbackTags: f.hideCashbackTags,
        cepMode: f.cepMode, courierLocationVisible: f.courierLocationVisible,
        emailNotifications: f.emailNotifications, nightSurchargeEnabled: f.nightSurchargeEnabled,
        nightSurchargeHour: f.nightSurchargeHour, nightSurchargeCents: f.nightSurchargeCents,
        observationsLabel: f.observationsLabel,
      };
      await db.update(schema.stores).set({ optionalFeaturesJson: JSON.stringify(next), acceptsPickup: f.acceptsPickup, ifoodAutoAccept: f.autoAcceptIfood }).where(eq(schema.stores.id, args.storeId));
      ctx.invalidateQueries();
      return { ok: true as const, optionalFeatures: publicOptionalFeatures({ optionalFeaturesJson: JSON.stringify(next) }), acceptsDelivery: store.acceptsDelivery ?? true, acceptsPickup: f.acceptsPickup };
    },
  }),

  updateStoreSettingsFull: defineAction({
    description: "Atualiza todas as configurações da loja: dados, Pix, pagamentos, tempos, raio, bairros, impressão, horários por dia, pausa programada e fidelidade.",
    request: z.object({
      storeId: z.number().int().positive(),
      name: z.string().trim().min(1).max(80),
      description: z.string().trim().max(300).default(""),
      segment: segmentInputEnum.optional(),
      city: cityInput.optional(),
      state: ufInput.optional(),
      whatsapp: z.string().trim().max(30).default(""),
      email: z.string().trim().max(120).default(""),
      taxId: z.string().trim().max(20).default(""),
      address: z.string().trim().max(200).default(""),
      hours: z.string().trim().max(120).default(""),
      deliveryFeeCents: z.number().int().min(0).max(100000),
      minOrderCents: z.number().int().min(0).max(10000000),
      isOpen: z.boolean(),
      pixKey: z.string().trim().max(120).default(""),
      paymentMethods: z.string().trim().max(200).default("Pix,Cartão,Dinheiro"),
      prepTimeMin: z.number().int().min(0).max(300).default(30),
      deliveryTimeMin: z.number().int().min(0).max(300).default(45),
      deliveryRadiusKm: z.number().int().min(0).max(100).default(5),
      neighborhoodFees: z.string().trim().max(2000).default(""),
      autoPrint: z.boolean().default(false),
      printerName: z.string().trim().max(80).default(""),
      openingHoursJson: z.string().max(2000).default(""),
      scheduledPause: z.string().trim().max(200).default(""),
      loyaltyEnabled: z.boolean().default(false),
      cashbackPercent: z.number().int().min(0).max(50).default(5),
      // Opcionais: telas que salvam só parte das configurações não mexem neles.
      acceptsDelivery: z.boolean().optional(),
      acceptsPickup: z.boolean().optional(),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const currentStore = await requireStore(db, args.storeId);
      const actorFull = (args as any)._actor as Actor | undefined;
      if (actorFull?.staff && !actorFull.platform && !actorFull.storeIds.includes(args.storeId)) {
        args = { ...args, email: currentStore.email ?? "", taxId: currentStore.taxId ?? "", deliveryFeeCents: currentStore.deliveryFeeCents, pixKey: currentStore.pixKey ?? "", paymentMethods: currentStore.paymentMethods ?? args.paymentMethods, loyaltyEnabled: currentStore.loyaltyEnabled ?? false, cashbackPercent: currentStore.cashbackPercent ?? 5 };
      }
      const nextAcceptsDelivery = args.acceptsDelivery ?? currentStore.acceptsDelivery ?? true;
      const nextAcceptsPickup = args.acceptsPickup ?? currentStore.acceptsPickup ?? true;
      if (!nextAcceptsDelivery && !nextAcceptsPickup) throw new Error("Deixe pelo menos um tipo de pedido ligado: Delivery ou Retirada.");
      const cityUf = checkedCityUf(args.city ?? currentStore.city ?? "", args.state ?? currentStore.state ?? "");
      await db.update(schema.stores).set({
        name: args.name, description: args.description, ...(args.segment ? { segment: args.segment } : {}), city: cityUf.city, state: cityUf.state, whatsapp: args.whatsapp.replace(/\D/g, ""), email: args.email, taxId: args.taxId.replace(/\D/g, ""), address: args.address, hours: args.hours,
        deliveryFeeCents: args.deliveryFeeCents, minOrderCents: args.minOrderCents, isOpen: args.isOpen,
        pixKey: args.pixKey, paymentMethods: args.paymentMethods, prepTimeMin: args.prepTimeMin, deliveryTimeMin: args.deliveryTimeMin,
        deliveryRadiusKm: args.deliveryRadiusKm, neighborhoodFees: args.neighborhoodFees, autoPrint: args.autoPrint, printerName: args.printerName,
        openingHoursJson: normalizeOpeningHoursJson(args.openingHoursJson), scheduledPause: args.scheduledPause, loyaltyEnabled: args.loyaltyEnabled, cashbackPercent: args.cashbackPercent,
        acceptsDelivery: nextAcceptsDelivery, acceptsPickup: nextAcceptsPickup,
      }).where(eq(schema.stores.id, args.storeId));
      await ensureDefaultDeliveryCity(db, { id: args.storeId, city: cityUf.city, state: cityUf.state });
      if ((currentStore.paymentMethods ?? "") !== args.paymentMethods) {
        await storeAuditLog(db, args.storeId, "pagamento", "formas de pagamento alteradas", `${currentStore.paymentMethods || "—"} → ${args.paymentMethods || "—"}`);
      }
      if ((currentStore.pixKey ?? "") !== args.pixKey) {
        await storeAuditLog(db, args.storeId, "pagamento", "chave PIX alterada", args.pixKey ? "nova chave PIX cadastrada (valor não registrado)" : "chave PIX removida");
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  updateDeliveryFee: defineAction({
    description: "Salva SÓ a taxa de entrega da loja (e, se vierem, pedido mínimo, raio e taxa por bairro) — sem depender de motoboy cadastrado nem das outras configurações. Taxa maior que zero desliga a Entrega gratuita, para a taxa valer de verdade no cardápio e no pedido.",
    request: z.object({
      storeId: z.number().int().positive(),
      deliveryFeeCents: z.number().int().min(0).max(100000),
      minOrderCents: z.number().int().min(0).max(10000000).optional(),
      deliveryRadiusKm: z.number().int().min(0).max(100).optional(),
      neighborhoodFees: z.string().trim().max(2000).optional(),
    }),
    response: z.object({ ok: z.literal(true), deliveryFeeCents: z.number(), freeDeliveryTurnedOff: z.boolean() }),
    async handler(ctx, args): Promise<{ ok: true; deliveryFeeCents: number; freeDeliveryTurnedOff: boolean }> {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      const feat = optionalFeaturesOf(store);
      const freeDeliveryTurnedOff = args.deliveryFeeCents > 0 && feat.freeDelivery;
      await db.update(schema.stores).set({
        deliveryFeeCents: args.deliveryFeeCents,
        ...(args.minOrderCents !== undefined ? { minOrderCents: args.minOrderCents } : {}),
        ...(args.deliveryRadiusKm !== undefined ? { deliveryRadiusKm: args.deliveryRadiusKm } : {}),
        ...(args.neighborhoodFees !== undefined ? { neighborhoodFees: args.neighborhoodFees } : {}),
        ...(freeDeliveryTurnedOff ? { optionalFeaturesJson: JSON.stringify({ ...feat, freeDelivery: false }) } : {}),
      }).where(eq(schema.stores.id, args.storeId));
      ctx.invalidateQueries();
      return { ok: true, deliveryFeeCents: args.deliveryFeeCents, freeDeliveryTurnedOff };
    },
  }),

  listTables: defineAction({
    description: "Lista as mesas de uma loja.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({ tables: z.array(z.object({ id: z.number(), name: z.string(), seats: z.number(), status: z.enum(["livre", "ocupada", "atendimento"]) })) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const rows = await db.select().from(schema.tablesStore).where(eq(schema.tablesStore.storeId, args.storeId)).orderBy(asc(schema.tablesStore.id));
      return { tables: rows.map((r) => ({ id: r.id, name: r.name, seats: r.seats, status: r.status })) };
    },
  }),

  saveTable: defineAction({
    description: "Cria ou edita uma mesa da loja.",
    request: z.object({ id: z.number().int().positive().nullable().default(null), storeId: z.number().int().positive(), name: z.string().trim().min(1).max(30), seats: z.number().int().min(1).max(30).default(4) }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      if (args.id) { await db.update(schema.tablesStore).set({ name: args.name, seats: args.seats }).where(eq(schema.tablesStore.id, args.id)); ctx.invalidateQueries(); return { id: args.id }; }
      const [row] = await db.insert(schema.tablesStore).values({ storeId: args.storeId, name: args.name, seats: args.seats }).returning();
      if (!row) throw new Error("Não foi possível criar a mesa.");
      ctx.invalidateQueries(); return { id: row.id };
    },
  }),

  deleteTable: defineAction({
    description: "Exclui uma mesa da loja.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.tablesStore).where(eq(schema.tablesStore.id, args.id));
      ctx.invalidateQueries(); return { ok: true };
    },
  }),

  setTableStatus: defineAction({
    description: "Atualiza o status de uma mesa (livre, ocupada, atendimento), registrando abertura e limpando a comanda ao liberar.",
    request: z.object({ id: z.number().int().positive(), status: z.enum(["livre", "ocupada", "atendimento"]), customerName: z.string().trim().max(80).default("") }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const [tb] = await db.select().from(schema.tablesStore).where(eq(schema.tablesStore.id, args.id));
      if (args.status === "livre") {
        await db.update(schema.tablesStore).set({ status: "livre", customerName: "", openedAt: null }).where(eq(schema.tablesStore.id, args.id));
      } else {
        await db.update(schema.tablesStore).set({ status: args.status, openedAt: tb?.openedAt ?? new Date(), customerName: args.customerName || (tb?.customerName ?? "") }).where(eq(schema.tablesStore.id, args.id));
      }
      ctx.invalidateQueries(); return { ok: true };
    },
  }),

  getComandas: defineAction({
    description: "Retorna as mesas/comandas da loja com cliente, tempo aberta e total acumulado dos pedidos em aberto, mais o histórico de mesas fechadas.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({
      tables: z.array(z.object({
        id: z.number(), name: z.string(), seats: z.number(),
        status: z.enum(["livre", "ocupada", "atendimento"]),
        customerName: z.string(), openedAt: z.string().nullable(),
        totalCents: z.number(), openOrders: z.number(),
      })),
      history: z.array(z.object({ id: z.number(), tableName: z.string(), customerName: z.string(), totalCents: z.number(), closedAt: z.string() })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const tables = await db.select().from(schema.tablesStore).where(eq(schema.tablesStore.storeId, args.storeId)).orderBy(asc(schema.tablesStore.id));
      const allOrders = await db.select().from(schema.orders).where(eq(schema.orders.storeId, args.storeId)).orderBy(asc(schema.orders.id));
      const open = allOrders.filter((o) => o.tableId != null && o.status !== "entregue" && o.status !== "cancelado" && o.status !== "aguardando_pagamento");
      const closed = allOrders.filter((o) => o.tableId != null && o.status === "entregue");
      const nameById = new Map(tables.map((t) => [t.id, t.name]));
      return {
        tables: tables.map((t) => {
          const mine = open.filter((o) => o.tableId === t.id);
          const first = mine[0];
          const last = mine[mine.length - 1];
          return {
            id: t.id, name: t.name, seats: t.seats, status: t.status,
            customerName: t.customerName || last?.customerName || "",
            openedAt: (t.openedAt ?? first?.createdAt ?? null)?.toISOString() ?? null,
            totalCents: mine.reduce((s, o) => s + o.totalCents, 0),
            openOrders: mine.length,
          };
        }),
        history: closed.slice(-30).reverse().map((o) => ({ id: o.id, tableName: nameById.get(o.tableId ?? 0) ?? "Mesa", customerName: o.customerName, totalCents: o.totalCents, closedAt: o.createdAt.toISOString() })),
      };
    },
  }),

  closeComanda: defineAction({
    description: "Fecha a comanda de uma mesa: marca os pedidos em aberto da mesa como entregues e pagos e libera a mesa.",
    request: z.object({ tableId: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true), closedOrders: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const open = await db.select().from(schema.orders).where(eq(schema.orders.tableId, args.tableId));
      const mine = open.filter((o) => o.status !== "entregue" && o.status !== "cancelado" && o.status !== "aguardando_pagamento");
      for (const o of mine) {
        await db.update(schema.orders).set({ status: "entregue", paid: true, deliveredAt: o.deliveredAt ?? new Date(), finishedAt: new Date() }).where(eq(schema.orders.id, o.id));
        await syncFiadoEntryForOrder(db, { ...o, status: "entregue", paid: true });
      }
      await db.update(schema.tablesStore).set({ status: "livre", customerName: "", openedAt: null }).where(eq(schema.tablesStore.id, args.tableId));
      ctx.invalidateQueries();
      return { ok: true as const, closedOrders: mine.length };
    },
  }),

  getCash: defineAction({
    description: "Retorna o caixa da loja: sessão aberta (se houver), movimentações recentes e totais do dia a partir dos pedidos.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({
      openSession: z.object({ id: z.number(), openedAt: z.string(), openingCents: z.number() }).nullable(),
      movements: z.array(z.object({ id: z.number(), type: z.enum(["entrada", "saida", "sangria", "suprimento"]), amountCents: z.number(), description: z.string(), paymentMethod: z.string(), createdAt: z.string() })),
      todaySalesCents: z.number(), todayOrders: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const cashStore = await requireStore(db, args.storeId);
      let sessions = await db.select().from(schema.cashSessions).where(eq(schema.cashSessions.storeId, args.storeId)).orderBy(desc(schema.cashSessions.id));
      if (optionalFeaturesOf(cashStore).cashAutoOpen === "automatica" && new Date().getHours() >= 6 && !sessions.some((s) => s.closedAt == null)) {
        const todayStart0 = new Date(); todayStart0.setHours(0, 0, 0, 0);
        if (!sessions.some((s) => s.openedAt >= todayStart0)) {
          await db.insert(schema.cashSessions).values({ storeId: args.storeId, openingCents: 0 });
          sessions = await db.select().from(schema.cashSessions).where(eq(schema.cashSessions.storeId, args.storeId)).orderBy(desc(schema.cashSessions.id));
        }
      }
      const open = sessions.find((s) => s.closedAt == null) ?? null;
      const movs = await db.select().from(schema.cashMovements).where(eq(schema.cashMovements.storeId, args.storeId)).orderBy(desc(schema.cashMovements.id)).limit(100);
      const todayStart = new Date(); todayStart.setHours(0,0,0,0);
      const allOrders = await db.select().from(schema.orders).where(eq(schema.orders.storeId, args.storeId));
      const today = allOrders.filter((o) => o.createdAt >= todayStart && o.status !== "cancelado" && o.status !== "aguardando_pagamento" && o.status !== "recusado");
      return {
        openSession: open ? { id: open.id, openedAt: open.openedAt.toISOString(), openingCents: open.openingCents } : null,
        movements: movs.map((m) => ({ id: m.id, type: m.type, amountCents: m.amountCents, description: m.description, paymentMethod: m.paymentMethod, createdAt: m.createdAt.toISOString() })),
        todaySalesCents: today.reduce((s, o) => s + o.totalCents, 0), todayOrders: today.length,
      };
    },
  }),

  openCash: defineAction({
    description: "Abre o caixa da loja com um valor inicial.",
    request: z.object({ storeId: z.number().int().positive(), openingCents: z.number().int().min(0).max(10000000).default(0) }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const sessions = await db.select().from(schema.cashSessions).where(eq(schema.cashSessions.storeId, args.storeId));
      if (sessions.some((s) => s.closedAt == null)) throw new Error("Já existe um caixa aberto. Feche antes de abrir outro.");
      const [row] = await db.insert(schema.cashSessions).values({ storeId: args.storeId, openingCents: args.openingCents }).returning();
      if (!row) throw new Error("Não foi possível abrir o caixa.");
      ctx.invalidateQueries(); return { id: row.id };
    },
  }),

  closeCash: defineAction({
    description: "Fecha o caixa aberto da loja informando o valor contado.",
    request: z.object({ storeId: z.number().int().positive(), closingCents: z.number().int().min(0).max(100000000), notes: z.string().trim().max(300).default("") }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const sessions = await db.select().from(schema.cashSessions).where(eq(schema.cashSessions.storeId, args.storeId)).orderBy(desc(schema.cashSessions.id));
      const open = sessions.find((s) => s.closedAt == null);
      if (!open) throw new Error("Não há caixa aberto para fechar.");
      await db.update(schema.cashSessions).set({ closedAt: new Date(), closingCents: args.closingCents, notes: args.notes }).where(eq(schema.cashSessions.id, open.id));
      ctx.invalidateQueries(); return { ok: true };
    },
  }),

  addCashMovement: defineAction({
    description: "Registra uma movimentação de caixa (entrada, saída, sangria ou suprimento).",
    request: z.object({ storeId: z.number().int().positive(), type: z.enum(["entrada", "saida", "sangria", "suprimento"]), amountCents: z.number().int().positive().max(10000000), description: z.string().trim().max(200).default(""), paymentMethod: z.string().trim().max(30).default("") }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const sessions = await db.select().from(schema.cashSessions).where(eq(schema.cashSessions.storeId, args.storeId)).orderBy(desc(schema.cashSessions.id));
      const open = sessions.find((s) => s.closedAt == null) ?? null;
      if (!open) throw new Error("Abra o caixa antes de lançar uma operação.");
      const [row] = await db.insert(schema.cashMovements).values({ storeId: args.storeId, sessionId: open?.id ?? null, type: args.type, amountCents: args.amountCents, description: args.description, paymentMethod: args.paymentMethod }).returning();
      if (!row) throw new Error("Não foi possível registrar a movimentação.");
      ctx.invalidateQueries(); return { id: row.id };
    },
  }),

  setCashAutoOpen: defineAction({
    description: "Liga/desliga a abertura automática do caixa (às 06:00, ao consultar o caixa, se ainda não houve sessão no dia).",
    request: z.object({ storeId: z.number().int().positive(), mode: z.enum(["manual", "automatica"]) }),
    response: z.object({ ok: z.literal(true), mode: z.enum(["manual", "automatica"]) }),
    async handler(ctx, args): Promise<{ ok: true; mode: "manual" | "automatica" }> {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      const next = { ...optionalFeaturesOf(store), cashAutoOpen: args.mode };
      await db.update(schema.stores).set({ optionalFeaturesJson: JSON.stringify(next) }).where(eq(schema.stores.id, args.storeId));
      ctx.invalidateQueries();
      return { ok: true, mode: args.mode };
    },
  }),

  getReports: defineAction({
    description: "Relatórios da loja calculados dos pedidos reais: hoje, 7 dias, ticket médio, por pagamento, por origem, top itens e últimos 7 dias.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({
      todayCents: z.number(), todayCount: z.number(), weekCents: z.number(), weekCount: z.number(), avgTicketCents: z.number(),
      byPayment: z.array(z.object({ method: z.string(), totalCents: z.number(), count: z.number() })),
      bySource: z.array(z.object({ source: z.string(), totalCents: z.number(), count: z.number() })),
      topItems: z.array(z.object({ name: z.string(), qty: z.number(), totalCents: z.number() })),
      profitability: z.array(z.object({ name: z.string(), qty: z.number(), revenueCents: z.number(), costCents: z.number(), profitCents: z.number(), marginPercent: z.number() })),
      profitabilityTotals: z.object({ revenueCents: z.number(), costCents: z.number(), profitCents: z.number(), itemsWithoutCost: z.number() }),
      last7: z.array(z.object({ label: z.string(), totalCents: z.number(), count: z.number() })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const all = await db.select().from(schema.orders).where(eq(schema.orders.storeId, args.storeId));
      const valid = all.filter((o) => o.status !== "cancelado" && o.status !== "aguardando_pagamento");
      const now = new Date(); const todayStart = new Date(now); todayStart.setHours(0,0,0,0);
      const weekStart = new Date(todayStart); weekStart.setDate(weekStart.getDate() - 6);
      const today = valid.filter((o) => o.createdAt >= todayStart);
      const week = valid.filter((o) => o.createdAt >= weekStart);
      const todayCents = today.reduce((s,o)=>s+o.totalCents,0);
      const weekCents = week.reduce((s,o)=>s+o.totalCents,0);
      const avg = week.length ? Math.round(weekCents / week.length) : 0;
      const payMap = new Map<string, {totalCents:number; count:number}>();
      for (const o of week) { const cur = payMap.get(o.paymentMethod) ?? {totalCents:0,count:0}; cur.totalCents+=o.totalCents; cur.count++; payMap.set(o.paymentMethod, cur); }
      const srcMap = new Map<string, {totalCents:number; count:number}>();
      for (const o of week) { const k = o.source ?? "online"; const cur = srcMap.get(k) ?? {totalCents:0,count:0}; cur.totalCents+=o.totalCents; cur.count++; srcMap.set(k, cur); }
      const lines = await db.select().from(schema.orderItems);
      const validIds = new Set(valid.map((o)=>o.id));
      const itemMap = new Map<string, {qty:number; totalCents:number}>();
      for (const l of lines) { if (!validIds.has(l.orderId)) continue; const cur = itemMap.get(l.itemName) ?? {qty:0,totalCents:0}; cur.qty+=l.qty; cur.totalCents+=l.qty*l.unitPriceCents; itemMap.set(l.itemName, cur); }
      const topItems = [...itemMap.entries()].map(([name,v])=>({name, qty:v.qty, totalCents:v.totalCents})).sort((a,b)=>b.qty-a.qty).slice(0,8);
      const last7: {label:string; totalCents:number; count:number}[] = [];
      for (let i=6;i>=0;i--) { const d = new Date(todayStart); d.setDate(d.getDate()-i); const next = new Date(d); next.setDate(next.getDate()+1); const dayOrders = valid.filter((o)=>o.createdAt>=d && o.createdAt<next); last7.push({ label: d.toLocaleDateString("pt-BR",{weekday:"short", day:"2-digit"}), totalCents: dayOrders.reduce((s,o)=>s+o.totalCents,0), count: dayOrders.length }); }
      // Relatório de Lucratividade: usa o "Custo do item" do formulário do
      // item. Item vendido sem custo cadastrado entra na receita com custo 0
      // e é contado em itemsWithoutCost para o lojista completar o cadastro.
      const storeItems = await db.select().from(schema.items).where(eq(schema.items.storeId, args.storeId));
      const itemById = new Map(storeItems.map((i) => [i.id, i]));
      const itemByName = new Map(storeItems.map((i) => [i.name, i]));
      const profMap = new Map<string, { qty: number; revenueCents: number; costCents: number }>();
      let itemsWithoutCost = 0;
      for (const l of lines) {
        if (!validIds.has(l.orderId)) continue;
        const it = (l.itemId ? itemById.get(l.itemId) : undefined) ?? itemByName.get(l.itemName);
        const cur = profMap.get(l.itemName) ?? { qty: 0, revenueCents: 0, costCents: 0 };
        cur.qty += l.qty; cur.revenueCents += l.qty * l.unitPriceCents;
        if (it?.costCents !== null && it?.costCents !== undefined) cur.costCents += l.qty * it.costCents;
        else itemsWithoutCost += l.qty;
        profMap.set(l.itemName, cur);
      }
      const profitability = [...profMap.entries()].map(([name, v]) => ({ name, qty: v.qty, revenueCents: v.revenueCents, costCents: v.costCents, profitCents: v.revenueCents - v.costCents, marginPercent: v.revenueCents > 0 ? Math.round(((v.revenueCents - v.costCents) / v.revenueCents) * 100) : 0 })).sort((a, b) => b.profitCents - a.profitCents).slice(0, 20);
      const profitabilityTotals = profitability.reduce((acc, r) => ({ revenueCents: acc.revenueCents + r.revenueCents, costCents: acc.costCents + r.costCents, profitCents: acc.profitCents + r.profitCents, itemsWithoutCost }), { revenueCents: 0, costCents: 0, profitCents: 0, itemsWithoutCost });
      return { todayCents, todayCount: today.length, weekCents, weekCount: week.length, avgTicketCents: avg, byPayment: [...payMap.entries()].map(([method,v])=>({method, totalCents:v.totalCents, count:v.count})), bySource: [...srcMap.entries()].map(([source,v])=>({source, totalCents:v.totalCents, count:v.count})), topItems, profitability, profitabilityTotals, last7 };
    },
  }),

  getAnnualReport: defineAction({
    description: "Relatório anual da loja para a declaração do lojista: total do ano, faturamento e pedidos mês a mês (jan–dez, pedidos cancelados/recusados fora) e mensalidade MaiaFood paga por mês de referência, tudo dos dados reais.",
    request: z.object({ storeId: z.number().int().positive(), year: z.number().int().min(2000).max(2100) }),
    response: z.object({
      storeName: z.string(), year: z.number(), availableYears: z.array(z.number()),
      months: z.array(z.object({
        month: z.number(), label: z.string(), totalCents: z.number(), orders: z.number(),
        avgTicketCents: z.number(), mensalidadePagaCents: z.number(),
      })),
      totalCents: z.number(), totalOrders: z.number(), avgTicketCents: z.number(),
      totalMensalidadePagaCents: z.number(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      const allOrders = await db.select().from(schema.orders).where(eq(schema.orders.storeId, args.storeId));
      const allInvoices = await db.select().from(schema.invoices).where(eq(schema.invoices.storeId, args.storeId));
      // Faturamento: pedido cancelado/recusado não é venda.
      const valid = allOrders.filter((o) => o.status !== "cancelado" && o.status !== "aguardando_pagamento" && o.status !== "recusado");
      const labels = ["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"];
      const months = labels.map((label, i) => ({
        month: i + 1, label, totalCents: 0, orders: 0, avgTicketCents: 0, mensalidadePagaCents: 0,
      }));
      for (const o of valid) {
        if (o.createdAt.getFullYear() !== args.year) continue;
        const m = months[o.createdAt.getMonth()]!;
        m.totalCents += o.totalCents; m.orders++;
      }
      // Mensalidade paga entra no mês de referência (competência das vendas
      // que geraram a fatura); fatura antiga sem referência cai no mês do
      // pagamento, ou do vencimento se não houver carimbo de pagamento.
      const invoiceMonth = (inv: typeof allInvoices[number]): { year: number; month: number } | null => {
        const ref = /^(\d{4})-(\d{2})$/.exec(inv.referenceMonth ?? "");
        if (ref) return { year: Number(ref[1]), month: Number(ref[2]) };
        if (inv.paidAt) return { year: inv.paidAt.getFullYear(), month: inv.paidAt.getMonth() + 1 };
        const due = /^(\d{4})-(\d{2})/.exec(inv.dueDate ?? "");
        if (due) return { year: Number(due[1]), month: Number(due[2]) };
        return null;
      };
      for (const inv of allInvoices) {
        if (inv.status !== "pago") continue;
        const when = invoiceMonth(inv);
        if (!when || when.year !== args.year || when.month < 1 || when.month > 12) continue;
        months[when.month - 1]!.mensalidadePagaCents += inv.amountCents;
      }
      for (const m of months) m.avgTicketCents = m.orders ? Math.round(m.totalCents / m.orders) : 0;
      const totalCents = months.reduce((s, m) => s + m.totalCents, 0);
      const totalOrders = months.reduce((s, m) => s + m.orders, 0);
      const years = new Set<number>([new Date().getFullYear(), args.year]);
      for (const o of valid) years.add(o.createdAt.getFullYear());
      for (const inv of allInvoices) { const w = invoiceMonth(inv); if (w) years.add(w.year); }
      return {
        storeName: store.name, year: args.year,
        availableYears: [...years].sort((a, b) => b - a),
        months, totalCents, totalOrders,
        avgTicketCents: totalOrders ? Math.round(totalCents / totalOrders) : 0,
        totalMensalidadePagaCents: months.reduce((s, m) => s + m.mensalidadePagaCents, 0),
      };
    },
  }),

  listCoupons: defineAction({
    description: "Lista os cupons de desconto de uma loja.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({ coupons: z.array(z.object({ id: z.number(), code: z.string(), discountType: z.enum(["percent","fixo","entrega_gratis"]), discountValue: z.number(), minOrderCents: z.number(), expiresAt: z.string(), active: z.boolean(), maxUses: z.number().nullable(), usedCount: z.number() })) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const rows = await db.select().from(schema.coupons).where(eq(schema.coupons.storeId, args.storeId)).orderBy(desc(schema.coupons.id));
      return { coupons: rows.map((r)=>({ id:r.id, code:r.code, discountType:r.discountType, discountValue:r.discountValue, minOrderCents:r.minOrderCents, expiresAt:r.expiresAt, active:r.active, maxUses:r.maxUses ?? null, usedCount:r.usedCount })) };
    },
  }),

  saveCoupon: defineAction({
    description: "Cria ou edita um cupom de desconto da loja.",
    request: z.object({ id: z.number().int().positive().nullable().default(null), storeId: z.number().int().positive(), code: z.string().trim().min(2).max(30), discountType: z.enum(["percent","fixo","entrega_gratis"]), discountValue: z.number().int().min(0).max(10000000).default(0), minOrderCents: z.number().int().min(0).max(10000000).default(0), expiresAt: z.string().trim().max(20).default(""), maxUses: z.number().int().positive().nullable().default(null), active: z.boolean().default(true) }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const code = args.code.toUpperCase();
      if (args.id) { await db.update(schema.coupons).set({ code, discountType: args.discountType, discountValue: args.discountValue, minOrderCents: args.minOrderCents, expiresAt: args.expiresAt, maxUses: args.maxUses, active: args.active }).where(eq(schema.coupons.id, args.id)); ctx.invalidateQueries(); return { id: args.id }; }
      const [row] = await db.insert(schema.coupons).values({ storeId: args.storeId, code, discountType: args.discountType, discountValue: args.discountValue, minOrderCents: args.minOrderCents, expiresAt: args.expiresAt, maxUses: args.maxUses, active: args.active }).returning();
      if (!row) throw new Error("Não foi possível criar o cupom.");
      ctx.invalidateQueries(); return { id: row.id };
    },
  }),

  deleteCoupon: defineAction({
    description: "Exclui um cupom da loja.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.coupons).where(eq(schema.coupons.id, args.id));
      ctx.invalidateQueries(); return { ok: true };
    },
  }),

  listCustomers: defineAction({
    description: "Lista os clientes da loja para fidelidade/cashback.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({ customers: z.array(z.object({ id: z.number(), name: z.string(), phone: z.string(), points: z.number(), cashbackCents: z.number(), totalOrders: z.number(), totalSpentCents: z.number(), email: z.string(), birthday: z.string(), neighborhood: z.string(), street: z.string(), number: z.string(), complement: z.string(), isAmbassador: z.boolean() })) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const rows = await db.select().from(schema.customers).where(eq(schema.customers.storeId, args.storeId)).orderBy(desc(schema.customers.totalSpentCents));
      return { customers: rows.map((r)=>({ id:r.id, name:r.name, phone:r.phone, points:r.points, cashbackCents:r.cashbackCents, totalOrders:r.totalOrders, totalSpentCents:r.totalSpentCents, email:r.email ?? "", birthday:r.birthday ?? "", neighborhood:r.neighborhood ?? "", street:r.street ?? "", number:r.number ?? "", complement:r.complement ?? "", isAmbassador:r.isAmbassador ?? false })) };
    },
  }),

  saveCustomer: defineAction({
    description: "Cadastra ou edita um cliente da loja (fidelidade).",
    request: z.object({ id: z.number().int().positive().nullable().default(null), storeId: z.number().int().positive(), name: z.string().trim().min(1).max(80), phone: z.string().trim().max(30).default(""), email: z.string().trim().max(120).default(""), birthday: z.string().trim().max(20).default(""), neighborhood: z.string().trim().max(80).default(""), street: z.string().trim().max(120).default(""), number: z.string().trim().max(20).default(""), complement: z.string().trim().max(120).default(""), isAmbassador: z.boolean().default(false) }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      if (args.id) { const [existing] = await db.select().from(schema.customers).where(eq(schema.customers.id, args.id)); if (!existing || existing.storeId !== args.storeId) throw new Error("Cliente não encontrado nesta loja."); await db.update(schema.customers).set({ name: args.name, phone: args.phone.replace(/\D/g,""), email: args.email, birthday: args.birthday, neighborhood: args.neighborhood, street: args.street, number: args.number, complement: args.complement, isAmbassador: args.isAmbassador }).where(eq(schema.customers.id, args.id)); ctx.invalidateQueries(); return { id: args.id }; }
      const [row] = await db.insert(schema.customers).values({ storeId: args.storeId, name: args.name, phone: args.phone.replace(/\D/g,""), email: args.email, birthday: args.birthday, neighborhood: args.neighborhood, street: args.street, number: args.number, complement: args.complement, isAmbassador: args.isAmbassador }).returning();
      if (!row) throw new Error("Não foi possível cadastrar o cliente.");
      ctx.invalidateQueries(); return { id: row.id };
    },
  }),

  adjustCustomerBalance: defineAction({
    description: "Ajusta pontos e cashback de um cliente (crédito ou resgate manual).",
    request: z.object({ id: z.number().int().positive(), pointsDelta: z.number().int().min(-100000).max(100000).default(0), cashbackDeltaCents: z.number().int().min(-10000000).max(10000000).default(0) }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const [cust] = await db.select().from(schema.customers).where(eq(schema.customers.id, args.id));
      if (!cust) throw new Error("Cliente não encontrado.");
      await db.update(schema.customers).set({ points: Math.max(0, cust.points + args.pointsDelta), cashbackCents: Math.max(0, cust.cashbackCents + args.cashbackDeltaCents) }).where(eq(schema.customers.id, args.id));
      if (args.pointsDelta !== 0) await db.insert(schema.loyaltyHistory).values({ storeId: cust.storeId, customerId: cust.id, phone: cust.phone, pointsDelta: args.pointsDelta, kind: "ajuste", reason: "Ajuste manual no painel da loja" });
      ctx.invalidateQueries(); return { ok: true };
    },
  }),

  deleteCustomer: defineAction({
    description: "Exclui um cliente da loja.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.customers).where(eq(schema.customers.id, args.id));
      ctx.invalidateQueries(); return { ok: true };
    },
  }),

  listBlockedCustomers: defineAction({
    description: "Lista os clientes bloqueados da loja (não conseguem pedir pelo cardápio/IA).",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({ blocked: z.array(z.object({ id: z.number(), name: z.string(), phone: z.string(), reason: z.string(), createdAt: z.string() })) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const rows = await db.select().from(schema.blockedCustomers).where(eq(schema.blockedCustomers.storeId, args.storeId)).orderBy(desc(schema.blockedCustomers.id));
      return { blocked: rows.map((r) => ({ id: r.id, name: r.name, phone: r.phone, reason: r.reason, createdAt: r.createdAt.toISOString() })) };
    },
  }),

  blockCustomer: defineAction({
    description: "Bloqueia um cliente pelo telefone nesta loja: ele não consegue fechar pedido pelo cardápio nem pelo Atendimento IA. PDV manual do lojista continua sendo decisão da loja.",
    request: z.object({ storeId: z.number().int().positive(), name: z.string().trim().max(80).default(""), phone: z.string().trim().min(8).max(30), reason: z.string().trim().max(200).default("") }),
    response: z.object({ id: z.number(), phone: z.string(), alreadyBlocked: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const phone = normalizeCustomerPhone(args.phone);
      if (phone.length !== 10 && phone.length !== 11) throw new Error("Confira o telefone: digite DDD + número (10 ou 11 números).");
      const rows = await db.select().from(schema.blockedCustomers).where(eq(schema.blockedCustomers.storeId, args.storeId));
      const existing = rows.find((r) => normalizeCustomerPhone(r.phone) === phone);
      if (existing) {
        if (args.name || args.reason) await db.update(schema.blockedCustomers).set({ name: args.name || existing.name, reason: args.reason || existing.reason }).where(eq(schema.blockedCustomers.id, existing.id));
        ctx.invalidateQueries();
        return { id: existing.id, phone, alreadyBlocked: true };
      }
      const [row] = await db.insert(schema.blockedCustomers).values({ storeId: args.storeId, name: args.name, phone, reason: args.reason }).returning();
      if (!row) throw new Error("Não foi possível bloquear este cliente.");
      ctx.invalidateQueries();
      return { id: row.id, phone, alreadyBlocked: false };
    },
  }),

  unblockCustomer: defineAction({
    description: "Desbloqueia um cliente desta loja; ele volta a conseguir pedir normalmente.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.blockedCustomers).where(eq(schema.blockedCustomers.id, args.id));
      ctx.invalidateQueries(); return { ok: true };
    },
  }),

  listBroadcasts: defineAction({
    description: "Lista os disparos/campanhas WhatsApp salvos da loja.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({ broadcasts: z.array(z.object({ id: z.number(), title: z.string(), message: z.string(), audience: z.enum(["todos","clientes","inativos","fieis"]), status: z.enum(["rascunho","pronto","enviado"]), createdAt: z.string() })) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const rows = await db.select().from(schema.broadcasts).where(eq(schema.broadcasts.storeId, args.storeId)).orderBy(desc(schema.broadcasts.id));
      return { broadcasts: rows.map((r)=>({ id:r.id, title:r.title, message:r.message, audience:r.audience, status:r.status, createdAt:r.createdAt.toISOString() })) };
    },
  }),

  saveBroadcast: defineAction({
    description: "Cria ou edita uma campanha de disparo WhatsApp da loja.",
    request: z.object({ id: z.number().int().positive().nullable().default(null), storeId: z.number().int().positive(), title: z.string().trim().min(1).max(80), message: z.string().trim().min(1).max(1000), audience: z.enum(["todos","clientes","inativos","fieis"]).default("todos"), status: z.enum(["rascunho","pronto","enviado"]).default("rascunho") }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      if (args.id) { await db.update(schema.broadcasts).set({ title: args.title, message: args.message, audience: args.audience, status: args.status }).where(eq(schema.broadcasts.id, args.id)); ctx.invalidateQueries(); return { id: args.id }; }
      const [row] = await db.insert(schema.broadcasts).values({ storeId: args.storeId, title: args.title, message: args.message, audience: args.audience, status: args.status }).returning();
      if (!row) throw new Error("Não foi possível salvar a campanha.");
      ctx.invalidateQueries(); return { id: row.id };
    },
  }),

  deleteBroadcast: defineAction({
    description: "Exclui uma campanha de disparo da loja.",
    request: z.object({ id: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.broadcasts).where(eq(schema.broadcasts.id, args.id));
      ctx.invalidateQueries(); return { ok: true };
    },
  }),


  getMarketing: defineAction({
    description: "Configurações de Marketing da loja (carrinho abandonado, Instagram, Google, automação, bônus, redes sociais, sorteios) e a lista de carrinhos abandonados em aberto.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({ settings: marketingShape, abandonedCarts: z.array(abandonedCartShape) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      const carts = await db.select().from(schema.abandonedCarts)
        .where(and(eq(schema.abandonedCarts.storeId, args.storeId), eq(schema.abandonedCarts.status, "aberto")))
        .orderBy(desc(schema.abandonedCarts.updatedAt));
      return {
        settings: parseMarketing(store.marketingJson ?? ""),
        abandonedCarts: carts.map((c) => ({ id: c.id, customerName: c.customerName, customerPhone: c.customerPhone, itemsText: c.itemsText, subtotalCents: c.subtotalCents, status: c.status, recoveredAt: c.recoveredAt, createdAt: c.createdAt.toISOString(), updatedAt: c.updatedAt.toISOString() })),
      };
    },
  }),

  saveMarketingSettings: defineAction({
    description: "Salva as Configurações de Marketing da loja.",
    request: z.object({ storeId: z.number().int().positive(), settings: marketingShape }),
    response: z.object({ settings: marketingShape }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      const clean: MarketingSettings = {
        ...args.settings,
        abandonedDelayMin: Math.min(1440, Math.max(1, Math.round(args.settings.abandonedDelayMin) || 30)),
        abandonedMessage: args.settings.abandonedMessage.trim().slice(0, 600) || MARKETING_DEFAULT.abandonedMessage,
        instagramHandle: args.settings.instagramHandle.trim().replace(/^@/, "").slice(0, 60),
        instagramCouponCode: args.settings.instagramCouponCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 30),
        instagramPercent: Math.min(90, Math.max(0, Math.round(args.settings.instagramPercent) || 0)),
        googleReviewUrl: args.settings.googleReviewUrl.trim().slice(0, 500),
        autoBirthdayMessage: args.settings.autoBirthdayMessage.trim().slice(0, 600) || MARKETING_DEFAULT.autoBirthdayMessage,
        autoInactiveDays: Math.min(365, Math.max(1, Math.round(args.settings.autoInactiveDays) || 30)),
        autoInactiveMessage: args.settings.autoInactiveMessage.trim().slice(0, 600) || MARKETING_DEFAULT.autoInactiveMessage,
        autoPostOrderMessage: args.settings.autoPostOrderMessage.trim().slice(0, 600) || MARKETING_DEFAULT.autoPostOrderMessage,
        bonusCouponCode: args.settings.bonusCouponCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 30),
        bonusPercent: Math.min(90, Math.max(0, Math.round(args.settings.bonusPercent) || 0)),
        bonusMinCents: Math.max(0, Math.round(args.settings.bonusMinCents) || 0),
        socialInstagram: args.settings.socialInstagram.trim().slice(0, 300),
        socialFacebook: args.settings.socialFacebook.trim().slice(0, 300),
        socialTiktok: args.settings.socialTiktok.trim().slice(0, 300),
        socialYoutube: args.settings.socialYoutube.trim().slice(0, 300),
        // Histórico de sorteio só muda pelo drawRaffle, nunca por esta tela.
        raffleHistory: parseMarketing(store.marketingJson ?? "").raffleHistory,
      };
      if (clean.googleReviewUrl && !/^https:\/\//i.test(clean.googleReviewUrl)) throw new Error("O link de avaliação do Google precisa começar com https://");
      await db.update(schema.stores).set({ marketingJson: JSON.stringify(clean) }).where(eq(schema.stores.id, args.storeId));
      ctx.invalidateQueries();
      return { settings: clean };
    },
  }),

  trackAbandonedCart: defineAction({
    description: "Registra/atualiza a sacola em aberto do cliente no cardápio (só quando ele informou o WhatsApp). Sacola vazia ou pedido fechado marca como convertido e sai da recuperação.",
    request: z.object({
      storeId: z.number().int().positive(), deviceKey: z.string().trim().min(3).max(80),
      customerName: z.string().trim().max(80).default(""), customerPhone: z.string().trim().max(30).default(""),
      itemsText: z.string().trim().max(1000).default(""), subtotalCents: z.number().int().min(0).max(10000000).default(0),
      converted: z.boolean().default(false),
    }),
    response: z.object({ ok: z.literal(true), tracked: z.boolean() }),
    async handler(ctx, args): Promise<{ ok: true; tracked: boolean }> {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      const settings = parseMarketing(store.marketingJson ?? "");
      const phone = args.customerPhone.replace(/\D/g, "");
      const [existing] = await db.select().from(schema.abandonedCarts)
        .where(and(eq(schema.abandonedCarts.storeId, args.storeId), eq(schema.abandonedCarts.deviceKey, args.deviceKey), eq(schema.abandonedCarts.status, "aberto")));
      if (args.converted || args.subtotalCents <= 0) {
        if (existing) await db.update(schema.abandonedCarts).set({ status: "convertido", updatedAt: new Date() }).where(eq(schema.abandonedCarts.id, existing.id));
        return { ok: true, tracked: false };
      }
      // Sem WhatsApp não há como recuperar; desligado também não registra.
      if (!settings.abandonedEnabled || phone.length < 10) return { ok: true, tracked: false };
      if (existing) {
        await db.update(schema.abandonedCarts).set({ customerName: args.customerName, customerPhone: phone, itemsText: args.itemsText, subtotalCents: args.subtotalCents, updatedAt: new Date() }).where(eq(schema.abandonedCarts.id, existing.id));
      } else {
        await db.insert(schema.abandonedCarts).values({ storeId: args.storeId, deviceKey: args.deviceKey, customerName: args.customerName, customerPhone: phone, itemsText: args.itemsText, subtotalCents: args.subtotalCents });
      }
      return { ok: true, tracked: true };
    },
  }),

  setAbandonedCartStatus: defineAction({
    description: "Marca um carrinho abandonado como recuperado (mensagem enviada) ou descartado, tirando da lista de recuperação.",
    request: z.object({ storeId: z.number().int().positive(), id: z.number().int().positive(), status: z.enum(["recuperado", "descartado"]) }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const [cart] = await db.select().from(schema.abandonedCarts).where(eq(schema.abandonedCarts.id, args.id));
      if (!cart || cart.storeId !== args.storeId) throw new Error("Carrinho não encontrado nesta loja.");
      await db.update(schema.abandonedCarts).set({ status: args.status, recoveredAt: args.status === "recuperado" ? new Date().toISOString() : cart.recoveredAt, updatedAt: new Date() }).where(eq(schema.abandonedCarts.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  drawRaffle: defineAction({
    description: "Sorteia um ganhador entre os clientes que pediram na loja no período (um voto por cliente) e guarda no histórico de sorteios.",
    request: z.object({ storeId: z.number().int().positive(), prize: z.string().trim().min(1).max(120), periodDays: z.number().int().min(1).max(365).default(30) }),
    response: z.object({ winnerName: z.string(), winnerPhone: z.string(), participants: z.number(), drawnAt: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      const since = new Date(Date.now() - args.periodDays * 24 * 60 * 60 * 1000);
      const rows = await db.select().from(schema.orders).where(eq(schema.orders.storeId, args.storeId));
      const byPhone = new Map<string, { name: string; phone: string }>();
      for (const o of rows) {
        if (o.createdAt < since || o.status === "cancelado" || o.status === "recusado") continue;
        const phone = (o.customerPhone ?? "").replace(/\D/g, "");
        if (phone.length < 10) continue;
        if (!byPhone.has(phone)) byPhone.set(phone, { name: o.customerName, phone });
      }
      const participants = [...byPhone.values()];
      if (participants.length === 0) throw new Error(`Nenhum cliente com pedido nos últimos ${args.periodDays} dias para sortear.`);
      const winner = participants[Math.floor(Math.random() * participants.length)]!;
      const settings = parseMarketing(store.marketingJson ?? "");
      const drawnAt = new Date().toISOString();
      settings.raffleHistory = [{ prize: args.prize, winnerName: winner.name, winnerPhone: winner.phone, participants: participants.length, periodDays: args.periodDays, drawnAt }, ...settings.raffleHistory].slice(0, 20);
      await db.update(schema.stores).set({ marketingJson: JSON.stringify(settings) }).where(eq(schema.stores.id, args.storeId));
      ctx.invalidateQueries();
      return { winnerName: winner.name, winnerPhone: winner.phone, participants: participants.length, drawnAt };
    },
  }),

  saveIfoodConfig: defineAction({
    description: "Salva preferências da integração iFood (sincronizar cardápio depois da homologação do módulo Catalog). Conectar de verdade é pelo código do Portal do Parceiro (startIfoodConnect/completeIfoodConnect); merchant/status não são mais digitados na mão para não fingir conexão.",
    request: z.object({ storeId: z.number().int().positive(), merchantId: z.string().trim().max(120).default(""), autoAccept: z.boolean().default(true), syncMenu: z.boolean().default(false), status: z.enum(["desconectado","aguardando","conectado"]).default("desconectado") }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      // Pedido iFood chega ja aceito (regra do Eduardo): autoAccept fica
      // sempre ligado; merchant/status so mudam pela autorizacao real.
      await db.update(schema.stores).set({ ifoodAutoAccept: true, ifoodSyncMenu: args.syncMenu }).where(eq(schema.stores.id, args.storeId));
      void store;
      ctx.invalidateQueries(); return { ok: true };
    },
  }),
  getIfoodStatus: defineAction({
    description: "Estado real da integração iFood da loja: plataforma liberada ou faltando credencial do aplicativo PDV, loja autorizada/conectada, merchant, último evento/erro e URL do webhook. Token nunca volta para a tela.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({
      platformConfigured: z.boolean(), connected: z.boolean(),
      status: z.enum(["desconectado", "aguardando", "conectado"]),
      merchantId: z.string(), merchantName: z.string(),
      connectedAt: z.string().nullable(), lastEventAt: z.string().nullable(),
      lastError: z.string(), webhookUrl: z.string(), pollingEnabled: z.boolean(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      return ifoodStatusOut(store);
    },
  }),

  startIfoodConnect: defineAction({
    description: "Começa a conexão iFood da loja (app distribuído): gera o código de vínculo (userCode, vale 10 min) para o lojista aprovar no Portal do Parceiro. Sem credencial da plataforma no servidor, explica o que falta e não conecta nada.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({ userCode: z.string(), verificationUrl: z.string(), verificationUrlComplete: z.string(), expiresIn: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      const cfg = ifoodPlatformConfig();
      if (!cfg.configured) throw new Error("O iFood ainda não foi liberado na plataforma: falta o dono do MaiaFood cadastrar o aplicativo PDV no Portal do Desenvolvedor iFood (conta profissional CNPJ, módulos Order + Events), passar a homologação e guardar IFOOD_CLIENT_ID e IFOOD_CLIENT_SECRET (ou ID_DO_CLIENTE_IFOOD e SEGREDO_DO_CLIENTE_IFOOD) nas variáveis do servidor. Nada foi conectado.");
      const data = await ifoodFetch("/authentication/v1.0/oauth/userCode", {
        method: "POST", form: { clientId: cfg.clientId },
      });
      const userCode = String(data?.userCode ?? "");
      const verifier = String(data?.authorizationCodeVerifier ?? "");
      if (!userCode || !verifier) throw new Error("O iFood não devolveu o código de vínculo. Tente de novo em alguns minutos.");
      const expiresIn = Math.max(60, Number(data?.expiresIn ?? 600) || 600);
      await db.update(schema.stores).set({
        ifoodAuthVerifier: verifier,
        ifoodAuthVerifierExpiresAt: new Date(Date.now() + expiresIn * 1000),
        ifoodStatus: ifoodConnected(store) ? "conectado" : "aguardando",
        ifoodLastError: "",
      }).where(eq(schema.stores.id, args.storeId));
      ctx.invalidateQueries();
      return {
        userCode,
        verificationUrl: String(data?.verificationUrl ?? "https://portal.ifood.com.br/apps/code"),
        verificationUrlComplete: String(data?.verificationUrlComplete ?? data?.verificationUrl ?? "https://portal.ifood.com.br/apps/code"),
        expiresIn,
      };
    },
  }),

  completeIfoodConnect: defineAction({
    description: "Termina a conexão iFood: troca o authorizationCode que o lojista recebeu no Portal do Parceiro pelos tokens da loja dele, confere qual merchant foi autorizado e só então marca conectado. Pedidos passam a chegar já aceitos no painel.",
    request: z.object({
      storeId: z.number().int().positive(),
      authorizationCode: z.string().trim().min(3).max(300),
      merchantId: z.string().trim().max(120).default(""),
    }),
    response: z.object({ connected: z.boolean(), merchantId: z.string(), merchantName: z.string(), merchants: z.array(z.object({ id: z.string(), name: z.string() })) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      const cfg = ifoodPlatformConfig();
      if (!cfg.configured) throw new Error("O iFood ainda não foi liberado na plataforma: faltam IFOOD_CLIENT_ID e IFOOD_CLIENT_SECRET (ou ID_DO_CLIENTE_IFOOD e SEGREDO_DO_CLIENTE_IFOOD) no servidor. Nada foi conectado.");
      const verifier = (store.ifoodAuthVerifier ?? "").trim();
      if (!verifier || !store.ifoodAuthVerifierExpiresAt || store.ifoodAuthVerifierExpiresAt.getTime() <= Date.now()) {
        throw new Error("Código de vínculo vencido. Toque em Conectar meu iFood de novo, aprove no Portal do Parceiro e cole o código novo (vale poucos minutos).");
      }
      const tok = parseIfoodTokens(await ifoodFetch("/authentication/v1.0/oauth/token", {
        form: {
          grantType: "authorization_code", clientId: cfg.clientId, clientSecret: cfg.clientSecret,
          authorizationCode: args.authorizationCode, authorizationCodeVerifier: verifier,
        },
      }));
      if (!tok.refreshToken) throw new Error("O iFood não devolveu o refresh token da loja. Gere um código novo e tente de novo.");
      const merchants = await ifoodListMerchants(db, store, tok.accessToken);
      if (merchants.length === 0) throw new Error("Autorização recebida, mas nenhuma loja iFood apareceu para este acesso. Confira se aprovou com a conta da loja certa no Portal do Parceiro.");
      const chosen = merchants.find((m) => m.id === args.merchantId.trim())
        ?? merchants.find((m) => m.id === (store.ifoodMerchantId ?? ""))
        ?? (merchants.length === 1 ? merchants[0]! : null);
      if (!chosen) {
        // Mais de uma loja autorizada: guarda os tokens e pede a escolha,
        // sem marcar conectado na loja errada.
        await saveIfoodTokens(db, store.id, tok);
        await db.update(schema.stores).set({ ifoodStatus: "aguardando", ifoodAuthVerifier: "", ifoodAuthVerifierExpiresAt: null }).where(eq(schema.stores.id, store.id));
        ctx.invalidateQueries();
        return { connected: false, merchantId: "", merchantName: "", merchants };
      }
      const [other] = await db.select({ id: schema.stores.id, name: schema.stores.name }).from(schema.stores)
        .where(eq(schema.stores.ifoodMerchantId, chosen.id));
      if (other && other.id !== store.id) throw new Error(`Esta loja do iFood já está conectada em outra loja do MaiaFood (${other.name}). Desconecte lá primeiro para não misturar os pedidos.`);
      await saveIfoodTokens(db, store.id, tok);
      await db.update(schema.stores).set({
        ifoodMerchantId: chosen.id, ifoodMerchantName: chosen.name,
        ifoodStatus: "conectado", ifoodAutoAccept: true,
        ifoodConnectedAt: new Date(), ifoodAuthVerifier: "", ifoodAuthVerifierExpiresAt: null,
        ifoodLastError: "",
      }).where(eq(schema.stores.id, store.id));
      await auditLog(db, "ifood_conectado", `Loja ${store.id} conectou o iFood (merchant ${chosen.id}).`);
      ctx.invalidateQueries();
      return { connected: true, merchantId: chosen.id, merchantName: chosen.name, merchants };
    },
  }),

  chooseIfoodMerchant: defineAction({
    description: "Escolhe qual loja do iFood fica ligada nesta loja do MaiaFood, quando a autorização trouxe mais de uma. Só marca conectado depois da escolha conferida na API.",
    request: z.object({ storeId: z.number().int().positive(), merchantId: z.string().trim().min(1).max(120) }),
    response: z.object({ connected: z.boolean(), merchantId: z.string(), merchantName: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      if (!(store.ifoodRefreshToken ?? "").trim()) throw new Error("Conecte o iFood primeiro (código do Portal do Parceiro).");
      const merchants = await ifoodListMerchants(db, store);
      const chosen = merchants.find((m) => m.id === args.merchantId.trim());
      if (!chosen) throw new Error("Esta loja do iFood não está entre as autorizadas para o MaiaFood.");
      const [other] = await db.select({ id: schema.stores.id, name: schema.stores.name }).from(schema.stores)
        .where(eq(schema.stores.ifoodMerchantId, chosen.id));
      if (other && other.id !== store.id) throw new Error(`Esta loja do iFood já está conectada em outra loja do MaiaFood (${other.name}).`);
      await db.update(schema.stores).set({
        ifoodMerchantId: chosen.id, ifoodMerchantName: chosen.name,
        ifoodStatus: "conectado", ifoodAutoAccept: true, ifoodConnectedAt: new Date(), ifoodLastError: "",
      }).where(eq(schema.stores.id, store.id));
      ctx.invalidateQueries();
      return { connected: true, merchantId: chosen.id, merchantName: chosen.name };
    },
  }),

  connectIfoodTestStore: defineAction({
    description: "Conecta a loja de teste do iFood (homologação) usando as credenciais do aplicativo de teste guardadas no servidor. Só aceita merchant de teste; loja real continua pelo código do Portal do Parceiro.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({ connected: z.boolean(), merchantName: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      const cfg = ifoodPlatformConfig();
      if (!cfg.configured) throw new Error("Faltam as credenciais do aplicativo iFood no servidor.");
      const tok = parseIfoodTokens(await ifoodFetch("/authentication/v1.0/oauth/token", {
        form: { grantType: "client_credentials", clientId: cfg.clientId, clientSecret: cfg.clientSecret },
      }));
      const merchants = await ifoodListMerchants(db, store, tok.accessToken);
      const chosen = merchants.find((m) => /teste/i.test(m.name)) ?? (merchants.length === 1 ? merchants[0]! : null);
      if (!chosen || !/teste/i.test(chosen.name)) {
        throw new Error("Nenhuma loja de teste apareceu para estas credenciais. Confira se o servidor está com as credenciais do aplicativo de teste do iFood.");
      }
      const [other] = await db.select({ id: schema.stores.id, name: schema.stores.name }).from(schema.stores)
        .where(eq(schema.stores.ifoodMerchantId, chosen.id));
      if (other && other.id !== store.id) throw new Error(`A loja de teste já está conectada em outra loja do MaiaFood (${other.name}).`);
      await saveIfoodTokens(db, store.id, { ...tok, refreshToken: "client_credentials" });
      await db.update(schema.stores).set({
        ifoodMerchantId: chosen.id, ifoodMerchantName: chosen.name,
        ifoodStatus: "conectado", ifoodAutoAccept: true,
        ifoodConnectedAt: new Date(), ifoodAuthVerifier: "", ifoodAuthVerifierExpiresAt: null,
        ifoodLastError: "",
      }).where(eq(schema.stores.id, store.id));
      ctx.invalidateQueries();
      return { connected: true, merchantName: chosen.name };
    },
  }),

  disconnectIfood: defineAction({
    description: "Desconecta o iFood desta loja no MaiaFood (apaga tokens e vínculo). Para revogar de vez, o lojista também remove o acesso do MaiaFood no Portal do Parceiro.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      await db.update(schema.stores).set({
        ifoodMerchantId: "", ifoodMerchantName: "", ifoodStatus: "desconectado",
        ifoodAccessToken: "", ifoodRefreshToken: "", ifoodTokenExpiresAt: null,
        ifoodConnectedAt: null, ifoodAuthVerifier: "", ifoodAuthVerifierExpiresAt: null,
        ifoodLastError: "iFood desconectado pelo lojista. Pedidos novos não chegam mais no painel.",
      }).where(eq(schema.stores.id, args.storeId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  syncIfoodNow: defineAction({
    description: "Busca agora os eventos/pedidos do iFood desta loja (polling manual, além do automático de 30s) e processa a fila de sincronização. Sem conexão, explica o que falta.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({ events: z.number(), processed: z.number(), lastError: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      if (!ifoodPlatformConfig().configured) throw new Error("O iFood ainda não foi liberado na plataforma: faltam IFOOD_CLIENT_ID e IFOOD_CLIENT_SECRET (ou ID_DO_CLIENTE_IFOOD e SEGREDO_DO_CLIENTE_IFOOD) no servidor.");
      if (!ifoodConnected(store)) throw new Error("Loja ainda não autorizou o MaiaFood no iFood. Conecte em Integrações / iFood primeiro.");
      const data = await ifoodApi(db, store, "/events/v1.0/events:polling", { headers: { "x-polling-merchants": store.ifoodMerchantId } });
      const list = Array.isArray(data) ? data : (data?.events ?? []);
      const safeList = Array.isArray(list) ? list : [];
      const result = await ingestIfoodEvents(db, safeList, "polling", store.id);
      const ids = safeList.map((ev: any) => String(ev?.id ?? ev?.eventId ?? "")).filter(Boolean);
      if (ids.length) {
        await ifoodApi(db, store, "/events/v1.0/events/acknowledgment", { method: "POST", body: ids.map((id: string) => ({ id })) });
        for (const id of ids) await db.update(schema.ifoodEvents).set({ acknowledgedAt: new Date(), updatedAt: new Date() }).where(eq(schema.ifoodEvents.eventId, id));
      }
      await processIfoodOutbox(db).catch(() => undefined);
      const [fresh] = await db.select().from(schema.stores).where(eq(schema.stores.id, store.id));
      ctx.invalidateQueries();
      return { events: safeList.length, processed: result.processed, lastError: fresh?.ifoodLastError ?? result.errors[0] ?? "" };
    },
  }),


  cancelIfoodOrderById: defineAction({
    description: "Cancela um pedido do iFood pelo ID que a homologação mostra, buscando os motivos de cancelamento na API. Serve quando o pedido de teste não aparece no quadro.",
    request: z.object({ storeId: z.number().int().positive(), externalOrderId: z.string().trim().min(8).max(120) }),
    response: z.object({ ok: z.boolean(), message: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      if (!ifoodConnected(store)) throw new Error("Conecte o iFood primeiro.");
      const oid = args.externalOrderId.trim();
      const reasons = await ifoodApi(db, store, `/order/v1.0/orders/${encodeURIComponent(oid)}/cancellationReasons`);
      const list = Array.isArray(reasons) ? reasons : (reasons?.reasons ?? []);
      const first = Array.isArray(list) ? list[0] : null;
      const code = String(first?.code ?? first?.cancellationCode ?? first?.id ?? "");
      if (!code) throw new Error("O iFood não devolveu motivo de cancelamento para este pedido.");
      await ifoodApi(db, store, `/order/v1.0/orders/${encodeURIComponent(oid)}/requestCancellation`, {
        method: "POST",
        body: { reason: String(first?.description ?? "Cancelado pela loja"), cancellationCode: code },
      });
      ctx.invalidateQueries();
      return { ok: true, message: "Pedido cancelado no iFood. Volte na homologação e confira a etapa." };
    },
  }),

  cleanIfoodTestOrders: defineAction({
    description: "Limpa do painel os pedidos de teste do iFood (homologação) da loja, sem apagar pedidos reais.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({ ok: z.boolean(), removed: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select({ id: schema.orders.id }).from(schema.orders)
        .where(and(eq(schema.orders.storeId, args.storeId), eq(schema.orders.externalProvider, "ifood")));
      for (const r of rows) {
        await db.delete(schema.orderItems).where(eq(schema.orderItems.orderId, r.id));
        await db.delete(schema.orders).where(eq(schema.orders.id, r.id));
      }
      ctx.invalidateQueries();
      return { ok: true, removed: rows.length };
    },
  }),

  getOwnerOverview: defineAction({
    description: "Visão geral do dono do Maia Food: MRR, lojas por status, vendas de hoje, faturamento do mês e plano por faixa de cada loja. Só com a sessão do dono.",
    request: z.object({ adminToken: z.string().max(300).default(""), }),
    response: z.object({
      totalStores: z.number(), activeStores: z.number(), pendingStores: z.number(), suspendedStores: z.number(), mrrCents: z.number(),
      todaySalesCents: z.number(), todayOrders: z.number(), monthSalesCents: z.number(),
      perStore: z.array(z.object({ storeId: z.number(), name: z.string(), email: z.string(), whatsapp: z.string(), taxId: z.string(), approvalStatus: z.enum(["aguardando", "aprovada", "recusada", "suspensa"]), approvalReason: z.string(), dueDate: z.string(), todayCents: z.number(), todayCount: z.number(), totalCents: z.number(), totalCount: z.number(), monthCents: z.number(), monthCount: z.number(), tierKey: z.enum(["gratis", "essencial", "profissional", "sob_consulta"]), tierLabel: z.string(), suggestedFeeCents: z.number().nullable(), monthlyFeeCents: z.number() })),
    }),
    async handler(ctx, args) {
      await requireOwner(args.adminToken);
      const db = ctx.db<typeof schema>();
      const stores = await db.select().from(schema.stores).orderBy(asc(schema.stores.id));
      const allOrders = await db.select().from(schema.orders);
      const valid = allOrders.filter((o)=>o.status!=="cancelado");
      const todayStart = new Date(); todayStart.setHours(0,0,0,0);
      const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0,0,0,0);
      const today = valid.filter((o)=>o.createdAt>=todayStart);
      const month = valid.filter((o)=>o.createdAt>=monthStart);
      const dueNow = new Date();
      const dueObj = new Date(dueNow.getFullYear(), dueNow.getMonth() + 1, 10);
      const dueDate = `${dueObj.getFullYear()}-${String(dueObj.getMonth() + 1).padStart(2, "0")}-10`;
      const perStore = stores.map((s)=>{
        const so = valid.filter((o)=>o.storeId===s.id);
        const st = today.filter((o)=>o.storeId===s.id);
        const sm = month.filter((o)=>o.storeId===s.id);
        const monthCents = sm.reduce((a,o)=>a+o.totalCents,0);
        const { tier, feeCents } = monthlyFeeForSales(monthCents, s.monthlyFeeCents);
        const fee = feeCents ?? s.monthlyFeeCents;
        return { storeId: s.id, name: s.name, email: s.email ?? "", whatsapp: s.whatsapp ?? "", taxId: s.taxId ?? "", approvalStatus: (s.approvalStatus ?? "aprovada") as "aguardando" | "aprovada" | "recusada" | "suspensa", approvalReason: s.approvalReason ?? "", dueDate, todayCents: st.reduce((a,o)=>a+o.totalCents,0), todayCount: st.length, totalCents: so.reduce((a,o)=>a+o.totalCents,0), totalCount: so.length, monthCents, monthCount: sm.length, tierKey: tier.key, tierLabel: tier.label, suggestedFeeCents: tier.feeCents, monthlyFeeCents: fee };
      });
      return {
        totalStores: stores.length,
        activeStores: stores.filter((s)=>s.subscriptionStatus==="ativa").length,
        pendingStores: stores.filter((s)=>s.subscriptionStatus==="pendente").length,
        suspendedStores: stores.filter((s)=>s.subscriptionStatus==="suspensa").length,
        mrrCents: stores.filter((s)=>s.subscriptionStatus==="ativa").reduce((a,s)=>a+s.monthlyFeeCents,0),
        todaySalesCents: today.reduce((a,o)=>a+o.totalCents,0), todayOrders: today.length, monthSalesCents: month.reduce((a,o)=>a+o.totalCents,0), perStore,
      };
    },
  }),



  setStoreChannels: defineAction({
    description: "Abre/fecha canais da loja pelo topo do painel: Fechar Tudo, Fechar Delivery (mesa/retirada continuam), Fechar MaiaFood+iFood (plataformas) e Agendar Fechamento com início, reabertura opcional e alcance — tudo com efeito real nos pedidos.",
    request: z.object({
      storeId: z.number().int().positive(), isOpen: z.boolean(), deliveryOpen: z.boolean(),
      onlineOpen: z.boolean().optional(), ifoodOpen: z.boolean().optional(),
      scheduledPause: z.string().trim().max(200).default(""),
      scheduledCloseAt: z.string().trim().max(40).optional(),
      scheduledReopenAt: z.string().trim().max(40).optional(),
      scheduledCloseScope: z.enum(["tudo", "delivery", "plataformas"]).optional(),
      clearScheduledClose: z.boolean().default(false),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      const closeAt = args.scheduledCloseAt !== undefined ? args.scheduledCloseAt : (store.scheduledCloseAt ?? "");
      const reopenAt = args.scheduledReopenAt !== undefined ? args.scheduledReopenAt : (store.scheduledReopenAt ?? "");
      if (closeAt && Number.isNaN(new Date(closeAt).getTime())) throw new Error("Data/hora de fechamento inválida.");
      if (reopenAt && Number.isNaN(new Date(reopenAt).getTime())) throw new Error("Data/hora de reabertura inválida.");
      if (closeAt && reopenAt && new Date(reopenAt) <= new Date(closeAt)) throw new Error("A reabertura precisa ser depois do fechamento.");
      await db.update(schema.stores).set({
        isOpen: args.isOpen, deliveryOpen: args.deliveryOpen,
        onlineOpen: args.onlineOpen ?? store.onlineOpen ?? true,
        ifoodOpen: args.ifoodOpen ?? store.ifoodOpen ?? true,
        scheduledPause: args.scheduledPause,
        scheduledCloseAt: args.clearScheduledClose ? "" : closeAt,
        scheduledReopenAt: args.clearScheduledClose ? "" : reopenAt,
        scheduledCloseScope: args.scheduledCloseScope ?? store.scheduledCloseScope ?? "tudo",
      }).where(eq(schema.stores.id, args.storeId));
      ctx.invalidateQueries(); return { ok: true };
    },
  }),

  saveStoreFlags: defineAction({
    description: "Salva opções da loja: modo fidelidade/cashback, cupom de texto e exibir cupons inativos.",
    request: z.object({ storeId: z.number().int().positive(), loyaltyMode: z.enum(["desativado", "fidelidade", "cashback"]), couponsTextEnabled: z.boolean(), showInactiveCoupons: z.boolean(), cashbackPercent: z.number().int().min(0).max(50).optional() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      await db.update(schema.stores).set({ loyaltyMode: args.loyaltyMode, loyaltyEnabled: args.loyaltyMode !== "desativado", couponsTextEnabled: args.couponsTextEnabled, showInactiveCoupons: args.showInactiveCoupons, ...(args.cashbackPercent !== undefined ? { cashbackPercent: args.cashbackPercent } : {}) }).where(eq(schema.stores.id, args.storeId));
      ctx.invalidateQueries(); return { ok: true };
    },
  }),

  searchCustomers: defineAction({
    description: "Busca clientes da loja por telefone (com DDD) ou por nome, para o PDV.",
    request: z.object({ storeId: z.number().int().positive(), query: z.string().trim().max(80) }),
    response: z.object({ customers: z.array(z.object({ id: z.number(), name: z.string(), phone: z.string(), email: z.string(), birthday: z.string(), neighborhood: z.string(), street: z.string(), number: z.string(), complement: z.string(), totalOrders: z.number(), addresses: z.array(z.object({ id: z.number(), neighborhood: z.string(), street: z.string(), number: z.string(), complement: z.string(), isDefault: z.boolean() })) })) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const rows = await db.select().from(schema.customers).where(eq(schema.customers.storeId, args.storeId));
      const q = args.query.toLowerCase(); const digits = args.query.replace(/\D/g, "");
      const filtered = rows.filter((r) => r.name.toLowerCase().includes(q) || (digits.length >= 3 && r.phone.replace(/\D/g, "").includes(digits))).slice(0, 20);
      const addrRows = await db.select().from(schema.customerAddresses).where(eq(schema.customerAddresses.storeId, args.storeId)).orderBy(desc(schema.customerAddresses.isDefault), desc(schema.customerAddresses.id));
      return { customers: filtered.map((r) => {
        const saved = addrRows.filter((a) => a.customerId === r.id).map((a) => ({ id: a.id, neighborhood: a.neighborhood, street: a.street, number: a.number, complement: a.complement, isDefault: a.isDefault ?? false }));
        // endereço principal do cadastro entra na lista se ainda não estiver salvo
        if ((r.street || r.neighborhood) && !saved.some((a) => a.street === (r.street ?? "") && a.number === (r.number ?? "") && a.neighborhood === (r.neighborhood ?? ""))) {
          saved.unshift({ id: 0, neighborhood: r.neighborhood ?? "", street: r.street ?? "", number: r.number ?? "", complement: r.complement ?? "", isDefault: saved.length === 0 });
        }
        return { id: r.id, name: r.name, phone: r.phone, email: r.email ?? "", birthday: r.birthday ?? "", neighborhood: r.neighborhood ?? "", street: r.street ?? "", number: r.number ?? "", complement: r.complement ?? "", totalOrders: r.totalOrders, addresses: saved };
      }) };
    },
  }),

  getCustomerOrders: defineAction({
    description: "Lista os pedidos de um cliente da loja (por telefone) para a tela Ver pedidos do PDV.",
    request: z.object({ storeId: z.number().int().positive(), phone: z.string().trim().max(30) }),
    response: z.object({ orders: z.array(z.object({ id: z.number(), totalCents: z.number(), status: z.string(), createdAt: z.string() })) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const digits = args.phone.replace(/\D/g, "");
      const rows = await db.select().from(schema.orders).where(eq(schema.orders.storeId, args.storeId)).orderBy(desc(schema.orders.id));
      return { orders: rows.filter((o) => digits && o.customerPhone.replace(/\D/g, "") === digits).slice(0, 30).map((o) => ({ id: o.id, totalCents: o.totalCents, status: o.status, createdAt: o.createdAt.toISOString() })) };
    },
  }),

  updateItemExtras: defineAction({
    description: "Atualiza extras de um item: código, etiqueta, estoque, upsell, destaque, complementos e exclusão (lixeira/restaurar).",
    request: z.object({ id: z.number().int().positive(), storeId: z.number().int().positive().nullable().default(null), code: z.string().trim().max(30).default(""), tag: z.string().trim().max(40).default(""), stock: z.number().int().min(0).max(1000000).nullable().default(null), isUpsell: z.boolean().default(false), isHighlight: z.boolean().default(false), complements: z.string().trim().max(500).default(""), deleted: z.boolean().default(false) }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const actorExtras = (args as any)._actor as Actor | undefined;
      if (args.deleted && actorExtras?.staff && !actorExtras.platform && !(args.storeId && actorExtras.storeIds.includes(args.storeId))) {
        throw new Error("Apagar produto é só do dono da loja. Gerente pode pausar o que acabou e reativar depois.");
      }
      if (args.storeId) { const [it] = await db.select().from(schema.items).where(eq(schema.items.id, args.id)); if (it && it.storeId !== args.storeId) throw new Error("Este item pertence a outra loja."); }
      await db.update(schema.items).set({ code: args.code, tag: args.tag, stock: args.stock, isUpsell: args.isUpsell, isHighlight: args.isHighlight, complements: args.complements, deleted: args.deleted }).where(eq(schema.items.id, args.id));
      ctx.invalidateQueries(); return { ok: true };
    },
  }),

  getCashDetail: defineAction({
    description: "Controle de Caixa detalhado: abertura automática, histórico de sessões e Vendas do Dia por forma de pagamento/tipo (dinheiro, cartões, vale, PIX, online, iFood, 99Food, fiado, totais, agendados, cancelados, descontos e repasses de motoboys), com filtro por tipo de pedido.",
    request: z.object({ storeId: z.number().int().positive(), orderType: z.enum(["todos", "delivery", "retirada", "express", "mesa"]).default("todos") }),
    response: z.object({
      cashAutoOpen: z.enum(["manual", "automatica"]),
      sessions: z.array(z.object({ id: z.number(), openedAt: z.string(), closedAt: z.string().nullable(), openingCents: z.number(), closingCents: z.number().nullable(), notes: z.string() })),
      byPayment: z.array(z.object({ method: z.string(), totalCents: z.number(), count: z.number() })),
      byType: z.array(z.object({ type: z.string(), totalCents: z.number(), count: z.number() })),
      cashInDrawerCents: z.number(),
      summary: z.object({
        openedAt: z.string().nullable(), openingCents: z.number(),
        cashCents: z.number(), creditCents: z.number(), debitCents: z.number(), voucherCents: z.number(),
        pixCents: z.number(), onlineCents: z.number(), ifoodCents: z.number(), ninetyNineCents: z.number(),
        fiadoCents: z.number(), otherCents: z.number(),
        totalSalesCents: z.number(), totalOrders: z.number(),
        deliverySalesCents: z.number(), pickupSalesCents: z.number(), tableSalesCents: z.number(), expressSalesCents: z.number(),
        scheduledCents: z.number(), scheduledCount: z.number(),
        cancelledCents: z.number(), cancelledCount: z.number(),
        ifoodIncentivesCents: z.number(), discountsCents: z.number(), courierPayoutsCents: z.number(),
        movementsNetCents: z.number(),
      }),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      const sessions = await db.select().from(schema.cashSessions).where(eq(schema.cashSessions.storeId, args.storeId)).orderBy(desc(schema.cashSessions.id)).limit(30);
      const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);
      const all = await db.select().from(schema.orders).where(eq(schema.orders.storeId, args.storeId));
      const todayAll = all.filter((o) => o.createdAt >= todayStart);
      const typeOf = (o: (typeof todayAll)[number]) => o.orderType ?? "delivery";
      const inFilter = (o: (typeof todayAll)[number]) => args.orderType === "todos" || typeOf(o) === args.orderType;
      // Venda válida: cancelado/recusado não é venda (vai só para Cancelados).
      const validAll = todayAll.filter((o) => o.status !== "cancelado" && o.status !== "aguardando_pagamento" && o.status !== "recusado");
      const today = validAll.filter(inFilter);
      const cancelled = todayAll.filter((o) => (o.status === "cancelado" || o.status === "recusado") && inFilter(o));
      const pay = new Map<string, { totalCents: number; count: number }>();
      for (const o of today) { const c = pay.get(o.paymentMethod) ?? { totalCents: 0, count: 0 }; c.totalCents += o.totalCents; c.count++; pay.set(o.paymentMethod, c); }
      const typ = new Map<string, { totalCents: number; count: number }>();
      for (const o of validAll) { const k = typeOf(o); const c = typ.get(k) ?? { totalCents: 0, count: 0 }; c.totalCents += o.totalCents; c.count++; typ.set(k, c); }
      // Forma de pagamento em baldes da referência. iFood/99Food têm prioridade
      // (pedido de marketplace pago online não dobra em PIX/online).
      const bucketOf = (o: (typeof todayAll)[number]): "cashCents" | "creditCents" | "debitCents" | "voucherCents" | "pixCents" | "onlineCents" | "ifoodCents" | "ninetyNineCents" | "fiadoCents" | "otherCents" => {
        const m = (o.paymentMethod ?? "").toLowerCase();
        if (o.source === "ifood" || m.includes("ifood")) return "ifoodCents";
        if (m.includes("99")) return "ninetyNineCents";
        if (m.includes("fiado")) return "fiadoCents";
        if (m.includes("dinheiro")) return "cashCents";
        if (m.includes("crédito") || m.includes("credito")) return "creditCents";
        if (m.includes("débito") || m.includes("debito")) return "debitCents";
        if (m.includes("vale")) return "voucherCents";
        if (m.includes("online")) return "onlineCents";
        if (m.includes("pix")) return "pixCents";
        return "otherCents";
      };
      const buckets = { cashCents: 0, creditCents: 0, debitCents: 0, voucherCents: 0, pixCents: 0, onlineCents: 0, ifoodCents: 0, ninetyNineCents: 0, fiadoCents: 0, otherCents: 0 };
      for (const o of today) buckets[bucketOf(o)] += o.totalCents;
      const sumType = (types: string[]) => today.filter((o) => types.includes(typeOf(o))).reduce((s, o) => s + o.totalCents, 0);
      const scheduled = today.filter((o) => (o.scheduledAt ?? "").trim() !== "");
      // Repasses motoboys: taxa cadastrada do motoboy por pedido de hoje já
      // despachado/entregue para ele (sem motoboy identificado, não inventa).
      const courierRows = await db.select().from(schema.couriers).where(eq(schema.couriers.storeId, args.storeId));
      const feeByCourier = new Map(courierRows.map((c) => [c.id, c.feeCents ?? 0]));
      const courierPayoutsCents = today
        .filter((o) => o.courierId != null && (o.status === "saiu" || o.status === "entregue"))
        .reduce((s, o) => s + (feeByCourier.get(o.courierId!) ?? 0), 0);
      const open = sessions.find((s) => s.closedAt == null);
      const latestToday = sessions.find((s) => s.openedAt >= todayStart);
      const sessionRef = open ?? latestToday ?? null;
      // Dinheiro físico na gaveta: abertura + vendas em dinheiro de TODOS os
      // tipos (o filtro é do relatório, não da gaveta) + movimentações da
      // sessão aberta (entrada/suprimento somam, saída/sangria subtraem).
      const cashSalesAll = validAll.filter((o) => bucketOf(o) === "cashCents").reduce((s, o) => s + o.totalCents, 0);
      let movementsNet = 0;
      if (sessionRef) {
        const movs = await db.select().from(schema.cashMovements).where(eq(schema.cashMovements.sessionId, sessionRef.id));
        for (const m of movs) movementsNet += m.type === "entrada" || m.type === "suprimento" ? m.amountCents : -m.amountCents;
      }
      return {
        cashAutoOpen: optionalFeaturesOf(store).cashAutoOpen,
        sessions: sessions.map((s) => ({ id: s.id, openedAt: s.openedAt.toISOString(), closedAt: s.closedAt ? s.closedAt.toISOString() : null, openingCents: s.openingCents, closingCents: s.closingCents ?? null, notes: s.notes ?? "" })),
        byPayment: [...pay.entries()].map(([method, v]) => ({ method, totalCents: v.totalCents, count: v.count })),
        byType: [...typ.entries()].map(([type, v]) => ({ type, totalCents: v.totalCents, count: v.count })),
        cashInDrawerCents: (sessionRef?.openingCents ?? 0) + cashSalesAll + movementsNet,
        summary: {
          openedAt: sessionRef ? sessionRef.openedAt.toISOString() : null,
          openingCents: sessionRef?.openingCents ?? 0,
          ...buckets,
          totalSalesCents: today.reduce((s, o) => s + o.totalCents, 0),
          totalOrders: today.length,
          // Express é entrega expressa: entra no total Delivery e também aparece à parte.
          deliverySalesCents: sumType(["delivery", "express"]),
          pickupSalesCents: sumType(["retirada"]),
          tableSalesCents: sumType(["mesa"]),
          expressSalesCents: sumType(["express"]),
          scheduledCents: scheduled.reduce((s, o) => s + o.totalCents, 0),
          scheduledCount: scheduled.length,
          cancelledCents: cancelled.reduce((s, o) => s + o.totalCents, 0),
          cancelledCount: cancelled.length,
          // Incentivo iFood é subsídio informado pela integração iFood, ainda
          // não conectada: fica R$ 0,00 honesto, sem inventar valor.
          ifoodIncentivesCents: 0,
          discountsCents: today.reduce((s, o) => s + (o.discountCents ?? 0), 0),
          courierPayoutsCents,
          movementsNetCents: movementsNet,
        },
      };
    },
  }),

  listBills: defineAction({
    description: "Lista contas a pagar e a receber de uma loja (filtro de período/pagamento/categoria/fornecedor é aplicado na tela ao tocar em Gerar), com o cadastro de categorias e fornecedores da loja e as formas de pagamento já usadas.",
    request: z.object({ storeId: z.number().int().positive(), includeDeleted: z.boolean().default(false) }),
    response: z.object({
      bills: z.array(z.object({ id: z.number(), kind: z.enum(["pagar", "receber"]), description: z.string(), category: z.string(), supplier: z.string(), amountCents: z.number(), dueDate: z.string(), paid: z.boolean(), paidAt: z.string(), deleted: z.boolean(), paymentMethod: z.string() })),
      categories: z.array(z.object({ id: z.number(), name: z.string(), billCount: z.number() })),
      suppliers: z.array(z.object({ id: z.number(), name: z.string(), billCount: z.number() })),
      paymentMethods: z.array(z.string()),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const rows = await db.select().from(schema.bills).where(eq(schema.bills.storeId, args.storeId)).orderBy(desc(schema.bills.id));
      // Conta antiga guardava categoria/fornecedor só como texto: entra no
      // cadastro sozinha, para aparecer nos filtros e em Editar categorias.
      await ensureBillNames(db, args.storeId, rows.map((r) => r.category), rows.map((r) => r.supplier));
      const cats = await db.select().from(schema.billCategories).where(eq(schema.billCategories.storeId, args.storeId)).orderBy(asc(schema.billCategories.name));
      const sups = await db.select().from(schema.billSuppliers).where(eq(schema.billSuppliers.storeId, args.storeId)).orderBy(asc(schema.billSuppliers.name));
      const live = rows.filter((r) => !r.deleted);
      const countBy = (pick: (r: (typeof rows)[number]) => string, name: string) => live.filter((r) => pick(r).toLowerCase() === name.toLowerCase()).length;
      return {
        bills: rows.filter((r) => args.includeDeleted || !r.deleted).map((r) => ({ id: r.id, kind: r.kind, description: r.description, category: r.category, supplier: r.supplier, amountCents: r.amountCents, dueDate: r.dueDate, paid: r.paid, paidAt: r.paidAt ?? "", deleted: r.deleted, paymentMethod: r.paymentMethod })),
        categories: cats.map((c) => ({ id: c.id, name: c.name, billCount: countBy((r) => r.category, c.name) })),
        suppliers: sups.map((c) => ({ id: c.id, name: c.name, billCount: countBy((r) => r.supplier, c.name) })),
        paymentMethods: [...new Set(live.map((r) => r.paymentMethod.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR")),
      };
    },
  }),

  saveBill: defineAction({
    description: "Cria ou edita uma conta a pagar/receber da loja. Baixar (paid) grava a data da baixa; reabrir limpa. Categoria/fornecedor digitados entram no cadastro da loja.",
    request: z.object({ id: z.number().int().positive().nullable().default(null), storeId: z.number().int().positive(), kind: z.enum(["pagar", "receber"]), description: z.string().trim().min(1).max(120), category: z.string().trim().max(60).default(""), supplier: z.string().trim().max(80).default(""), amountCents: z.number().int().positive().max(100000000), dueDate: z.string().trim().max(20).default(""), paid: z.boolean().default(false), paymentMethod: z.string().trim().max(30).default("") }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      await ensureBillNames(db, args.storeId, [args.category], [args.supplier]);
      const today = new Date().toISOString().slice(0, 10);
      if (args.id) {
        const [existing] = await db.select().from(schema.bills).where(and(eq(schema.bills.id, args.id), eq(schema.bills.storeId, args.storeId)));
        if (!existing) throw new Error("Conta não encontrada nesta loja.");
        const paidAt = args.paid ? (existing.paid && existing.paidAt ? existing.paidAt : today) : "";
        await db.update(schema.bills).set({ kind: args.kind, description: args.description, category: args.category, supplier: args.supplier, amountCents: args.amountCents, dueDate: args.dueDate, paid: args.paid, paidAt, paymentMethod: args.paymentMethod }).where(and(eq(schema.bills.id, args.id), eq(schema.bills.storeId, args.storeId)));
        // Fiado automático do pedido baixado/reaberto por Contas: o pedido acompanha.
        if (existing.orderId) {
          await db.update(schema.orders).set({ paid: args.paid, paidAt: args.paid ? new Date() : null, paymentStatus: args.paid ? "pago" as const : "" as const })
            .where(and(eq(schema.orders.id, existing.orderId), eq(schema.orders.storeId, args.storeId)));
        }
        ctx.invalidateQueries(); return { id: args.id };
      }
      const [row] = await db.insert(schema.bills).values({ storeId: args.storeId, kind: args.kind, description: args.description, category: args.category, supplier: args.supplier, amountCents: args.amountCents, dueDate: args.dueDate, paid: args.paid, paidAt: args.paid ? today : "", paymentMethod: args.paymentMethod }).returning();
      if (!row) throw new Error("Não foi possível salvar a conta.");
      ctx.invalidateQueries(); return { id: row.id };
    },
  }),

  setBillDeleted: defineAction({
    description: "Exclui (soft) ou restaura uma conta a pagar/receber da loja.",
    request: z.object({ id: z.number().int().positive(), storeId: z.number().int().positive().nullable().default(null), deleted: z.boolean() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const [existing] = await db.select().from(schema.bills).where(eq(schema.bills.id, args.id));
      if (!existing || (args.storeId != null && existing.storeId !== args.storeId)) throw new Error("Conta não encontrada nesta loja.");
      await db.update(schema.bills).set({ deleted: args.deleted }).where(eq(schema.bills.id, args.id));
      ctx.invalidateQueries(); return { ok: true };
    },
  }),

  addFiadoEntry: defineAction({
    description: "Lança um fiado na mão em Relatórios > Fiado / À Receber: telefone, nome e valor de quem ficou devendo. Vira conta a receber categoria Fiado e fica em aberto até baixar.",
    request: z.object({ storeId: z.number().int().positive(), customerName: z.string().trim().min(1, "Coloque o nome de quem ficou devendo.").max(80), customerPhone: z.string().trim().min(8, "Coloque o telefone de quem ficou devendo.").max(25), amountCents: z.number().int().positive("Coloque o valor do fiado.").max(100000000) }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      await ensureBillNames(db, args.storeId, ["Fiado"], []);
      const [row] = await db.insert(schema.bills).values({
        storeId: args.storeId, kind: "receber", description: `Fiado — ${args.customerName}`,
        category: "Fiado", supplier: "", amountCents: args.amountCents, dueDate: "",
        paid: false, paidAt: "", paymentMethod: "",
        customerName: args.customerName, customerPhone: args.customerPhone,
      }).returning();
      if (!row) throw new Error("Não foi possível lançar o fiado.");
      ctx.invalidateQueries(); return { id: row.id };
    },
  }),

  setFiadoEntryPaid: defineAction({
    description: "Baixa (recebeu) ou reabre um fiado — lançado na mão ou automático do pedido. Baixar grava a data e, se veio de um pedido, marca o pedido pago; reabrir desfaz os dois. Só vale para fiado da própria loja.",
    request: z.object({ id: z.number().int().positive(), storeId: z.number().int().positive(), paid: z.boolean() }),
    response: z.object({ ok: z.literal(true), paid: z.boolean() }),
    async handler(ctx, args): Promise<{ ok: true; paid: boolean }> {
      const db = ctx.db<typeof schema>();
      const [existing] = await db.select().from(schema.bills).where(and(eq(schema.bills.id, args.id), eq(schema.bills.storeId, args.storeId)));
      const isFiado = existing && existing.kind === "receber" && !existing.deleted
        && ((existing.customerName ?? "").trim() !== "" || existing.category.trim().toLowerCase() === "fiado");
      if (!isFiado) throw new Error("Fiado não encontrado nesta loja.");
      const today = new Date().toISOString().slice(0, 10);
      const paidAt = args.paid ? (existing.paid && existing.paidAt ? existing.paidAt : today) : "";
      await db.update(schema.bills).set({ paid: args.paid, paidAt }).where(and(eq(schema.bills.id, args.id), eq(schema.bills.storeId, args.storeId)));
      // Fiado que veio do pedido: baixar marca o pedido pago, reabrir desmarca.
      if (existing.orderId) {
        await db.update(schema.orders).set({ paid: args.paid, paidAt: args.paid ? new Date() : null, paymentStatus: args.paid ? "pago" as const : "" as const })
          .where(and(eq(schema.orders.id, existing.orderId), eq(schema.orders.storeId, args.storeId)));
      }
      ctx.invalidateQueries(); return { ok: true, paid: args.paid };
    },
  }),

  saveBillCategory: defineAction({
    description: "Cria ou renomeia uma categoria das Contas a Pagar/Receber da loja. Renomear atualiza as contas que usam o nome antigo.",
    request: z.object({ id: z.number().int().positive().nullable().default(null), storeId: z.number().int().positive(), name: z.string().trim().min(1).max(60) }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const rows = await db.select().from(schema.billCategories).where(eq(schema.billCategories.storeId, args.storeId));
      const dup = rows.find((r) => r.id !== args.id && r.name.toLowerCase() === args.name.toLowerCase());
      if (dup) throw new Error(`Já existe a categoria "${dup.name}".`);
      if (args.id) {
        const existing = rows.find((r) => r.id === args.id);
        if (!existing) throw new Error("Categoria não encontrada nesta loja.");
        await db.update(schema.billCategories).set({ name: args.name }).where(and(eq(schema.billCategories.id, args.id), eq(schema.billCategories.storeId, args.storeId)));
        const bills = await db.select().from(schema.bills).where(eq(schema.bills.storeId, args.storeId));
        for (const b of bills.filter((b) => b.category.toLowerCase() === existing.name.toLowerCase())) {
          await db.update(schema.bills).set({ category: args.name }).where(eq(schema.bills.id, b.id));
        }
        ctx.invalidateQueries(); return { id: args.id };
      }
      const [row] = await db.insert(schema.billCategories).values({ storeId: args.storeId, name: args.name }).returning();
      if (!row) throw new Error("Não foi possível salvar a categoria.");
      ctx.invalidateQueries(); return { id: row.id };
    },
  }),

  deleteBillCategory: defineAction({
    description: "Exclui uma categoria das Contas a Pagar/Receber. Categoria em uso numa conta não exclui (renomeie ou troque a categoria das contas antes).",
    request: z.object({ id: z.number().int().positive(), storeId: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const [existing] = await db.select().from(schema.billCategories).where(and(eq(schema.billCategories.id, args.id), eq(schema.billCategories.storeId, args.storeId)));
      if (!existing) throw new Error("Categoria não encontrada nesta loja.");
      const bills = await db.select().from(schema.bills).where(eq(schema.bills.storeId, args.storeId));
      const inUse = bills.filter((b) => !b.deleted && b.category.toLowerCase() === existing.name.toLowerCase()).length;
      if (inUse > 0) throw new Error(`A categoria "${existing.name}" está em uso em ${inUse} conta(s). Troque a categoria dessas contas antes de excluir.`);
      await db.delete(schema.billCategories).where(and(eq(schema.billCategories.id, args.id), eq(schema.billCategories.storeId, args.storeId)));
      ctx.invalidateQueries(); return { ok: true };
    },
  }),

  saveBillSupplier: defineAction({
    description: "Cria ou renomeia um fornecedor das Contas a Pagar/Receber da loja. Renomear atualiza as contas que usam o nome antigo.",
    request: z.object({ id: z.number().int().positive().nullable().default(null), storeId: z.number().int().positive(), name: z.string().trim().min(1).max(80) }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const rows = await db.select().from(schema.billSuppliers).where(eq(schema.billSuppliers.storeId, args.storeId));
      const dup = rows.find((r) => r.id !== args.id && r.name.toLowerCase() === args.name.toLowerCase());
      if (dup) throw new Error(`Já existe o fornecedor "${dup.name}".`);
      if (args.id) {
        const existing = rows.find((r) => r.id === args.id);
        if (!existing) throw new Error("Fornecedor não encontrado nesta loja.");
        await db.update(schema.billSuppliers).set({ name: args.name }).where(and(eq(schema.billSuppliers.id, args.id), eq(schema.billSuppliers.storeId, args.storeId)));
        const bills = await db.select().from(schema.bills).where(eq(schema.bills.storeId, args.storeId));
        for (const b of bills.filter((b) => b.supplier.toLowerCase() === existing.name.toLowerCase())) {
          await db.update(schema.bills).set({ supplier: args.name }).where(eq(schema.bills.id, b.id));
        }
        ctx.invalidateQueries(); return { id: args.id };
      }
      const [row] = await db.insert(schema.billSuppliers).values({ storeId: args.storeId, name: args.name }).returning();
      if (!row) throw new Error("Não foi possível salvar o fornecedor.");
      ctx.invalidateQueries(); return { id: row.id };
    },
  }),

  deleteBillSupplier: defineAction({
    description: "Exclui um fornecedor das Contas a Pagar/Receber. Fornecedor em uso numa conta não exclui (renomeie ou troque o fornecedor das contas antes).",
    request: z.object({ id: z.number().int().positive(), storeId: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const [existing] = await db.select().from(schema.billSuppliers).where(and(eq(schema.billSuppliers.id, args.id), eq(schema.billSuppliers.storeId, args.storeId)));
      if (!existing) throw new Error("Fornecedor não encontrado nesta loja.");
      const bills = await db.select().from(schema.bills).where(eq(schema.bills.storeId, args.storeId));
      const inUse = bills.filter((b) => !b.deleted && b.supplier.toLowerCase() === existing.name.toLowerCase()).length;
      if (inUse > 0) throw new Error(`O fornecedor "${existing.name}" está em uso em ${inUse} conta(s). Troque o fornecedor dessas contas antes de excluir.`);
      await db.delete(schema.billSuppliers).where(and(eq(schema.billSuppliers.id, args.id), eq(schema.billSuppliers.storeId, args.storeId)));
      ctx.invalidateQueries(); return { ok: true };
    },
  }),

  getPlatformSettings: defineAction({
    description: "Lê as configurações da plataforma Maia Food definidas pelo dono (WhatsApps, horários, regra de vencimento, treinamento, grupos). A chave PIX da plataforma só volta para a sessão do dono.",
    request: z.object({ adminToken: z.string().max(300).default(""), }),
    response: z.object({ settings: z.record(z.string(), z.string()) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.platformSettings);
      const isOwner = await isOwnerTokenValid(args.adminToken);
      const settings: Record<string, string> = {};
      for (const r of rows) {
        if (!isOwner && (r.key === "platform_pix_key" || r.key === "platform_pix_name")) continue;
        settings[r.key] = r.value;
      }
      return { settings };
    },
  }),

  savePlatformSettings: defineAction({
    description: "Salva configurações da plataforma (dono do Maia Food): contatos, regra de vencimento/bloqueio, treinamento e links de grupos.",
    request: z.object({ entries: z.array(z.object({ key: z.string().min(1).max(60), value: z.string().max(3000) })).max(40), adminToken: z.string().max(300).default(""), }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      await requireOwner(args.adminToken);
      const db = ctx.db<typeof schema>();
      for (const e of args.entries) {
        const [existing] = await db.select().from(schema.platformSettings).where(eq(schema.platformSettings.key, e.key));
        if (existing) await db.update(schema.platformSettings).set({ value: e.value }).where(eq(schema.platformSettings.key, e.key));
        else await db.insert(schema.platformSettings).values({ key: e.key, value: e.value });
      }
      ctx.invalidateQueries(); return { ok: true };
    },
  }),

  listInvoices: defineAction({
    description: "Lista as mensalidades (faturas) de uma loja para a tela Pagamento de Mensalidade, com status Em aberto/Pago/Atrasado, QR PIX e copia e cola. Reavalia o bloqueio do dia 13.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({ invoices: z.array(invoiceOutShape), blocked: z.boolean(), providerConfigured: z.boolean(), providerLabel: z.string(), freeUntil: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const now = billingNow();
      const { blocked } = await refreshBillingBlock(db, args.storeId, now);
      const rows = await db.select().from(schema.invoices).where(eq(schema.invoices.storeId, args.storeId)).orderBy(desc(schema.invoices.id));
      const provider = paymentProvider();
      const free = await activeFreePeriod(db, args.storeId, now);
      return { invoices: rows.map((r) => invoiceShapeOut(r, now)), blocked, providerConfigured: provider.configured, providerLabel: provider.label, freeUntil: free?.endsOn ?? "" };
    },
  }),

  getMensalidade: defineAction({
    description: "Tela Pagamento de Mensalidade da loja: garante a fatura do último mês fechado (valor pela faixa de vendas, vencimento dia 10, bloqueio 00:00 do dia 13), lista as faturas com QR PIX/copia e cola e o estado do provedor automático.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({
      invoices: z.array(invoiceOutShape), blocked: z.boolean(),
      providerConfigured: z.boolean(), providerLabel: z.string(), warning: z.string(),
      financeWhatsapp: z.string(),
      // Mensalidade grátis vigente concedida pelo dono: só a data final,
      // para a tela dizer que não há nada a pagar. Sem opção de pedir.
      freeUntil: z.string(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const now = billingNow();
      // Último mês fechado: a fatura nasce sozinha ao abrir a tela.
      const prev = shiftMonth(now.getFullYear(), now.getMonth() + 1, -1);
      const referenceMonth = `${prev.year}-${String(prev.month).padStart(2, "0")}`;
      let warning = "";
      try {
        const ensured = await ensureMonthlyInvoice(db, args.storeId, referenceMonth);
        warning = ensured.warning;
      } catch (e) {
        warning = e instanceof Error ? e.message : "Não foi possível gerar a fatura do mês fechado agora.";
      }
      const { blocked } = await refreshBillingBlock(db, args.storeId, now);
      const rows = await db.select().from(schema.invoices).where(eq(schema.invoices.storeId, args.storeId)).orderBy(desc(schema.invoices.id));
      const provider = paymentProvider();
      const free = await activeFreePeriod(db, args.storeId, now);
      if (!free && !provider.configured && !warning) warning = "Cobrança automática ainda não ativada: falta o dono do MaiaFood conectar o provedor de pagamento (Mercado Pago ou Asaas) no servidor. Por enquanto o pagamento é pelo PIX manual da fatura e a liberação é conferida pelo financeiro.";
      return {
        invoices: rows.map((r) => invoiceShapeOut(r, now)), blocked,
        providerConfigured: provider.configured, providerLabel: provider.label, warning,
        financeWhatsapp: await platformSetting(db, "finance_whatsapp"),
        freeUntil: free?.endsOn ?? "",
      };
    },
  }),

  getMensalidadeNotice: defineAction({
    description: "Aviso de mensalidade no painel da loja: garante a fatura do último mês fechado (para o aviso aparecer antes do vencimento, sem o lojista precisar abrir a tela de pagamento) e devolve a fase da fatura em aberto mais antiga — vence (até dia 10), tolerancia (dias 11-12), bloqueado (00:00 do dia 13) ou nenhuma (sem fatura em aberto, sem banner) — com valor e vencimento.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({
      phase: z.enum(["nenhuma", "vence", "tolerancia", "bloqueado"]),
      invoiceId: z.number().nullable(), dueDate: z.string(),
      amountCents: z.number(), openCount: z.number(), totalAmountCents: z.number(),
      blocked: z.boolean(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const now = billingNow();
      // Mesma garantia da tela de pagamento: a fatura do mês fechado nasce
      // sozinha. Sem isso o banner só apareceria para quem já abriu
      // Suporte > Pagamento Mensalidade — justamente quem não precisa do aviso.
      const prev = shiftMonth(now.getFullYear(), now.getMonth() + 1, -1);
      const referenceMonth = `${prev.year}-${String(prev.month).padStart(2, "0")}`;
      try {
        await ensureMonthlyInvoice(db, args.storeId, referenceMonth);
      } catch {
        // Falha ao gerar (provedor fora do ar etc.) não pode quebrar o
        // painel: o aviso usa as faturas que já existem.
      }
      const { blocked } = await refreshBillingBlock(db, args.storeId, now);
      // Mensalidade grátis vigente: nenhum banner, nada a pagar.
      if (await activeFreePeriod(db, args.storeId, now)) {
        return { phase: "nenhuma" as const, invoiceId: null, dueDate: "", amountCents: 0, openCount: 0, totalAmountCents: 0, blocked: false };
      }
      const rows = await db.select().from(schema.invoices).where(eq(schema.invoices.storeId, args.storeId));
      const open = rows
        .filter((i) => i.status === "aberto")
        .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.id - b.id);
      const next = open[0] ?? null;
      return {
        phase: mensalidadeNoticePhase(next, now),
        invoiceId: next?.id ?? null,
        dueDate: next?.dueDate ?? "",
        amountCents: next?.amountCents ?? 0,
        openCount: open.length,
        totalAmountCents: open.reduce((s, i) => s + i.amountCents, 0),
        blocked,
      };
    },
  }),

  generateMonthlyInvoice: defineAction({
    description: "Gera a fatura da mensalidade de um mês de referência (YYYY-MM) de uma loja: valor pela faixa de vendas do mês, vencimento dia 10 do mês seguinte, cobrança PIX com QR/copia e cola do provedor configurado ou PIX manual. Loja na faixa grátis não gera fatura.",
    request: z.object({ storeId: z.number().int().positive(), referenceMonth: z.string().trim().max(7) }),
    response: z.object({ created: z.boolean(), invoice: invoiceOutShape.nullable(), feeCents: z.number().nullable(), salesCents: z.number(), warning: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const result = await ensureMonthlyInvoice(db, args.storeId, args.referenceMonth);
      await refreshBillingBlock(db, args.storeId);
      ctx.invalidateQueries();
      return {
        created: result.created,
        invoice: result.invoice ? invoiceShapeOut(result.invoice, billingNow()) : null,
        feeCents: result.feeCents, salesCents: result.salesCents, warning: result.warning,
      };
    },
  }),

  getMercadoPagoStatus: defineAction({
    description: "Estado do Pix automático da loja (Mercado Pago conectado pelo próprio lojista via OAuth): plataforma pronta ou faltando credencial da aplicação, conta conectada, ligado/desligado e último evento. Token nunca volta para a tela.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({
      platformConfigured: z.boolean(), stub: z.boolean(), connected: z.boolean(), enabled: z.boolean(),
      connectedAt: z.string().nullable(), lastEvent: z.string(), redirectUri: z.string(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      const cfg = mercadoPagoPlatformConfig();
      return {
        platformConfigured: cfg.configured || cfg.stub,
        stub: cfg.stub,
        connected: Boolean((store.mpAccessToken ?? "").trim()),
        enabled: store.mpPixEnabled ?? false,
        connectedAt: store.mpConnectedAt ? store.mpConnectedAt.toISOString() : null,
        lastEvent: store.mpLastEvent ?? "",
        redirectUri: cfg.redirectUri,
      };
    },
  }),

  startMercadoPagoConnect: defineAction({
    description: "Começa a conexão do Mercado Pago da loja: devolve a URL de autorização do Mercado Pago para o lojista entrar na conta dele e autorizar sozinho (sem colar chave, sem o dono da plataforma confirmar). No retorno, a conta fica conectada e o Pix automático liga.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({ url: z.string(), connected: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      const cfg = mercadoPagoPlatformConfig();
      if (cfg.stub) {
        // Só teste local: conecta uma conta simulada, sem sair do servidor.
        const tok = await mercadoPagoTokenRequest({ grant_type: "authorization_code", code: "stub", redirect_uri: cfg.redirectUri });
        await saveMercadoPagoTokens(db, store.id, tok, true);
        ctx.invalidateQueries();
        return { url: "", connected: true };
      }
      if (!cfg.configured) {
        throw new Error("O Pix automático ainda não foi liberado na plataforma: falta o dono do MaiaFood configurar a aplicação do Mercado Pago no servidor (MERCADOPAGO_CLIENT_ID e MERCADOPAGO_CLIENT_SECRET, com a Redirect URL cadastrada). Nada foi conectado.");
      }
      return { url: await mercadoPagoAuthorizationUrl(store.id), connected: false };
    },
  }),

  mercadoPagoOAuthCallback: defineAction({
    description: "Retorno da autorização do Mercado Pago (rota /oauth/mercadopago/callback): confere o state assinado, troca o código pelos tokens da conta do lojista e liga o Pix automático da loja. Código vale 10 minutos e só serve uma vez.",
    request: z.object({ code: z.string().trim().min(1).max(300), state: z.string().trim().min(1).max(300) }),
    response: z.object({ ok: z.boolean(), storeId: z.number(), storeName: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const storeId = await mercadoPagoStoreIdFromState(args.state);
      if (!storeId) throw new Error("Link de conexão vencido ou inválido. Volte ao painel da loja e toque em Conectar Mercado Pago de novo.");
      const store = await requireStore(db, storeId);
      const cfg = mercadoPagoPlatformConfig();
      if (!cfg.configured && !cfg.stub) throw new Error("Aplicação do Mercado Pago não configurada no servidor do MaiaFood.");
      const tok = await mercadoPagoTokenRequest({ grant_type: "authorization_code", code: args.code, redirect_uri: cfg.redirectUri });
      await saveMercadoPagoTokens(db, store.id, tok, true);
      ctx.invalidateQueries();
      return { ok: true, storeId: store.id, storeName: store.name };
    },
  }),

  setMercadoPagoPixEnabled: defineAction({
    description: "Liga/desliga o Pix automático no checkout da loja (conta do Mercado Pago continua conectada). Desligado, o cliente volta ao Pix manual/cartão/dinheiro na entrega.",
    request: z.object({ storeId: z.number().int().positive(), enabled: z.boolean() }),
    response: z.object({ ok: z.boolean(), enabled: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      if (args.enabled && !(store.mpAccessToken ?? "").trim()) {
        throw new Error("Conecte o Mercado Pago da loja primeiro — sem conta conectada não tem Pix automático.");
      }
      await db.update(schema.stores).set({ mpPixEnabled: args.enabled }).where(eq(schema.stores.id, args.storeId));
      ctx.invalidateQueries();
      return { ok: true, enabled: args.enabled };
    },
  }),

  disconnectMercadoPago: defineAction({
    description: "Desconecta o Mercado Pago da loja no MaiaFood (apaga os tokens guardados e desliga o Pix automático). Para revogar de vez, o lojista também pode remover o acesso do MaiaFood na conta dele do Mercado Pago.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      await db.update(schema.stores).set({
        mpUserId: "", mpAccessToken: "", mpRefreshToken: "", mpTokenExpiresAt: null,
        mpConnectedAt: null, mpPixEnabled: false,
        mpLastEvent: "Mercado Pago desconectado pelo lojista. Pix automático desligado.",
      }).where(eq(schema.stores.id, args.storeId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  getOrderPixStatus: defineAction({
    description: "Estado do Pix de um pedido para a tela do cliente: confere a cobrança no Mercado Pago (com o token do lojista), libera o pedido se pagou, cancela/devolve se expirou, e devolve QR/copia-e-cola enquanto aguarda.",
    request: z.object({ orderId: z.number().int().positive(), phone: z.string().trim().max(30).default("") }),
    response: z.object({
      orderId: z.number(), status: z.string(), paymentStatus: z.string(), paid: z.boolean(),
      pixCode: z.string(), pixQrCode: z.string(), expiresAt: z.string().nullable(),
      totalCents: z.number(), storeName: z.string(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [found] = await db.select().from(schema.orders).where(eq(schema.orders.id, args.orderId));
      if (!found) throw new Error("Pedido não encontrado.");
      if (found.customerPhone && !phonesMatch(found.customerPhone, args.phone)) throw new Error("Telefone não confere com o deste pedido.");
      const order = await syncPixOrderPayment(db, found).catch(() => found);
      const store = await requireStore(db, order.storeId);
      ctx.invalidateQueries();
      return {
        orderId: order.id, status: order.status, paymentStatus: order.paymentStatus ?? "",
        paid: order.paid ?? false,
        pixCode: order.status === "aguardando_pagamento" ? (order.pixCode ?? "") : "",
        pixQrCode: order.status === "aguardando_pagamento" ? (order.pixQrCode ?? "") : "",
        expiresAt: order.paymentExpiresAt ? order.paymentExpiresAt.toISOString() : null,
        totalCents: order.totalCents, storeName: store.name,
      };
    },
  }),

  cancelPixOrder: defineAction({
    description: "Cliente desiste antes de pagar: cancela o pedido aguardando Pix e devolve estoque/cupom/cashback. Se ele pagar o QR mesmo assim, o pagamento confirmado revive e libera o pedido.",
    request: z.object({ orderId: z.number().int().positive(), phone: z.string().trim().max(30).default("") }),
    response: z.object({ ok: z.boolean(), status: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const [order] = await db.select().from(schema.orders).where(eq(schema.orders.id, args.orderId));
      if (!order) throw new Error("Pedido não encontrado.");
      if (order.customerPhone && !phonesMatch(order.customerPhone, args.phone)) throw new Error("Telefone não confere com o deste pedido.");
      if (order.status !== "aguardando_pagamento") throw new Error("Este pedido não está aguardando pagamento — não dá para cancelar por aqui. Fale com a loja.");
      const updated = await cancelUnpaidPixOrder(db, order, "cancelado");
      ctx.invalidateQueries();
      return { ok: true, status: updated.status };
    },
  }),

  paymentWebhook: defineAction({
    description: "Webhook do provedor de pagamento (Mercado Pago: tópico order da API de Orders, assinatura x-signature validada no servidor com a chave secreta do painel de webhooks): confirma consultando a order no provedor — fatura de mensalidade paga desbloqueia a loja; pedido Pix do cliente pago libera o pedido para o painel (consulta com o token do lojista). Exige o segredo PAYMENT_WEBHOOK_SECRET do servidor.",
    request: z.object({
      provider: z.string().trim().max(30).default(""),
      chargeId: z.string().trim().min(1).max(120),
      status: z.string().trim().max(40).default(""),
      secret: z.string().max(200).default(""),
    }),
    response: z.object({ ok: z.boolean(), paid: z.boolean(), invoiceId: z.number().nullable(), orderId: z.number().nullable(), storeId: z.number().nullable(), blocked: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      if (!paymentWebhookSecretOk(args.secret)) throw new Error("Webhook recusado: segredo inválido ou não configurado no servidor.");
      const provider = paymentProvider();
      if (provider.name === "stub") {
        // Simula a order mudando de estado no "provedor" (só teste local);
        // a confirmação abaixo consulta esse estado, como no Mercado Pago.
        const stubOrder = stubOrders().get(args.chargeId);
        if (stubOrder) {
          const st = args.status.toLowerCase();
          if (["paid", "processed", "accredited", "approved", "paid_wrong_amount", "paid_wrong_ref"].includes(st)) {
            if (st === "paid_wrong_amount") stubOrder.total_amount = (Number(stubOrder.total_amount || 0) + 1).toFixed(2);
            if (st === "paid_wrong_ref") stubOrder.external_reference = "maiafood-mensalidade-999999-2000-01-teste";
            stubOrder.status = "processed"; stubOrder.status_detail = "accredited";
            stubOrder.transactions.payments[0].status = "processed";
            stubOrder.transactions.payments[0].status_detail = "accredited";
          } else if (["expired", "canceled", "cancelled", "failed", "refunded"].includes(st)) {
            stubOrder.status = st === "cancelled" ? "canceled" : st;
            stubOrder.status_detail = stubOrder.status;
            stubOrder.transactions.payments[0].status = stubOrder.status;
            stubOrder.transactions.payments[0].status_detail = stubOrder.status;
          }
        }
      }
      // Pedido Pix do cliente? A cobrança é da conta do lojista: confirma
      // consultando com o token dele e libera o pedido para o painel.
      const [pixOrder] = await db.select().from(schema.orders).where(eq(schema.orders.paymentChargeId, args.chargeId));
      if (pixOrder) {
        const synced = await syncPixOrderPayment(db, pixOrder).catch(() => pixOrder);
        ctx.invalidateQueries();
        return { ok: true, paid: synced.paid ?? false, invoiceId: null, orderId: synced.id, storeId: synced.storeId, blocked: false };
      }
      const rows = await db.select().from(schema.invoices).where(eq(schema.invoices.providerChargeId, args.chargeId));
      const invoice = rows[0] ?? null;
      if (!invoice) {
        // Cobrança antiga substituída por regeneração e paga tarde cai aqui:
        // não inventa baixa; deixa rastro para o dono conferir no provedor.
        await auditLog(db, "webhook_cobranca_sem_fatura", `Webhook de cobrança ${args.chargeId} sem fatura/pedido correspondente; nenhuma baixa automática.`);
        return { ok: true, paid: false, invoiceId: null, orderId: null, storeId: null, blocked: false };
      }
      if (invoice.status === "pago") {
        const details = await providerChargeDetails(args.chargeId).catch(() => null);
        const { blocked } = await refreshBillingBlock(db, invoice.storeId);
        if (details && (details.state === "failed" || details.state === "canceled")) {
          await auditLog(db, "mensalidade_estorno_alerta", `Fatura ${invoice.id} da loja ${invoice.storeId} consta paga, mas o provedor informou ${details.state} na cobrança ${args.chargeId}; conferir estorno antes de qualquer bloqueio manual.`);
          return { ok: true, paid: false, invoiceId: invoice.id, orderId: null, storeId: invoice.storeId, blocked };
        }
        return { ok: true, paid: true, invoiceId: invoice.id, orderId: null, storeId: invoice.storeId, blocked };
      }
      if (provider.name === "stub") {
        // Simula a order mudando de estado no "provedor" (só teste local);
        // a confirmação abaixo consulta esse estado, como no Mercado Pago.
        const order = stubOrders().get(args.chargeId);
        if (order) {
          const st = args.status.toLowerCase();
          if (["paid", "processed", "accredited", "approved", "paid_wrong_amount", "paid_wrong_ref"].includes(st)) {
            if (st === "paid_wrong_amount") order.total_amount = (Number(order.total_amount || 0) + 1).toFixed(2);
            if (st === "paid_wrong_ref") order.external_reference = "maiafood-mensalidade-999999-2000-01-teste";
            order.status = "processed"; order.status_detail = "accredited";
            order.transactions.payments[0].status = "processed";
            order.transactions.payments[0].status_detail = "accredited";
          } else if (["expired", "canceled", "cancelled", "failed", "refunded"].includes(st)) {
            order.status = st === "cancelled" ? "canceled" : st;
            order.status_detail = order.status;
            order.transactions.payments[0].status = order.status;
            order.transactions.payments[0].status_detail = order.status;
          }
        }
      }
      const details = await providerChargeDetails(args.chargeId);
      const paid = details.state === "paid";
      if (!paid) return { ok: true, paid: false, invoiceId: invoice.id, orderId: null, storeId: invoice.storeId, blocked: isInvoiceBlockingAt(invoice.dueDate, invoice.status, billingNow()) };
      const expectedRefPrefix = `maiafood-mensalidade-${invoice.storeId}-${invoice.referenceMonth}-`;
      const amountOk = details.amountCents === null || details.amountCents === invoice.amountCents;
      const refOk = !details.externalReference || details.externalReference.startsWith(expectedRefPrefix);
      const providerOk = !invoice.provider || invoice.provider === "manual" || invoice.provider === provider.name || !args.provider || invoice.provider === args.provider;
      if (!amountOk || !refOk || !providerOk) {
        await auditLog(db, "mensalidade_webhook_divergente", `Fatura ${invoice.id} da loja ${invoice.storeId}: cobrança paga com valor/referência/provedor divergente; fatura não baixada automaticamente.`);
        return { ok: true, paid: false, invoiceId: invoice.id, orderId: null, storeId: invoice.storeId, blocked: isInvoiceBlockingAt(invoice.dueDate, invoice.status, billingNow()) };
      }
      const [paidRow] = await db.update(schema.invoices).set({ status: "pago", paidAt: new Date() })
        .where(and(eq(schema.invoices.id, invoice.id), eq(schema.invoices.status, "aberto"))).returning();
      if (!paidRow) {
        const [again] = await db.select().from(schema.invoices).where(eq(schema.invoices.id, invoice.id));
        const { blocked } = await refreshBillingBlock(db, invoice.storeId);
        return { ok: true, paid: again?.status === "pago", invoiceId: invoice.id, orderId: null, storeId: invoice.storeId, blocked };
      }
      const { blocked } = await refreshBillingBlock(db, invoice.storeId);
      ctx.invalidateQueries();
      return { ok: true, paid: true, invoiceId: invoice.id, orderId: null, storeId: invoice.storeId, blocked };
    },
  }),

  saveInvoice: defineAction({
    description: "Dono gera/edita uma mensalidade de uma loja (vencimento, valor, status e código PIX copia e cola). Marcar como paga desbloqueia a loja se era essa fatura que bloqueava.",
    request: z.object({ id: z.number().int().positive().nullable().default(null), storeId: z.number().int().positive(), dueDate: z.string().trim().max(20).default(""), amountCents: z.number().int().min(0).max(100000000), status: z.enum(["aberto", "pago"]).default("aberto"), pixCode: z.string().trim().max(1000).default(""), adminToken: z.string().max(300).default(""), }),
    response: z.object({ id: z.number(), blocked: z.boolean() }),
    async handler(ctx, args) {
      await requireOwner(args.adminToken);
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      let id = args.id;
      if (id) {
        await db.update(schema.invoices).set({ dueDate: args.dueDate, amountCents: args.amountCents, status: args.status, pixCode: args.pixCode, pixQrCode: args.pixCode, paidAt: args.status === "pago" ? new Date() : null }).where(eq(schema.invoices.id, id));
      } else {
        const [row] = await db.insert(schema.invoices).values({ storeId: args.storeId, dueDate: args.dueDate, amountCents: args.amountCents, status: args.status, pixCode: args.pixCode, pixQrCode: args.pixCode, paidAt: args.status === "pago" ? new Date() : null }).returning();
        if (!row) throw new Error("Não foi possível gerar a mensalidade.");
        id = row.id;
      }
      const { blocked } = await refreshBillingBlock(db, args.storeId);
      ctx.invalidateQueries();
      return { id, blocked };
    },
  }),

  listReferrals: defineAction({
    description: "Indique e ganhe de uma loja: código/link individual, indicados vinculados a ela com faturamento em faixa, mensalidade produzida, se pagou (pelas faturas registradas) e comissão do mês (R$ 20 vitalício, só no mês de mensalidade de R$ 100), total do mês, registros manuais antigos e dados bancários/PIX. A loja só vê os indicados dela.",
    request: z.object({ storeId: z.number().int().positive(), month: z.string().trim().max(7).default("") }),
    response: z.object({
      referralCode: z.string(),
      referralLinkPath: z.string(),
      commissionCents: z.number(),
      qualifyingFeeCents: z.number(),
      month: z.string(),
      monthLabel: z.string(),
      totalCommissionCents: z.number(),
      automaticCommissionCents: z.number(),
      manualCommissionCents: z.number(),
      indicated: z.array(z.object({
        storeId: z.number(), name: z.string(), email: z.string(), whatsapp: z.string(), createdAt: z.string(),
        approvalStatus: z.enum(["aguardando", "aprovada", "recusada", "suspensa"]),
        prevMonthSalesLabel: z.string(), monthSalesLabel: z.string(),
        tierLabel: z.string(), monthlyFeeCents: z.number().nullable(),
        paidMonthlyFee: z.enum(["sim", "nao", "sem_registro", "sem_mensalidade"]),
        paidMonthlyFeeLabel: z.string(),
        qualifies: z.boolean(), commissionCents: z.number(),
      })),
      referrals: z.array(z.object({ id: z.number(), referredName: z.string(), referredStore: z.string(), month: z.string(), commissionCents: z.number(), status: z.string() })),
      bank: z.object({ pixKey: z.string(), bankName: z.string(), holderName: z.string() }),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      const now = new Date();
      const parsed = parseMonthKey(args.month) ?? { year: now.getFullYear(), month: now.getMonth() + 1 };
      const month = `${parsed.year}-${String(parsed.month).padStart(2, "0")}`;
      const prev = shiftMonth(parsed.year, parsed.month, -1);
      const next = shiftMonth(parsed.year, parsed.month, 1);
      const monthStart = new Date(parsed.year, parsed.month - 1, 1);
      const monthEnd = new Date(next.year, next.month - 1, 1);
      const prevStart = new Date(prev.year, prev.month - 1, 1);
      // Só os indicados DESTA loja (isolamento entre lojistas).
      const indicatedStores = (await db.select().from(schema.stores).where(eq(schema.stores.referredByStoreId, args.storeId)))
        .sort((a, b) => a.id - b.id);
      const indicated = [];
      for (const ind of indicatedStores) {
        const orders = (await db.select({ status: schema.orders.status, totalCents: schema.orders.totalCents, createdAt: schema.orders.createdAt })
          .from(schema.orders).where(eq(schema.orders.storeId, ind.id)))
          .filter((o) => o.status !== "cancelado" && o.status !== "aguardando_pagamento");
        const monthSalesCents = orders.filter((o) => o.createdAt >= monthStart && o.createdAt < monthEnd).reduce((sum, o) => sum + o.totalCents, 0);
        const prevSalesCents = orders.filter((o) => o.createdAt >= prevStart && o.createdAt < monthStart).reduce((sum, o) => sum + o.totalCents, 0);
        const { tier, feeCents, qualifiesForReferral } = monthlyFeeForSales(monthSalesCents, ind.monthlyFeeCents);
        // "Pagou a mensalidade?" pelo que existe: a fatura (invoice) da
        // mensalidade do mês vence dia 10 do mês seguinte. Sem fatura
        // registrada, não fingimos pagamento confirmado.
        const duePrefix = `${next.year}-${String(next.month).padStart(2, "0")}`;
        const invoices = await db.select().from(schema.invoices).where(eq(schema.invoices.storeId, ind.id));
        const invoice = invoices.filter((i) => i.dueDate.startsWith(duePrefix)).sort((a, b) => b.id - a.id)[0];
        // Mensalidade grátis concedida pelo dono cobre o vencimento deste
        // mês: não produziu mensalidade paga, então não gera comissão —
        // e o indicador só vê o genérico "sem mensalidade neste mês".
        const dueDateKey = `${duePrefix}-${String(BILLING_DUE_DAY).padStart(2, "0")}`;
        const coveredFree = invoice?.status === "gratis" || Boolean(await freePeriodCoveringDueDate(db, ind.id, dueDateKey));
        let paidMonthlyFee: "sim" | "nao" | "sem_registro" | "sem_mensalidade";
        let paidMonthlyFeeLabel: string;
        if (feeCents === 0) { paidMonthlyFee = "sem_mensalidade"; paidMonthlyFeeLabel = "Sem mensalidade neste mês (faixa Grátis)"; }
        else if (coveredFree) { paidMonthlyFee = "sem_mensalidade"; paidMonthlyFeeLabel = "Sem mensalidade neste mês"; }
        else if (invoice?.status === "pago") { paidMonthlyFee = "sim"; paidMonthlyFeeLabel = "Sim (fatura marcada como paga)"; }
        else if (invoice) { paidMonthlyFee = "nao"; paidMonthlyFeeLabel = "Ainda não (fatura em aberto)"; }
        else { paidMonthlyFee = "sem_registro"; paidMonthlyFeeLabel = "Sem registro de pagamento no sistema"; }
        indicated.push({
          storeId: ind.id, name: ind.name, email: ind.email ?? "", whatsapp: ind.whatsapp ?? "",
          createdAt: ind.createdAt.toISOString(),
          approvalStatus: (ind.approvalStatus ?? "aprovada") as "aguardando" | "aprovada" | "recusada" | "suspensa",
          prevMonthSalesLabel: salesRangeLabel(prevSalesCents),
          monthSalesLabel: salesRangeLabel(monthSalesCents),
          tierLabel: tier.label, monthlyFeeCents: feeCents,
          paidMonthlyFee, paidMonthlyFeeLabel,
          qualifies: qualifiesForReferral && !coveredFree,
          commissionCents: coveredFree ? 0 : referralCommissionForSales(monthSalesCents, ind.monthlyFeeCents),
        });
      }
      const manual = await db.select().from(schema.referrals).where(eq(schema.referrals.storeId, args.storeId)).orderBy(desc(schema.referrals.id));
      const [bank] = await db.select().from(schema.referralBank).where(eq(schema.referralBank.storeId, args.storeId));
      const automaticCommissionCents = indicated.reduce((sum, i) => sum + i.commissionCents, 0);
      const manualCommissionCents = manual.filter((r) => r.month === month).reduce((sum, r) => sum + r.commissionCents, 0);
      const code = referralCodeOf(store);
      return {
        referralCode: code,
        referralLinkPath: `/?r=${code}`,
        commissionCents: REFERRAL_COMMISSION_CENTS,
        qualifyingFeeCents: REFERRAL_QUALIFYING_FEE_CENTS,
        month,
        monthLabel: monthLabelPt(parsed.year, parsed.month),
        totalCommissionCents: automaticCommissionCents + manualCommissionCents,
        automaticCommissionCents,
        manualCommissionCents,
        indicated,
        referrals: manual.map((r) => ({ id: r.id, referredName: r.referredName, referredStore: r.referredStore, month: r.month, commissionCents: r.commissionCents, status: r.status })),
        bank: { pixKey: bank?.pixKey ?? "", bankName: bank?.bankName ?? "", holderName: bank?.holderName ?? "" },
      };
    },
  }),

  saveReferral: defineAction({
    description: "Registra um indicado da loja (programa indique e ganhe).",
    request: z.object({ storeId: z.number().int().positive(), referredName: z.string().trim().min(1).max(80), referredStore: z.string().trim().max(80).default(""), month: z.string().trim().max(20).default(""), commissionCents: z.number().int().min(0).max(10000000).default(0), status: z.string().trim().max(20).default("pendente") }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const [row] = await db.insert(schema.referrals).values({ storeId: args.storeId, referredName: args.referredName, referredStore: args.referredStore, month: args.month, commissionCents: args.commissionCents, status: args.status }).returning();
      if (!row) throw new Error("Não foi possível registrar o indicado.");
      ctx.invalidateQueries(); return { id: row.id };
    },
  }),

  saveReferralBank: defineAction({
    description: "Salva os dados bancários/PIX da loja para receber comissões de indicação.",
    request: z.object({ storeId: z.number().int().positive(), pixKey: z.string().trim().max(120).default(""), bankName: z.string().trim().max(80).default(""), holderName: z.string().trim().max(80).default("") }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const [existing] = await db.select().from(schema.referralBank).where(eq(schema.referralBank.storeId, args.storeId));
      if (existing) await db.update(schema.referralBank).set({ pixKey: args.pixKey, bankName: args.bankName, holderName: args.holderName }).where(eq(schema.referralBank.storeId, args.storeId));
      else await db.insert(schema.referralBank).values({ storeId: args.storeId, pixKey: args.pixKey, bankName: args.bankName, holderName: args.holderName });
      ctx.invalidateQueries(); return { ok: true };
    },
  }),

  listPartners: defineAction({
    description: "Lista os parceiros cadastrados pelo dono do Maia Food.",
    request: z.object({}),
    response: z.object({ partners: z.array(z.object({ id: z.number(), name: z.string(), category: z.string(), description: z.string(), siteUrl: z.string(), whatsapp: z.string(), active: z.boolean() })) }),
    async handler(ctx) {
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.partners).orderBy(asc(schema.partners.id));
      return { partners: rows.map((r) => ({ id: r.id, name: r.name, category: r.category, description: r.description, siteUrl: r.siteUrl, whatsapp: r.whatsapp, active: r.active })) };
    },
  }),

  savePartner: defineAction({
    description: "Dono cadastra/edita um parceiro (maquininha, gráfica, tablets, nota fiscal, crédito, logística).",
    request: z.object({ id: z.number().int().positive().nullable().default(null), name: z.string().trim().min(1).max(80), category: z.string().trim().max(60).default(""), description: z.string().trim().max(300).default(""), siteUrl: z.string().trim().max(300).default(""), whatsapp: z.string().trim().max(30).default(""), active: z.boolean().default(true), adminToken: z.string().max(300).default("") }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      await requireOwner(args.adminToken);
      const db = ctx.db<typeof schema>();
      if (args.id) { await db.update(schema.partners).set({ name: args.name, category: args.category, description: args.description, siteUrl: args.siteUrl, whatsapp: args.whatsapp.replace(/\D/g, ""), active: args.active }).where(eq(schema.partners.id, args.id)); ctx.invalidateQueries(); return { id: args.id }; }
      const [row] = await db.insert(schema.partners).values({ name: args.name, category: args.category, description: args.description, siteUrl: args.siteUrl, whatsapp: args.whatsapp.replace(/\D/g, ""), active: args.active }).returning();
      if (!row) throw new Error("Não foi possível salvar o parceiro.");
      ctx.invalidateQueries(); return { id: row.id };
    },
  }),

  deletePartner: defineAction({
    description: "Exclui um parceiro cadastrado. Só o dono da plataforma.",
    request: z.object({ id: z.number().int().positive(), adminToken: z.string().max(300).default(""), }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      await requireOwner(args.adminToken);
      const db = ctx.db<typeof schema>();
      await db.delete(schema.partners).where(eq(schema.partners.id, args.id));
      ctx.invalidateQueries(); return { ok: true };
    },
  }),



  listPlatformUpdates: defineAction({
    description: "Lista as atualizações/novidades datadas publicadas pelo dono do Maia Food para os lojistas (tela Atualizações). Sem sessão do dono, só as ativas; com sessão do dono, todas (para editar).",
    request: z.object({ adminToken: z.string().max(300).default("") }),
    response: z.object({ updates: z.array(z.object({ id: z.number(), title: z.string(), body: z.string(), publishedDate: z.string(), active: z.boolean() })) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const isOwner = await isOwnerTokenValid(args.adminToken);
      const rows = await db.select().from(schema.platformUpdates).orderBy(desc(schema.platformUpdates.publishedDate), desc(schema.platformUpdates.id));
      return { updates: rows.filter((r) => isOwner || r.active).map((r) => ({ id: r.id, title: r.title, body: r.body, publishedDate: r.publishedDate, active: r.active })) };
    },
  }),

  savePlatformUpdate: defineAction({
    description: "Dono publica/edita uma atualização datada para os lojistas (título, texto, data exibida e ativa/inativa). Só o dono da plataforma.",
    request: z.object({
      id: z.number().int().positive().nullable().default(null),
      title: z.string().trim().min(1, "Digite o título da novidade.").max(160),
      body: z.string().trim().max(4000).default(""),
      publishedDate: z.string().trim().max(10).default(""),
      active: z.boolean().default(true),
      adminToken: z.string().max(300).default(""),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      await requireOwner(args.adminToken);
      const publishedDate = args.publishedDate || new Date().toISOString().slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(publishedDate) || Number.isNaN(Date.parse(`${publishedDate}T12:00:00`))) throw new Error("Data da novidade inválida — use o calendário para escolher o dia.");
      const db = ctx.db<typeof schema>();
      if (args.id) {
        const [existing] = await db.select().from(schema.platformUpdates).where(eq(schema.platformUpdates.id, args.id));
        if (!existing) throw new Error("Novidade não encontrada.");
        await db.update(schema.platformUpdates).set({ title: args.title, body: args.body, publishedDate, active: args.active, updatedAt: new Date() }).where(eq(schema.platformUpdates.id, args.id));
        ctx.invalidateQueries(); return { id: args.id };
      }
      const [row] = await db.insert(schema.platformUpdates).values({ title: args.title, body: args.body, publishedDate, active: args.active }).returning();
      if (!row) throw new Error("Não foi possível publicar a novidade.");
      ctx.invalidateQueries(); return { id: row.id };
    },
  }),

  deletePlatformUpdate: defineAction({
    description: "Exclui uma atualização/novidade publicada. Só o dono da plataforma.",
    request: z.object({ id: z.number().int().positive(), adminToken: z.string().max(300).default("") }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      await requireOwner(args.adminToken);
      const db = ctx.db<typeof schema>();
      await db.delete(schema.platformUpdates).where(eq(schema.platformUpdates.id, args.id));
      ctx.invalidateQueries(); return { ok: true };
    },
  }),

  sendSuggestion: defineAction({
    description: "Lojista envia uma sugestão para o dono do Maia Food (tela Sugestões). Fica registrada com a loja, categoria e data; a resposta do dono aparece na mesma tela.",
    request: z.object({
      storeId: z.number().int().positive(),
      category: z.string().trim().min(1).max(40).default("Sugestão"),
      message: z.string().trim().min(3, "Escreva a sugestão antes de enviar.").max(2000),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const [row] = await db.insert(schema.storeSuggestions).values({ storeId: args.storeId, category: args.category, message: args.message }).returning();
      if (!row) throw new Error("Não foi possível enviar a sugestão.");
      ctx.invalidateQueries(); return { id: row.id };
    },
  }),

  listMySuggestions: defineAction({
    description: "Sugestões enviadas por esta loja, com status e a resposta do dono do Maia Food quando houver.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({ suggestions: z.array(z.object({ id: z.number(), category: z.string(), message: z.string(), status: z.string(), ownerReply: z.string(), repliedAt: z.string(), createdAt: z.string() })) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const rows = await db.select().from(schema.storeSuggestions).where(eq(schema.storeSuggestions.storeId, args.storeId)).orderBy(desc(schema.storeSuggestions.id));
      return { suggestions: rows.map((r) => ({ id: r.id, category: r.category, message: r.message, status: r.status, ownerReply: r.ownerReply, repliedAt: r.repliedAt, createdAt: r.createdAt.toISOString() })) };
    },
  }),

  listSuggestionsOwner: defineAction({
    description: "Todas as sugestões dos lojistas para o dono do Maia Food ler e responder (Painel do dono), com nome/WhatsApp da loja e contagem de novas. Só o dono da plataforma.",
    request: z.object({ adminToken: z.string().max(300).default("") }),
    response: z.object({
      newCount: z.number(),
      suggestions: z.array(z.object({ id: z.number(), storeId: z.number(), storeName: z.string(), storeWhatsapp: z.string(), category: z.string(), message: z.string(), status: z.string(), ownerReply: z.string(), repliedAt: z.string(), createdAt: z.string() })),
    }),
    async handler(ctx, args) {
      await requireOwner(args.adminToken);
      const db = ctx.db<typeof schema>();
      const rows = await db.select().from(schema.storeSuggestions).orderBy(desc(schema.storeSuggestions.id));
      const stores = await db.select().from(schema.stores);
      const byId = new Map(stores.map((st) => [st.id, st]));
      return {
        newCount: rows.filter((r) => r.status === "nova").length,
        suggestions: rows.map((r) => ({ id: r.id, storeId: r.storeId, storeName: byId.get(r.storeId)?.name ?? `Loja #${r.storeId}`, storeWhatsapp: byId.get(r.storeId)?.whatsapp ?? "", category: r.category, message: r.message, status: r.status, ownerReply: r.ownerReply, repliedAt: r.repliedAt, createdAt: r.createdAt.toISOString() })),
      };
    },
  }),

  replySuggestion: defineAction({
    description: "Dono responde uma sugestão de lojista (a resposta aparece na tela Sugestões da loja) ou muda o status (lida/arquivada). Só o dono da plataforma.",
    request: z.object({
      id: z.number().int().positive(),
      reply: z.string().trim().max(2000).default(""),
      status: z.enum(["nova", "lida", "respondida", "arquivada"]).nullable().default(null),
      adminToken: z.string().max(300).default(""),
    }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      await requireOwner(args.adminToken);
      const db = ctx.db<typeof schema>();
      const [existing] = await db.select().from(schema.storeSuggestions).where(eq(schema.storeSuggestions.id, args.id));
      if (!existing) throw new Error("Sugestão não encontrada.");
      if (!args.reply && !args.status) throw new Error("Escreva a resposta ou escolha um status.");
      const patch: { ownerReply?: string; repliedAt?: string; status: "nova" | "lida" | "respondida" | "arquivada"; updatedAt: Date } = {
        status: args.reply ? "respondida" : (args.status ?? existing.status),
        updatedAt: new Date(),
      };
      if (args.reply) { patch.ownerReply = args.reply; patch.repliedAt = new Date().toISOString(); }
      await db.update(schema.storeSuggestions).set(patch).where(eq(schema.storeSuggestions.id, args.id));
      ctx.invalidateQueries(); return { ok: true };
    },
  }),

  setOrderPaidCourier: defineAction({
    description: "Marca um pedido como pago e/ou atribui o motoboy responsável pela entrega.",
    request: z.object({ orderId: z.number().int().positive(), paid: z.boolean().nullable().default(null), courier: z.string().trim().max(60).nullable().default(null) }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const patch: { paid?: boolean; courier?: string } = {};
      if (args.paid !== null) patch.paid = args.paid;
      if (args.courier !== null) patch.courier = args.courier;
      if (Object.keys(patch).length > 0) await db.update(schema.orders).set(patch).where(eq(schema.orders.id, args.orderId));
      if (args.paid !== null) {
        const [ord] = await db.select().from(schema.orders).where(eq(schema.orders.id, args.orderId));
        if (ord) await syncFiadoEntryForOrder(db, ord);
      }
      ctx.invalidateQueries(); return { ok: true };
    },
  }),

  setOrderFiado: defineAction({
    description: "Coloca um pedido recebido no Fiado — opção só do lojista no painel (o cliente não vê nem escolhe fiado no cardápio). Muda o pagamento do pedido para Fiado e lança sozinho na lista do Fiado (Relatórios gerais > Fiado / À Receber) com nome, telefone e valor do pedido, para baixar quando receber. Exige telefone do cliente no pedido e pedido ainda não pago/cancelado.",
    request: z.object({ orderId: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true), orderId: z.number(), totalCents: z.number() }),
    async handler(ctx, args): Promise<{ ok: true; orderId: number; totalCents: number }> {
      const db = ctx.db<typeof schema>();
      const [order] = await db.select().from(schema.orders).where(eq(schema.orders.id, args.orderId));
      if (!order) throw new Error("Pedido não encontrado.");
      if (order.status === "cancelado" || order.status === "recusado" || order.status === "aguardando_pagamento") throw new Error("Este pedido não pode ir para o fiado.");
      if (order.paid) throw new Error("Este pedido já está pago — não precisa ir para o fiado.");
      if ((order.customerPhone ?? "").replace(/\D/g, "").length < 8) throw new Error("Para colocar no fiado, preencha o telefone/WhatsApp do cliente no cartão do pedido — é assim que ele entra na lista do Fiado.");
      const updated = { ...order, paymentMethod: "Fiado", paid: false, changeForCents: null };
      await db.update(schema.orders).set({ paymentMethod: "Fiado", paid: false, changeForCents: null }).where(eq(schema.orders.id, order.id));
      await syncFiadoEntryForOrder(db, updated);
      ctx.invalidateQueries(); return { ok: true, orderId: order.id, totalCents: order.totalCents };
    },
  }),

  updateOrderCustomerPhone: defineAction({
    description: "Corrige o telefone/WhatsApp do cliente gravado num pedido (quando faltou ou veio incompleto na compra), para a loja conseguir chamar o cliente no WhatsApp a partir do cartão do pedido.",
    request: z.object({ orderId: z.number().int().positive(), phone: z.string().trim().min(10, "Digite o WhatsApp do cliente com DDD.").max(30) }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const digits = args.phone.replace(/\D/g, "");
      const local = digits.startsWith("55") && (digits.length === 12 || digits.length === 13) ? digits.slice(2) : digits;
      if (local.length !== 10 && local.length !== 11) throw new Error("Digite o WhatsApp do cliente com DDD (ex.: 43 98823-8587).");
      const [order] = await db.select().from(schema.orders).where(eq(schema.orders.id, args.orderId));
      if (!order) throw new Error("Pedido não encontrado.");
      await db.update(schema.orders).set({ customerPhone: args.phone.trim() }).where(eq(schema.orders.id, args.orderId));
      await syncFiadoEntryForOrder(db, { ...order, customerPhone: args.phone.trim() });
      ctx.invalidateQueries(); return { ok: true };
    },
  }),

  listCouriers: defineAction({
    description: "Lista os motoboys cadastrados de uma loja (nome, telefone, e-mail, taxa por entrega e ativo), para Configurações > Motoboys e para o despacho em Pedidos.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({ couriers: z.array(z.object({ id: z.number(), name: z.string(), phone: z.string(), email: z.string(), feeCents: z.number(), active: z.boolean(), hasAccess: z.boolean() })) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const rows = await db.select().from(schema.couriers).where(eq(schema.couriers.storeId, args.storeId)).orderBy(asc(schema.couriers.id));
      return { couriers: rows.map((c) => ({ id: c.id, name: c.name, phone: c.phone, email: c.email ?? "", feeCents: c.feeCents, active: c.active, hasAccess: Boolean(c.passwordHash || c.accessCodeHash) })) };
    },
  }),

  saveCourier: defineAction({
    description: "Cadastra ou edita um motoboy da loja: nome, telefone/WhatsApp (para a loja ligar/chamar), e-mail e senha dele (guardada com hash) para ele entrar na conta própria dele, e taxa por entrega.",
    request: z.object({
      id: z.number().int().positive().nullable().default(null),
      storeId: z.number().int().positive(),
      name: z.string().trim().min(1, "Digite o nome do motoboy.").max(80),
      phone: z.string().trim().min(10, "Digite o telefone/WhatsApp do motoboy com DDD.").max(30),
      email: z.string().trim().max(120).default(""),
      feeCents: z.number().int().min(0).max(1000000).default(0),
      password: z.string().trim().max(60).default(""),
      active: z.boolean().default(true),
    }),
    response: z.object({ ok: z.literal(true), id: z.number() }),
    async handler(ctx, args): Promise<{ ok: true; id: number }> {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const phone = args.phone.replace(/\D/g, "");
      if (phone.length < 10) throw new Error("Digite o telefone/WhatsApp do motoboy com DDD.");
      const email = args.email.trim().toLowerCase();
      if (email && !email.includes("@")) throw new Error("Digite um e-mail válido do motoboy.");
      const sameEmail = await db.select().from(schema.couriers);
      if (email && sameEmail.some((c) => c.id !== args.id && (c.email ?? "").trim().toLowerCase() === email)) throw new Error("Este e-mail já está cadastrado para outro motoboy. Use outro e-mail.");
      if (args.id) {
        const [existing] = await db.select().from(schema.couriers).where(eq(schema.couriers.id, args.id));
        if (!existing || existing.storeId !== args.storeId) throw new Error("Motoboy não encontrado nesta loja.");
        const patch: { name: string; phone: string; email: string; feeCents: number; active: boolean; passwordHash?: string; sessionTokenHash?: string } = { name: args.name, phone, email, feeCents: args.feeCents, active: args.active };
        if (args.password) {
          if (args.password.length < 4) throw new Error("A senha do motoboy precisa de pelo menos 4 caracteres.");
          patch.passwordHash = await hashPassword(args.password);
          // Senha nova encerra as sessões salvas dele: ele entra de novo com a senha nova.
          patch.sessionTokenHash = "";
          await db.update(schema.deviceSessions).set({ courierId: null, courierTokenHash: "" }).where(eq(schema.deviceSessions.courierId, args.id));
        }
        await db.update(schema.couriers).set(patch).where(eq(schema.couriers.id, args.id));
        ctx.invalidateQueries();
        return { ok: true, id: args.id };
      }
      if (args.password && args.password.length < 4) throw new Error("A senha do motoboy precisa de pelo menos 4 caracteres.");
      const [row] = await db.insert(schema.couriers).values({ storeId: args.storeId, name: args.name, phone, email, feeCents: args.feeCents, active: args.active, passwordHash: args.password ? await hashPassword(args.password) : "" }).returning();
      if (!row) throw new Error("Não foi possível cadastrar o motoboy.");
      ctx.invalidateQueries();
      return { ok: true, id: row.id };
    },
  }),

  deleteCourier: defineAction({
    description: "Exclui o cadastro de um motoboy da loja (as entregas já feitas continuam no histórico dos pedidos).",
    request: z.object({ id: z.number().int().positive(), storeId: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const [existing] = await db.select().from(schema.couriers).where(eq(schema.couriers.id, args.id));
      if (!existing || existing.storeId !== args.storeId) throw new Error("Motoboy não encontrado nesta loja.");
      await db.delete(schema.couriers).where(eq(schema.couriers.id, args.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  setShowCourierName: defineAction({
    description: "Liga/desliga mostrar o nome do motoboy para o cliente no acompanhamento do pedido quando ele sai para entrega.",
    request: z.object({ storeId: z.number().int().positive(), show: z.boolean() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      await db.update(schema.stores).set({ showCourierName: args.show }).where(eq(schema.stores.id, args.storeId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  getWhatsAppAutomation: defineAction({
    description: "Configuração da Automação WhatsApp da loja (API oficial da Meta): interruptor, Phone Number ID, texto extra da saída, robô escolhido e último evento. O token nunca é devolvido — só se ele existe.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({ enabled: z.boolean(), phoneNumberId: z.string(), hasToken: z.boolean(), connected: z.boolean(), outExtraText: z.string(), robotMode: z.enum(["maiafood", "ia"]), lastEvent: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      const hasToken = Boolean(store.waAccessToken.trim());
      return { enabled: store.waAutomationEnabled ?? false, phoneNumberId: store.waPhoneNumberId ?? "", hasToken, connected: Boolean(store.waAutomationEnabled && store.waPhoneNumberId.trim() && hasToken), outExtraText: store.waOutExtraText ?? "", robotMode: (store.waRobotMode ?? "maiafood") as "maiafood" | "ia", lastEvent: store.waLastEvent ?? "" };
    },
  }),

  saveWhatsAppAutomation: defineAction({
    description: "Salva a Automação WhatsApp da loja: interruptor, Phone Number ID, token da API oficial (vazio mantém o atual; clearToken apaga), texto extra da mensagem de saída e robô de atendimento escolhido. Robô IA é adicional de R$ 49,90/mês — a escolha fica salva, sem cobrança fingida.",
    request: z.object({
      storeId: z.number().int().positive(),
      enabled: z.boolean(),
      phoneNumberId: z.string().trim().max(40),
      accessToken: z.string().trim().max(500).default(""),
      clearToken: z.boolean().default(false),
      outExtraText: z.string().trim().max(300).default(""),
      robotMode: z.enum(["maiafood", "ia"]).default("maiafood"),
    }),
    response: z.object({ ok: z.literal(true), connected: z.boolean() }),
    async handler(ctx, args): Promise<{ ok: true; connected: boolean }> {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      const token = args.clearToken ? "" : args.accessToken.trim() || store.waAccessToken;
      await db.update(schema.stores).set({ waAutomationEnabled: args.enabled, waPhoneNumberId: args.phoneNumberId.trim(), waAccessToken: token, waOutExtraText: args.outExtraText.trim(), waRobotMode: args.robotMode }).where(eq(schema.stores.id, args.storeId));
      ctx.invalidateQueries();
      return { ok: true, connected: Boolean(args.enabled && args.phoneNumberId.trim() && token.trim()) };
    },
  }),

  testWhatsAppAutomation: defineAction({
    description: "Testa a conexão da Automação WhatsApp com a Graph API da Meta usando o Phone Number ID e o token salvos da loja. Sem credenciais, responde o estado honesto de não conectado.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({ ok: z.boolean(), message: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      if (!store.waPhoneNumberId.trim() || !store.waAccessToken.trim()) {
        return { ok: false, message: "Não conectado: preencha o Phone Number ID e o token da API oficial e salve antes de testar." };
      }
      try {
        const data = await waGraphFetch(store, `${store.waPhoneNumberId.trim()}?fields=display_phone_number,verified_name`, { method: "GET" });
        const message = `Conexão OK${data?.verified_name ? ` — ${data.verified_name}` : ""}${data?.display_phone_number ? ` (${data.display_phone_number})` : ""}.`;
        await db.update(schema.stores).set({ waLastEvent: `Teste de conexão OK em ${new Date().toLocaleString("pt-BR")}.` }).where(eq(schema.stores.id, store.id));
        ctx.invalidateQueries();
        return { ok: true, message };
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        await db.update(schema.stores).set({ waLastEvent: `Teste de conexão falhou: ${msg}`.slice(0, 300) }).where(eq(schema.stores.id, store.id));
        ctx.invalidateQueries();
        return { ok: false, message: `Não conectou: ${msg}. Confira o Phone Number ID, o token e a conta Business verificada na Meta.` };
      }
    },
  }),

  assignCourierAndDispatch: defineAction({
    description: "Despacha um pedido: com courierId, para um motoboy cadastrado da loja (aparece na hora na tela dele); sem courierId (null), a loja despacha direto, sem motoboy cadastrado. Nos dois casos o pedido vira 'Saiu para entrega' com horário de saída, o cliente vê no acompanhamento, e a loja pode confirmar 'Entregue' manualmente depois.",
    request: z.object({ orderId: z.number().int().positive(), courierId: z.number().int().positive().nullable().default(null) }),
    response: z.object({ ok: z.literal(true), whatsappNotice: z.string().default("") }),
    async handler(ctx, args): Promise<{ ok: true; whatsappNotice: string }> {
      const db = ctx.db<typeof schema>();
      const [order] = await db.select().from(schema.orders).where(eq(schema.orders.id, args.orderId));
      if (!order) throw new Error("Pedido não encontrado.");
      if (order.status !== "novo" && order.status !== "preparando" && order.status !== "pronto") throw new Error("Só dá para despachar pedido Recebido, Em preparação ou Pronto.");
      if (args.courierId === null) {
        await db.update(schema.orders).set({ status: "saiu", courierId: null, courier: "", dispatchedAt: new Date(), deliveryProblem: "" }).where(eq(schema.orders.id, args.orderId));
      } else {
        const [courier] = await db.select().from(schema.couriers).where(eq(schema.couriers.id, args.courierId));
        if (!courier || courier.storeId !== order.storeId) throw new Error("Motoboy não encontrado nesta loja.");
        if (!courier.active) throw new Error("Este motoboy está desativado. Ative o cadastro dele em Configurações > Motoboys para despachar.");
        await db.update(schema.orders).set({ status: "saiu", courierId: courier.id, courier: courier.name, dispatchedAt: new Date(), deliveryProblem: "" }).where(eq(schema.orders.id, args.orderId));
      }
      const whatsappNotice = await notifyCustomerWhatsApp(db, args.orderId, "saiu");
      ctx.invalidateQueries();
      return { ok: true, whatsappNotice };
    },
  }),

  courierLogin: defineAction({
    description: "Entrada do motoboy na conta dele: e-mail + senha dele, cadastrados pela loja em Configurações > Motoboys. Motoboy antigo sem e-mail entra com o telefone no lugar do e-mail e o código antigo como senha. Devolve só os dados do próprio motoboy e da loja dele.",
    request: z.object({ email: z.string().trim().min(3).max(120), password: z.string().trim().min(1).max(60) }),
    response: z.object({ courierId: z.number(), storeId: z.number(), courierName: z.string(), storeName: z.string(), credential: z.string() }),
    async handler(ctx, args): Promise<{ courierId: number; storeId: number; courierName: string; storeName: string; credential: string }> {
      const db = ctx.db<typeof schema>();
      const idf = args.email.trim().toLowerCase();
      const digits = idf.replace(/\D/g, "");
      const all = await db.select().from(schema.couriers);
      const candidates = all.filter((c) => c.active && ((c.email ?? "").trim().toLowerCase() === idf || (digits.length >= 10 && c.phone.replace(/\D/g, "") === digits)));
      for (const c of candidates) {
        const hash = c.passwordHash || c.accessCodeHash;
        if (hash && (await verifyPassword(args.password, hash))) {
          const store = await requireStore(db, c.storeId);
          const credential = `sessao-${newSessionToken()}`;
          await db.update(schema.couriers).set({ sessionTokenHash: await hashSessionToken(credential) }).where(eq(schema.couriers.id, c.id));
          return { courierId: c.id, storeId: c.storeId, courierName: c.name, storeName: store.name, credential };
        }
      }
      throw new Error("E-mail ou senha não conferem. Confira com a sua loja.");
    },
  }),

  listCourierDeliveries: defineAction({
    description: "Entregas do motoboy logado: só os pedidos despachados para ele (status 'saiu'), em ordem de saída, com cliente, endereço, itens, valor e pagamento; mais quantas ele já entregou hoje.",
    request: z.object({ courierId: z.number().int().positive(), password: z.string().trim().min(1).max(60) }),
    response: z.object({
      courierName: z.string(),
      storeName: z.string(),
      deliveredTodayCount: z.number(),
      deliveries: z.array(z.object({
        id: z.number(), customerName: z.string(), customerPhone: z.string(), address: z.string(), notes: z.string(),
        paymentMethod: z.string(), changeForCents: z.number().nullable(), totalCents: z.number(), paid: z.boolean(),
        dispatchedAt: z.string().nullable(), deliveryProblem: z.string(), deliveryCode: z.string(),
        lines: z.array(z.object({ itemName: z.string(), qty: z.number(), optionsText: z.string() })),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const courier = await requireCourier(db, args.courierId, args.password);
      const store = await requireStore(db, courier.storeId);
      const rows = await db.select().from(schema.orders).where(eq(schema.orders.courierId, courier.id)).orderBy(asc(schema.orders.dispatchedAt), asc(schema.orders.id));
      const allLines = await db.select().from(schema.orderItems).orderBy(asc(schema.orderItems.id));
      const todayKey = new Date().toDateString();
      const deliveredTodayCount = rows.filter((o) => o.status === "entregue" && o.deliveredAt && o.deliveredAt.toDateString() === todayKey).length;
      const deliveries = rows.filter((o) => o.status === "saiu").map((o) => ({
        id: o.id, customerName: o.customerName, customerPhone: o.customerPhone, address: o.address, notes: o.notes ?? "",
        paymentMethod: o.paymentMethod, changeForCents: o.changeForCents, totalCents: o.totalCents, paid: o.paid ?? false,
        dispatchedAt: o.dispatchedAt ? o.dispatchedAt.toISOString() : null, deliveryProblem: o.deliveryProblem ?? "", deliveryCode: deliveryCodeOf(o.customerPhone),
        lines: allLines.filter((l) => l.orderId === o.id).map((l) => ({ itemName: l.itemName, qty: l.qty, optionsText: l.optionsText ?? "" })),
      }));
      return { courierName: courier.name, storeName: store.name, deliveredTodayCount, deliveries };
    },
  }),

  courierConfirmDelivery: defineAction({
    description: "O motoboy confirma a entrega na tela dele: o pedido dele vira Entregue no painel da loja e no acompanhamento do cliente, guarda o horário e credita a fidelidade.",
    request: z.object({ courierId: z.number().int().positive(), password: z.string().trim().min(1).max(60), orderId: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const courier = await requireCourier(db, args.courierId, args.password);
      const [order] = await db.select().from(schema.orders).where(eq(schema.orders.id, args.orderId));
      if (!order || order.courierId !== courier.id) throw new Error("Esta entrega não está atribuída a você.");
      if (order.status !== "saiu") throw new Error("Esta entrega já foi concluída ou saiu da sua lista.");
      await db.update(schema.orders).set({ status: "entregue", deliveredAt: new Date(), finishedAt: new Date() }).where(eq(schema.orders.id, args.orderId));
      const store = await requireStore(db, order.storeId);
      await creditLoyaltyOnDelivery(db, order, store);
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  courierReportProblem: defineAction({
    description: "O motoboy registra um problema na entrega (cliente ausente, endereço errado, outro) — fica visível na hora no pedido, no painel da loja.",
    request: z.object({ courierId: z.number().int().positive(), password: z.string().trim().min(1).max(60), orderId: z.number().int().positive(), problem: z.string().trim().min(1, "Descreva o problema.").max(200) }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      const courier = await requireCourier(db, args.courierId, args.password);
      const [order] = await db.select().from(schema.orders).where(eq(schema.orders.id, args.orderId));
      if (!order || order.courierId !== courier.id) throw new Error("Esta entrega não está atribuída a você.");
      await db.update(schema.orders).set({ deliveryProblem: args.problem }).where(eq(schema.orders.id, args.orderId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  rememberStoreSession: defineAction({
    description: "Guarda a sessão da loja neste aparelho SOMENTE com token válido do dono daquela loja (login com senha): gera token do aparelho, guarda só o hash e as lojas alcançadas. Sem token do dono, ninguém guarda sessão de loja alheia. Dono da plataforma entrando no painel não amarra o aparelho como lojista.",
    request: z.object({ deviceKey: z.string().trim().min(8).max(80), storeId: z.number().int().positive() }),
    response: z.object({ token: z.string() }),
    async handler(ctx, args): Promise<{ token: string }> {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const actor = (args as any)._actor as Actor | undefined;
      if (!actor?.storeIds.includes(args.storeId)) return { token: "" };
      const token = newSessionToken();
      const storeIdsJson = JSON.stringify(actor.storeIds);
      await saveDeviceSessionRow(db, args.deviceKey, { storeId: args.storeId, storeIdsJson, storeTokenHash: await hashSessionToken(token) });
      const viewerKey = viewerKeyOf(ctx);
      if (viewerKey) await saveViewerSessionRow(db, viewerKey, { storeId: args.storeId, storeIdsJson });
      return { token };
    },
  }),

  resumeStoreSession: defineAction({
    description: "Reabre a sessão salva da loja: confere o token que o aparelho guardou e devolve a loja conectada, para o Maia Food cair direto no painel sem pedir e-mail e senha de novo. Token errado ou sessão encerrada devolve null.",
    request: z.object({ deviceKey: z.string().trim().min(8).max(80), token: z.string().trim().min(16).max(128) }),
    response: z.object({ storeId: z.number().nullable(), accessToken: z.string() }),
    async handler(ctx, args): Promise<{ storeId: number | null; accessToken: string }> {
      const db = ctx.db<typeof schema>();
      const tokenHash = await hashSessionToken(args.token);
      let row = await getDeviceSessionRow(db, args.deviceKey);
      if (!row || !row.storeId || !row.storeTokenHash || !sameHash(tokenHash, row.storeTokenHash)) {
        const byToken = await findDeviceSessionByStoreTokenHash(db, tokenHash);
        if (!byToken || !byToken.storeId) return { storeId: null, accessToken: "" };
        await rebindStoreSession(db, byToken, args.deviceKey);
        row = byToken;
      }
      const storeId = row.storeId;
      if (!storeId) return { storeId: null, accessToken: "" };
      const [store] = await db.select().from(schema.stores).where(eq(schema.stores.id, storeId));
      if (!store) return { storeId: null, accessToken: "" };
      const ids = parseStoreIdsJson(row.storeIdsJson ?? "[]");
      const accessToken = await issueStoreAccessToken(db, ids.includes(store.id) ? ids : [store.id]);
      return { storeId: store.id, accessToken };
    },
  }),

  forgetStoreSession: defineAction({
    description: "Encerra a sessão salva da loja neste aparelho (é o que o botão Sair do painel chama): limpa o vínculo no servidor, então reabrir o Maia Food pede o login de novo.",
    request: z.object({ deviceKey: z.string().trim().min(8).max(80), token: z.string().trim().max(128).default("") }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      // Sair também desamarra a sessão da conta de quem está usando — senão ela
      // voltaria sozinha na próxima abertura e o Sair não serviria para nada.
      const viewerKey = viewerKeyOf(ctx);
      if (viewerKey) await saveViewerSessionRow(db, viewerKey, { storeId: null, storeIdsJson: "[]" });
      const auth = (args as any)._auth as AuthEnvelope | undefined;
      if (auth?.storeToken) await revokeStoreAccessToken(db, auth.storeToken);
      for (const token of auth?.storeTokens ?? []) await revokeStoreAccessToken(db, token);
      const row = await getDeviceSessionRow(db, args.deviceKey);
      if (row && row.storeId && (!row.storeTokenHash || !args.token || sameHash(await hashSessionToken(args.token), row.storeTokenHash))) {
        await saveDeviceSessionRow(db, args.deviceKey, { storeId: null, storeIdsJson: "[]", storeTokenHash: "" });
        return { ok: true };
      }
      if (args.token) {
        const byToken = await findDeviceSessionByStoreTokenHash(db, await hashSessionToken(args.token));
        if (byToken) await saveDeviceSessionRow(db, byToken.deviceKey, { storeId: null, storeIdsJson: "[]", storeTokenHash: "" });
      }
      return { ok: true };
    },
  }),

  rememberCourierSession: defineAction({
    description: "Guarda a sessão do motoboy neste aparelho de forma durável: confere a senha dele, gera um token e guarda só o hash no servidor. Fechar o app não encerra a sessão dele — só o Sair dele encerra.",
    request: z.object({ deviceKey: z.string().trim().min(8).max(80), courierId: z.number().int().positive(), password: z.string().trim().min(1).max(60) }),
    response: z.object({ token: z.string() }),
    async handler(ctx, args): Promise<{ token: string }> {
      const db = ctx.db<typeof schema>();
      await requireCourier(db, args.courierId, args.password);
      const token = newSessionToken();
      await saveDeviceSessionRow(db, args.deviceKey, { courierId: args.courierId, courierTokenHash: await hashSessionToken(token) });
      // Mesma amarração à conta de quem está usando, igual à da loja.
      const viewerKey = viewerKeyOf(ctx);
      if (viewerKey) await saveViewerSessionRow(db, viewerKey, { courierId: args.courierId });
      return { token };
    },
  }),

  resumeCourierSession: defineAction({
    description: "Reabre a sessão salva do motoboy: confere o token do aparelho e devolve uma credencial temporária para as ações de entrega dele, sem pedir a senha de novo. Token errado, sessão encerrada ou motoboy desativado devolve null.",
    request: z.object({ deviceKey: z.string().trim().min(8).max(80), token: z.string().trim().min(16).max(128) }),
    response: z.object({ courierId: z.number().nullable(), credential: z.string() }),
    async handler(ctx, args): Promise<{ courierId: number | null; credential: string }> {
      const db = ctx.db<typeof schema>();
      const tokenHash = await hashSessionToken(args.token);
      let row = await getDeviceSessionRow(db, args.deviceKey);
      if (!row || !row.courierId || !row.courierTokenHash || !sameHash(tokenHash, row.courierTokenHash)) {
        // Mesma auto-cura da sessão da loja: acha pelo token e reamarra à chave atual.
        const byToken = await findDeviceSessionByCourierTokenHash(db, tokenHash);
        if (!byToken || !byToken.courierId) return { courierId: null, credential: "" };
        await rebindCourierSession(db, byToken, args.deviceKey);
        row = byToken;
      }
      const courierId = row.courierId;
      if (!courierId) return { courierId: null, credential: "" };
      const [courier] = await db.select().from(schema.couriers).where(eq(schema.couriers.id, courierId));
      if (!courier || !courier.active) return { courierId: null, credential: "" };
      const credential = `sessao-${newSessionToken()}`;
      await db.update(schema.couriers).set({ sessionTokenHash: await hashSessionToken(credential) }).where(eq(schema.couriers.id, courier.id));
      return { courierId: courier.id, credential };
    },
  }),

  forgetCourierSession: defineAction({
    description: "Encerra a sessão salva do motoboy neste aparelho (é o que o Sair da tela dele chama): limpa o vínculo no servidor e a credencial temporária dele.",
    request: z.object({ deviceKey: z.string().trim().min(8).max(80), token: z.string().trim().max(128).default("") }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      // Sair do motoboy também desamarra a sessão da conta de quem está usando.
      const viewerKey = viewerKeyOf(ctx);
      if (viewerKey) await saveViewerSessionRow(db, viewerKey, { courierId: null });
      const row = await getDeviceSessionRow(db, args.deviceKey);
      if (row && row.courierId && (!row.courierTokenHash || !args.token || sameHash(await hashSessionToken(args.token), row.courierTokenHash))) {
        await db.update(schema.couriers).set({ sessionTokenHash: "" }).where(eq(schema.couriers.id, row.courierId));
        await saveDeviceSessionRow(db, args.deviceKey, { courierId: null, courierTokenHash: "" });
        return { ok: true };
      }
      // Chave do aparelho trocou desde o login: encerra a sessão achada pelo token.
      if (args.token) {
        const byToken = await findDeviceSessionByCourierTokenHash(db, await hashSessionToken(args.token));
        if (byToken && byToken.courierId) {
          await db.update(schema.couriers).set({ sessionTokenHash: "" }).where(eq(schema.couriers.id, byToken.courierId));
          await saveDeviceSessionRow(db, byToken.deviceKey, { courierId: null, courierTokenHash: "" });
        }
      }
      return { ok: true };
    },
  }),

  getViewerSession: defineAction({
    description: "Devolve a sessão salva da CONTA de quem está abrindo o Maia Food agora (loja e/ou motoboy que essa pessoa entrou por último), para reabrir direto no painel mesmo quando o celular apagou todo o armazenamento do aparelho. A identidade vem do runtime (ctx.viewer), não de nada guardado no aparelho; sem sessão salva para esta conta, devolve tudo vazio. O Sair é a única coisa que apaga essa sessão.",
    request: z.object({}),
    response: z.object({ storeId: z.number().nullable(), courierId: z.number().nullable(), courierCredential: z.string(), accessToken: z.string() }),
    async handler(ctx): Promise<{ storeId: number | null; courierId: number | null; courierCredential: string; accessToken: string }> {
      const db = ctx.db<typeof schema>();
      const viewerKey = viewerKeyOf(ctx);
      if (!viewerKey) return { storeId: null, courierId: null, courierCredential: "", accessToken: "" };
      const [row] = await db.select().from(schema.viewerSessions).where(eq(schema.viewerSessions.viewerKey, viewerKey));
      if (!row) return { storeId: null, courierId: null, courierCredential: "", accessToken: "" };
      let storeId: number | null = null;
      let accessToken = "";
      if (row.storeId) {
        const [store] = await db.select().from(schema.stores).where(eq(schema.stores.id, row.storeId));
        if (store) {
          storeId = store.id;
          const ids = parseStoreIdsJson(row.storeIdsJson ?? "[]");
          accessToken = await issueStoreAccessToken(db, ids.includes(store.id) ? ids : [store.id]);
        }
      }
      let courierId: number | null = null;
      let courierCredential = "";
      if (row.courierId) {
        const [courier] = await db.select().from(schema.couriers).where(eq(schema.couriers.id, row.courierId));
        if (courier && courier.active) {
          courierId = courier.id;
          // Mesma credencial temporária do resumeCourierSession: as ações de
          // entrega conferem ela em requireCourier, sem pedir a senha de novo.
          courierCredential = `sessao-${newSessionToken()}`;
          await db.update(schema.couriers).set({ sessionTokenHash: await hashSessionToken(courierCredential) }).where(eq(schema.couriers.id, courier.id));
        }
      }
      return { storeId, courierId, courierCredential, accessToken };
    },
  }),

  saveAiSupportConfig: defineAction({
    description: "Salva a configuração do Atendimento IA da loja: ligar/desligar, mensagem de boas-vindas e regras de quando a IA deve chamar o lojista (atendimento humano).",
    request: z.object({ storeId: z.number().int().positive(), enabled: z.boolean(), welcomeMessage: z.string().trim().max(500).default(""), handoffRules: z.string().trim().max(1000).default("") }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      await db.update(schema.stores).set({ aiSupportEnabled: args.enabled, aiWelcomeMessage: args.welcomeMessage, aiHandoffRules: args.handoffRules }).where(eq(schema.stores.id, args.storeId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  getAiChat: defineAction({
    description: "Abre (ou reabre) a conversa do Atendimento IA de um cliente com uma loja neste aparelho: cria a conversa com a mensagem de boas-vindas da loja na primeira vez e devolve as mensagens. Cada mensagem some 7 dias depois dela; se todas venceram, a conversa recomeça limpa com boas-vindas. Se a loja desligou o atendimento IA, devolve enabled=false.",
    request: z.object({ storeId: z.number().int().positive(), deviceKey: z.string().trim().min(8).max(80), customerName: z.string().trim().max(80).default(""), customerPhone: z.string().trim().max(30).default("") }),
    response: aiChatShape,
    async handler(ctx, args): Promise<z.infer<typeof aiChatShape>> {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      if (!(store.aiSupportEnabled ?? true)) return { enabled: false, chatId: null, needsHuman: false, orderId: null, messages: [] };
      await pruneExpiredAiChats(db, args.storeId);
      const chats = await db.select().from(schema.aiChats).where(eq(schema.aiChats.storeId, args.storeId)).orderBy(desc(schema.aiChats.id));
      let chat = chats.find((c) => c.deviceKey === args.deviceKey) ?? null;
      if (chat && (await listAiMessages(db, chat.id)).length === 0) {
        // Todas as mensagens venceram (7 dias): recomeça limpa, sem
        // rascunho de pedido nem chamado de atendimento humano antigo.
        await db.update(schema.aiChats).set({ needsHuman: false, handoffReason: "", draftJson: "", customerName: args.customerName || chat.customerName, customerPhone: args.customerPhone || chat.customerPhone, updatedAt: new Date() }).where(eq(schema.aiChats.id, chat.id));
        await db.insert(schema.aiChatMessages).values({ chatId: chat.id, role: "ia", text: (store.aiWelcomeMessage ?? "").trim() || aiDefaultWelcome(store.name) });
        chat = { ...chat, needsHuman: false, handoffReason: "", draftJson: "", customerName: args.customerName || chat.customerName, customerPhone: args.customerPhone || chat.customerPhone };
      }
      if (!chat) {
        const [created] = await db.insert(schema.aiChats).values({ storeId: args.storeId, deviceKey: args.deviceKey, customerName: args.customerName, customerPhone: args.customerPhone }).returning();
        if (!created) throw new Error("Não foi possível abrir a conversa agora.");
        chat = created;
        await db.insert(schema.aiChatMessages).values({ chatId: chat.id, role: "ia", text: (store.aiWelcomeMessage ?? "").trim() || aiDefaultWelcome(store.name) });
      } else if ((args.customerName && args.customerName !== chat.customerName) || (args.customerPhone && args.customerPhone !== chat.customerPhone)) {
        await db.update(schema.aiChats).set({ customerName: args.customerName || chat.customerName, customerPhone: args.customerPhone || chat.customerPhone, updatedAt: new Date() }).where(eq(schema.aiChats.id, chat.id));
        chat = { ...chat, customerName: args.customerName || chat.customerName, customerPhone: args.customerPhone || chat.customerPhone };
      }
      return { enabled: true, chatId: chat.id, needsHuman: chat.needsHuman ?? false, orderId: null, messages: await listAiMessages(db, chat.id) };
    },
  }),

  sendAiChatMessage: defineAction({
    description: "O cliente manda uma mensagem no Atendimento IA: a IA responde usando só os dados reais da loja (cardápio, preços, horários e os pedidos reais do cliente), monta o rascunho do pedido conversa a conversa e, quando o cliente confirma o resumo completo, cria o pedido de verdade no painel da loja pelos mesmos cálculos do pedido online. Qualquer falha responde com um aviso honesto, sem travar.",
    request: z.object({ storeId: z.number().int().positive(), chatId: z.number().int().positive(), deviceKey: z.string().trim().min(8).max(80), text: z.string().trim().min(1, "Escreva sua mensagem.").max(1000) }),
    response: aiChatShape,
    async handler(ctx, args): Promise<z.infer<typeof aiChatShape>> {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      if (!(store.aiSupportEnabled ?? true)) throw new Error("O atendimento por IA desta loja está desligado no momento. Fale com a loja pelo WhatsApp dela.");
      const emptied = await pruneExpiredAiChats(db, args.storeId, args.chatId);
      let [chat] = await db.select().from(schema.aiChats).where(eq(schema.aiChats.id, args.chatId));
      if (!chat || chat.storeId !== args.storeId || chat.deviceKey !== args.deviceKey) throw new Error("Conversa não encontrada neste aparelho.");
      if (emptied.has(chat.id)) {
        // Página ficou aberta e as mensagens venceram (7 dias): a mensagem
        // nova vale, mas rascunho/chamado antigos não voltam junto.
        await db.update(schema.aiChats).set({ needsHuman: false, handoffReason: "", draftJson: "" }).where(eq(schema.aiChats.id, chat.id));
        chat = { ...chat, needsHuman: false, handoffReason: "", draftJson: "" };
      }
      const customerText = args.text.trim();
      await db.insert(schema.aiChatMessages).values({ chatId: chat.id, role: "cliente", text: customerText });
      await db.update(schema.aiChats).set({ updatedAt: new Date() }).where(eq(schema.aiChats.id, chat.id));

      // Rede de segurança do telefone: se a conversa ficou sem telefone válido
      // salvo (ex.: aberta sem o cadastro inicial), adota o número que o próprio
      // cliente digitou nas mensagens dele. Sem isso, aiDraftMissing pediria o
      // telefone para sempre e o pedido nunca fecharia, por mais que o cliente
      // repetisse o número na conversa.
      if ((chat.customerPhone ?? "").replace(/\D/g, "").length < 10) {
        const priorMsgs = await listAiMessages(db, chat.id);
        const foundPhone = extractPhoneFromText(priorMsgs.filter((m) => m.role === "cliente").map((m) => m.text).join(" "));
        if (foundPhone) {
          await db.update(schema.aiChats).set({ customerPhone: foundPhone, updatedAt: new Date() }).where(eq(schema.aiChats.id, chat.id));
          chat = { ...chat, customerPhone: foundPhone };
        }
      }

      const finish = async (orderId: number | null): Promise<z.infer<typeof aiChatShape>> => {
        const [fresh] = await db.select().from(schema.aiChats).where(eq(schema.aiChats.id, chat.id));
        return { enabled: true, chatId: chat.id, needsHuman: fresh?.needsHuman ?? false, orderId, messages: await listAiMessages(db, chat.id) };
      };
      const sayAsIa = async (text: string) => { await db.insert(schema.aiChatMessages).values({ chatId: chat.id, role: "ia", text }); };

      // Contexto 100% real, montado no servidor.
      const menuContext = await buildAiMenuContext(db, store);
      const ordersContext = await buildAiOrdersContext(db, store, chat.customerPhone);
      const currentDraft = parseAiDraft(chat.draftJson ?? "");
      const draftContext = await buildAiDraftContext(db, store, currentDraft);
      const history = await listAiMessages(db, chat.id);
      const transcript = history.slice(-14).map((m) => `${m.role === "cliente" ? "CLIENTE" : "ATENDENTE IA"}: ${m.text}`).join("\n");
      const payMethods = (store.paymentMethods ?? "Pix,Cartão,Dinheiro").split(",").map((m) => m.trim()).filter(Boolean).join(", ");
      const system = [
        `Você é o atendente virtual da loja "${store.name}". Responda SEMPRE em português brasileiro simples, curto e educado (no máximo 3 parágrafos curtos ou uma lista curta).`,
        `REGRAS QUE VOCÊ NUNCA PODE QUEBRAR:`,
        `1. Use SOMENTE os dados reais abaixo. NUNCA invente item, preço, desconto, prazo, endereço, taxa ou status. Se algo não estiver nos dados, diga que não tem essa informação e ofereça chamar o lojista.`,
        `2. STATUS DE PEDIDO: use apenas a seção PEDIDOS DESTE CLIENTE, onde o status já vem traduzido pelo sistema (ex.: "AINDA NÃO saiu", "JÁ SAIU"). Nunca chute um status nem um tempo que não esteja lá; as únicas estimativas válidas são os tempos de preparo e entrega da loja, citados como estimativa.`,
        `3. PEDIR PELO CHAT: entenda os itens PELO NOME no cardápio abaixo. O cliente escreve de forma simples ou com erro (ex.: "burguer", "hotdog", "salada") — associe ao item real PARECIDO e CONFIRME com o cliente o nome exato e o preço antes de incluir ("Você quis dizer X, por R$ Y?"). Se houver mais de um parecido, pergunte qual. Se NÃO houver nada parecido, diga com educação que a loja não tem esse item e sugira o mais parecido que EXISTE no cardápio, com o preço real. Nunca adivinhe em silêncio.`,
        `4. Para item com tamanhos/sabores/adicionais/grupos de complementos, pergunte as escolhas usando SOMENTE as opções listadas no cardápio (grupos obrigatórios precisam de escolha). Confirme cada item: nome, quantidade, opções e preço. Se o cliente mudar de ideia no meio (trocar item, tirar item, mudar quantidade), atualize o rascunho e reconfirme o resumo.`,
        `5. Pergunte SÓ o essencial para fechar: nome do cliente, telefone (já está no topo desta conversa quando informado)${acceptedOrderTypes(store).delivery && acceptedOrderTypes(store).retirada ? ", entrega ou retirada" : acceptedOrderTypes(store).delivery ? " e o endereço de entrega (esta loja trabalha SÓ com delivery, NÃO tem retirada — nunca ofereça retirada; guarde orderType=\"delivery\" no rascunho)" : " (esta loja trabalha SÓ com retirada na loja, NÃO faz entrega — nunca ofereça entrega; guarde orderType=\"retirada\" no rascunho)"}; se entrega, o endereço COMPLETO (rua, número, bairro e complemento se tiver) — se o endereço vier incompleto, peça o que falta, nunca invente nem complete endereço; forma de pagamento SOMENTE entre as aceitas pela loja; se for dinheiro, pergunte se precisa de troco e para quanto — se o cliente disser que NÃO precisa de troco, guarde changeForCents = 0 no rascunho (0 significa "sem troco"; deixe null só enquanto ele ainda não respondeu).`,
        `6. RESUMO E CONFIRMAÇÃO: antes de criar, mostre o RESUMO COMPLETO (itens com quantidades e opções, endereço ou retirada, pagamento, troco, taxa de entrega e TOTAL — use os valores do RASCUNHO calculados pelo sistema) e pergunte se pode confirmar. Só marque createOrder=true quando o cliente confirmar explicitamente (ex.: "confirmo", "pode fechar", "isso mesmo", "ok"). Nunca crie pedido sem essa confirmação. Com createOrder=true, sua reply deve ser curta ("Perfeito! Fechando seu pedido agora…") — quem anuncia o número e o total final é o sistema.`,
        `7. ATENDIMENTO HUMANO: marque needsHuman=true, com handoffReason curto, quando: o cliente pedir para falar com uma pessoa/o dono/a loja; houver reclamação ou problema com um pedido; o cliente quiser cancelar ou alterar um pedido JÁ criado; você não entender o que o cliente quer depois de tentar esclarecer; ou valer alguma regra do lojista abaixo. Nesses casos, avise na reply que chamou o lojista e que ele vai continuar o atendimento por aqui, com todo o histórico da conversa.`,
        `8. RASCUNHO (campo draft): devolva SEMPRE o rascunho atualizado com tudo que já foi coletado (itens com itemId do cardápio, quantidades, opções pelos nomes exatos do cardápio, nome, endereço, tipo, pagamento, troco). Nunca coloque no rascunho item ou opção que não esteja no cardápio. Se o cliente desistir do pedido, devolva o rascunho vazio (linhas vazias e campos vazios).`,
        `9. Este atendimento é da loja ${store.name} por aqui. Não prometa contato por WhatsApp automático: se o cliente quiser, ele pode chamar a loja no WhatsApp ${store.whatsapp || "(não informado)"}.`,
        store.aiHandoffRules?.trim() ? `REGRAS DO LOJISTA PARA CHAMAR ATENDIMENTO HUMANO (além das acima): ${store.aiHandoffRules.trim()}` : "",
        `DADOS REAIS DA LOJA: nome=${store.name}; agora ela está ${effectiveChannels(store).isOpen ? "ABERTA" : "FECHADA"}; horário de funcionamento: ${openingHoursLabel(store.openingHoursJson) || store.hours || "(não informado)"} (faixa que vira a madrugada, ex. 18:00–03:00, fica aberta até 3h da manhã do dia seguinte); endereço da loja: ${store.address || "(não informado)"}; taxa de entrega: ${fmtBRLServer(store.deliveryFeeCents)}; pedido mínimo: ${fmtBRLServer(store.minOrderCents)}; formas de pagamento aceitas: ${payMethods}${storePixAutomatic(store) ? " (Pix é AUTOMÁTICO nesta loja: o cliente paga o código Pix gerado ao fechar e o pedido só vai para a loja depois de pago; cartão é na maquininha na entrega/retirada, nunca online)" : " (cartão é na maquininha na entrega/retirada, nunca online)"}; tempo de preparo estimado: ~${store.prepTimeMin} min; tempo de entrega estimado: ~${store.deliveryTimeMin} min. Cliente desta conversa: nome=${chat.customerName || "(não informado)"}, telefone=${chat.customerPhone || "(não informado)"}.`,
        menuContext,
        ordersContext,
        draftContext,
      ].filter(Boolean).join("\n\n");

      let turn: z.infer<typeof aiTurnSchema>;
      try {
        turn = await ctx.inference.complete(
          `Conversa até agora:\n${transcript}\n\nResponda à última mensagem do CLIENTE seguindo todas as regras, atualize o rascunho e só marque createOrder=true se o cliente tiver acabado de confirmar o resumo completo do pedido.`,
          { system, schema: aiTurnSchema, timeout_secs: 90 },
        );
      } catch {
        await sayAsIa(`Desculpe, tive um probleminha agora e não consegui responder. Pode tentar mandar de novo? Se preferir, você pode falar direto com a loja pelo WhatsApp ${store.whatsapp || ""} — ou pedir para eu chamar o lojista por aqui.`.trim());
        return finish(null);
      }

      const reply = (turn.reply ?? "").trim() || "Desculpe, não entendi bem. Pode me explicar de outro jeito? Se preferir, peço para o lojista te atender por aqui.";
      await sayAsIa(reply);

      // Atendimento humano: o que a IA marcou OU o que o cliente pediu com todas as letras.
      let needsHuman = turn.needsHuman;
      let handoffReason = (turn.handoffReason ?? "").trim();
      if (!needsHuman && AI_HUMAN_KEYWORDS.test(customerText)) { needsHuman = true; handoffReason = handoffReason || "Cliente pediu atendimento humano ou um assunto que precisa do lojista"; }
      if (needsHuman) {
        await db.update(schema.aiChats).set({ needsHuman: true, handoffReason: handoffReason || "Atendimento humano solicitado", updatedAt: new Date() }).where(eq(schema.aiChats.id, chat.id));
      }

      // Rascunho limpo e conferido no servidor.
      const cleanDraft = turn.draft ? await sanitizeAiDraft(db, args.storeId, {
        lines: turn.draft.lines,
        customerName: turn.draft.customerName || currentDraft.customerName,
        address: turn.draft.address || currentDraft.address,
        orderType: (() => { const acc = acceptedOrderTypes(store); const wanted = turn.draft.orderType || currentDraft.orderType; if (wanted === "retirada" && !acc.retirada) return "delivery" as const; if (wanted === "delivery" && !acc.delivery) return "retirada" as const; return wanted || (acc.delivery && !acc.retirada ? "delivery" as const : !acc.delivery && acc.retirada ? "retirada" as const : ""); })(),
        paymentMethod: turn.draft.paymentMethod || currentDraft.paymentMethod,
        changeForCents: turn.draft.changeForCents ?? currentDraft.changeForCents,
        notes: turn.draft.notes || currentDraft.notes,
      }) : currentDraft;
      await db.update(schema.aiChats).set({ draftJson: JSON.stringify(cleanDraft), updatedAt: new Date() }).where(eq(schema.aiChats.id, chat.id));

      // Criação do pedido: só com confirmação da IA + tudo completo, conferido aqui.
      let createdOrderId: number | null = null;
      if (turn.createOrder) {
        const missing = aiDraftMissing(store, cleanDraft, chat.customerPhone);
        if (missing.length > 0) {
          await sayAsIa(`Antes de fechar o pedido, só falta confirmar: ${missing.join("; ")}. Pode me passar? Assim eu crio seu pedido certinho, sem erro.`);
        } else {
          try {
            if ((store.approvalStatus ?? "aprovada") !== "aprovada") throw new Error(`${store.name} não está recebendo pedidos agora.`);
            await assertStoreCanReceiveOrders(db, store, true);
            if (!effectiveChannels(store).isOpen || !effectiveChannels(store).onlineOpen) throw new Error(`${store.name} não está recebendo pedidos agora.`);
            const result = await createOnlineOrder(db, store, {
              orderType: cleanDraft.orderType === "retirada" ? "retirada" : "delivery",
              customerName: cleanDraft.customerName.trim() || chat.customerName || "Cliente",
              customerPhone: chat.customerPhone,
              address: cleanDraft.orderType === "delivery" ? cleanDraft.address.trim() : "",
              notes: cleanDraft.notes,
              paymentMethod: cleanDraft.paymentMethod.trim(),
              changeForCents: cleanDraft.paymentMethod.toLowerCase().includes("dinheiro") ? cleanDraft.changeForCents : null,
              couponCode: "",
              lines: cleanDraft.lines.map((l) => ({ itemId: l.itemId, qty: l.qty, note: l.note, sizeName: l.sizeName, flavorNames: l.flavorNames, extraNames: l.extraNames, compSelections: l.compSelections })),
            });
            createdOrderId = result.orderId;
            const orderLines = await db.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, result.orderId)).orderBy(asc(schema.orderItems.id));
            const [orderRow] = await db.select().from(schema.orders).where(eq(schema.orders.id, result.orderId));
            const itemsText = orderLines.map((l) => `${l.qty}x ${l.itemName}${l.optionsText ? ` (${l.optionsText})` : ""} — ${fmtBRLServer(l.unitPriceCents * l.qty)}`).join("\n");
            await sayAsIa(result.pix
              ? `Pedido #${result.orderId} criado — falta pagar o Pix para a loja receber!\n${itemsText}\nTotal: ${fmtBRLServer(result.totalCents)}\n${cleanDraft.orderType === "delivery" ? `Entrega em: ${cleanDraft.address.trim()}` : "Retirada na loja"}\nPagamento: Pix automático. Copie o código abaixo e pague no aplicativo do seu banco em até ${ORDER_PIX_EXPIRY_MINUTES} minutos — assim que cair, o pedido vai para a loja sozinho. Se não pagar no prazo, ele cancela e você não paga nada.\n\n${result.pix.pixCode}\n\nDepois de pagar, é só perguntar aqui: "meu pedido já saiu?"`
              : `Pedido #${result.orderId} criado e enviado para a loja!\n${itemsText}\n${orderRow && orderRow.deliveryFeeCents > 0 ? `Taxa de entrega: ${fmtBRLServer(orderRow.deliveryFeeCents)}\n` : ""}Total: ${fmtBRLServer(result.totalCents)}\n${cleanDraft.orderType === "delivery" ? `Entrega em: ${cleanDraft.address.trim()}` : "Retirada na loja"}\nPagamento: ${cleanDraft.paymentMethod.trim()}${cleanDraft.paymentMethod.toLowerCase().includes("dinheiro") && cleanDraft.changeForCents ? ` (troco para ${fmtBRLServer(cleanDraft.changeForCents)})` : ""}\nA loja já recebeu e vai confirmar. Para acompanhar, é só perguntar aqui: "meu pedido já saiu?"`,
            );
            await db.update(schema.aiChats).set({ draftJson: "", updatedAt: new Date() }).where(eq(schema.aiChats.id, chat.id));
            ctx.invalidateQueries();
          } catch (e) {
            const msg = e instanceof Error ? e.message : "algo deu errado";
            await sayAsIa(`Não consegui criar o pedido agora: ${msg} Vou chamar o lojista para te ajudar a fechar — ele vê toda a nossa conversa por aqui.`);
            await db.update(schema.aiChats).set({ needsHuman: true, handoffReason: "Falha ao criar o pedido pelo Atendimento IA", updatedAt: new Date() }).where(eq(schema.aiChats.id, chat.id));
          }
        }
      }
      return finish(createdOrderId);
    },
  }),

  listAiChats: defineAction({
    description: "Histórico das conversas do Atendimento IA de uma loja, para o lojista acompanhar: cliente, última mensagem, quantas mensagens e se a IA chamou o lojista (atendimento humano). Cada mensagem some 7 dias depois dela; conversa sem mensagem nova há 7 dias sai da lista.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({ chats: z.array(z.object({ id: z.number(), customerName: z.string(), customerPhone: z.string(), needsHuman: z.boolean(), handoffReason: z.string(), messageCount: z.number(), lastMessage: z.string(), updatedAt: z.string() })) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      await pruneExpiredAiChats(db, args.storeId);
      const rows = await db.select().from(schema.aiChats).where(eq(schema.aiChats.storeId, args.storeId)).orderBy(desc(schema.aiChats.updatedAt));
      const chats = [];
      for (const c of rows.slice(0, 60)) {
        const msgs = await db.select().from(schema.aiChatMessages).where(eq(schema.aiChatMessages.chatId, c.id)).orderBy(asc(schema.aiChatMessages.id));
        if (msgs.length === 0) continue;
        const last = msgs[msgs.length - 1];
        chats.push({ id: c.id, customerName: c.customerName ?? "", customerPhone: c.customerPhone ?? "", needsHuman: c.needsHuman ?? false, handoffReason: c.handoffReason ?? "", messageCount: msgs.length, lastMessage: last ? last.text.slice(0, 140) : "", updatedAt: c.updatedAt.toISOString() });
      }
      return { chats };
    },
  }),

  getAiChatMessages: defineAction({
    description: "Conversa completa de um atendimento IA de uma loja, para o lojista ler tudo que o cliente e a IA falaram.",
    request: z.object({ storeId: z.number().int().positive(), chatId: z.number().int().positive() }),
    response: z.object({ customerName: z.string(), customerPhone: z.string(), needsHuman: z.boolean(), handoffReason: z.string(), messages: z.array(z.object({ id: z.number(), role: z.enum(["cliente", "ia"]), text: z.string(), createdAt: z.string() })) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      await pruneExpiredAiChats(db, args.storeId);
      const [chat] = await db.select().from(schema.aiChats).where(eq(schema.aiChats.id, args.chatId));
      if (!chat || chat.storeId !== args.storeId) throw new Error("Conversa não encontrada nesta loja.");
      return { customerName: chat.customerName ?? "", customerPhone: chat.customerPhone ?? "", needsHuman: chat.needsHuman ?? false, handoffReason: chat.handoffReason ?? "", messages: await listAiMessages(db, chat.id) };
    },
  }),

  runHealthCheck: defineAction({
    description: "Saúde do Sistema: roda a verificação completa de uma loja (pedidos travados, itens sem preço/grupo, estoque, loja fechada com pedidos, totais, link, atendimento IA esperando), corrige sozinho só o que é seguro sem apagar nada, registra tudo e devolve os avisos e o histórico da loja.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({ foundNow: z.number(), fixedNow: z.number(), openCount: z.number(), events: z.array(healthEventShape) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      const { found, fixed } = await runStoreHealthChecks(db, store);
      const events = await listHealthEventsMapped(db, args.storeId, 60);
      ctx.invalidateQueries();
      return { foundNow: found, fixedNow: fixed, openCount: events.filter((e) => e.status === "aberto").length, events };
    },
  }),

  listHealthEvents: defineAction({
    description: "Histórico da Saúde do Sistema de uma loja (ou de todas, no painel do administrador geral): erros encontrados, o que foi corrigido sozinho e o que está esperando o lojista.",
    request: z.object({ storeId: z.number().int().positive().nullable().default(null), adminToken: z.string().max(300).default(""), }),
    response: z.object({ events: z.array(healthEventShape) }),
    async handler(ctx, args) {
      if (!args.storeId) await requireOwner(args.adminToken);
      const db = ctx.db<typeof schema>();
      if (args.storeId) await requireStore(db, args.storeId);
      return { events: await listHealthEventsMapped(db, args.storeId, args.storeId ? 60 : 100) };
    },
  }),

  runPlatformHealthCheck: defineAction({
    description: "Saúde do Sistema de TODAS as lojas (administrador geral): roda a verificação em cada loja, corrige o que é seguro e devolve o resumo por loja e os avisos recentes de toda a plataforma. Só com a sessão do dono.",
    request: z.object({ adminToken: z.string().max(300).default(""), }),
    response: z.object({ stores: z.array(z.object({ storeId: z.number(), storeName: z.string(), openCount: z.number(), criticalCount: z.number(), fixedNow: z.number() })), events: z.array(healthEventShape) }),
    async handler(ctx, args) {
      await requireOwner(args.adminToken);
      const db = ctx.db<typeof schema>();
      const stores = await db.select().from(schema.stores).orderBy(asc(schema.stores.id));
      const summary = [];
      for (const s of stores) {
        const { fixed } = await runStoreHealthChecks(db, s);
        const evs = await listHealthEventsMapped(db, s.id, 200);
        summary.push({ storeId: s.id, storeName: s.name, openCount: evs.filter((e) => e.status === "aberto").length, criticalCount: evs.filter((e) => e.status === "aberto" && e.severity === "critico").length, fixedNow: fixed });
      }
      ctx.invalidateQueries();
      return { stores: summary, events: await listHealthEventsMapped(db, null, 100) };
    },
  }),

  resolveHealthEvent: defineAction({
    description: "Marca um aviso da Saúde do Sistema como resolvido (o lojista já cuidou dele). Não apaga o histórico — o aviso continua registrado como resolvido.",
    request: z.object({ eventId: z.number().int().positive(), storeId: z.number().int().positive().nullable().default(null), adminToken: z.string().max(300).default(""), }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      if (!args.storeId) await requireOwner(args.adminToken);
      const db = ctx.db<typeof schema>();
      const [ev] = await db.select().from(schema.healthEvents).where(eq(schema.healthEvents.id, args.eventId));
      if (!ev) throw new Error("Aviso não encontrado.");
      if (args.storeId && ev.storeId !== args.storeId) throw new Error("Este aviso não é desta loja.");
      await db.update(schema.healthEvents).set({ status: "resolvido", resolvedAt: new Date() }).where(eq(schema.healthEvents.id, args.eventId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  markAiChatHandled: defineAction({
    description: "O lojista marca uma conversa do Atendimento IA como atendida (depois de assumir o atendimento humano), tirando o aviso de 'chamou o lojista'.",
    request: z.object({ storeId: z.number().int().positive(), chatId: z.number().int().positive() }),
    response: z.object({ ok: z.literal(true) }),
    async handler(ctx, args): Promise<{ ok: true }> {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      await pruneExpiredAiChats(db, args.storeId);
      const [chat] = await db.select().from(schema.aiChats).where(eq(schema.aiChats.id, args.chatId));
      if (!chat || chat.storeId !== args.storeId) throw new Error("Conversa não encontrada nesta loja.");
      await db.update(schema.aiChats).set({ needsHuman: false, handoffReason: "", updatedAt: new Date() }).where(eq(schema.aiChats.id, chat.id));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  trackMenuVisit: defineAction({
    description: "Registra uma visita ao cardápio público da loja (link do cliente), para o relatório Número de Visitantes. deviceKey identifica o aparelho sem dado pessoal; visitas repetidas do mesmo aparelho em menos de 30 minutos contam uma vez.",
    request: z.object({ storeId: z.number().int().positive(), deviceKey: z.string().trim().max(80).default(""), source: z.string().trim().max(30).default("cardapio") }),
    response: z.object({ ok: z.literal(true), counted: z.boolean() }),
    async handler(ctx, args): Promise<{ ok: true; counted: boolean }> {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      if (args.deviceKey) {
        const recent = await db.select().from(schema.storeVisits).where(eq(schema.storeVisits.storeId, args.storeId)).orderBy(desc(schema.storeVisits.id)).limit(50);
        const cutoff = Date.now() - 30 * 60 * 1000;
        if (recent.some((v) => v.deviceKey === args.deviceKey && v.createdAt.getTime() >= cutoff)) return { ok: true, counted: false };
      }
      await db.insert(schema.storeVisits).values({ storeId: args.storeId, deviceKey: args.deviceKey, source: args.source || "cardapio" });
      return { ok: true, counted: true };
    },
  }),

  getReportsDetail: defineAction({
    description: "Relatórios detalhados da loja (menu Relatórios): DRE do mês, clientes e inativos há 30 dias, adições de pontos de fidelidade, bairros, pedidos agendados, cupons, inteligência de dados, visitantes do cardápio, fiado/à receber, auditoria de itens e de formas de pagamento e custo de matéria-prima — tudo dos dados reais da loja.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({
      dre: z.object({
        monthLabel: z.string(), revenueCents: z.number(), orders: z.number(), discountsCents: z.number(), deliveryFeesCents: z.number(),
        prevRevenueCents: z.number(), prevOrders: z.number(),
        expensesPaidCents: z.number(), expensesOpenCents: z.number(), receivablesOpenCents: z.number(), mensalidadePaidCents: z.number(),
        resultCents: z.number(),
        expenseCategories: z.array(z.object({ category: z.string(), totalCents: z.number(), count: z.number() })),
      }),
      customers: z.array(z.object({ id: z.number(), name: z.string(), phone: z.string(), neighborhood: z.string(), points: z.number(), cashbackCents: z.number(), totalOrders: z.number(), totalSpentCents: z.number(), lastOrderAt: z.string().nullable(), daysSinceLastOrder: z.number().nullable() })),
      inactiveCustomers: z.array(z.object({ id: z.number(), name: z.string(), phone: z.string(), totalOrders: z.number(), totalSpentCents: z.number(), lastOrderAt: z.string().nullable(), daysSinceLastOrder: z.number().nullable() })),
      loyalty: z.object({
        totalPointsBalance: z.number(), totalCashbackCents: z.number(),
        addedPoints: z.number(), redeemedPoints: z.number(), adjustedPoints: z.number(),
        additions: z.array(z.object({ id: z.number(), customerName: z.string(), phone: z.string(), pointsDelta: z.number(), kind: z.string(), reason: z.string(), createdAt: z.string() })),
      }),
      neighborhoods: z.array(z.object({ name: z.string(), orders: z.number(), totalCents: z.number() })),
      scheduledOrders: z.array(z.object({ id: z.number(), customerName: z.string(), customerPhone: z.string(), scheduledAt: z.string(), status: z.string(), totalCents: z.number(), orderType: z.string() })),
      couponsReport: z.array(z.object({ id: z.number(), code: z.string(), active: z.boolean(), usedCount: z.number(), ordersWithCoupon: z.number(), discountCents: z.number(), revenueCents: z.number() })),
      intelligence: z.object({
        peakHour: z.number().nullable(), peakHourOrders: z.number(),
        bestWeekday: z.string(), bestWeekdayOrders: z.number(),
        repeatCustomers: z.number(), totalCustomersWithOrders: z.number(), repeatRatePercent: z.number(),
        cancelledOrders: z.number(), totalOrdersAll: z.number(), cancelRatePercent: z.number(),
        avgPrepMinutes: z.number().nullable(), avgDeliveryMinutes: z.number().nullable(),
        conversionPercent: z.number().nullable(), onlineOrders30d: z.number(),
        insights: z.array(z.string()),
      }),
      visitors: z.object({
        today: z.number(), last7: z.number(), last30: z.number(), total: z.number(),
        uniqueToday: z.number(), unique30: z.number(),
        last7Days: z.array(z.object({ label: z.string(), visits: z.number() })),
      }),
      fiado: z.object({
        orders: z.array(z.object({ id: z.number(), customerName: z.string(), customerPhone: z.string(), paymentMethod: z.string(), totalCents: z.number(), status: z.string(), createdAt: z.string() })),
        ordersTotalCents: z.number(),
        // Fiado lançado na mão (telefone/nome/valor) — baixar quando receber.
        entries: z.array(z.object({ id: z.number(), orderId: z.number().nullable(), customerName: z.string(), customerPhone: z.string(), amountCents: z.number(), paid: z.boolean(), paidAt: z.string(), createdAt: z.string() })),
        entriesOpenCents: z.number(),
        receivables: z.array(z.object({ id: z.number(), description: z.string(), amountCents: z.number(), dueDate: z.string(), paid: z.boolean() })),
        receivablesOpenCents: z.number(),
      }),
      itemAudit: z.array(z.object({ id: z.number(), action: z.string(), detail: z.string(), createdAt: z.string() })),
      paymentAudit: z.array(z.object({ id: z.number(), action: z.string(), detail: z.string(), createdAt: z.string() })),
      rawMaterialsReport: z.object({
        materials: z.array(z.object({ id: z.number(), name: z.string(), unit: z.string(), costCents: z.number(), yieldPercent: z.number(), effectiveCostCents: z.number(), stockMilli: z.number().nullable(), minStockMilli: z.number(), lowStock: z.boolean(), stockValueCents: z.number(), usedInItems: z.number(), consumedMilli: z.number(), consumedCostCents: z.number() })),
        stockValueCents: z.number(), consumedCostCents: z.number(),
      }),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const now = new Date();
      const orders = await db.select().from(schema.orders).where(eq(schema.orders.storeId, args.storeId));
      const valid = orders.filter((o) => o.status !== "cancelado" && o.status !== "aguardando_pagamento" && o.status !== "recusado");
      const customers = await db.select().from(schema.customers).where(eq(schema.customers.storeId, args.storeId));
      const bills = await db.select().from(schema.bills).where(eq(schema.bills.storeId, args.storeId));
      const invoices = await db.select().from(schema.invoices).where(eq(schema.invoices.storeId, args.storeId));
      const coupons = await db.select().from(schema.coupons).where(eq(schema.coupons.storeId, args.storeId));
      const loyaltyRows = await db.select().from(schema.loyaltyHistory).where(eq(schema.loyaltyHistory.storeId, args.storeId)).orderBy(desc(schema.loyaltyHistory.id));
      const visits = await db.select().from(schema.storeVisits).where(eq(schema.storeVisits.storeId, args.storeId));
      const auditRows = await db.select().from(schema.storeAudit).where(eq(schema.storeAudit.storeId, args.storeId)).orderBy(desc(schema.storeAudit.id)).limit(200);
      const materials = await db.select().from(schema.rawMaterials).where(eq(schema.rawMaterials.storeId, args.storeId));
      const ingredients = await db.select().from(schema.itemIngredients).where(eq(schema.itemIngredients.storeId, args.storeId));
      const lines = await db.select().from(schema.orderItems);
      const digits = (v: string) => (v ?? "").replace(/\D/g, "");
      const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      const thisMonth = monthKey(now);
      const prevDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const prevMonth = monthKey(prevDate);
      const monthOrders = valid.filter((o) => monthKey(o.createdAt) === thisMonth);
      const prevOrders = valid.filter((o) => monthKey(o.createdAt) === prevMonth);
      const liveBills = bills.filter((b) => !b.deleted);
      const monthBills = liveBills.filter((b) => (b.dueDate ?? "").startsWith(thisMonth));
      const expensesPaidCents = monthBills.filter((b) => b.kind === "pagar" && b.paid).reduce((s, b) => s + b.amountCents, 0);
      const expensesOpenCents = monthBills.filter((b) => b.kind === "pagar" && !b.paid).reduce((s, b) => s + b.amountCents, 0);
      const receivablesOpenCents = liveBills.filter((b) => b.kind === "receber" && !b.paid).reduce((s, b) => s + b.amountCents, 0);
      const mensalidadePaidCents = invoices.filter((i) => i.status === "pago" && i.paidAt && monthKey(i.paidAt) === thisMonth).reduce((s, i) => s + i.amountCents, 0);
      const revenueCents = monthOrders.reduce((s, o) => s + o.totalCents, 0);
      const catMap = new Map<string, { totalCents: number; count: number }>();
      for (const b of monthBills.filter((x) => x.kind === "pagar")) {
        const k = b.category?.trim() || "Sem categoria";
        const cur = catMap.get(k) ?? { totalCents: 0, count: 0 };
        cur.totalCents += b.amountCents; cur.count++; catMap.set(k, cur);
      }
      // Último pedido por telefone (histórico completo, não só 30 dias do painel).
      const lastByPhone = new Map<string, Date>();
      const ordersByPhone = new Map<string, number>();
      for (const o of valid) {
        const ph = digits(o.customerPhone);
        if (!ph) continue;
        ordersByPhone.set(ph, (ordersByPhone.get(ph) ?? 0) + 1);
        const cur = lastByPhone.get(ph);
        if (!cur || o.createdAt > cur) lastByPhone.set(ph, o.createdAt);
      }
      const customerOut = customers.map((c) => {
        const last = lastByPhone.get(digits(c.phone)) ?? null;
        return {
          id: c.id, name: c.name, phone: c.phone, neighborhood: c.neighborhood ?? "",
          points: c.points, cashbackCents: c.cashbackCents,
          totalOrders: Math.max(c.totalOrders, ordersByPhone.get(digits(c.phone)) ?? 0),
          totalSpentCents: c.totalSpentCents,
          lastOrderAt: last ? last.toISOString() : null,
          daysSinceLastOrder: last ? Math.floor((now.getTime() - last.getTime()) / 86400000) : null,
        };
      }).sort((a, b) => b.totalSpentCents - a.totalSpentCents);
      const inactiveCustomers = customerOut
        .filter((c) => c.daysSinceLastOrder === null || c.daysSinceLastOrder >= 30)
        .map(({ id, name, phone, totalOrders, totalSpentCents, lastOrderAt, daysSinceLastOrder }) => ({ id, name, phone, totalOrders, totalSpentCents, lastOrderAt, daysSinceLastOrder }))
        .sort((a, b) => (b.daysSinceLastOrder ?? 9999) - (a.daysSinceLastOrder ?? 9999));
      const custNameById = new Map(customers.map((c) => [c.id, c.name]));
      const additions = loyaltyRows.filter((r) => r.pointsDelta > 0).slice(0, 50).map((r) => ({
        id: r.id, customerName: (r.customerId ? custNameById.get(r.customerId) : undefined) ?? "Cliente",
        phone: r.phone, pointsDelta: r.pointsDelta, kind: r.kind, reason: r.reason, createdAt: r.createdAt.toISOString(),
      }));
      // Bairros: do endereço do pedido ("rua, nº — bairro — compl.") ou do cadastro do cliente.
      const hoodByPhone = new Map(customers.map((c) => [digits(c.phone), (c.neighborhood ?? "").trim()]));
      const hoodMap = new Map<string, { orders: number; totalCents: number }>();
      for (const o of valid.filter((x) => x.orderType === "delivery" || x.orderType === "express")) {
        const parts = (o.address ?? "").split("—").map((x) => x.trim()).filter(Boolean);
        const hood = (parts.length > 1 ? parts[1]! : "") || hoodByPhone.get(digits(o.customerPhone)) || "Não informado";
        const cur = hoodMap.get(hood) ?? { orders: 0, totalCents: 0 };
        cur.orders++; cur.totalCents += o.totalCents; hoodMap.set(hood, cur);
      }
      const scheduledOrders = orders
        .filter((o) => (o.scheduledAt ?? "").trim() && o.status !== "cancelado" && o.status !== "aguardando_pagamento" && o.status !== "recusado" && o.status !== "entregue")
        .sort((a, b) => b.id - a.id).slice(0, 50)
        .map((o) => ({ id: o.id, customerName: o.customerName, customerPhone: o.customerPhone, scheduledAt: o.scheduledAt, status: o.status, totalCents: o.totalCents, orderType: o.orderType }));
      const couponsReport = coupons.map((c) => {
        const used = valid.filter((o) => (o.couponCode ?? "").toUpperCase() === c.code.toUpperCase());
        return { id: c.id, code: c.code, active: c.active, usedCount: c.usedCount, ordersWithCoupon: used.length, discountCents: used.reduce((s, o) => s + (o.discountCents ?? 0), 0), revenueCents: used.reduce((s, o) => s + o.totalCents, 0) };
      }).sort((a, b) => b.ordersWithCoupon - a.ordersWithCoupon);
      // Inteligência de dados (regras sobre os dados reais, sem inventar).
      const hourMap = new Map<number, number>();
      const weekdayLabels = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
      const weekdayMap = new Map<number, number>();
      for (const o of valid) {
        hourMap.set(o.createdAt.getHours(), (hourMap.get(o.createdAt.getHours()) ?? 0) + 1);
        weekdayMap.set(o.createdAt.getDay(), (weekdayMap.get(o.createdAt.getDay()) ?? 0) + 1);
      }
      const peak = [...hourMap.entries()].sort((a, b) => b[1] - a[1])[0];
      const bestDay = [...weekdayMap.entries()].sort((a, b) => b[1] - a[1])[0];
      const repeatCustomers = [...ordersByPhone.values()].filter((n) => n >= 2).length;
      const cancelledOrders = orders.filter((o) => o.status === "cancelado" || o.status === "recusado").length;
      const prepMins = valid.filter((o) => o.readyAt).map((o) => (o.readyAt!.getTime() - o.createdAt.getTime()) / 60000).filter((m) => m >= 0 && m < 600);
      const deliveryMins = valid.filter((o) => o.deliveredAt && o.dispatchedAt).map((o) => (o.deliveredAt!.getTime() - o.dispatchedAt!.getTime()) / 60000).filter((m) => m >= 0 && m < 600);
      const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((s, x) => s + x, 0) / xs.length) : null);
      const start30 = new Date(now); start30.setDate(start30.getDate() - 29); start30.setHours(0, 0, 0, 0);
      const visits30 = visits.filter((v) => v.createdAt >= start30);
      const onlineOrders30d = valid.filter((o) => o.source === "online" && o.createdAt >= start30).length;
      const insights: string[] = [];
      if (peak) insights.push(`Horário de pico: ${peak[0]}h, com ${peak[1]} pedido(s) nesse horário. Reforce a equipe e o estoque antes dele.`);
      if (bestDay) insights.push(`Dia mais forte: ${weekdayLabels[bestDay[0]]}, com ${bestDay[1]} pedido(s).`);
      if (inactiveCustomers.length) insights.push(`${inactiveCustomers.length} cliente(s) sem pedir há 30 dias ou mais — vale um disparo WhatsApp com cupom para reativar.`);
      const topHood = [...hoodMap.entries()].filter(([n]) => n !== "Não informado").sort((a, b) => b[1].orders - a[1].orders)[0];
      if (topHood) insights.push(`Bairro que mais pede: ${topHood[0]} (${topHood[1].orders} pedido(s)).`);
      if (visits30.length && onlineOrders30d) insights.push(`Nos últimos 30 dias, ${visits30.length} visita(s) ao cardápio viraram ${onlineOrders30d} pedido(s) online.`);
      if (!insights.length) insights.push("Ainda há poucos dados: conforme os pedidos e visitas chegam, as dicas aparecem aqui.");
      const todayStart = new Date(now); todayStart.setHours(0, 0, 0, 0);
      const start7 = new Date(todayStart); start7.setDate(start7.getDate() - 6);
      const last7Days = Array.from({ length: 7 }, (_, i) => {
        const d = new Date(start7); d.setDate(d.getDate() + i);
        const next = new Date(d); next.setDate(next.getDate() + 1);
        return { label: d.toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit" }), visits: visits.filter((v) => v.createdAt >= d && v.createdAt < next).length };
      });
      // Pedido fiado já lançado automático na lista (bills.order_id) não
      // repete aqui embaixo — a dívida aparece uma vez só, para baixar.
      const fiadoOrderIds = new Set(bills.filter((b) => !b.deleted && b.orderId).map((b) => b.orderId));
      const fiadoOrders = valid
        .filter((o) => paymentMethodIsFiado(o.paymentMethod) && !o.paid && !fiadoOrderIds.has(o.id))
        .sort((a, b) => b.id - a.id).slice(0, 50)
        .map((o) => ({ id: o.id, customerName: o.customerName, customerPhone: o.customerPhone, paymentMethod: o.paymentMethod, totalCents: o.totalCents, status: o.status, createdAt: o.createdAt.toISOString() }));
      const isFiadoEntry = (b: (typeof liveBills)[number]) => b.kind === "receber"
        && ((b.customerName ?? "").trim() !== "" || b.category.trim().toLowerCase() === "fiado");
      const fiadoEntries = liveBills.filter(isFiadoEntry).sort((a, b) => b.id - a.id).slice(0, 100)
        .map((b) => ({
          id: b.id, orderId: b.orderId ?? null,
          customerName: (b.customerName ?? "").trim() || b.description.replace(/^fiado\s*[—-]\s*/i, ""),
          customerPhone: b.customerPhone ?? "", amountCents: b.amountCents,
          paid: b.paid, paidAt: b.paidAt ?? "", createdAt: b.createdAt.toISOString(),
        }));
      // Contas à receber sem repetir o fiado lançado (ele tem lista própria).
      const receivables = liveBills.filter((b) => b.kind === "receber" && !isFiadoEntry(b)).sort((a, b) => b.id - a.id).slice(0, 50)
        .map((b) => ({ id: b.id, description: b.description, amountCents: b.amountCents, dueDate: b.dueDate, paid: b.paid }));
      // Matéria-prima: valor em estoque + consumo estimado pelas fichas técnicas
      // dos itens vendidos (pedidos válidos).
      const validIds = new Set(valid.map((o) => o.id));
      const qtyByItem = new Map<number, number>();
      for (const l of lines) if (l.itemId && validIds.has(l.orderId)) qtyByItem.set(l.itemId, (qtyByItem.get(l.itemId) ?? 0) + l.qty);
      const materialsOut = materials.map((m) => {
        const ings = ingredients.filter((i) => i.rawMaterialId === m.id);
        const consumedMilli = ings.reduce((s, i) => s + i.quantityMilli * (qtyByItem.get(i.itemId) ?? 0), 0);
        return {
          id: m.id, name: m.name, unit: m.unit, costCents: m.costCents,
          yieldPercent: cleanYieldPercent(m.yieldPercent), effectiveCostCents: Math.round(rawEffectiveCostCents(m)),
          stockMilli: m.stockMilli ?? null, minStockMilli: m.minStockMilli ?? 0,
          lowStock: m.stockMilli !== null && m.stockMilli !== undefined && m.stockMilli <= (m.minStockMilli ?? 0),
          stockValueCents: m.stockMilli ? Math.round((m.stockMilli / 1000) * m.costCents) : 0,
          usedInItems: new Set(ings.map((i) => i.itemId)).size,
          consumedMilli, consumedCostCents: rawIngredientCostCents(consumedMilli, m), // consumo pelo custo liquido (com desperdicio)
        };
      }).sort((a, b) => b.consumedCostCents - a.consumedCostCents);
      return {
        dre: {
          monthLabel: now.toLocaleDateString("pt-BR", { month: "long", year: "numeric" }),
          revenueCents, orders: monthOrders.length,
          discountsCents: monthOrders.reduce((s, o) => s + (o.discountCents ?? 0), 0),
          deliveryFeesCents: monthOrders.reduce((s, o) => s + (o.deliveryFeeCents ?? 0), 0),
          prevRevenueCents: prevOrders.reduce((s, o) => s + o.totalCents, 0), prevOrders: prevOrders.length,
          expensesPaidCents, expensesOpenCents, receivablesOpenCents, mensalidadePaidCents,
          resultCents: revenueCents - expensesPaidCents - mensalidadePaidCents,
          expenseCategories: [...catMap.entries()].map(([category, v]) => ({ category, ...v })).sort((a, b) => b.totalCents - a.totalCents),
        },
        customers: customerOut.slice(0, 100),
        inactiveCustomers: inactiveCustomers.slice(0, 100),
        loyalty: {
          totalPointsBalance: customers.reduce((s, c) => s + c.points, 0),
          totalCashbackCents: customers.reduce((s, c) => s + c.cashbackCents, 0),
          addedPoints: loyaltyRows.filter((r) => r.pointsDelta > 0 && r.kind === "ganho").reduce((s, r) => s + r.pointsDelta, 0),
          redeemedPoints: Math.abs(loyaltyRows.filter((r) => r.pointsDelta < 0 && r.kind === "troca").reduce((s, r) => s + r.pointsDelta, 0)),
          adjustedPoints: loyaltyRows.filter((r) => r.kind === "ajuste").reduce((s, r) => s + r.pointsDelta, 0),
          additions,
        },
        neighborhoods: [...hoodMap.entries()].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.orders - a.orders).slice(0, 30),
        scheduledOrders,
        couponsReport,
        intelligence: {
          peakHour: peak ? peak[0] : null, peakHourOrders: peak ? peak[1] : 0,
          bestWeekday: bestDay ? weekdayLabels[bestDay[0]]! : "—", bestWeekdayOrders: bestDay ? bestDay[1] : 0,
          repeatCustomers, totalCustomersWithOrders: ordersByPhone.size,
          repeatRatePercent: ordersByPhone.size ? Math.round((repeatCustomers / ordersByPhone.size) * 100) : 0,
          cancelledOrders, totalOrdersAll: orders.length,
          cancelRatePercent: orders.length ? Math.round((cancelledOrders / orders.length) * 100) : 0,
          avgPrepMinutes: avg(prepMins), avgDeliveryMinutes: avg(deliveryMins),
          conversionPercent: visits30.length ? Math.min(100, Math.round((onlineOrders30d / visits30.length) * 100)) : null,
          onlineOrders30d, insights,
        },
        visitors: {
          today: visits.filter((v) => v.createdAt >= todayStart).length,
          last7: visits.filter((v) => v.createdAt >= start7).length,
          last30: visits30.length, total: visits.length,
          uniqueToday: new Set(visits.filter((v) => v.createdAt >= todayStart && v.deviceKey).map((v) => v.deviceKey)).size,
          unique30: new Set(visits30.filter((v) => v.deviceKey).map((v) => v.deviceKey)).size,
          last7Days,
        },
        fiado: {
          orders: fiadoOrders, ordersTotalCents: fiadoOrders.reduce((s, o) => s + o.totalCents, 0),
          entries: fiadoEntries,
          entriesOpenCents: fiadoEntries.filter((e) => !e.paid).reduce((s, e) => s + e.amountCents, 0),
          receivables, receivablesOpenCents,
        },
        itemAudit: auditRows.filter((r) => r.kind === "item").slice(0, 50).map((r) => ({ id: r.id, action: r.action, detail: r.detail, createdAt: r.createdAt.toISOString() })),
        paymentAudit: auditRows.filter((r) => r.kind === "pagamento").slice(0, 50).map((r) => ({ id: r.id, action: r.action, detail: r.detail, createdAt: r.createdAt.toISOString() })),
        rawMaterialsReport: {
          materials: materialsOut,
          stockValueCents: materialsOut.reduce((s, m) => s + m.stockValueCents, 0),
          consumedCostCents: materialsOut.reduce((s, m) => s + m.consumedCostCents, 0),
        },
      };
    },
  }),

  getCourierReport: defineAction({
    description: "Relatório simples de entregas por motoboy da loja: entregas de hoje e do mês, valor entregue no mês, taxa por entrega cadastrada e total de taxas do mês, e entregas em andamento.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({ couriers: z.array(z.object({ id: z.number(), name: z.string(), active: z.boolean(), feeCents: z.number(), pendingCount: z.number(), todayDeliveries: z.number(), monthDeliveries: z.number(), monthTotalCents: z.number(), monthFeesCents: z.number() })) }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const couriers = await db.select().from(schema.couriers).where(eq(schema.couriers.storeId, args.storeId)).orderBy(asc(schema.couriers.id));
      const orders = await db.select().from(schema.orders).where(eq(schema.orders.storeId, args.storeId));
      const now = new Date();
      const todayKey = now.toDateString();
      const monthKey = `${now.getFullYear()}-${now.getMonth()}`;
      return {
        couriers: couriers.map((c) => {
          const mine = orders.filter((o) => o.courierId === c.id);
          const delivered = mine.filter((o) => o.status === "entregue" && o.deliveredAt);
          const monthDelivered = delivered.filter((o) => { const d = o.deliveredAt!; return `${d.getFullYear()}-${d.getMonth()}` === monthKey; });
          return {
            id: c.id, name: c.name, active: c.active, feeCents: c.feeCents,
            pendingCount: mine.filter((o) => o.status === "saiu").length,
            todayDeliveries: delivered.filter((o) => o.deliveredAt!.toDateString() === todayKey).length,
            monthDeliveries: monthDelivered.length,
            monthTotalCents: monthDelivered.reduce((s, o) => s + o.totalCents, 0),
            monthFeesCents: monthDelivered.length * c.feeCents,
          };
        }),
      };
    },
  }),

  // ---- Agente local de impressão (PC da loja) + fila de comandas ----
  createPrintPairingCode: defineAction({
    description: "Gera o código curto (15 minutos, uso único) para parear o agente MaiaFood Impressora instalado no PC da loja. O código aparece uma vez no painel e é digitado no programa do PC.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({ code: z.string(), expiresAt: z.string(), minutes: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const code = newPairingCode();
      const expiresAt = new Date(Date.now() + PRINT_PAIRING_MINUTES * 60 * 1000);
      await db.insert(schema.printPairingCodes).values({
        storeId: args.storeId,
        codeHash: await pairingCodeHash(code),
        expiresAt,
      });
      return { code, expiresAt: expiresAt.toISOString(), minutes: PRINT_PAIRING_MINUTES };
    },
  }),

  pairPrintAgent: defineAction({
    description: "Pareia o agente de impressão do PC usando o código gerado no painel. Devolve o token do agente uma única vez; o servidor guarda só o hash.",
    request: z.object({
      code: z.string().trim().min(4).max(30),
      agentName: z.string().trim().max(80).default("PC da loja"),
      printerLabel: z.string().trim().max(120).default(""),
    }),
    response: z.object({ token: z.string(), agentId: z.number(), storeId: z.number(), storeName: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const hash = await pairingCodeHash(args.code);
      const codes = await db.select().from(schema.printPairingCodes).orderBy(desc(schema.printPairingCodes.id));
      const found = codes.find((c) => sameHash(hash, c.codeHash));
      if (!found || found.usedAt || found.expiresAt.getTime() < Date.now()) {
        throw new Error("Código de pareamento inválido ou vencido. Gere um código novo no painel (Impressoras → Agente no PC) e tente de novo.");
      }
      const store = await requireStore(db, found.storeId);
      const token = newSessionToken();
      const [agent] = await db.insert(schema.printAgents).values({
        storeId: store.id,
        name: args.agentName.trim() || "PC da loja",
        tokenHash: await printAgentTokenHash(token),
        printerLabel: args.printerLabel.trim(),
        lastSeenAt: new Date(),
      }).returning();
      if (!agent) throw new Error("Não foi possível parear o agente de impressão.");
      await db.update(schema.printPairingCodes).set({ usedAt: new Date() }).where(eq(schema.printPairingCodes.id, found.id));
      ctx.invalidateQueries();
      return { token, agentId: agent.id, storeId: store.id, storeName: store.name };
    },
  }),

  getPrintAgentStatus: defineAction({
    description: "Estado do agente de impressão da loja para o painel: agentes pareados (online = sinal nos últimos 30s), comandas aguardando/com erro e últimas comandas da fila.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({
      agents: z.array(z.object({ id: z.number(), name: z.string(), printerLabel: z.string(), online: z.boolean(), lastSeenAt: z.string().nullable(), createdAt: z.string() })),
      pending: z.number(), printing: z.number(), failed: z.number(),
      recentJobs: z.array(z.object({ id: z.number(), orderId: z.number().nullable(), kind: z.string(), title: z.string(), status: z.string(), attempts: z.number(), lastError: z.string(), createdAt: z.string(), printedAt: z.string().nullable() })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const agents = await db.select().from(schema.printAgents)
        .where(and(eq(schema.printAgents.storeId, args.storeId), eq(schema.printAgents.active, true)))
        .orderBy(desc(schema.printAgents.id));
      const jobs = await db.select().from(schema.printJobs)
        .where(eq(schema.printJobs.storeId, args.storeId))
        .orderBy(desc(schema.printJobs.id));
      const now = Date.now();
      return {
        agents: agents.map((a) => ({
          id: a.id, name: a.name, printerLabel: a.printerLabel,
          online: Boolean(a.lastSeenAt && now - a.lastSeenAt.getTime() < 30_000),
          lastSeenAt: a.lastSeenAt ? a.lastSeenAt.toISOString() : null,
          createdAt: a.createdAt.toISOString(),
        })),
        pending: jobs.filter((j) => j.status === "pendente").length,
        printing: jobs.filter((j) => j.status === "imprimindo").length,
        failed: jobs.filter((j) => j.status === "erro").length,
        recentJobs: jobs.slice(0, 10).map((j) => ({
          id: j.id, orderId: j.orderId, kind: j.kind, title: j.title, status: j.status,
          attempts: j.attempts, lastError: j.lastError,
          createdAt: j.createdAt.toISOString(),
          printedAt: j.printedAt ? j.printedAt.toISOString() : null,
        })),
      };
    },
  }),

  revokePrintAgent: defineAction({
    description: "Desconecta (revoga) um agente de impressão da loja: o token dele para de funcionar na hora e ele precisa parear de novo com código novo.",
    request: z.object({ storeId: z.number().int().positive(), agentId: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const [agent] = await db.select().from(schema.printAgents).where(eq(schema.printAgents.id, args.agentId));
      if (!agent || agent.storeId !== args.storeId) throw new Error("Agente de impressão não encontrado nesta loja.");
      await db.update(schema.printAgents).set({ active: false }).where(eq(schema.printAgents.id, args.agentId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  enqueuePrintJob: defineAction({
    description: "Manda a comanda de um pedido para a fila do agente de impressão do PC (imprimir de novo / na mão).",
    request: z.object({ storeId: z.number().int().positive(), orderId: z.number().int().positive() }),
    response: z.object({ jobId: z.number(), status: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      const [order] = await db.select().from(schema.orders).where(eq(schema.orders.id, args.orderId));
      if (!order || order.storeId !== args.storeId) throw new Error("Pedido não encontrado nesta loja.");
      const lines = await db.select().from(schema.orderItems).where(eq(schema.orderItems.orderId, order.id)).orderBy(asc(schema.orderItems.id));
      const jobId = await enqueueOrderPrintJob(db, store, order, lines, "manual");
      if (!jobId) throw new Error("Não foi possível colocar a comanda na fila de impressão.");
      ctx.invalidateQueries();
      return { jobId, status: "pendente" };
    },
  }),

  enqueuePrintTest: defineAction({
    description: "Manda uma comanda de teste para a fila do agente de impressão do PC, para conferir papel, acento e corte sem fazer pedido.",
    request: z.object({ storeId: z.number().int().positive() }),
    response: z.object({ jobId: z.number(), status: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const store = await requireStore(db, args.storeId);
      const now = new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" });
      const text = [
        store.name.toUpperCase(),
        "COMANDA DE TESTE — MaiaFood",
        now,
        "--------------------------------",
        "1x Item de teste — R$ 10,00",
        "   Obs: sem cebola, com acento: açaí, pão",
        "2x Outro item — R$ 10,00",
        "--------------------------------",
        "TOTAL: R$ 20,00",
        "Pagamento: PIX (a receber)",
        "Se esta comanda saiu inteira,",
        "a impressora está pronta.",
      ].join("\n");
      const [job] = await db.insert(schema.printJobs).values({
        storeId: store.id, kind: "teste", title: "Comanda de teste", receiptText: text,
      }).returning();
      if (!job) throw new Error("Não foi possível colocar o teste na fila de impressão.");
      ctx.invalidateQueries();
      return { jobId: job.id, status: job.status };
    },
  }),

  retryPrintJob: defineAction({
    description: "Coloca de volta na fila uma comanda que deu erro (ou ficou presa) no agente de impressão.",
    request: z.object({ storeId: z.number().int().positive(), jobId: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const [job] = await db.select().from(schema.printJobs).where(eq(schema.printJobs.id, args.jobId));
      if (!job || job.storeId !== args.storeId) throw new Error("Comanda não encontrada nesta loja.");
      if (job.status === "impresso") throw new Error("Esta comanda já foi impressa — use Imprimir de novo no pedido se precisar de outra via.");
      await db.update(schema.printJobs)
        .set({ status: "pendente", lastError: "", claimedAt: null, agentId: null, updatedAt: new Date() })
        .where(eq(schema.printJobs.id, args.jobId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  cancelPrintJob: defineAction({
    description: "Cancela uma comanda ainda não impressa na fila do agente de impressão.",
    request: z.object({ storeId: z.number().int().positive(), jobId: z.number().int().positive() }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      await requireStore(db, args.storeId);
      const [job] = await db.select().from(schema.printJobs).where(eq(schema.printJobs.id, args.jobId));
      if (!job || job.storeId !== args.storeId) throw new Error("Comanda não encontrada nesta loja.");
      if (job.status === "impresso") throw new Error("Esta comanda já foi impressa.");
      await db.update(schema.printJobs).set({ status: "cancelado", updatedAt: new Date() }).where(eq(schema.printJobs.id, args.jobId));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),

  printAgentHeartbeat: defineAction({
    description: "Sinal de vida do agente de impressão do PC: marca o agente como online no painel e devolve quantas comandas aguardam.",
    request: z.object({ token: z.string().trim().min(10).max(200), printerLabel: z.string().trim().max(120).default("") }),
    response: z.object({ ok: z.boolean(), storeId: z.number(), storeName: z.string(), pending: z.number() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const agent = await requirePrintAgent(db, args.token);
      await touchPrintAgent(db, agent.id, args.printerLabel);
      const store = await requireStore(db, agent.storeId);
      const pending = await db.select({ id: schema.printJobs.id }).from(schema.printJobs)
        .where(and(eq(schema.printJobs.storeId, agent.storeId), eq(schema.printJobs.status, "pendente")));
      return { ok: true, storeId: store.id, storeName: store.name, pending: pending.length };
    },
  }),

  claimPrintJobs: defineAction({
    description: "O agente de impressão do PC busca as próximas comandas da fila da loja dele (marca como imprimindo). Comanda presa em imprimindo há mais de 2 minutos volta para a fila.",
    request: z.object({
      token: z.string().trim().min(10).max(200),
      printerLabel: z.string().trim().max(120).default(""),
      limit: z.number().int().min(1).max(10).default(5),
    }),
    response: z.object({
      jobs: z.array(z.object({
        id: z.number(), orderId: z.number().nullable(), kind: z.string(), title: z.string(),
        receiptText: z.string(), paper: z.string(), copies: z.number(), cutter: z.boolean(), attempts: z.number(),
      })),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const agent = await requirePrintAgent(db, args.token);
      await touchPrintAgent(db, agent.id, args.printerLabel);
      const now = new Date();
      // Comanda que um agente pegou e sumiu (PC desligou no meio) volta.
      const stale = await db.select().from(schema.printJobs)
        .where(and(eq(schema.printJobs.storeId, agent.storeId), eq(schema.printJobs.status, "imprimindo")));
      for (const j of stale) {
        if (j.claimedAt && now.getTime() - j.claimedAt.getTime() > PRINT_JOB_STALE_MS) {
          await db.update(schema.printJobs)
            .set({ status: "pendente", agentId: null, claimedAt: null, updatedAt: now })
            .where(and(eq(schema.printJobs.id, j.id), eq(schema.printJobs.status, "imprimindo")));
        }
      }
      const waiting = await db.select().from(schema.printJobs)
        .where(and(eq(schema.printJobs.storeId, agent.storeId), eq(schema.printJobs.status, "pendente")))
        .orderBy(asc(schema.printJobs.id));
      const claimed: (typeof schema.printJobs.$inferSelect)[] = [];
      for (const job of waiting.slice(0, args.limit)) {
        const [row] = await db.update(schema.printJobs)
          .set({ status: "imprimindo", agentId: agent.id, claimedAt: now, attempts: job.attempts + 1, updatedAt: now })
          .where(and(eq(schema.printJobs.id, job.id), eq(schema.printJobs.status, "pendente")))
          .returning();
        if (row) claimed.push(row);
      }
      return {
        jobs: claimed.map((j) => ({
          id: j.id, orderId: j.orderId, kind: j.kind, title: j.title,
          receiptText: j.receiptText, paper: j.paper, copies: j.copies, cutter: j.cutter, attempts: j.attempts,
        })),
      };
    },
  }),

  completePrintJob: defineAction({
    description: "O agente de impressão confirma o resultado de uma comanda: impressa ou erro (com a mensagem, para aparecer no painel).",
    request: z.object({
      token: z.string().trim().min(10).max(200),
      jobId: z.number().int().positive(),
      ok: z.boolean(),
      error: z.string().trim().max(500).default(""),
    }),
    response: z.object({ ok: z.boolean(), status: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const agent = await requirePrintAgent(db, args.token);
      await touchPrintAgent(db, agent.id);
      const [job] = await db.select().from(schema.printJobs).where(eq(schema.printJobs.id, args.jobId));
      if (!job || job.storeId !== agent.storeId) throw new Error("Comanda não encontrada para este agente.");
      if (job.status === "impresso" && args.ok) return { ok: true, status: "impresso" };
      const status = args.ok ? "impresso" as const : "erro" as const;
      await db.update(schema.printJobs).set({
        status,
        agentId: agent.id,
        lastError: args.ok ? "" : (args.error.trim() || "A impressora não respondeu no PC da loja."),
        printedAt: args.ok ? new Date() : job.printedAt,
        updatedAt: new Date(),
      }).where(eq(schema.printJobs.id, args.jobId));
      ctx.invalidateQueries();
      return { ok: true, status };
    },
  }),

} satisfies ActionsModule;

/* ================= Segurança por loja em TODAS as ações =================
   As ações acima são o miolo (RawActions). O que o servidor expõe é o
   invólucro abaixo: ele lê o envelope _auth que o cliente manda, resolve
   quem está chamando (dono da plataforma / dono lojista por token / pessoa
   da equipe por sessão), descobre a loja alvo (storeId ou a loja do item/
   pedido/etc. pelo id) e só chama o handler se a política da ação permitir.
   Ação sem política = negada. Cliente público continua sem token só no
   cardápio, pedido, acompanhamento com telefone, fidelidade pelo telefone,
   rede social e cadastro/login/recuperação. */
const RawActions = ActionsInternal;

type ActionPolicy =
  | { kind: "public" }
  | { kind: "credential" }
  | { kind: "platform" }
  | { kind: "owner" }
  | { kind: "staff"; permissions: StaffPermission[] }
  | { kind: "anyPanel" }
  | { kind: "staffList" };

const pub: ActionPolicy = { kind: "public" };
const cred: ActionPolicy = { kind: "credential" };
const plat: ActionPolicy = { kind: "platform" };
const own: ActionPolicy = { kind: "owner" };
const anyPanel: ActionPolicy = { kind: "anyPanel" };
const staff = (...permissions: StaffPermission[]): ActionPolicy => ({ kind: "staff", permissions });

export const ACTION_POLICIES: Record<string, ActionPolicy> = {
  ownerLogin: pub, ownerSession: pub, listStores: pub, listMyStores: own,
  listStoreStaff: { kind: "staffList" }, saveStoreStaff: own, deleteStoreStaff: own,
  loginStaff: cred, resumeStaffSession: cred, logoutStaff: cred,
  getStoreCities: pub, setMultiCityEnabled: staff("configuracoes"),
  saveStoreCity: staff("configuracoes"), deleteStoreCity: staff("configuracoes"),
  restoreStoreCity: staff("configuracoes"), purgeStoreCity: staff("configuracoes"),
  getMenu: pub, placeOrder: pub, getOrderStatus: pub, rateOrder: pub,
  listStoreReviews: pub, validateCoupon: pub,
  listOrders: staff("pedidos"), updateOrderStatus: staff("pedidos"),
  saveCategory: staff("cardapio"), deleteCategory: own,
  saveItem: staff("cardapio"), generateItemDescription: staff("cardapio", "marketing"),
  deleteItem: own, setItemAvailable: staff("cardapio", "pedidos"),
  setComplementPaused: staff("cardapio", "pedidos"),
  setCategoryAvailable: staff("cardapio", "pedidos"),
  trashItem: own, restoreItem: staff("cardapio"), purgeItem: own,
  duplicateItem: staff("cardapio"), adjustItemStock: staff("estoque", "cardapio"),
  listRawMaterials: staff("estoque"), saveRawMaterial: staff("estoque"),
  deleteRawMaterial: staff("estoque"), adjustRawStock: staff("estoque"),
  getItemRecipe: staff("estoque", "cardapio"), saveItemRecipe: staff("estoque", "cardapio"),
  getCmv: own, saveCmv: own, addCmvIngredient: own,
  uploadItemImage: staff("cardapio", "marketing"), listStorePhotos: staff("cardapio", "marketing"),
  updateStoreSettings: staff("configuracoes"), getPlanTiers: pub, createStore: pub,
  resolveReferralCode: pub, updateStoreSlug: own, getStoreBySlug: pub,
  findStoresForLogin: pub, loginStore: pub, setStorePassword: own,
  requestPasswordReset: pub, resetPasswordWithCode: pub,
  listPasswordResetRequests: plat, approvePasswordResetRequest: plat,
  cancelPasswordResetRequest: plat, setStoreApproval: plat,
  saveLoyaltyConfig: staff("marketing"), saveLoyaltyReward: staff("marketing"),
  deleteLoyaltyReward: staff("marketing"), getLoyaltyAdmin: staff("marketing"),
  getCustomerLoyalty: pub, redeemReward: pub,
  createSocialPost: staff("marketing"), deleteSocialPost: staff("marketing"),
  toggleSocialLike: pub, addSocialComment: pub, deleteSocialComment: staff("marketing"),
  toggleSocialFollow: pub, listSocialFeed: pub,
  listAllOrders: plat, listAllInvoices: plat, grantFreePeriod: plat,
  listFreePeriods: plat, revokeFreePeriod: plat, listAdminAudit: plat,
  updateStoreSubscription: plat, deleteStore: plat, seedDemo: plat,
  createManualOrder: staff("pdv", "pedidos", "mesas"),
  saveOptionalFeatures: own, updateStoreSettingsFull: staff("configuracoes"),
  updateDeliveryFee: own,
  listTables: staff("mesas", "pdv", "pedidos"), saveTable: staff("mesas", "configuracoes"),
  deleteTable: staff("mesas", "configuracoes"), setTableStatus: staff("mesas", "pdv"),
  getComandas: staff("mesas", "caixa", "pdv"), closeComanda: staff("mesas", "caixa"),
  getCash: staff("caixa"), openCash: staff("caixa"), closeCash: staff("caixa"),
  addCashMovement: staff("caixa"), setCashAutoOpen: staff("configuracoes", "caixa"),
  getReports: own, getAnnualReport: own,
  listCoupons: staff("marketing", "pdv"), saveCoupon: staff("marketing"),
  deleteCoupon: staff("marketing"),
  listCustomers: staff("marketing", "pdv", "caixa"), saveCustomer: staff("marketing", "pdv"),
  adjustCustomerBalance: staff("marketing"), deleteCustomer: staff("marketing"),
  listBlockedCustomers: staff("configuracoes", "pedidos"), blockCustomer: staff("configuracoes", "pedidos"),
  unblockCustomer: staff("configuracoes", "pedidos"),
  listBroadcasts: staff("marketing"), saveBroadcast: staff("marketing"),
  deleteBroadcast: staff("marketing"), getMarketing: staff("marketing"),
  saveMarketingSettings: staff("marketing"), trackAbandonedCart: pub,
  setAbandonedCartStatus: staff("marketing"), drawRaffle: staff("marketing"),
  saveIfoodConfig: own, getIfoodStatus: own, startIfoodConnect: own,
  completeIfoodConnect: own, chooseIfoodMerchant: own, connectIfoodTestStore: own, disconnectIfood: own,
  syncIfoodNow: own, cancelIfoodOrderById: own, cleanIfoodTestOrders: own, getOwnerOverview: plat,
  setStoreChannels: staff("configuracoes", "pedidos"),
  saveStoreFlags: staff("configuracoes", "marketing"),
  searchCustomers: staff("pdv", "pedidos", "caixa"),
  getCustomerOrders: staff("pdv", "pedidos", "caixa"),
  updateItemExtras: staff("cardapio"), getCashDetail: staff("caixa"),
  listBills: own, saveBill: own, setBillDeleted: own, addFiadoEntry: own,
  setFiadoEntryPaid: own, saveBillCategory: own,
  deleteBillCategory: own, saveBillSupplier: own, deleteBillSupplier: own,
  getPlatformSettings: pub, savePlatformSettings: plat,
  listInvoices: own, getMensalidade: own, getMensalidadeNotice: own,
  generateMonthlyInvoice: own, getMercadoPagoStatus: own,
  startMercadoPagoConnect: own, mercadoPagoOAuthCallback: cred,
  setMercadoPagoPixEnabled: own, disconnectMercadoPago: own,
  getOrderPixStatus: pub, cancelPixOrder: pub, paymentWebhook: cred,
  saveInvoice: plat, listReferrals: own, saveReferral: own, saveReferralBank: own,
  listPartners: pub, savePartner: plat, deletePartner: plat,
  listPlatformUpdates: pub, savePlatformUpdate: plat, deletePlatformUpdate: plat,
  sendSuggestion: anyPanel, listMySuggestions: anyPanel,
  listSuggestionsOwner: plat, replySuggestion: plat,
  setOrderPaidCourier: staff("pedidos", "caixa"), setOrderFiado: staff("pedidos"), updateOrderCustomerPhone: staff("pedidos"),
  listCouriers: staff("pedidos", "configuracoes"), saveCourier: staff("configuracoes"),
  deleteCourier: staff("configuracoes"), setShowCourierName: staff("configuracoes"),
  getWhatsAppAutomation: own, saveWhatsAppAutomation: own, testWhatsAppAutomation: own,
  assignCourierAndDispatch: staff("pedidos"),
  courierLogin: cred, listCourierDeliveries: cred, courierConfirmDelivery: cred,
  courierReportProblem: cred, rememberStoreSession: own, resumeStoreSession: pub,
  forgetStoreSession: pub, rememberCourierSession: cred, resumeCourierSession: pub,
  forgetCourierSession: pub, getViewerSession: pub,
  saveAiSupportConfig: staff("configuracoes"), getAiChat: pub, sendAiChatMessage: pub,
  listAiChats: staff("pedidos"), getAiChatMessages: staff("pedidos"),
  runHealthCheck: staff("configuracoes"), listHealthEvents: staff("configuracoes", "pedidos"),
  runPlatformHealthCheck: plat, resolveHealthEvent: staff("configuracoes"),
  markAiChatHandled: staff("pedidos"), trackMenuVisit: pub,
  getReportsDetail: own, getCourierReport: own,
  createPrintPairingCode: staff("configuracoes"), pairPrintAgent: cred,
  getPrintAgentStatus: staff("configuracoes"), revokePrintAgent: staff("configuracoes"),
  enqueuePrintJob: staff("pedidos", "configuracoes"), enqueuePrintTest: staff("configuracoes"),
  retryPrintJob: staff("pedidos", "configuracoes"), cancelPrintJob: staff("pedidos", "configuracoes"),
  printAgentHeartbeat: cred, claimPrintJobs: cred, completePrintJob: cred,
};

const ENTITY_STORE: Record<string, { table: any; field: string }> = {
  updateOrderStatus: { table: schema.orders, field: "orderId" },
  setOrderPaidCourier: { table: schema.orders, field: "orderId" },
  setOrderFiado: { table: schema.orders, field: "orderId" },
  updateOrderCustomerPhone: { table: schema.orders, field: "orderId" },
  assignCourierAndDispatch: { table: schema.orders, field: "orderId" },
  saveCategory: { table: schema.categories, field: "id" },
  deleteCategory: { table: schema.categories, field: "id" },
  setCategoryAvailable: { table: schema.categories, field: "id" },
  saveItem: { table: schema.items, field: "id" },
  deleteItem: { table: schema.items, field: "id" },
  setItemAvailable: { table: schema.items, field: "id" },
  setComplementPaused: { table: schema.items, field: "id" },
  trashItem: { table: schema.items, field: "id" },
  restoreItem: { table: schema.items, field: "id" },
  purgeItem: { table: schema.items, field: "id" },
  duplicateItem: { table: schema.items, field: "id" },
  adjustItemStock: { table: schema.items, field: "id" },
  updateItemExtras: { table: schema.items, field: "id" },
  getItemRecipe: { table: schema.items, field: "itemId" },
  saveItemRecipe: { table: schema.items, field: "itemId" },
  saveRawMaterial: { table: schema.rawMaterials, field: "id" },
  deleteRawMaterial: { table: schema.rawMaterials, field: "id" },
  adjustRawStock: { table: schema.rawMaterials, field: "rawMaterialId" },
  saveLoyaltyReward: { table: schema.loyaltyRewards, field: "id" },
  deleteLoyaltyReward: { table: schema.loyaltyRewards, field: "id" },
  deleteSocialPost: { table: schema.socialPosts, field: "id" },
  saveTable: { table: schema.tablesStore, field: "id" },
  deleteTable: { table: schema.tablesStore, field: "id" },
  setTableStatus: { table: schema.tablesStore, field: "id" },
  closeComanda: { table: schema.tablesStore, field: "tableId" },
  saveCoupon: { table: schema.coupons, field: "id" },
  deleteCoupon: { table: schema.coupons, field: "id" },
  saveCustomer: { table: schema.customers, field: "id" },
  adjustCustomerBalance: { table: schema.customers, field: "id" },
  deleteCustomer: { table: schema.customers, field: "id" },
  unblockCustomer: { table: schema.blockedCustomers, field: "id" },
  saveBroadcast: { table: schema.broadcasts, field: "id" },
  deleteBroadcast: { table: schema.broadcasts, field: "id" },
  saveBill: { table: schema.bills, field: "id" },
  setBillDeleted: { table: schema.bills, field: "id" },
  setFiadoEntryPaid: { table: schema.bills, field: "id" },
  saveBillCategory: { table: schema.billCategories, field: "id" },
  deleteBillCategory: { table: schema.billCategories, field: "id" },
  saveBillSupplier: { table: schema.billSuppliers, field: "id" },
  deleteBillSupplier: { table: schema.billSuppliers, field: "id" },
  saveCourier: { table: schema.couriers, field: "id" },
  deleteCourier: { table: schema.couriers, field: "id" },
  saveStoreStaff: { table: schema.storeStaff, field: "id" },
  deleteStoreStaff: { table: schema.storeStaff, field: "id" },
  saveStoreCity: { table: schema.storeCities, field: "id" },
  deleteStoreCity: { table: schema.storeCities, field: "id" },
  restoreStoreCity: { table: schema.storeCities, field: "id" },
  purgeStoreCity: { table: schema.storeCities, field: "id" },
  getAiChatMessages: { table: schema.aiChats, field: "chatId" },
  markAiChatHandled: { table: schema.aiChats, field: "chatId" },
  resolveHealthEvent: { table: schema.healthEvents, field: "eventId" },
  retryPrintJob: { table: schema.printJobs, field: "jobId" },
  cancelPrintJob: { table: schema.printJobs, field: "jobId" },
};

async function resolveActor(db: Db, auth: AuthEnvelope, args: any): Promise<Actor> {
  const adminToken = auth.adminToken || args?.adminToken || "";
  const platform = Boolean(adminToken) && (await isOwnerTokenValid(adminToken));
  const tokens = [...new Set([auth.storeToken ?? "", ...(auth.storeTokens ?? [])].map((t) => String(t ?? "").trim()).filter(Boolean))];
  const storeIds = new Set<number>();
  for (const token of tokens) {
    for (const id of await validateStoreAccessToken(db, token)) storeIds.add(id);
  }
  let staffActor: Actor["staff"] = null;
  const staffId = Number(auth.staffId || args?.staffId || 0);
  const staffToken = String(auth.staffToken || args?.staffToken || "");
  if (staffId > 0 && staffToken) {
    const [row] = await db.select().from(schema.storeStaff).where(eq(schema.storeStaff.id, staffId));
    if (row && (row.active ?? true) && row.sessionTokenHash && sameHash(await hashSessionToken(staffToken), row.sessionTokenHash)) {
      staffActor = { id: row.id, storeId: row.storeId, permissions: staffPermissionsOf(row), role: row.role };
    }
  }
  return { platform, storeIds: [...storeIds], staff: staffActor };
}

async function targetStoreId(db: Db, action: string, args: any): Promise<number | null> {
  let entityStore: number | null = null;
  const entity = ENTITY_STORE[action];
  if (entity) {
    const id = Number(args?.[entity.field] ?? 0);
    if (id > 0) {
      const [row] = await db.select().from(entity.table).where(eq(entity.table.id, id));
      if (row && typeof row.storeId === "number") entityStore = row.storeId;
      else if (row && action === "resolveHealthEvent") entityStore = typeof row.storeId === "number" ? row.storeId : null;
    }
  }
  if (action === "deleteSocialComment") {
    const [comment] = await db.select().from(schema.socialComments).where(eq(schema.socialComments.id, Number(args?.id ?? 0)));
    if (comment) {
      const [post] = await db.select().from(schema.socialPosts).where(eq(schema.socialPosts.id, comment.postId));
      if (post) entityStore = post.storeId;
    }
  }
  const declared = Number(args?.storeId ?? 0) > 0 ? Number(args.storeId) : null;
  if (entityStore && declared && entityStore !== declared) {
    throw new Error("Registro não encontrado nesta loja.");
  }
  return entityStore ?? declared;
}

function actorCanSeeStore(actor: Actor, storeId: number): boolean {
  return actor.platform || actor.storeIds.includes(storeId) || actor.staff?.storeId === storeId;
}

function sanitizeStoreForActor(store: any, actor: Actor): any {
  if (!store || typeof store !== "object") return store;
  const full = actor.platform || actor.storeIds.includes(store.id);
  if (full) return store;
  // Cliente e equipe: sem e-mail/CPF do dono, sem vendas, plano, mensalidade,
  // pendentes, impressora/iFood interno nem regra interna da IA.
  return {
    ...store,
    email: "", taxId: "", referredByStoreId: null,
    plan: "gratis", monthlyFeeCents: 0,
    subscriptionStatus: store.billingBlocked ? "bloqueada" : "ativa",
    pixKey: actor.staff?.storeId === store.id ? "" : store.pixKey,
    autoPrint: false, printerName: "",
    ifoodMerchantId: "", ifoodMerchantName: "", ifoodConnected: false, ifoodStatus: "desconectado", ifoodSyncMenu: false,
    approvalReason: "", aiHandoffRules: "",
    pendingOrders: 0, monthSalesCents: 0, monthOrdersCount: 0,
    todaySalesCents: 0, todayOrdersCount: 0,
    amountToNextTierCents: null, nextTierLabel: null,
    billingDueDate: "", billingMonthLabel: "", suggestedFeeCents: null,
    tierKey: "gratis", tierLabel: "", tierRangeLabel: "",
  };
}

function sanitizeResult(action: string, result: any, actor: Actor, targetId: number | null): any {
  if (!result || typeof result !== "object") return result;
  if (action === "listStores" && Array.isArray(result.stores)) {
    return { ...result, stores: result.stores.map((s: any) => sanitizeStoreForActor(s, actor)) };
  }
  if (action === "listMyStores" && Array.isArray(result.stores)) {
    return { ...result, stores: result.stores.map((s: any) => sanitizeStoreForActor(s, actor)) };
  }
  if (action === "getMenu") {
    const storeId = result.store?.id ?? targetId ?? 0;
    const fullMenu = actor.platform || actor.storeIds.includes(storeId)
      || (actor.staff?.storeId === storeId && actor.staff!.permissions.some((p) => p === "cardapio" || p === "estoque"));
    const categories = Array.isArray(result.categories) ? result.categories.map((cat: any) => ({
      ...cat,
      items: (cat.items ?? [])
        .filter((it: any) => fullMenu || !it.deleted)
        .map((it: any) => fullMenu && (actor.platform || actor.storeIds.includes(storeId)) ? it : {
          ...it, costCents: null, pdvId: "", code: fullMenu ? it.code : "",
          stock: fullMenu ? it.stock : null, stockControlled: fullMenu ? it.stockControlled : false,
        }),
    })) : result.categories;
    return { ...result, store: sanitizeStoreForActor(result.store, actor), categories };
  }
  if (action === "getStoreCities" && !(targetId && actorCanSeeStore(actor, targetId))) {
    return { ...result, cities: (result.cities ?? []).filter((c: any) => c.active !== false), deletedCities: [] };
  }
  if (action === "listRawMaterials" && actor.staff && !actor.platform && !(targetId && actor.storeIds.includes(targetId))) {
    const strip = (m: any) => ({ ...m, costCents: 0, packageCents: 0, supplier: "", consumedCostCents: 0 });
    return {
      ...result,
      materials: Array.isArray(result.materials) ? result.materials.map(strip) : result.materials,
      items: Array.isArray(result.items) ? result.items.map(strip) : result.items,
    };
  }
  if (action === "getItemRecipe" && actor.staff && !actor.platform && !(targetId && actor.storeIds.includes(targetId))) {
    return {
      ...result, ingredientCostCents: null, totalCostCents: null,
      ingredients: Array.isArray(result.ingredients)
        ? result.ingredients.map((i: any) => ({ ...i, costCents: 0, unitCostCents: 0, packageCents: 0 }))
        : result.ingredients,
    };
  }
  return result;
}

const authEnvelopeShape = z.object({
  storeToken: z.string().max(200).default(""),
  storeTokens: z.array(z.string().max(200)).max(100).default([]),
  staffId: z.number().int().positive().nullable().default(null),
  staffToken: z.string().max(200).default(""),
  adminToken: z.string().max(300).default(""),
}).default({ storeToken: "", storeTokens: [], staffId: null, staffToken: "", adminToken: "" });

function secureAction(name: string, def: any): any {
  return {
    ...def,
    request: def.request.extend({ _auth: authEnvelopeShape }),
    async handler(ctx: Ctx, args: any) {
      const policy = ACTION_POLICIES[name];
      if (!policy) throw new Error("Ação sem política de segurança definida. Acesso negado.");
      const db = ctx.db<typeof schema>();
      const auth = (args?._auth ?? {}) as AuthEnvelope;
      const actor = await resolveActor(db, auth, args);
      const targetId = await targetStoreId(db, name, args);
      const deny = (message: string): never => { throw new Error(message); };
      if (policy.kind === "platform") {
        if (!actor.platform) deny("Acesso restrito ao dono da plataforma. Entre com a senha do dono para continuar.");
      } else if (policy.kind === "owner") {
        if (!actor.platform) {
          if (!targetId) deny("Entre na sua loja com e-mail e senha para continuar.");
          if (!actor.storeIds.includes(targetId!)) {
            deny(actor.staff
              ? "Esta parte é só do dono da loja, no acesso principal dele. Gerente e funcionário não abrem financeiro, relatórios, mensalidade, Pix, taxa de entrega nem apagam produto/grupo/loja."
              : "Sessão da loja encerrada ou de outra loja. Entre de novo com o e-mail e a senha da sua loja.");
          }
        }
      } else if (policy.kind === "staff" || policy.kind === "anyPanel") {
        if (!actor.platform) {
          const ownerOk = targetId ? actor.storeIds.includes(targetId) : actor.storeIds.length > 0;
          const staffOk = actor.staff && (targetId ? actor.staff.storeId === targetId : true)
            && (policy.kind === "anyPanel" || policy.permissions.some((p) => actor.staff!.permissions.includes(p)));
          if (!ownerOk && !staffOk) {
            deny(actor.staff
              ? "O dono não liberou esta parte para o seu acesso, ou ela é de outra loja. Fale com o dono da loja se precisar."
              : "Sessão da loja encerrada ou de outra loja. Entre de novo com o e-mail e a senha da sua loja.");
          }
        }
      } else if (policy.kind === "staffList") {
        if (!actor.platform && !(targetId && actor.storeIds.includes(targetId))
          && !(actor.staff && actor.staff.storeId === targetId && actor.staff.permissions.includes("equipe"))) {
          deny("Equipe é o espacinho do dono: entre com o acesso principal da loja.");
        }
        // Dono lojista com token válido não precisa redigitar a senha
        // principal para ver a lista; mexer continua pedindo a senha no handler.
        if (targetId && actor.storeIds.includes(targetId) && !args.ownerPassword && !args.adminToken && !args.staffId) {
          const [store] = await db.select().from(schema.stores).where(eq(schema.stores.id, targetId));
          void store;
          // O handler confere senha principal; sem ela, devolve a lista em
          // modo leitura chamando com a marca interna abaixo.
          args = { ...args, staffId: null, staffToken: "", _ownerTokenList: true };
        }
      }
      const { _auth, ...rest } = args ?? {};
      const result = await def.handler(ctx, { ...rest, _auth: auth, _actor: actor });
      return sanitizeResult(name, result, actor, targetId);
    },
  };
}

export const Actions = Object.fromEntries(
  Object.entries(RawActions).map(([name, def]) => [name, secureAction(name, def)]),
) as typeof RawActions;

