import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fileToBase64 } from "@hatch/space-sdk/client";
import { actionFields } from "@hatch/space-sdk/fields" with { type: "macro" };
import {
ArrowRight,
BarChart3,
Calculator,
Gift,
Link2,
Megaphone,
Monitor,
Printer,
Ticket,
Users,
Wallet,
Bike,
Check,
ChevronLeft,
ChevronRight,
Clock,
Home,
LayoutDashboard,
MapPin,
Minus,
PauseCircle,
Pencil,
PlayCircle,
Plus,
Search,
Settings,
ShoppingBag, Trash2, X,
ChevronDown,
ChevronUp,
Heart,
Send,
Share2,
Star,
Bot,
GraduationCap,
Lightbulb,
QrCode,
Copy,
ExternalLink,
MessageCircle,
HeartPulse,
Power,
Bell,
BellOff,
Volume2,
TrendingUp,
Phone,
Menu,
RefreshCw,
Store,
Timer,
UtensilsCrossed,
Info,
Wrench,
Clapperboard,
ListChecks,
CalendarDays,
Eye,
EyeOff,
FileText,
Sparkles,
Cake,
Camera,
Globe,
Mail,
Magnet,
Package,
Image as ImageIcon,
Trophy
} from "lucide-react";
import type { Actions } from "../../server/src/actions";
import { api, type ApiResponse } from "./api";
import QRCode from "qrcode";

import smashImg from "./assets/smash.jpg";
import cheeseImg from "./assets/cheese.jpg";
import baconImg from "./assets/bacon.webp";
import comboImg from "./assets/combo.webp";
import fritasImg from "./assets/fritas.webp";
import onionImg from "./assets/onion.jpg";
import refriImg from "./assets/refri.jpg";
import shakeImg from "./assets/shake.webp";

const FIELDS = actionFields<typeof Actions>();

const DEMO_IMAGES: Record<string, string> = {
  "demo:smash": smashImg,
  "demo:cheese": cheeseImg,
  "demo:bacon": baconImg,
  "demo:combo": comboImg,
  "demo:fritas": fritasImg,
  "demo:onion": onionImg,
  "demo:refri": refriImg,
  "demo:shake": shakeImg,
};

type Store = ApiResponse<typeof api, "listStores">["stores"][number];
type Menu = ApiResponse<typeof api, "getMenu">;
type MenuItem = Menu["categories"][number]["items"][number];
type Order = ApiResponse<typeof api, "listOrders">["orders"][number];

type View =
  | { kind: "home" }
  | { kind: "loja"; storeId: number }
  | { kind: "painel"; storeId: number }
  | { kind: "atendimento"; storeId: number }
  | { kind: "social" }
  | { kind: "motoboy" }
  | { kind: "equipe" }
  | { kind: "dono" };

/* Equipe/permissões: o DONO tem o acesso principal e entra em todas as
   lojas dele; gerente/funcionário tem login próprio, só na loja dele, e só
   abre o que o dono liberou. Financeiro/mensalidade nascem desligados. */
type StaffAccess = ApiResponse<typeof api, "listStoreStaff">["staff"][number];
type StaffPermission = StaffAccess["permissions"][number];
type StaffRole = StaffAccess["role"];
type PanelAccess = { kind: "dono" } | { kind: "equipe"; staff: StaffAccess; token: string };
const OWNER_ACCESS: PanelAccess = { kind: "dono" };
export const STAFF_PERMISSION_LABELS: Record<StaffPermission, string> = {
  pedidos: "Pedidos", pdv: "PDV (lançar pedido)", mesas: "Mesas / Comandas", caixa: "Caixa",
  cardapio: "Cardápio (editar/pausar)", estoque: "Estoque / Insumos", marketing: "Marketing e cupons",
  configuracoes: "Configurações da loja", relatorios: "Relatórios", financeiro: "Financeiro (contas)",
  mensalidade: "Mensalidade do MaiaFood", equipe: "Ver a equipe",
};
export const STAFF_ROLE_LABELS_CLIENT: Record<StaffRole, string> = {
  gerente: "Gerente", atendente: "Atendente", garcom: "Garçom", cozinha: "Cozinha", caixa: "Caixa",
};
export function staffDefaultPermissionsClient(role: StaffRole): StaffPermission[] {
  switch (role) {
    case "gerente": return ["pedidos", "pdv", "mesas", "caixa", "cardapio", "estoque", "marketing", "configuracoes"];
    case "atendente": return ["pedidos", "pdv", "mesas"];
    case "garcom": return ["mesas", "pdv", "pedidos"];
    case "cozinha": return ["pedidos", "estoque"];
    case "caixa": return ["caixa", "pedidos", "pdv"];
  }
}
export function hasStaffPermission(access: PanelAccess, permission: StaffPermission): boolean {
  return access.kind === "dono" || access.staff.permissions.includes(permission);
}
const LS_STAFF_SESSION_KEY = "maia-food:staff-session";
export function readStaffSession(): { staffId: number; token: string } | null {
  try {
    const raw = window.localStorage.getItem(LS_STAFF_SESSION_KEY);
    if (!raw) return null;
    const j = JSON.parse(raw) as { staffId?: unknown; token?: unknown };
    return typeof j.staffId === "number" && typeof j.token === "string" && j.token ? { staffId: j.staffId, token: j.token } : null;
  } catch { return null; }
}
export function saveStaffSession(session: { staffId: number; token: string } | null) {
  try {
    if (session) window.localStorage.setItem(LS_STAFF_SESSION_KEY, JSON.stringify(session));
    else window.localStorage.removeItem(LS_STAFF_SESSION_KEY);
  } catch { /* sem armazenamento: entra de novo na próxima */ }
}

export function getDeviceKey(): string {
  try {
    let k = window.localStorage.getItem("maia-food:device-key");
    // A chave do aparelho também fica num cookie: se o navegador/aplicativo
    // apagar o armazenamento comum ao fechar, a chave é recuperada do cookie
    // em vez de nascer outra — era isso que fazia a sessão salva "sumir".
    if (!k) k = readCookieValue(DEVICE_KEY_COOKIE);
    if (!k) k = `dev-${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
    try { window.localStorage.setItem("maia-food:device-key", k); } catch { /* armazenamento comum indisponível: o cookie guarda a chave */ }
    writeCookieValue(DEVICE_KEY_COOKIE, k);
    return k;
  } catch { return "dev-anon"; }
}

export function fmt(cents: number): string {
  return (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

/** Caminho interno da loja dentro do MaiaFood: o final é o slug dela (ex.: /pizzaria-do-bairro). Usado no endereço interno (#/slug). */
export function storeLinkPath(slug: string): string {
  return `/${slug}`;
}

/** Chave de comparação do slug: sem hífen e em minúsculas ("brangus-burguer" == "brangusburguer"). */
export function slugKey(slug: string): string {
  return slug.toLowerCase().replace(/-/g, "");
}

/**
 * Acha a loja pelo final do link, ignorando hífens e maiúsculas dos dois
 * lados: maiafood.com.br/brangus-burguer acha a loja de slug "brangusburguer"
 * (gerado antes de o slug nascer com hífen) e vice-versa. Se houver colisão
 * (duas lojas que só diferem pelo hífen), o casamento exato vence; sem exato,
 * vence a loja mais antiga.
 */
export function findStoreByLinkSlug<T extends { id: number; slug: string }>(stores: T[], rawSlug: string): T | undefined {
  const slug = rawSlug.trim().toLowerCase();
  if (!slug) return undefined;
  const exact = stores.find((st) => st.slug === slug);
  if (exact) return exact;
  const key = slugKey(slug);
  return stores.filter((st) => slugKey(st.slug) === key).sort((a, b) => a.id - b.id)[0];
}

/**
 * Finais de link de loja presentes no endereço, do mais recente para o mais
 * antigo: o hash interno (#/slug, gravado ao abrir uma loja) e o caminho
 * divulgado (maiafood.com.br/brangus-burguer). Sem slug no endereço, lista
 * vazia — aí vale a restauração normal de sessão/painel.
 */
export function linkSlugsFromAddress(): string[] {
  const slugs: string[] = [];
  try {
    const hashSlug = window.location.hash.replace(/^#\/?/, "").split(/[/?#]/)[0]?.trim().toLowerCase() ?? "";
    if (hashSlug) slugs.push(decodeURIComponent(hashSlug));
  } catch { /* endereço não legível neste ambiente */ }
  try {
    const segments = window.location.pathname.split("/").filter(Boolean);
    if (segments.length === 1) {
      const pathSlug = decodeURIComponent(segments[0]!).trim().toLowerCase();
      if (pathSlug && !slugs.includes(pathSlug)) slugs.push(pathSlug);
    }
  } catch { /* endereço não legível neste ambiente */ }
  return slugs;
}

/** Endereço do MaiaFood confirmado pelo Eduardo: é o endereço público das lojas. */
export const STORE_DOMAIN = "maiafood.com.br";

/** Link completo da loja, como o cliente recebe: maiafood.com.br/<slug> (ex.: maiafood.com.br/brangus-burguer). */
export function storeFullLink(slug: string): string {
  return `${STORE_DOMAIN}/${slug}`;
}

/** Texto pronto do Compartilhar: convida o cliente a pedir pelo link completo da loja. */
export function storeShareText(name: string, slug: string): string {
  return `Peça pelo cardápio da ${name} no MaiaFood! Toque no link ${storeFullLink(slug)} para abrir direto o cardápio e fazer o seu pedido.`;
}

/** Link individual de indicação (Indique e ganhe): maiafood.com.br/?r=<código>. */
export function referralFullLink(code: string): string {
  return `${STORE_DOMAIN}/?r=${code}`;
}
/** Link de desconto da loja: abre o cardápio já com o cupom aplicado na sacola. */
export function couponFullLink(slug: string, code: string): string {
  return `${STORE_DOMAIN}/${slug}?cupom=${encodeURIComponent(code)}`;
}
export function couponCodeFromAddress(): string {
  try {
    const fromSearch = new URLSearchParams(window.location.search).get("cupom") ?? "";
    const hashQuery = window.location.hash.includes("?") ? window.location.hash.slice(window.location.hash.indexOf("?") + 1) : "";
    const fromHash = new URLSearchParams(hashQuery).get("cupom") ?? "";
    return (fromSearch || fromHash).trim().toUpperCase();
  } catch { return ""; }
}
export function referralShareText(name: string, code: string): string {
  return `Oi! Eu uso o MaiaFood na ${name} para vender delivery com cardápio online e link próprio. Cadastre sua loja pelo meu link, é grátis para começar: ${referralFullLink(code)}`;
}
const REFERRAL_CODE_KEY = "maia-food:referral-code";
/**
 * Código de quem indicou, vindo do link individual (/?r=<código> ou
 * #/?r=<código>). Fica guardado no aparelho para o vínculo valer mesmo se a
 * pessoa navegar antes de criar a loja; é apagado depois do cadastro.
 */
/** Código de indicação presente NESTE endereço (link que a pessoa acabou de abrir), sem olhar o guardado no aparelho. */
export function referralCodeInAddress(): string {
  try {
    const fromSearch = new URLSearchParams(window.location.search).get("r") ?? "";
    const hashQuery = window.location.hash.includes("?") ? window.location.hash.slice(window.location.hash.indexOf("?") + 1) : "";
    const fromHash = new URLSearchParams(hashQuery).get("r") ?? "";
    return (fromSearch || fromHash).trim().toLowerCase();
  } catch { return ""; }
}
export function referralCodeFromAddress(): string {
  try {
    const code = referralCodeInAddress();
    if (code) {
      try { window.localStorage.setItem(REFERRAL_CODE_KEY, code); } catch { /* sem armazenamento: vale o endereço */ }
      return code;
    }
    return (window.localStorage.getItem(REFERRAL_CODE_KEY) ?? "").trim().toLowerCase();
  } catch { return ""; }
}
export function clearReferralCode() {
  try { window.localStorage.removeItem(REFERRAL_CODE_KEY); } catch { /* nada a apagar */ }
}

/**
 * Tira o ?r=<código> do endereço sem recarregar. Sem isso, o lojista que
 * acabou de criar a loja pelo link de indicação continuava preso na página
 * isolada do convite ao reabrir/recarregar (o endereço ainda trazia o
 * código, que era regravado no aparelho) e não achava o login da loja dele.
 * O link de indicação é só para o primeiro acesso: depois de criar/entrar,
 * o acesso é pelo link normal (maiafood.com.br) com a sessão salva ou com
 * o e-mail e a senha dele em "Já tenho loja — entrar".
 */
export function stripReferralFromAddress() {
  try {
    const url = new URL(window.location.href);
    url.searchParams.delete("r");
    if (url.hash.includes("?")) {
      const [hashPath, hashQuery] = url.hash.split("?", 2);
      const params = new URLSearchParams(hashQuery);
      params.delete("r");
      const qs = params.toString();
      url.hash = qs ? `${hashPath}?${qs}` : (hashPath === "#/" ? "" : hashPath ?? "");
    }
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  } catch { /* endereço não editável neste ambiente */ }
}

/**
 * Número pronto para link do WhatsApp (wa.me): o WhatsApp EXIGE o formato
 * internacional completo (código do país + DDD + número). Era aqui que o envio
 * do pedido para a loja quebrava no celular: o checkout montava o link só com
 * DDD + número (a Brangus, por exemplo, está salva como 43988238587) e o
 * WhatsApp lia "43" como código de outro país, abrindo erro de número
 * inválido — o cliente tocava e não conseguia mandar. Se o número já veio com
 * o 55 do Brasil, mantém; se tem só DDD + número (10 ou 11 dígitos), coloca o
 * 55 na frente; qualquer outro formato volta só com os dígitos.
 */
export function waIntlPhone(raw: string): string {
  const d = (raw ?? "").replace(/\D/g, "");
  if (!d) return "";
  if (d.startsWith("55") && (d.length === 12 || d.length === 13)) return d;
  if (d.length === 10 || d.length === 11) return `55${d}`;
  return d;
}

/** Código de confirmação da entrega: últimos 4 dígitos do telefone do cliente. */
export function deliveryCodeOf(phone: string): string {
  const d = (phone ?? "").replace(/\D/g, "");
  return d.length >= 4 ? d.slice(-4) : "";
}

/** Telefone brasileiro legível para mostrar na tela: (43) 98823-8587. */
export function fmtPhoneBR(raw: string): string {
  let d = (raw ?? "").replace(/\D/g, "");
  if ((d.length === 12 || d.length === 13) && d.startsWith("55")) d = d.slice(2);
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return raw;
}

/** Telefone no formato internacional da tela de suporte. */
export function fmtPhoneIntl(raw: string): string {
  const d = waIntlPhone(raw);
  if (d.length === 13) return `+${d.slice(0, 2)} ${d.slice(2, 4)} ${d.slice(4, 9)}-${d.slice(9)}`;
  if (d.length === 12) return `+${d.slice(0, 2)} ${d.slice(2, 4)} ${d.slice(4, 8)}-${d.slice(8)}`;
  return d ? `+${d}` : "";
}

/**
 * Copia um texto de verdade: tenta a área de transferência do aparelho e, se o
 * ambiente bloquear (acontece dentro de aplicativos), usa o método antigo de
 * selecionar um campo temporário. Só devolve true quando a cópia aconteceu —
 * nada de mostrar "copiado" sem ter copiado.
 */
/**
 * Cópia SÍNCRONA, dentro do próprio toque: é o método que funciona dentro do
 * aplicativo no celular. A área de transferência moderna (navigator.clipboard)
 * costuma ser bloqueada dentro de aplicativo/quadro, e esperar ela falhar
 * (await) consome o toque do usuário — quando o método antigo finalmente
 * rodava, o aparelho já não aceitava mais a cópia. Por isso a ordem inverteu:
 * primeiro este método, no mesmo instante do toque; a área moderna é só
 * reserva. Só devolve true quando a cópia aconteceu de verdade.
 */
export function copyTextSync(text: string): boolean {
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.left = "0";
    ta.style.top = "0";
    ta.style.opacity = "0.01";
    ta.style.fontSize = "16px";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (copyTextSync(text)) return true;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch { /* bloqueado neste ambiente também */ }
  return false;
}

export type ShareOutcome = "shared" | "cancelled" | "unsupported" | "blocked";

/** A folha de compartilhamento existe neste aparelho/ambiente? (Dentro do aplicativo no Android ela normalmente NÃO existe para a página.) */
export function nativeShareSupported(): boolean {
  try {
    const nav = navigator as Navigator & { share?: unknown };
    return typeof nav.share === "function";
  } catch {
    return false;
  }
}

/**
 * Compartilha usando a folha de compartilhamento do próprio aparelho.
 * Chama navigator.share NA HORA (sem await antes — a folha só abre dentro do
 * toque do usuário) e distingue os desfechos, porque cada um pede um aviso
 * diferente na tela: compartilhou, a pessoa fechou a folha (ela ABRIU),
 * o ambiente não oferece compartilhar, ou o aplicativo bloqueou a abertura.
 */
export function shareTextNative(title: string, text: string): Promise<ShareOutcome> {
  const nav = navigator as Navigator & { share?: (data: { title?: string; text?: string }) => Promise<void> };
  if (typeof nav.share !== "function") return Promise.resolve("unsupported");
  let p: Promise<void>;
  try {
    p = nav.share({ title, text });
  } catch {
    return Promise.resolve("blocked");
  }
  return p.then(
    () => "shared" as const,
    (e: unknown) => ((e as { name?: string } | null)?.name === "AbortError" ? "cancelled" as const : "blocked" as const),
  );
}

/** Aviso honesto sobre o alcance do link hoje. */
export const LINK_STATUS_NOTE =
  "Hoje, dentro do MaiaFood, tocar no seu link abre direto o seu cardápio: o cliente monta o pedido e ele chega no seu painel. O endereço completo da sua loja é maiafood.com.br seguido do seu final — é esse endereço completo que vai nos botões Copiar Link e Compartilhar. Para qualquer cliente abrir esse endereço pelo WhatsApp fora do aplicativo, o MaiaFood precisa ser publicado no endereço maiafood.com.br — essa é a próxima etapa; até lá, fora do aplicativo ele ainda não abre.";

/** "27,90" / "27.90" / "R$ 27,90" -> cents, or null when unparseable. */
export function parseBRL(raw: string): number | null {
  const cleaned = raw.replace(/[^\d.,]/g, "").replace(/\./g, "").replace(",", ".");
  if (!cleaned) return null;
  const value = Number(cleaned);
  if (!Number.isFinite(value) || value < 0) return null;
  return Math.round(value * 100);
}

export function itemImage(item: { imageKey: string | null; imageUrl: string | null }): string | null {
  if (item.imageUrl) return item.imageUrl;
  if (item.imageKey && DEMO_IMAGES[item.imageKey]) return DEMO_IMAGES[item.imageKey]!;
  return null;
}

/**
 * Prepara a foto escolhida (tirada na câmera ou puxada da galeria) para enviar.
 * Era AQUI que a foto do item quebrava no celular, por dois motivos reais:
 * (1) muita galeria/câmera de celular salva em HEIC/HEIF, formato que o
 * servidor recusa — a foto "não ia" nunca; (2) foto de câmera moderna passa
 * fácil de 5 MB e o servidor recusava por tamanho. A correção converte a foto
 * no próprio aparelho, desenhando no canvas e regravando como JPEG de no
 * máximo 1600px (qualidade 0,85): HEIC vira JPEG, foto gigante vira foto leve,
 * e o envio passa sempre. Foto JPG/PNG/WebP já leve vai direto, sem recomprimir.
 * Se o aparelho não conseguir nem ler a foto, o erro diz isso com todas as
 * letras em vez de fingir que enviou.
 */
export async function preparePhotoUpload(file: File): Promise<{ dataBase64: string; mimeType: string }> {
  const accepted = file.type === "image/jpeg" || file.type === "image/png" || file.type === "image/webp";
  if (accepted && file.size <= 2_500_000) return fileToBase64(file);
  const MAX_SIDE = 1600;
  let bitmap: ImageBitmap | null = null;
  let objectUrl = "";
  try {
    let width = 0;
    let height = 0;
    let draw: (c: CanvasRenderingContext2D, w: number, h: number) => void = () => undefined;
    if (typeof createImageBitmap === "function") {
      try { bitmap = await createImageBitmap(file); } catch { bitmap = null; }
    }
    if (bitmap) {
      width = bitmap.width;
      height = bitmap.height;
      const b = bitmap;
      draw = (c, w, h) => c.drawImage(b, 0, 0, w, h);
    } else {
      objectUrl = URL.createObjectURL(file);
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error("decode"));
        el.src = objectUrl;
      });
      width = img.naturalWidth;
      height = img.naturalHeight;
      draw = (c, w, h) => c.drawImage(img, 0, 0, w, h);
    }
    if (!width || !height) throw new Error("decode");
    const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const c2d = canvas.getContext("2d");
    if (!c2d) throw new Error("canvas");
    c2d.fillStyle = "#ffffff";
    c2d.fillRect(0, 0, w, h);
    draw(c2d, w, h);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    if (!blob) throw new Error("canvas");
    return await fileToBase64(blob);
  } catch {
    // Não deu para converter: se o formato já era aceito, manda o original;
    // se era um formato que o aparelho não leu (ex.: HEIC sem suporte), avisa
    // de verdade em vez de deixar a foto sumir em silêncio.
    if (accepted) return fileToBase64(file);
    throw new Error("Não consegui ler esta foto neste aparelho. Tente outra foto da galeria, de preferência JPG ou PNG.");
  } finally {
    if (bitmap) bitmap.close();
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

/** Item aparece no cardápio do cliente agora? Respeita exibição delivery, dias ativos e horário específico. */
export function itemVisibleNow(item: MenuItem): boolean {
  if (!item.showDelivery) return false;
  if (item.activeDays.trim()) {
    const days = item.activeDays.split(",").map((d) => Number(d.trim()));
    if (!days.includes(new Date().getDay())) return false;
  }
  if (item.specificHours && item.specificStart && item.specificEnd) {
    const now = new Date();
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

const inputCls =
  "w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-base text-[var(--text)] outline-none focus:border-[var(--accent)]";
const labelCls = "block text-sm font-semibold text-[var(--text)] mb-1";
const btnPrimary =
  "inline-flex items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-2.5 font-display font-bold text-[var(--on-accent)] disabled:opacity-50";
const btnGhost =
  "inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 font-semibold text-[var(--text)] disabled:opacity-50";


// Segmento/tipo de comida da loja: quem escolhe é o DONO da loja (no
// cadastro ou depois em Configurações/Perfil), nunca o cliente dentro da
// loja. O cliente só usa o segmento para filtrar lojas no marketplace.
// Mesma lista do servidor (STORE_SEGMENTS em server/src/actions.ts) —
// manter as duas sincronizadas. Loja antiga com nome velho de segmento já
// chega do servidor com o nome novo (ex.: "Lanches" -> "Lanches / Hamburgueria").
const STORE_SEGMENTS = [
  "Lanches / Hamburgueria", "Pizza", "Comida Brasileira", "Marmita / Comida Caseira",
  "Sushi / Comida Japonesa", "Comida Italiana / Massas", "Açaí", "Comida Árabe",
  "Esfiharia", "Pastelaria", "Hot Dog / Cachorro-Quente", "Salgados", "Frango",
  "Carnes / Churrasco", "Frutos do Mar / Peixes", "Comida Chinesa / Oriental",
  "Comida Mexicana", "Comida Saudável / Fit", "Vegetariana / Vegana", "Padaria",
  "Cafeteria / Café da Manhã", "Doces / Sobremesas", "Sorveteria / Gelateria",
  "Adega / Bebidas", "Mercado / Conveniência", "Outro",
] as const;
type StoreSegment = Store["segment"];

// Busca sem acento nem maiúscula: "acai" acha "Açaí", "hamburguer" acha
// "Lanches / Hamburgueria".
function foldText(v: string): string {
  return v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
}

function SegmentPicker({ value, onChange, label }: { value: StoreSegment; onChange: (s: StoreSegment) => void; label: string }) {
  const [query, setQuery] = useState("");
  const q = foldText(query.trim());
  // O segmento já escolhido fica sempre visível, mesmo filtrando a busca.
  const visible = STORE_SEGMENTS.filter((seg) => !q || seg === value || foldText(seg).includes(q));
  return (
    <div>
      <span className={labelCls}>{label}</span>
      <input
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Buscar tipo de comida… ex.: hamburgueria, pizza, açaí"
        aria-label="Buscar tipo de comida"
        className={inputCls + " mb-2"}
      />
      <div className="flex max-h-44 flex-wrap gap-2 overflow-y-auto pr-1" role="radiogroup" aria-label={label}>
        {visible.map((seg) => (
          <button
            key={seg}
            type="button"
            role="radio"
            aria-checked={value === seg}
            onClick={() => onChange(seg)}
            className={value === seg
              ? "rounded-full bg-[var(--accent)] px-3.5 py-2 text-sm font-black text-[var(--on-accent)]"
              : "rounded-full border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2 text-sm font-semibold text-[var(--text)]"}
          >
            {seg}
          </button>
        ))}
        {visible.length === 0 && <p className="text-sm text-[var(--dim)]">Nenhum tipo de comida com esse nome. Apague a busca para ver todos.</p>}
      </div>
      <p className="mt-1 text-xs text-[var(--dim)]">Um toque só — dá para trocar depois em Configurações da loja.</p>
    </div>
  );
}

// Multicidade: cidade/UF da loja (cadastro, Configurações e Perfil) e
// cidade do cliente no marketplace. Mesma lista de UF do servidor.
const BRAZIL_UFS = ["AC","AL","AP","AM","BA","CE","DF","ES","GO","MA","MT","MS","MG","PA","PB","PR","PE","PI","RJ","RN","RS","RO","RR","SC","SP","SE","TO"] as const;
function cityKeyOf(city: string, state: string): string {
  return `${foldText(city.trim())}|${state.trim().toUpperCase()}`;
}
function CityFields({ idPrefix, city, state, onCity, onState, required }: {
  idPrefix: string; city: string; state: string;
  onCity: (v: string) => void; onState: (v: string) => void; required?: boolean;
}) {
  return (
    <div className="grid grid-cols-[1fr_110px] gap-3">
      <div>
        <label htmlFor={`${idPrefix}-city`} className={labelCls}>Cidade da loja{required ? " *" : ""}</label>
        <input id={`${idPrefix}-city`} className={inputCls} value={city} onChange={(e) => onCity(e.target.value)} placeholder="Ex.: Rolândia" autoComplete="address-level2" maxLength={60} />
      </div>
      <div>
        <label htmlFor={`${idPrefix}-uf`} className={labelCls}>UF{required ? " *" : ""}</label>
        <select id={`${idPrefix}-uf`} className={inputCls} value={state} onChange={(e) => onState(e.target.value)} aria-label="UF (estado) da loja">
          <option value="">Escolher</option>
          {BRAZIL_UFS.map((uf) => (<option key={uf} value={uf}>{uf}</option>))}
        </select>
      </div>
    </div>
  );
}

export const LS_STORE_KEY = "maia-food:current-store-id";
export function readSavedStoreId(): number | null {
  try { const v = window.localStorage.getItem(LS_STORE_KEY); const n = v ? Number(v) : NaN; if (Number.isFinite(n) && n > 0) return n; } catch { /* tenta o cookie abaixo */ }
  // Espelho em cookie: se o armazenamento comum foi apagado ao fechar o app,
  // o id da loja conectada ainda é recuperado daqui.
  const c = readCookieValue(LS_STORE_ID_COOKIE);
  const n = c ? Number(c) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}
export function saveCurrentStoreId(id: number | null) {
  try { if (id) window.localStorage.setItem(LS_STORE_KEY, String(id)); else window.localStorage.removeItem(LS_STORE_KEY); } catch { /* armazenamento indisponível */ }
  writeCookieValue(LS_STORE_ID_COOKIE, id ? String(id) : "");
}

/* -------- Sessão durável: fechar o app NÃO desloga --------
   A sessão principal NÃO mora no aparelho: ela fica no servidor amarrada à
   CONTA de quem está usando o Muse (o runtime identifica a pessoa em toda
   chamada — ver getViewerSession no servidor e o passo 1 da restauração no
   App). Isso porque localStorage, cookie e IndexedDB moram na MESMA partição
   de armazenamento do navegador/WebView: quando o celular limpa essa partição
   ao fechar o app, as três cópias somem juntas — foi o que derrubou as duas
   correções anteriores no aparelho do Eduardo, mesmo com o token conferindo
   certo no servidor. A conta não some: entrou uma vez, reabrir cai direto no
   painel; só o botão Sair desamarra.
   Como reserva (contextos sem identificação, ex.: link compartilhado), segue
   o token do aparelho guardado em TRÊS lugares (localStorage, cookie e
   IndexedDB) e conferido no servidor, que guarda só o resumo (hash) dele.
   Três cuidados fazem a reserva sobreviver o melhor possível:
   (1) o servidor procura a sessão PELO TOKEN, não só pela chave do aparelho —
   se o aparelho perde a chave antiga, a sessão é reamarrada à chave nova;
   (2) a chave do aparelho e o id da loja também ficam espelhados em cookie;
   (3) o nome do cookie não tem ":" (nome com ":" o navegador recusa em
   silêncio) e, ao ler o token de qualquer lugar, ele é regravado em todos.
   A sessão só acaba quando a pessoa toca em Sair. */
const LS_STORE_TOKEN_KEY = "maia-food:store-session-token";
const LS_COURIER_TOKEN_KEY = "maia-food:courier-session-token";
const LS_STORE_ID_COOKIE = "maia-food-current-store-id";
const DEVICE_KEY_COOKIE = "maia-food-device-key";
const SESSION_COOKIE_MS = 400 * 24 * 60 * 60 * 1000;

/** Nome de cookie válido para uma chave de armazenamento: nome de cookie NÃO
    pode ter ":" (é caractere separador) — com ":" o navegador recusa o cookie
    em silêncio e aquela cópia da sessão nunca era salva de verdade. */
function cookieNameFor(key: string): string {
  return key.replace(/:/g, "-");
}

function readLocalValue(key: string): string {
  try { return window.localStorage.getItem(key) ?? ""; } catch { return ""; }
}
function writeLocalValue(key: string, value: string) {
  try { if (value) window.localStorage.setItem(key, value); else window.localStorage.removeItem(key); } catch { /* armazenamento indisponível neste aparelho */ }
}
/**
 * Som de pedido novo — ALTO e repetindo até aceitar/recusar (pedido do
 * Eduardo: "um toque mais escandaloso"). O toque antigo era um apito único
 * e baixinho (ganho 0,12) só na tela de Pedidos: numa cozinha barulhenta
 * ninguém ouvia. Agora é uma sirene de dois tons em volume máximo do
 * aparelho, repetindo a cada ~1,6s enquanto houver pedido "novo" esperando,
 * em qualquer tela do painel, e para sozinha quando o pedido é aceito ou
 * recusado. Silenciar/testar fica em Configurações > Funcionalidades
 * Opcionais e no aviso do painel; a preferência é deste aparelho (o som
 * toca no aparelho do lojista), guardada em localStorage.
 *
 * Bloqueio de áudio do navegador: som só sai depois do primeiro toque na
 * página. O contexto de áudio é criado/destravado no primeiro toque/tecla
 * em qualquer lugar do painel; se um pedido chegar antes disso, o aviso
 * vermelho pede um toque para ativar o som — nunca finge que tocou.
 */
const ORDER_SOUND_KEY = "maia-food:order-sound";
const ORDER_SOUND_EVENT = "maia-food:order-sound-changed";
function orderSoundOn(): boolean {
  return readLocalValue(ORDER_SOUND_KEY) !== "off";
}
function setOrderSoundOn(on: boolean) {
  writeLocalValue(ORDER_SOUND_KEY, on ? "on" : "off");
  try { window.dispatchEvent(new Event(ORDER_SOUND_EVENT)); } catch { /* sem evento: a tela atual já sabe */ }
  if (!on) stopOrderAlarm();
}
let orderAudioCtx: AudioContext | null = null;
let orderAlarmTimer: number | null = null;
let orderAlarmActive = false;
let orderAlarmScheduledUntil = 0;
const orderAlarmMasters = new Set<GainNode>();
const ORDER_AUDIO_EVENT = "maia-food:order-audio-changed";
function notifyOrderAudio() {
  try { window.dispatchEvent(new Event(ORDER_AUDIO_EVENT)); } catch { /* tela atual já sabe */ }
}
function ensureOrderAudio(): AudioContext | null {
  try {
    if (!orderAudioCtx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      orderAudioCtx = new AC();
      orderAudioCtx.addEventListener?.("statechange", notifyOrderAudio);
    }
    if (orderAudioCtx.state === "suspended") {
      // resume() é assíncrono: sem aguardar, o estado continua "suspended"
      // na leitura imediata e a rajada era descartada em silêncio (PC).
      void orderAudioCtx.resume().then(notifyOrderAudio).catch(() => undefined);
    }
    return orderAudioCtx;
  } catch { return null; }
}
/** Destrava o áudio aguardando o resume — chamar dentro de um clique/toque. */
async function unlockOrderAudio(): Promise<boolean> {
  const ac = ensureOrderAudio();
  if (!ac) return false;
  try { if (ac.state !== "running") await ac.resume(); } catch { /* navegador recusou */ }
  notifyOrderAudio();
  return ac.state === "running";
}
function orderAudioReady(): boolean {
  return !!orderAudioCtx && orderAudioCtx.state === "running";
}
/**
 * Rajadas da sirene agendadas na linha do tempo do áudio: dois tons
 * alternados, onda quadrada, volume alto, repetindo a cada ~1,6s pelo
 * tempo pedido. Agendar vários segundos de uma vez importa no PC: com a
 * aba em segundo plano o Chrome estrangula setInterval (até 1x/minuto),
 * mas o áudio já agendado continua tocando.
 */
function scheduleOrderAlarm(seconds: number) {
  const ac = ensureOrderAudio();
  if (!ac || ac.state !== "running") return;
  if (orderAlarmScheduledUntil > ac.currentTime + 10) return; // já há sirene agendada: não dobrar
  try {
    const comp = ac.createDynamicsCompressor();
    comp.threshold.value = -12; comp.ratio.value = 12;
    comp.connect(ac.destination);
    const master = ac.createGain();
    master.gain.value = 0.95;
    master.connect(comp);
    orderAlarmMasters.add(master);
    const tones: [number, number][] = [[1568, 0], [1046, 0.18], [1568, 0.36], [1046, 0.54], [1568, 0.72]];
    const start = ac.currentTime + 0.03;
    orderAlarmScheduledUntil = start + seconds;
    let lastOsc: OscillatorNode | null = null;
    for (let base = 0; base < seconds; base += 1.6) {
      for (const [freq, at] of tones) {
        const osc = ac.createOscillator();
        const g = ac.createGain();
        osc.type = "square";
        osc.frequency.value = freq;
        const t0 = start + base + at;
        g.gain.setValueAtTime(0.0001, t0);
        g.gain.exponentialRampToValueAtTime(0.9, t0 + 0.02);
        g.gain.setValueAtTime(0.9, t0 + 0.13);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.17);
        osc.connect(g); g.connect(master);
        osc.start(t0); osc.stop(t0 + 0.2);
        lastOsc = osc;
      }
    }
    if (lastOsc) lastOsc.onended = () => { orderAlarmMasters.delete(master); try { master.disconnect(); comp.disconnect(); } catch { /* já desconectado */ } };
    try { navigator.vibrate?.([220, 90, 220, 90, 320]); } catch { /* vibração opcional */ }
  } catch { /* som é opcional: o aviso visual continua */ }
}
function startOrderAlarm() {
  if (orderAlarmActive) return;
  orderAlarmActive = true;
  // Se o áudio ainda está travado, o clique de destrave chama de novo via
  // efeito do painel (audioReady muda). Agenda 90s e renova a cada 45s.
  void unlockOrderAudio().then((ok) => { if (ok && orderAlarmActive) scheduleOrderAlarm(90); });
  orderAlarmTimer = window.setInterval(() => {
    if (!orderAlarmActive) return;
    if (orderAudioReady()) scheduleOrderAlarm(90);
    else void unlockOrderAudio().then((ok) => { if (ok && orderAlarmActive) scheduleOrderAlarm(90); });
  }, 45000);
}
function stopOrderAlarm() {
  orderAlarmActive = false;
  orderAlarmScheduledUntil = 0;
  if (orderAlarmTimer !== null) { window.clearInterval(orderAlarmTimer); orderAlarmTimer = null; }
  // Corta também o áudio já agendado (senão a sirene seguiria por até 90s).
  for (const master of orderAlarmMasters) {
    try { master.gain.cancelScheduledValues(0); master.gain.value = 0; master.disconnect(); } catch { /* já desconectado */ }
  }
  orderAlarmMasters.clear();
  try { navigator.vibrate?.(0); } catch { /* nada a parar */ }
}
/** Testar o som (botão nas configurações): destrava aguardando e toca. */
async function testOrderSound(): Promise<boolean> {
  const ok = await unlockOrderAudio();
  if (ok) scheduleOrderAlarm(3.2);
  return ok;
}

/**
 * Pedido recém-chegado NÃO VISTO neste aparelho (correção 2026-12-13, PC do
 * Eduardo com "Som ligado" e Recebido (0) sem tocar): a sirene olhava só
 * counts.novo, mas com "Aceitar novos pedidos automaticamente" ligado o
 * pedido online já NASCE "preparando" no servidor (createOnlineOrder e PDV
 * com source online) — nunca passa por "novo", Recebido fica 0 e nada
 * tocava. Idem iFood (chega aceito). Agora o painel lembra, por loja e
 * neste aparelho, quais pedidos já conhecia: pedido externo (online/iFood)
 * que aparece pela primeira vez já em "preparando" entra como não visto e
 * a sirene toca até o lojista ver (botão "Vi o pedido"/"Ver pedidos") ou o
 * pedido sair de "preparando" (pronto/saiu/entregue/cancelado = alguém já
 * mexeu nele). Pedido "novo" continua tocando pelo counts.novo até
 * aceitar/recusar, como antes — aceitar não re-dispara, porque o id já era
 * conhecido. Pedido lançado no PDV pelo próprio lojista (balcão/mesa/
 * telefone) não entra como não visto: ele está na frente da tela.
 * O estado fica no localStorage: fechar e reabrir o painel não perde o
 * alerta de quem chegou com o painel fechado. Na primeiríssima abertura
 * (sem estado salvo), só alerta preparando externo dos últimos 30 minutos,
 * para não sirenar por pedido antigo já em andamento.
 */
type OrderAlertState = { knownIds: number[]; unseenIds: number[] };
type OrderAlertOrder = { id: number; status: string; source: string; createdAt: string };
function orderAlertKey(storeId: number): string { return `maia-food:order-alert:${storeId}`; }
function loadOrderAlertState(storeId: number): OrderAlertState | null {
  try {
    const raw = readLocalValue(orderAlertKey(storeId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OrderAlertState>;
    const ids = (v: unknown) => (Array.isArray(v) ? v.filter((n): n is number => typeof n === "number" && Number.isFinite(n)) : []);
    return { knownIds: ids(parsed.knownIds), unseenIds: ids(parsed.unseenIds) };
  } catch { return null; }
}
function saveOrderAlertState(storeId: number, state: OrderAlertState) {
  writeLocalValue(orderAlertKey(storeId), JSON.stringify(state));
}
function isAutoAcceptedArrival(o: OrderAlertOrder): boolean {
  return o.status === "preparando" && (o.source === "online" || o.source === "ifood");
}
function updateOrderAlertState(prev: OrderAlertState | null, orders: OrderAlertOrder[], nowMs: number): OrderAlertState {
  const byId = new Map(orders.map((o) => [o.id, o]));
  let unseen: number[];
  if (prev === null) {
    unseen = orders
      .filter((o) => isAutoAcceptedArrival(o) && nowMs - Date.parse(o.createdAt) <= 30 * 60_000)
      .map((o) => o.id);
  } else {
    const known = new Set(prev.knownIds);
    unseen = [...prev.unseenIds];
    for (const o of orders) {
      if (!known.has(o.id) && isAutoAcceptedArrival(o) && !unseen.includes(o.id)) unseen.push(o.id);
    }
  }
  // Não visto só enquanto o pedido segue em preparação nesta listagem:
  // pronto/saiu/entregue/cancelado (ou arquivado) = já foi mexido, para.
  unseen = unseen.filter((id) => byId.get(id)?.status === "preparando");
  // Conhecidos: os da listagem atual primeiro (mais recentes), depois os
  // antigos, com teto para o localStorage não crescer sem fim.
  const knownIds = [...new Set([...orders.map((o) => o.id), ...(prev?.knownIds ?? [])])].slice(0, 500);
  return { knownIds, unseenIds: unseen };
}

/**
 * Configurações de Impressoras (layout da referência do Eduardo): impressão
 * customizada por campos, modo avançado, impressão automática ao receber
 * pedido novo, modo de impressão, tamanho da fonte e dispositivos
 * Bluetooth para parear. A impressora fica ligada a ESTE aparelho, então
 * modo/fonte/campos/dispositivo pareado moram no localStorage do aparelho
 * (por loja); o liga/desliga da impressão automática e o nome da impressora
 * continuam salvos na loja (servidor), como já eram.
 *
 * Tipos de impressora (antigas e novas): Bluetooth BLE (Web Bluetooth),
 * USB (WebUSB) e janela de impressão do aparelho imprimem direto do
 * navegador quando ele suporta. Bluetooth clássico (SPP) e rede/IP (porta
 * 9100) o navegador NÃO alcança — Web Bluetooth só fala BLE e página web
 * não abre conexão TCP crua, e o servidor do MaiaFood fica na nuvem, fora
 * da rede da loja. Para esses dois, a tela salva o perfil, explica o limite
 * sem fingir conexão e oferece os caminhos reais: janela de impressão com
 * a impressora instalada no aparelho, arquivo ESC/POS (.prn) para o
 * programa/agente local da impressora e, no futuro, o aplicativo nativo.
 */
type PrinterConnection = "ble" | "spp" | "usb" | "rede" | "janela" | "agente";
type PrinterCompat = "nova" | "antiga";
type PrinterMode = "completa" | "resumida" | "cozinha";
type PrinterFont = "pequena" | "normal" | "grande";
type PrinterFields = {
  loja: boolean; cliente: boolean; telefone: boolean; endereco: boolean;
  precos: boolean; total: boolean; pagamento: boolean; observacoes: boolean;
};
type PrinterSettings = {
  connection: PrinterConnection; compat: PrinterCompat; cutter: boolean;
  custom: boolean; advanced: boolean; mode: PrinterMode; font: PrinterFont;
  paper: "58" | "80"; copies: number; fields: PrinterFields;
  btName: string; btId: string;
  usbName: string; usbId: string;
  networkHost: string; networkPort: number;
};
const PRINTER_DEFAULTS: PrinterSettings = {
  connection: "janela", compat: "nova", cutter: true,
  custom: false, advanced: false, mode: "completa", font: "normal",
  paper: "80", copies: 1,
  fields: { loja: true, cliente: true, telefone: true, endereco: true, precos: true, total: true, pagamento: true, observacoes: true },
  btName: "", btId: "", usbName: "", usbId: "",
  networkHost: "", networkPort: 9100,
};
const PRINTER_CONNECTION_LABEL: Record<PrinterConnection, string> = {
  ble: "Bluetooth nova (BLE)",
  spp: "Bluetooth antiga (clássico/SPP)",
  usb: "USB (cabo)",
  rede: "Rede / Wi-Fi (IP)",
  janela: "Janela de impressão do aparelho",
  agente: "Agente no PC (Bluetooth antiga/SPP, COM ou instalada)",
};
const PRINTER_CONNECTION_DESC: Record<PrinterConnection, string> = {
  ble: "Impressoras Bluetooth mais novas. Pareia e imprime direto pelo Chrome (Android/PC).",
  spp: "Impressoras Bluetooth antigas, do tipo que pareia nas configurações do celular/PC. O navegador não fala esse Bluetooth — quem imprime nela é o Agente no PC, logo abaixo.",
  usb: "Impressora ligada por cabo USB neste aparelho/PC. Imprime direto pelo Chrome quando ele suporta WebUSB.",
  rede: "Impressora com IP na rede da loja (porta 9100). O navegador e o servidor na nuvem não alcançam esse IP — veja os caminhos reais abaixo.",
  janela: "A impressora já instalada no aparelho/PC (USB, rede ou Bluetooth do sistema). Você escolhe na janela que abre.",
  agente: "Programa MaiaFood Impressora instalado no PC da loja: imprime sozinho na Bluetooth antiga (porta COM) ou na impressora instalada no Windows, mesmo com o painel fechado.",
};
function printerSettingsKey(storeId: number): string { return `maia-food:printer:${storeId}`; }
function loadPrinterSettings(storeId: number): PrinterSettings {
  try {
    const raw = readLocalValue(printerSettingsKey(storeId));
    if (!raw) return { ...PRINTER_DEFAULTS, fields: { ...PRINTER_DEFAULTS.fields } };
    const parsed = JSON.parse(raw) as Partial<PrinterSettings>;
    return {
      ...PRINTER_DEFAULTS, ...parsed,
      // Perfil salvo antes de existir escolha de tipo: quem já tinha
      // Bluetooth pareado continua no BLE; o resto cai na janela.
      connection: parsed.connection ?? (parsed.btName ? "ble" : "janela"),
      fields: { ...PRINTER_DEFAULTS.fields, ...(parsed.fields ?? {}) },
      copies: Math.min(3, Math.max(1, Number(parsed.copies) || 1)),
      networkPort: Math.min(65535, Math.max(1, Number(parsed.networkPort) || 9100)),
    };
  } catch { return { ...PRINTER_DEFAULTS, fields: { ...PRINTER_DEFAULTS.fields } }; }
}
function savePrinterSettings(storeId: number, s: PrinterSettings) {
  writeLocalValue(printerSettingsKey(storeId), JSON.stringify(s));
  try { window.dispatchEvent(new Event("maia-food:printer-changed")); } catch { /* sem evento: a tela atual já sabe */ }
}
const PRINTER_MODE_LABEL: Record<PrinterMode, string> = {
  completa: "Impressão completa",
  resumida: "Impressão resumida",
  cozinha: "Só cozinha (itens e observações)",
};
const PRINTER_FONT_LABEL: Record<PrinterFont, string> = { pequena: "Pequena", normal: "Normal", grande: "Grande" };
const PRINTER_FONT_PX: Record<PrinterFont, number> = { pequena: 12, normal: 14, grande: 17 };

/** Quais blocos a comanda mostra, juntando modo + impressão customizada. */
function receiptBlocks(s: PrinterSettings): PrinterFields {
  if (s.custom) return s.fields;
  if (s.mode === "cozinha") return { loja: true, cliente: true, telefone: false, endereco: false, precos: false, total: false, pagamento: false, observacoes: true };
  if (s.mode === "resumida") return { loja: true, cliente: true, telefone: true, endereco: true, precos: false, total: true, pagamento: true, observacoes: true };
  return { ...PRINTER_DEFAULTS.fields };
}

const ORDER_STATUS_LABEL: Record<string, string> = {
  aguardando_pagamento: "Aguardando pagamento Pix",
  novo: "Recebido", preparando: "Em preparação", pronto: "Pronto",
  saiu: "Saiu para entrega", entregue: "Entregue", cancelado: "Cancelado", recusado: "Recusado",
};

/** Texto puro da comanda respeitando modo/campos — serve para copiar, Bluetooth e teste. */
function buildReceiptText(store: Store, order: Order, s: PrinterSettings): string {
  const b = receiptBlocks(s);
  const lines: string[] = [];
  if (b.loja) {
    lines.push(store.name.toUpperCase());
    if (store.optionalFeatures.printPhoneTaxId && (store.whatsapp || store.taxId)) {
      lines.push([store.whatsapp ? `Tel: ${fmtPhoneBR(store.whatsapp)}` : "", store.taxId ? `CNPJ/CPF: ${store.taxId}` : ""].filter(Boolean).join(" · "));
    }
  }
  if (order.pickupCode) lines.push(`Senha do pedido: ${order.pickupCode}`);
  lines.push(`PEDIDO #${order.id} — ${ORDER_STATUS_LABEL[order.status] ?? order.status}`);
  lines.push(new Date(order.createdAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }));
  lines.push(`Tipo: ${order.orderType === "delivery" ? "Delivery" : order.orderType === "retirada" ? "Retirada" : order.orderType === "express" ? "Express" : "Mesa"}`);
  if (b.cliente) lines.push(`Cliente: ${order.customerName}`);
  if (b.telefone && order.customerPhone) lines.push(`Telefone: ${fmtPhoneBR(order.customerPhone)}`);
  if (b.endereco && order.address) lines.push(`Endereço: ${order.address}`);
  if (b.endereco && order.deliveryCity) lines.push(`Cidade: ${order.deliveryCity}`);
  if (order.customerCpf) lines.push(`CPF: ${order.customerCpf}`);
  lines.push("--------------------------------");
  for (const l of order.lines) {
    lines.push(b.precos ? `${l.qty}x ${l.itemName} — ${fmt(l.qty * l.unitPriceCents)}` : `${l.qty}x ${l.itemName}`);
    if (l.optionsText) lines.push(`   ${l.optionsText}`);
    if (b.observacoes && l.note) lines.push(`   Obs: ${l.note}`);
  }
  lines.push("--------------------------------");
  if (b.total) {
    if (b.precos) {
      lines.push(`Subtotal: ${fmt(order.subtotalCents)}`);
      lines.push(order.deliveryFeeCents > 0 ? `Entrega: ${fmt(order.deliveryFeeCents)}` : "Entrega: Grátis");
      if (order.discountCents > 0) lines.push(`Desconto: -${fmt(order.discountCents)}`);
      if (order.serviceFeeCents > 0) lines.push(`Taxa de serviço: ${fmt(order.serviceFeeCents)}`);
      if (order.surchargeCents > 0) lines.push(`Adicional noturno: ${fmt(order.surchargeCents)}`);
    }
    lines.push(`TOTAL: ${fmt(order.totalCents)}`);
  }
  if (b.pagamento) {
    lines.push(`Pagamento: ${order.paymentMethod}${order.paid ? " (já pago)" : " (a receber)"}`);
    if (order.changeForCents != null && order.changeForCents > 0) lines.push(`Troco para: ${fmt(order.changeForCents)}`);
  }
  if (order.courier) lines.push(`Motoboy: ${order.courier}`);
  if (order.dispatchedAt) lines.push(`Saiu para entrega: ${new Date(order.dispatchedAt).toLocaleString("pt-BR")}`);
  if (order.deliveredAt) lines.push(`Entregue: ${new Date(order.deliveredAt).toLocaleString("pt-BR")}`);
  if (order.couponCode) lines.push(`Cupom: ${order.couponCode}`);
  if (b.observacoes && order.notes) lines.push(`Observações: ${order.notes}`);
  if (order.refusalReason) lines.push(`Motivo do cancelamento/recusa: ${order.refusalReason}`);
  return lines.join("\n");
}

/* --- Web Bluetooth + ESC/POS (impressoras térmicas BLE comuns) --- */
type BtCharacteristic = {
  properties: { write?: boolean; writeWithoutResponse?: boolean };
  writeValue: (v: BufferSource) => Promise<void>;
  writeValueWithoutResponse?: (v: BufferSource) => Promise<void>;
};
type BtDevice = {
  id: string; name?: string;
  gatt?: { connected: boolean; connect: () => Promise<{ getPrimaryServices: () => Promise<{ getCharacteristics: () => Promise<BtCharacteristic[]> }[]> }>; disconnect: () => void };
  addEventListener?: (type: string, fn: () => void) => void;
};
type BtNavigator = {
  bluetooth?: {
    requestDevice: (opts: unknown) => Promise<BtDevice>;
    getDevices?: () => Promise<BtDevice[]>;
  };
};
function bluetoothApi(): BtNavigator["bluetooth"] | null {
  try { return (navigator as unknown as BtNavigator).bluetooth ?? null; } catch { return null; }
}
let btPrinterDevice: BtDevice | null = null;
let btPrinterChar: BtCharacteristic | null = null;
function btPrinterConnected(): boolean {
  return !!btPrinterChar && !!btPrinterDevice?.gatt?.connected;
}
/** Serviços BLE mais comuns em impressora térmica (para o navegador liberar o acesso). */
const BT_PRINTER_SERVICES = [0x18f0, 0xff00, 0xffe0, 0xfff0, 0xae30, 0xae00, 0x1800, 0x1801, 0x180a, "49535343-fe7d-4ae5-8fa9-9fafd205e455", "e7810a71-73ae-499d-8c15-faa9aef0c3f2", "000018f0-0000-1000-8000-00805f9b34fb"];
async function connectBtPrinter(device: BtDevice): Promise<void> {
  if (!device.gatt) throw new Error("Este dispositivo não aceita conexão Bluetooth pelo navegador.");
  const server = await device.gatt.connect();
  const services = await server.getPrimaryServices();
  for (const svc of services) {
    const chars = await svc.getCharacteristics().catch(() => [] as BtCharacteristic[]);
    const writable = chars.find((c) => c.properties.writeWithoutResponse || c.properties.write);
    if (writable) {
      btPrinterDevice = device;
      btPrinterChar = writable;
      device.addEventListener?.("gattserverdisconnected", () => {
        btPrinterChar = null;
        try { window.dispatchEvent(new Event("maia-food:printer-changed")); } catch { /* tela lê no próximo toque */ }
      });
      try { window.dispatchEvent(new Event("maia-food:printer-changed")); } catch { /* idem */ }
      return;
    }
  }
  throw new Error("Conectou, mas não achei a porta de impressão neste dispositivo. Ele pode não ser uma impressora Bluetooth compatível (BLE).");
}
/** Escanear/parear: abre a lista de dispositivos do navegador e conecta no escolhido. */
async function scanAndPairBtPrinter(): Promise<{ name: string; id: string }> {
  const bt = bluetoothApi();
  if (!bt) throw new Error("Este navegador não suporta Bluetooth (Web Bluetooth). No Android, use o Chrome; no iPhone, a impressão sai pela janela de impressão do aparelho.");
  const device = await bt.requestDevice({ acceptAllDevices: true, optionalServices: BT_PRINTER_SERVICES });
  await connectBtPrinter(device);
  return { name: device.name || "Impressora Bluetooth", id: device.id };
}
/** Reconecta na impressora já pareada neste navegador, sem abrir a lista de novo. */
async function reconnectBtPrinter(btId: string): Promise<boolean> {
  if (btPrinterConnected()) return true;
  const bt = bluetoothApi();
  if (!bt?.getDevices || !btId) return false;
  try {
    const devices = await bt.getDevices();
    const device = devices.find((d) => d.id === btId) ?? devices[0];
    if (!device) return false;
    await connectBtPrinter(device);
    return btPrinterConnected();
  } catch { return false; }
}
function disconnectBtPrinter() {
  try { btPrinterDevice?.gatt?.disconnect(); } catch { /* já desconectada */ }
  btPrinterDevice = null;
  btPrinterChar = null;
  try { window.dispatchEvent(new Event("maia-food:printer-changed")); } catch { /* tela lê no próximo toque */ }
}
/**
 * Comanda em ESC/POS (padrão das térmicas antigas e novas): acentos em
 * CP850 — a tabela que impressora térmica entende —, largura conforme o
 * papel (58/80 mm) e a fonte, e corte no fim só se a impressora tiver
 * guilhotina (modelo antigo sem corte só avança o papel).
 */
const CP850: Record<string, number> = {
  "á": 0xa0, "à": 0x85, "â": 0x83, "ã": 0xc6, "ä": 0x84, "é": 0x82, "è": 0x8a, "ê": 0x88, "ë": 0x89,
  "í": 0xa1, "ì": 0x8d, "î": 0x8c, "ï": 0x8b, "ó": 0xa2, "ò": 0x95, "ô": 0x93, "õ": 0xe4, "ö": 0x94,
  "ú": 0xa3, "ù": 0x97, "û": 0x96, "ü": 0x81, "ç": 0x87, "ñ": 0xa4,
  "Á": 0xb5, "À": 0xb7, "Â": 0xb6, "Ã": 0xc7, "É": 0x90, "Ê": 0xd2, "Í": 0xd6, "Ó": 0xe0, "Ô": 0xe2,
  "Õ": 0xe5, "Ú": 0xe9, "Ü": 0x9a, "Ç": 0x80, "Ñ": 0xa5, "º": 0xa7, "ª": 0xa6, "°": 0xf8,
};
function escPosEncode(text: string): Uint8Array {
  const out: number[] = [];
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    if (code < 0x80) out.push(code);
    else if (CP850[ch] != null) out.push(CP850[ch]);
    else if (ch === "—" || ch === "–") out.push(0x2d);
    else if (ch === "·" || ch === "•") out.push(0x2e);
    else if (ch === "“" || ch === "”") out.push(0x22);
    else if (ch === "‘" || ch === "’") out.push(0x27);
    // Emoji/símbolo que a térmica não tem: sai fora, sem quebrar a comanda.
  }
  return new Uint8Array(out);
}
function escPosBytes(text: string, s: PrinterSettings): Uint8Array {
  // Colunas por linha: fonte pequena (fonte B da impressora) cabe mais,
  // fonte grande (dobrada) cabe metade.
  const base = s.paper === "58" ? 32 : 48;
  const width = s.font === "grande" ? Math.floor(base / 2) : s.font === "pequena" ? (s.paper === "58" ? 42 : 64) : base;
  const wrapped: string[] = [];
  for (const raw of text.split("\n")) {
    let line = raw;
    while (line.length > width) { wrapped.push(line.slice(0, width)); line = `  ${line.slice(width)}`; }
    wrapped.push(line);
  }
  const body = escPosEncode(wrapped.join("\n") + "\n\n\n");
  const sizeByte = s.font === "grande" ? 0x11 : s.font === "normal" ? 0x01 : 0x00;
  // ESC @ inicializa, ESC t 2 = tabela CP850 (acentos), ESC M = fonte A/B,
  // ESC a 0 = esquerda, GS ! = tamanho.
  const head = new Uint8Array([0x1b, 0x40, 0x1b, 0x74, 0x02, 0x1b, 0x4d, s.font === "pequena" ? 0x01 : 0x00, 0x1b, 0x61, 0x00, 0x1d, 0x21, sizeByte]);
  const tail = s.cutter
    ? new Uint8Array([0x1d, 0x21, 0x00, 0x1d, 0x56, 0x42, 0x00])
    : new Uint8Array([0x1d, 0x21, 0x00, 0x0a, 0x0a]);
  const out = new Uint8Array(head.length + body.length + tail.length);
  out.set(head, 0); out.set(body, head.length); out.set(tail, head.length + body.length);
  return out;
}
async function printTextBluetooth(text: string, s: PrinterSettings): Promise<void> {
  if (!btPrinterConnected() && !(await reconnectBtPrinter(s.btId))) {
    throw new Error("Impressora Bluetooth não está conectada neste aparelho. Vá em Impressoras → Escanear dispositivos e pareie de novo.");
  }
  const bytes = escPosBytes(text, s);
  // Impressora antiga tem memória curta: manda em pedaços pequenos e
  // devagar, senão ela perde o meio da comanda. A nova aguenta pedaço maior.
  const chunkSize = s.compat === "antiga" ? 20 : 180;
  const delayMs = s.compat === "antiga" ? 80 : 20;
  for (let copy = 0; copy < s.copies; copy++) {
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const chunk = bytes.slice(i, i + chunkSize);
      if (btPrinterChar!.writeValueWithoutResponse) await btPrinterChar!.writeValueWithoutResponse(chunk);
      else await btPrinterChar!.writeValue(chunk);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

/* --- WebUSB + ESC/POS (impressora térmica no cabo, antiga ou nova) --- */
type UsbEndpoint = { endpointNumber: number; direction: string; type: string };
type UsbAlternate = { interfaceClass: number; endpoints: UsbEndpoint[] };
type UsbInterface = { interfaceNumber: number; alternates: UsbAlternate[]; alternate: UsbAlternate };
type UsbDevice = {
  vendorId: number; productId: number; productName?: string; manufacturerName?: string; serialNumber?: string;
  configuration: { interfaces: UsbInterface[] } | null;
  configurations: { configurationValue: number; interfaces: UsbInterface[] }[];
  open: () => Promise<void>; close: () => Promise<void>;
  selectConfiguration: (n: number) => Promise<void>;
  claimInterface: (n: number) => Promise<void>;
  releaseInterface: (n: number) => Promise<void>;
  selectAlternateInterface: (iface: number, alt: number) => Promise<void>;
  transferOut: (endpoint: number, data: BufferSource) => Promise<{ status: string; bytesWritten: number }>;
};
type UsbNavigator = {
  usb?: {
    requestDevice: (opts: unknown) => Promise<UsbDevice>;
    getDevices: () => Promise<UsbDevice[]>;
  };
};
function usbApi(): UsbNavigator["usb"] | null {
  try { return (navigator as unknown as UsbNavigator).usb ?? null; } catch { return null; }
}
let usbPrinterDevice: UsbDevice | null = null;
let usbPrinterEndpoint = 0;
let usbPrinterInterface = -1;
function usbDeviceId(d: UsbDevice): string {
  return `${d.vendorId}:${d.productId}:${d.serialNumber ?? ""}`;
}
function usbDeviceName(d: UsbDevice): string {
  return d.productName || d.manufacturerName || "Impressora USB";
}
async function connectUsbPrinter(device: UsbDevice): Promise<void> {
  await device.open();
  if (!device.configuration) await device.selectConfiguration(device.configurations[0]?.configurationValue ?? 1);
  const interfaces = device.configuration?.interfaces ?? [];
  // Prefere interface de impressora (classe 7); modelo antigo pode se
  // apresentar como classe do fabricante — aceita qualquer uma com saída.
  const ordered = [...interfaces].sort((a, b) =>
    Number(b.alternates.some((alt) => alt.interfaceClass === 7)) - Number(a.alternates.some((alt) => alt.interfaceClass === 7)));
  for (const iface of ordered) {
    for (let altIdx = 0; altIdx < iface.alternates.length; altIdx++) {
      const endpoint = iface.alternates[altIdx]?.endpoints.find((e) => e.direction === "out" && e.type === "bulk");
      if (!endpoint) continue;
      try {
        await device.claimInterface(iface.interfaceNumber);
        if (altIdx > 0) await device.selectAlternateInterface(iface.interfaceNumber, altIdx);
      } catch {
        throw new Error("O aparelho não liberou a impressora USB para o navegador. No Windows, o driver dela pode estar segurando o acesso — nesse caso imprima pela janela de impressão. No Android, confira o cabo/adaptador OTG.");
      }
      usbPrinterDevice = device;
      usbPrinterEndpoint = endpoint.endpointNumber;
      usbPrinterInterface = iface.interfaceNumber;
      try { window.dispatchEvent(new Event("maia-food:printer-changed")); } catch { /* tela lê no próximo toque */ }
      return;
    }
  }
  try { await device.close(); } catch { /* já fechada */ }
  throw new Error("Este dispositivo USB não tem porta de impressão que o navegador reconheça. Confira se é a impressora mesmo, ou imprima pela janela de impressão do aparelho.");
}
/** Escolher a impressora USB na lista do navegador e conectar. */
async function scanAndPairUsbPrinter(showAll: boolean): Promise<{ name: string; id: string }> {
  const usb = usbApi();
  if (!usb) throw new Error("Este navegador não suporta USB direto (WebUSB). Use o Chrome no PC ou no Android; no iPhone/Safari, a impressão sai pela janela de impressão do aparelho.");
  const device = await usb.requestDevice({ filters: showAll ? [{}] : [{ classCode: 7 }] });
  await connectUsbPrinter(device);
  return { name: usbDeviceName(device), id: usbDeviceId(device) };
}
async function reconnectUsbPrinter(usbId: string): Promise<boolean> {
  if (usbPrinterDevice && usbPrinterEndpoint) return true;
  const usb = usbApi();
  if (!usb || !usbId) return false;
  try {
    const devices = await usb.getDevices();
    const device = devices.find((d) => usbDeviceId(d) === usbId) ?? devices[0];
    if (!device) return false;
    await connectUsbPrinter(device);
    return true;
  } catch { return false; }
}
function disconnectUsbPrinter() {
  const device = usbPrinterDevice;
  const iface = usbPrinterInterface;
  usbPrinterDevice = null;
  usbPrinterEndpoint = 0;
  usbPrinterInterface = -1;
  if (device) {
    void (async () => {
      try { if (iface >= 0) await device.releaseInterface(iface); } catch { /* já solta */ }
      try { await device.close(); } catch { /* já fechada */ }
    })();
  }
  try { window.dispatchEvent(new Event("maia-food:printer-changed")); } catch { /* tela lê no próximo toque */ }
}
async function printTextUsb(text: string, s: PrinterSettings): Promise<void> {
  if (!(await reconnectUsbPrinter(s.usbId)) || !usbPrinterDevice) {
    throw new Error("Impressora USB não está conectada neste aparelho. Vá em Impressoras → Conectar impressora USB e escolha ela na lista do navegador.");
  }
  const bytes = escPosBytes(text, s);
  const chunkSize = s.compat === "antiga" ? 256 : 4096;
  for (let copy = 0; copy < s.copies; copy++) {
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const result = await usbPrinterDevice.transferOut(usbPrinterEndpoint, bytes.slice(i, i + chunkSize));
      if (result.status !== "ok") throw new Error("A impressora USB não aceitou a comanda. Confira papel, tampa e cabo, e tente de novo.");
      if (s.compat === "antiga") await new Promise((r) => setTimeout(r, 30));
    }
  }
}

/**
 * Imprime direto na impressora escolhida (BLE ou USB). SPP, rede/IP e
 * janela não imprimem direto do navegador — quem chama trata o aviso
 * honesto e oferece janela de impressão / arquivo .prn.
 */
async function printReceiptDirect(text: string, s: PrinterSettings): Promise<void> {
  if (s.connection === "ble") return printTextBluetooth(text, s);
  if (s.connection === "usb") return printTextUsb(text, s);
  if (s.connection === "spp") {
    throw new Error("Impressora Bluetooth antiga (clássico/SPP) não imprime direto pelo navegador — ele só fala Bluetooth novo (BLE). Use a janela de impressão com ela instalada no aparelho, baixe o arquivo da comanda (.prn) ou aguarde o aplicativo MaiaFood, que vai falar com ela direto.");
  }
  if (s.connection === "rede") {
    throw new Error(`Impressora de rede (${s.networkHost || "IP não informado"}:${s.networkPort}) não imprime direto pelo navegador nem pelo servidor na nuvem, que não alcançam a rede da loja. Use a janela de impressão com ela instalada no aparelho ou baixe o arquivo da comanda (.prn) para o programa/agente local dela.`);
  }
  throw new Error("Este tipo imprime pela janela de impressão do aparelho — toque em Imprimir / salvar em PDF e escolha a impressora.");
}
/** Baixa a comanda em ESC/POS (.prn): o arquivo que a impressora entende. */
function downloadEscPosFile(text: string, s: PrinterSettings, filename: string) {
  const bytes = escPosBytes(text, s);
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
function printerDirectLabel(s: PrinterSettings): string {
  if (s.connection === "ble") return s.btName ? `Imprimir na Bluetooth (${s.btName})` : "Imprimir na Bluetooth";
  if (s.connection === "usb") return s.usbName ? `Imprimir na USB (${s.usbName})` : "Imprimir na USB";
  return "";
}

function readCookieValue(name: string): string {
  try {
    const prefix = `${name}=`;
    for (const part of document.cookie.split(";")) {
      const p = part.trim();
      if (p.startsWith(prefix)) return decodeURIComponent(p.slice(prefix.length));
    }
  } catch { /* cookies indisponíveis neste aparelho */ }
  return "";
}
function writeCookieValue(name: string, value: string) {
  try {
    if (value) {
      const exp = new Date(Date.now() + SESSION_COOKIE_MS).toUTCString();
      document.cookie = `${name}=${encodeURIComponent(value)}; expires=${exp}; path=/; SameSite=Lax`;
    } else {
      document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/; SameSite=Lax`;
    }
  } catch { /* cookies indisponíveis neste aparelho */ }
}
function idbOpen(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    try {
      if (!("indexedDB" in window)) { resolve(null); return; }
      const req = window.indexedDB.open("maia-food", 1);
      req.onupgradeneeded = () => { try { req.result.createObjectStore("kv"); } catch { /* o banco já existia */ } };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch { resolve(null); }
  });
}
async function idbGetValue(key: string): Promise<string> {
  const db = await idbOpen();
  if (!db) return "";
  return new Promise((resolve) => {
    try {
      const req = db.transaction("kv", "readonly").objectStore("kv").get(key);
      req.onsuccess = () => resolve(typeof req.result === "string" ? req.result : "");
      req.onerror = () => resolve("");
    } catch { resolve(""); }
  });
}
async function idbSetValue(key: string, value: string): Promise<void> {
  const db = await idbOpen();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction("kv", "readwrite");
      const store = tx.objectStore("kv");
      if (value) store.put(value, key); else store.delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch { resolve(); }
  });
}

/** Lê o token da sessão (da loja ou do motoboy) de qualquer um dos guardados do aparelho; achando em qualquer lugar, regrava em TODOS — a redundância se conserta sozinha em vez de ir se perdendo. */
export async function readSessionToken(kind: "store" | "courier"): Promise<string> {
  const key = kind === "store" ? LS_STORE_TOKEN_KEY : LS_COURIER_TOKEN_KEY;
  const token = readLocalValue(key) || readCookieValue(cookieNameFor(key)) || (await idbGetValue(key));
  if (token) {
    writeLocalValue(key, token);
    writeCookieValue(cookieNameFor(key), token);
    void idbSetValue(key, token);
  }
  return token;
}

/** Guarda o token da sessão nos três lugares do aparelho (ou apaga de todos, com token vazio). */
export function saveSessionToken(kind: "store" | "courier", token: string) {
  const key = kind === "store" ? LS_STORE_TOKEN_KEY : LS_COURIER_TOKEN_KEY;
  writeLocalValue(key, token);
  writeCookieValue(cookieNameFor(key), token);
  void idbSetValue(key, token);
}

/** Entrou na loja (login, cadastro ou toque em Entrar): salva a sessão durável neste aparelho. */
export async function persistStoreSession(storeId: number) {
  saveCurrentStoreId(storeId);
  try {
    const r = await api.rememberStoreSession({ deviceKey: getDeviceKey(), storeId });
    saveSessionToken("store", r.token);
  } catch { /* sem rede agora: o id salvo no aparelho continua valendo para entrar desta vez */ }
}

/** Saiu da loja (botão Sair): encerra a sessão salva em todos os lugares, aparelho e servidor. */
export async function clearStoreSession() {
  const token = await readSessionToken("store");
  saveCurrentStoreId(null);
  saveSessionToken("store", "");
  try { await api.forgetStoreSession({ deviceKey: getDeviceKey(), token }); } catch { /* o aparelho já esqueceu a sessão; o servidor limpa quando der */ }
}

/* Sessão do dono da plataforma: token assinado pelo servidor depois da senha
   (MAIA_OWNER_PASSWORD). Fica guardado neste aparelho; cliente no link da
   loja nunca vê o Painel do dono. */
const LS_OWNER_TOKEN_KEY = "maia-food:owner-token";
export function readOwnerToken(): string {
  try { return window.localStorage.getItem(LS_OWNER_TOKEN_KEY) ?? ""; } catch { return ""; }
}
export function saveOwnerToken(token: string) {
  try {
    if (token) window.localStorage.setItem(LS_OWNER_TOKEN_KEY, token);
    else window.localStorage.removeItem(LS_OWNER_TOKEN_KEY);
  } catch { /* armazenamento indisponível: entra de novo na próxima */ }
}

export function App() {
  const [mpNotice, setMpNotice] = useState("");
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const mp = params.get("mercadopago");
      if (!mp) return;
      setMpNotice(mp === "conectado"
        ? "Mercado Pago conectado! O Pix automático já está ligado no cardápio da sua loja — o cliente paga o Pix ao pedir e o pedido só chega depois de pago."
        : "Não deu para conectar o Mercado Pago agora. Abra Configurações > Formas de Pagamento e toque em Conectar Mercado Pago de novo.");
      params.delete("mercadopago");
      const qs = params.toString();
      window.history.replaceState(null, "", window.location.pathname + (qs ? `?${qs}` : "") + window.location.hash);
    } catch { /* sem URL editável neste ambiente */ }
  }, []);
  // Painel do dono sem botão na entrada (pedido do Eduardo): acesso discreto
  // só pelo endereço maiafood.com.br/#/dono, que ele guarda nos favoritos.
  const [view, setView] = useState<View>(() => {
    try {
      const hash = window.location.hash.replace(/^#\/?/, "").split(/[/?#]/)[0]?.trim().toLowerCase();
      if (hash === "dono") return { kind: "dono" };
    } catch { /* endereço não legível neste ambiente */ }
    return { kind: "home" };
  });
  // Link de indicação aberto agora (/?r=<código>): página isolada do
  // indicado — ele só cria a loja DELE. Nada de sessão salva, login de loja
  // existente, Painel do dono ou cardápio/painel de quem indicou nesta visita.
  const [referralLanding, setReferralLanding] = useState(() => Boolean(referralCodeInAddress()));
  const [panelAccess, setPanelAccess] = useState<PanelAccess>(OWNER_ACCESS);
  const [restored, setRestored] = useState(false);
  const stores = useQuery({ queryKey: ["stores"], queryFn: () => api.listStores({}) });

  const goLoja = (storeId: number) => {
    // Abrir a loja coloca o final do link dela no endereço (#/slug), igual ao link que o lojista divulga.
    const st = stores.data?.stores.find((s) => s.id === storeId);
    if (st) { try { window.location.hash = storeLinkPath(st.slug); } catch { /* endereço não editável neste ambiente */ } }
    setView({ kind: "loja", storeId });
    window.scrollTo({ top: 0 });
  };
  const clearLinkHash = () => {
    try {
      // Sai do link da loja por completo: apaga o hash (#/slug) e, se o
      // caminho é o link divulgado de uma loja (/brangus-burguer), volta para
      // a raiz — senão, ao reabrir, o endereço puxaria de volta para o
      // cardápio em vez de restaurar o painel da sessão.
      const segments = window.location.pathname.split("/").filter(Boolean);
      const onStoreLink = segments.length === 1 && Boolean(findStoreByLinkSlug(stores.data?.stores ?? [], decodeURIComponent(segments[0]!)));
      const params = new URLSearchParams(window.location.search);
      params.delete("r");
      const qs = params.toString();
      window.history.replaceState(null, "", (onStoreLink ? "/" : window.location.pathname) + (qs ? `?${qs}` : ""));
    } catch { /* endereço não editável neste ambiente */ }
  };
  const goPainel = (storeId: number) => {
    // Criou a loja pelo convite ou entrou pelo login: o link de indicação
    // cumpriu o papel dele (primeiro acesso). Sai do endereço e do aparelho
    // para o próximo acesso ser pelo link normal, direto no painel dele.
    clearReferralCode();
    setReferralLanding(false);
    clearLinkHash();
    // Acesso principal do dono: limpa qualquer sessão de equipe deste
    // aparelho e salva a sessão durável do dono (todas as lojas dele).
    saveStaffSession(null);
    setPanelAccess(OWNER_ACCESS);
    void persistStoreSession(storeId);
    setView({ kind: "painel", storeId });
    window.scrollTo({ top: 0 });
  };
  const goPainelEquipe = (staff: StaffAccess, token: string) => {
    clearLinkHash();
    // Equipe NÃO usa a sessão do dono: apaga a sessão principal deste
    // aparelho para o gerente não reabrir depois como dono.
    void clearStoreSession();
    saveStaffSession({ staffId: staff.id, token });
    setPanelAccess({ kind: "equipe", staff, token });
    setView({ kind: "painel", storeId: staff.storeId });
    window.scrollTo({ top: 0 });
  };
  const exitToHome = () => {
    setReferralLanding(false);
    clearLinkHash();
    // Sair encerra a sessão de quem estiver usando: equipe ou dono.
    if (panelAccess.kind === "equipe") {
      void api.logoutStaff({ staffId: panelAccess.staff.id, token: panelAccess.token }).catch(() => undefined);
      saveStaffSession(null);
      setPanelAccess(OWNER_ACCESS);
    }
    void clearStoreSession();
    setView({ kind: "home" });
    window.scrollTo({ top: 0 });
  };

  // Ao reabrir o Maia Food: se o endereço traz o link de uma loja — o caminho
  // divulgado (maiafood.com.br/brangus-burguer) ou o hash interno (#/slug) —
  // cai direto no cardápio dela; senão, volta direto para o painel da loja conectada neste aparelho —
  // fechar o aplicativo NÃO desloga; a sessão só acaba no botão Sair.
  useEffect(() => {
    if (restored) return;
    // Endereço discreto do dono (#/dono): fica no Painel do dono, sem a
    // restauração de sessão puxar para o painel da loja salva.
    try {
      const hash = window.location.hash.replace(/^#\/?/, "").split(/[/?#]/)[0]?.trim().toLowerCase();
      if (hash === "dono") { setRestored(true); setView({ kind: "dono" }); return; }
    } catch { /* endereço não legível neste ambiente */ }
    if (!stores.data) return;
    const storeList = stores.data.stores;
    let cancelled = false;
    void (async () => {
      for (const linkSlug of linkSlugsFromAddress()) {
        const linked = findStoreByLinkSlug(storeList, linkSlug);
        if (linked) {
          if (!cancelled) { setRestored(true); setView({ kind: "loja", storeId: linked.id }); }
          return;
        }
      }
      // Link individual de indicação (/?r=<código>): cai na página inicial,
      // onde fica o cadastro da loja nova já com o vínculo de quem indicou —
      // mesmo neste aparelho já tendo uma loja conectada.
      if (referralCodeInAddress()) {
        if (!cancelled) { setRestored(true); setView({ kind: "home" }); }
        return;
      }
      // Código de indicação guardado de uma visita antiga, sem link de
      // convite neste endereço: não pode travar o acesso normal de quem já
      // criou a loja — a sessão salva abaixo leva direto ao painel dele.
      // 0) Sessão da EQUIPE neste aparelho: gerente/funcionário reabre só na
      //    loja dele, com as permissões de agora (o servidor confere). Se o
      //    dono desativou/trocou a senha, a sessão cai e volta para a entrada.
      const staffSession = readStaffSession();
      if (staffSession) {
        try {
          const r = await api.resumeStaffSession(staffSession);
          if (cancelled) return;
          if (r.access && storeList.some((s) => s.id === r.access!.storeId)) {
            setPanelAccess({ kind: "equipe", staff: r.access, token: staffSession.token });
            setRestored(true);
            setView({ kind: "painel", storeId: r.access.storeId });
            return;
          }
          saveStaffSession(null);
        } catch { /* sem rede agora: segue para as outras sessões */ }
      }
      if (cancelled) return;
      // 1) Sessão amarrada à CONTA de quem está usando: o servidor identifica a
      //    pessoa pelo próprio Muse a cada abertura, sem depender de NADA
      //    guardado no aparelho. É ela que resolve o "fecha o app e cai no
      //    login de novo" de verdade: localStorage, cookie e IndexedDB moram
      //    na mesma partição do navegador/WebView e somem JUNTOS quando o
      //    celular limpa o armazenamento — a conta, não. Só o Sair desamarra.
      try {
        const v = await api.getViewerSession({});
        if (cancelled) return;
        if (v.storeId && storeList.some((s) => s.id === v.storeId)) {
          // Regrava também as cópias do aparelho (token/id), para elas voltarem
          // a acompanhar a sessão da conta.
          void persistStoreSession(v.storeId);
          saveCurrentStoreId(v.storeId);
          setRestored(true);
          setView({ kind: "painel", storeId: v.storeId });
          return;
        }
        if (v.courierId) { setRestored(true); setView({ kind: "motoboy" }); return; }
      } catch { /* sem rede agora: tenta as cópias guardadas no aparelho */ }
      if (cancelled) return;
      // 2) Sessão durável do aparelho (token conferido no servidor): reserva da
      //    sessão da conta, para contextos em que o servidor não identifica a
      //    pessoa (ex.: cópia aberta por link compartilhado).
      const token = await readSessionToken("store");
      if (token) {
        try {
          const r = await api.resumeStoreSession({ deviceKey: getDeviceKey(), token });
          if (r.storeId && storeList.some((s) => s.id === r.storeId)) {
            if (!cancelled) { saveCurrentStoreId(r.storeId); setRestored(true); setView({ kind: "painel", storeId: r.storeId }); }
            return;
          }
        } catch { /* sem rede agora: tenta o que está salvo só no aparelho */ }
      }
      if (cancelled) return;
      // 3) Loja salva só neste aparelho (aparelhos de antes desta correção): entra
      //    nela e já deixa a sessão durável gravada para as próximas aberturas.
      const savedId = readSavedStoreId();
      if (savedId && storeList.some((s) => s.id === savedId)) {
        void persistStoreSession(savedId);
        setRestored(true);
        setView({ kind: "painel", storeId: savedId });
        return;
      }
      if (savedId) saveCurrentStoreId(null);
      setRestored(true);
      // 4) Sem loja conectada, mas com motoboy conectado neste aparelho: reabre no painel dele.
      if (readCourierSession()) { setView({ kind: "motoboy" }); return; }
      const courierToken = await readSessionToken("courier");
      if (!cancelled && courierToken) setView({ kind: "motoboy" });
    })();
    return () => { cancelled = true; };
  }, [restored, stores.data]);

  const savedStore = (() => {
    const id = view.kind === "painel" ? view.storeId : readSavedStoreId();
    return id ? (stores.data?.stores.find((s) => s.id === id) ?? null) : null;
  })();

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      {view.kind !== "home" && (
        /* Sem topo na entrada (pedido do Eduardo): nada de Início, Rede
           social ou Painel do dono na tela inicial — só o cartão de login.
           Nas outras telas, topo limpo só com a marca; equipe, motoboy,
           rede social e dono ganham um Voltar discreto para a entrada. */
        <header className="sticky top-0 z-40 border-b border-[var(--border)] bg-[var(--bg)]/95 pt-safe backdrop-blur">
          <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-2.5">
            <span className="font-display text-lg font-black tracking-tight text-[var(--text)]">Maia<span className="text-[var(--accent)]">Food</span></span>
            {(view.kind === "social" || view.kind === "motoboy" || view.kind === "equipe" || view.kind === "dono") && (
              <button type="button" onClick={() => { try { window.history.replaceState(null, "", window.location.pathname + window.location.search); } catch { /* endereço não editável */ } setView({ kind: "home" }); window.scrollTo({ top: 0 }); }} className="text-sm font-semibold text-[var(--dim)] underline underline-offset-2">
                ← Voltar para entrar
              </button>
            )}
          </div>
        </header>
      )}

      <main className={`mx-auto max-w-5xl px-4 pb-10 ${view.kind === "home" ? "pt-safe" : ""}`}>
        {mpNotice && (
          <p role="status" className="mt-4 rounded-2xl border-2 border-emerald-300 bg-emerald-50 px-4 py-3 font-semibold text-emerald-900">
            {mpNotice}
            <button type="button" className="ml-3 underline" onClick={() => setMpNotice("")}>Fechar</button>
          </p>
        )}
        {view.kind === "home" && (
          <HomeView onPainel={goPainel} onStoreCreated={goPainel} savedStore={referralLanding || panelAccess.kind === "equipe" ? null : savedStore} referralLanding={referralLanding} onExit={exitToHome} onMotoboy={() => { setView({ kind: "motoboy" }); window.scrollTo({ top: 0 }); }} onEquipe={() => { setView({ kind: "equipe" }); window.scrollTo({ top: 0 }); }} />
        )}
        {view.kind === "loja" && <LojaView key={view.storeId} storeId={view.storeId} onLojaStore={goLoja} onAtendimento={() => { setView({ kind: "atendimento", storeId: view.storeId }); window.scrollTo({ top: 0 }); }} />}
        {view.kind === "atendimento" && <AiChatView storeId={view.storeId} onBack={() => goLoja(view.storeId)} />}
        {view.kind === "painel" && (
          <PainelView
            access={panelAccess}
            storeId={view.storeId}
            stores={stores.data?.stores ?? []}
            onSelectStore={goPainel}
            onLoja={() => goLoja(view.storeId)}
            onLojaStore={goLoja}
            onExit={exitToHome}
          />
        )}
        {view.kind === "social" && <SocialFeedView onLoja={goLoja} />}
        {view.kind === "motoboy" && <CourierView />}
        {view.kind === "equipe" && <StaffLoginView onEnter={goPainelEquipe} />}
        {view.kind === "dono" && <DonoView stores={stores.data?.stores ?? []} loading={stores.isPending} onLoja={goLoja} onPainel={goPainel} />}
      </main>
    </div>
  );
}

/* ---------------------------------- Home ---------------------------------- */

export const PLAN_TIERS = [
  { key: "gratis" as const, label: "Grátis", rangeLabel: "Até R$ 2.000/mês de faturamento", feeCents: 0 as number | null, features: ["Cardápio online com link próprio", "Sacola e pedido pelo WhatsApp", "Painel de pedidos e pausar itens"] },
  { key: "essencial" as const, label: "Essencial", rangeLabel: "Acima de R$ 2.000 até R$ 5.000/mês de faturamento", feeCents: 6000 as number | null, features: ["Tudo do Grátis", "PDV, mesas e caixa", "Cupons e relatórios da loja"] },
  { key: "profissional" as const, label: "Profissional", rangeLabel: "Acima de R$ 5.000 até R$ 100.000/mês de faturamento", feeCents: 10000 as number | null, features: ["Tudo do Essencial", "Fidelidade/cashback e disparos WhatsApp", "Contas, DRE e gestão completa"] },
  { key: "sob_consulta" as const, label: "Sob consulta", rangeLabel: "Acima de R$ 100.000/mês de faturamento", feeCents: null as number | null, features: ["Tudo do Profissional", "Valor a combinar com o Maia Food", "Condições definidas pelo dono da plataforma"] },
];

export function planForSalesClient(monthSalesCents: number) {
  if (monthSalesCents <= 200000) return PLAN_TIERS[0]!;
  if (monthSalesCents <= 500000) return PLAN_TIERS[1]!;
  if (monthSalesCents <= 10000000) return PLAN_TIERS[2]!;
  return PLAN_TIERS[3]!;
}

export function planLabel(key: string): string {
  if (key === "basico") return "Grátis";
  if (key === "completo") return "Profissional";
  return PLAN_TIERS.find((t) => t.key === key)?.label ?? "Grátis";
}

/** Campo de senha com olhinho para ver/esconder (entrada resumida). */
export function PasswordField({ id, value, onChange, placeholder, autoComplete, fieldProps, onEnterKey }: {
  id: string; value: string; onChange: (v: string) => void; placeholder?: string; autoComplete?: string; onEnterKey?: () => void;
  fieldProps?: Record<string, string | boolean | number>;
}) {
  const [show, setShow] = useState(false);
  return (
    <div className="relative">
      <input id={id} {...fieldProps} type={show ? "text" : "password"} className={`${inputCls} pr-12`} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} autoComplete={autoComplete} onKeyDown={(e) => { if (e.key === "Enter" && onEnterKey) { e.preventDefault(); onEnterKey(); } }} />
      <button type="button" onClick={() => setShow((v) => !v)} aria-label={show ? "Esconder a senha" : "Ver a senha"} aria-pressed={show} className="absolute right-1 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full text-[var(--dim)]">
        {show ? <EyeOff size={20} /> : <Eye size={20} />}
      </button>
    </div>
  );
}

/** Logo/nome do MaiaFood na entrada (marca própria, sem copiar referência). */
export function MaiaFoodLogo({ large }: { large?: boolean }) {
  return (
    <div className="flex flex-col items-center text-center">
      <span className={`flex items-center justify-center rounded-full bg-[var(--accent)] text-white ${large ? "h-24 w-24" : "h-16 w-16"}`} aria-hidden="true">
        <UtensilsCrossed size={large ? 48 : 32} strokeWidth={2.4} />
      </span>
      <span className={`mt-3 font-display font-black tracking-tight ${large ? "text-4xl" : "text-3xl"}`}>Maia<span className="text-[var(--accent)]">Food</span></span>
    </div>
  );
}

/** Entrada resumida e completa: e-mail do usuário + senha (com olhinho),
   Entrar, Esqueci a senha, Suporte no WhatsApp, Sou entregador (motoboy
   entra com o mesmo e-mail/senha dele) e, embaixo e menor, Criar conta gratuita. */
export function EnterStoreForm({ onEnter, onMotoboy, onEquipe, onCreateStore }: {
  onEnter: (id: number) => void;
  onMotoboy?: () => void;
  onEquipe?: () => void;
  onCreateStore?: () => void;
}) {
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [found, setFound] = useState<{ id: number; name: string; slug: string; totalOrders: number; cityLabel: string }[]>([]);
  const [searching, setSearching] = useState(false);
  const [showRecovery, setShowRecovery] = useState(false);
  const [recoveryMsg, setRecoveryMsg] = useState("");
  const [recoveryStore, setRecoveryStore] = useState<{ id: number; name: string } | null>(null);
  const [newPassword, setNewPassword] = useState("");
  const [recoveryBusy, setRecoveryBusy] = useState(false);
  const [entregador, setEntregador] = useState(false);
  const [supportMsg, setSupportMsg] = useState("");
  const platform = useQuery({ queryKey: ["platform"], queryFn: () => api.getPlatformSettings({}) });
  const supportWa = (platform.data?.settings.support_whatsapp ?? "").replace(/\D/g, "");
  const search = async () => {
    setError(""); setFound([]);
    const idf = identifier.trim();
    if (entregador && onMotoboy) {
      if (idf.length < 3) { setError("Digite o seu e-mail de entregador."); return; }
      if (!password.trim()) { setError("Digite a sua senha de entregador."); return; }
      setSearching(true);
      try {
        const r = await api.courierLogin({ email: idf, password: password.trim() });
        try { window.localStorage.setItem(LS_COURIER_KEY, JSON.stringify({ courierId: r.courierId, password: password.trim() })); } catch { /* armazenamento indisponível */ }
        try {
          const rem = await api.rememberCourierSession({ deviceKey: getDeviceKey(), courierId: r.courierId, password: password.trim() });
          saveSessionToken("courier", rem.token);
        } catch { /* a sessão deste aparelho continua valendo */ }
        onMotoboy();
      } catch (e) {
        setError(e instanceof Error ? e.message : "Não foi possível entrar. Confira seu e-mail e senha com a loja.");
      } finally { setSearching(false); }
      return;
    }
    if (idf.length < 3) { setError("Digite o e-mail, o WhatsApp ou o CPF/CNPJ que você usou no cadastro da loja."); return; }
    setSearching(true);
    try {
      const r = await api.loginStore({ identifier: idf, password });
      if (r.stores.length === 1) { onEnter(r.stores[0]!.id); return; }
      setFound(r.stores.map((s) => ({ id: s.id, name: s.name, slug: s.slug, totalOrders: s.totalOrders, cityLabel: s.cityLabel })));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível entrar agora. Tente de novo.");
    } finally { setSearching(false); }
  };
  const startRecovery = async () => {
    setRecoveryMsg(""); setRecoveryStore(null);
    const idf = identifier.trim();
    if (idf.length < 3) { setRecoveryMsg("Digite acima o e-mail, WhatsApp ou CPF/CNPJ da loja e toque de novo em Esqueci minha senha."); return; }
    setRecoveryBusy(true);
    try {
      const r = await api.requestPasswordReset({ identifier: idf });
      if (!r.found || !r.storeId) { setRecoveryMsg("Nenhuma loja encontrada com esse dado. Confira e tente de novo."); return; }
      setRecoveryStore({ id: r.storeId, name: r.storeName });
      const savedId = readSavedStoreId();
      if (savedId === r.storeId) {
        setRecoveryMsg(`Loja encontrada: ${r.storeName}. O envio de e-mail de recuperação ainda não está conectado ao Maia Food — mas esta loja está salva neste aparelho, então você pode criar uma senha nova agora, aqui embaixo.`);
      } else {
        setRecoveryMsg(`Loja encontrada: ${r.storeName}. O envio de e-mail de recuperação ainda não está conectado ao Maia Food, então nenhum e-mail foi enviado. Para não ficar travado: entre neste aparelho onde a loja está salva e troque a senha no Perfil, ou fale com o suporte do Maia Food.`);
      }
    } catch {
      setRecoveryMsg("Não foi possível buscar sua loja agora. Tente de novo.");
    } finally { setRecoveryBusy(false); }
  };
  const resetHere = async () => {
    if (!recoveryStore) return;
    if (newPassword.length < 4) { setRecoveryMsg("A senha nova precisa de pelo menos 4 caracteres."); return; }
    setRecoveryBusy(true);
    try {
      await api.setStorePassword({ storeId: recoveryStore.id, password: newPassword, adminToken: readOwnerToken() });
      onEnter(recoveryStore.id);
    } catch (e) {
      setRecoveryMsg(e instanceof Error ? e.message : "Não foi possível salvar a senha nova.");
    } finally { setRecoveryBusy(false); }
  };
  return (
    <div className="grid gap-3">
      {onMotoboy && (
        <label className="flex cursor-pointer items-center justify-end gap-2 text-sm font-semibold">
          Sou Entregador
          <input type="checkbox" checked={entregador} onChange={(e) => { setEntregador(e.target.checked); setError(""); setFound([]); }} className="h-5 w-5 accent-[var(--accent)]" />
        </label>
      )}
      <div>
        <label htmlFor="enter-id" className={labelCls}>E-mail de Usuário <span className="text-red-600">*</span></label>
        <input id="enter-id" {...FIELDS.loginStore.identifier} className={inputCls} value={identifier} onChange={(e) => setIdentifier(e.target.value)} placeholder={entregador ? "Seu e-mail de entregador" : "E-mail, WhatsApp ou CPF/CNPJ da loja"} autoComplete="email" onKeyDown={(e) => { if (e.key === "Enter") void search(); }} />
      </div>
      <div>
        <label htmlFor="enter-pass" className={labelCls}>Senha do Usuário <span className="text-red-600">*</span></label>
        <PasswordField id="enter-pass" fieldProps={FIELDS.loginStore.password} value={password} onChange={setPassword} onEnterKey={() => void search()} placeholder={entregador ? "A senha do seu cadastro de entregador" : "A senha que você criou no cadastro"} autoComplete="current-password" />
        {!entregador && <p className="mt-1 text-xs text-[var(--dim)]">Loja antiga, criada antes da senha? Deixe em branco para entrar e crie sua senha depois, no Perfil.</p>}
        {entregador && <p className="mt-1 text-xs text-[var(--dim)]">A conta que a sua loja criou para você em Configurações &gt; Motoboys. Você cai direto nas suas entregas.</p>}
      </div>
      {error && <p role="alert" className="text-sm font-semibold text-red-600 dark:text-red-400">{error}</p>}
      <button type="button" disabled={searching} onClick={() => void search()} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 py-3.5 font-display text-base font-black text-[var(--on-accent)] disabled:opacity-50">
        {searching ? "Entrando…" : "Entrar"}
      </button>
      {found.length > 1 && (
        <div className="grid gap-2">
          <p className="text-sm font-semibold">Você tem mais de uma loja com esse dado. Toque na loja que quer abrir — dá para trocar entre todas depois, em Minhas lojas no painel:</p>
          {found.map((st) => (
            <button key={st.id} type="button" onClick={() => onEnter(st.id)} className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-left font-display font-bold">
              <span>{st.name}{st.cityLabel ? ` — ${st.cityLabel}` : ""}<span className="block text-sm font-semibold text-[var(--dim)]">maiafood.com.br/{st.slug} · {st.totalOrders} pedido{st.totalOrders === 1 ? "" : "s"}</span></span> <ChevronRight size={18} className="shrink-0 text-[var(--dim)]" />
            </button>
          ))}
        </div>
      )}
      <div className="flex items-center justify-between gap-3">
        <button type="button" className="text-sm font-semibold text-[var(--text)] underline underline-offset-2" onClick={() => setShowRecovery(!showRecovery)} aria-expanded={showRecovery}>Esqueci a Senha</button>
        {supportWa ? (
          <a href={`https://wa.me/${waIntlPhone(supportWa)}?text=${encodeURIComponent("Olá! Preciso de suporte no MaiaFood.")}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-sm font-bold text-emerald-600">
            <MessageCircle size={18} /> Suporte
          </a>
        ) : (
          <button type="button" className="inline-flex items-center gap-1.5 text-sm font-bold text-emerald-600" onClick={() => setSupportMsg("O WhatsApp de suporte ainda não foi configurado pelo dono do MaiaFood.")}>
            <MessageCircle size={18} /> Suporte
          </button>
        )}
      </div>
      {supportMsg && <p role="status" className="text-sm font-semibold text-[var(--dim)]">{supportMsg}</p>}
      {showRecovery && (
        <div className="grid gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface-alt)] p-4">
          <p className="text-sm font-semibold">Recuperar senha</p>
          <p className="text-sm text-[var(--dim)]">Confira o e-mail, WhatsApp ou CPF/CNPJ no campo acima e toque no botão abaixo. Sem fingimento: se o envio de e-mail não estiver conectado, a gente te fala na hora.</p>
          <button type="button" disabled={recoveryBusy} onClick={() => void startRecovery()} className={btnGhost}>{recoveryBusy ? "Buscando…" : "Buscar minha loja para recuperar"}</button>
          {recoveryMsg && <p role="status" className="text-sm font-semibold">{recoveryMsg}</p>}
          {recoveryStore && readSavedStoreId() === recoveryStore.id && (
            <div className="grid gap-2">
              <label htmlFor="rec-new-pass" className={labelCls}>Senha nova</label>
              <PasswordField id="rec-new-pass" fieldProps={FIELDS.setStorePassword.password} value={newPassword} onChange={setNewPassword} placeholder="Pelo menos 4 caracteres" autoComplete="new-password" />
              <button type="button" disabled={recoveryBusy} onClick={() => void resetHere()} className={btnPrimary}>Salvar senha nova e entrar</button>
            </div>
          )}
        </div>
      )}
      {onCreateStore && (
        <button type="button" onClick={onCreateStore} className="mx-auto mt-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-sm font-bold text-white">
          Criar conta gratuita
        </button>
      )}
      {onEquipe && (
        <button type="button" onClick={onEquipe} className="mx-auto inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--dim)] underline underline-offset-2">
          <Users size={16} /> Sou da equipe — entrar
        </button>
      )}
    </div>
  );
}

/** Cadastro de loja bem simples: só nome, e-mail, CPF ou CNPJ e WhatsApp da loja. Ao criar, cai direto no painel da loja. */
export function CreateStoreForm({ onCreated, compact, byOwner, initial }: {
  onCreated: (id: number) => void; compact?: boolean; byOwner?: boolean;
  // Outra loja do mesmo dono (Minhas lojas): já vem com os dados dele.
  initial?: { name?: string; email?: string; taxId?: string; whatsapp?: string; segment?: StoreSegment };
}) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(initial?.name ?? "");
  const [email, setEmail] = useState(initial?.email ?? "");
  const [taxId, setTaxId] = useState(initial?.taxId ?? "");
  const [whatsapp, setWhatsapp] = useState(initial?.whatsapp ?? "");
  const [city, setCity] = useState("");
  const [state, setState] = useState("");
  const [segment, setSegment] = useState<StoreSegment>(initial?.segment ?? "Outro");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [error, setError] = useState("");
  const [duplicate, setDuplicate] = useState<{ id: number; name: string } | null>(null);
  const [checking, setChecking] = useState(false);
  const referralCode = byOwner ? "" : referralCodeFromAddress();
  const referrer = useQuery({
    queryKey: ["referrer", referralCode],
    queryFn: () => api.resolveReferralCode({ code: referralCode }),
    enabled: Boolean(referralCode),
  });
  const create = useMutation({
    mutationFn: async () => api.createStore({ name: name.trim(), email: email.trim(), taxId: taxId.trim(), whatsapp: whatsapp.trim(), segment, city: city.trim(), state, referralCode, password, createdByOwner: Boolean(byOwner), adminToken: byOwner ? readOwnerToken() : "" }),
    onSuccess: (result) => {
      clearReferralCode();
      stripReferralFromAddress();
      queryClient.invalidateQueries({ queryKey: ["stores"] });
      queryClient.invalidateQueries({ queryKey: ["owner-overview"] });
      onCreated(result.id);
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível criar a loja. Tente de novo."),
  });
  const checkDuplicateThenCreate = async () => {
    setChecking(true); setDuplicate(null);
    try {
      // Multicidade: mesmo dono pode ter várias lojas. Só barra o cadastro
      // repetido da MESMA loja (mesmo nome e mesma cidade); outra loja dele
      // (outra cidade/nome) cria normal, com a mesma senha — o servidor confere.
      const seen = new Map<number, { id: number; name: string; city: string; state: string }>();
      for (const idf of [email.trim(), whatsapp.trim(), taxId.trim()]) {
        if (idf.trim().length < 3) continue;
        const r = await api.findStoresForLogin({ identifier: idf.trim() });
        for (const st of r.stores) seen.set(st.id, st);
      }
      const sameStore = [...seen.values()].find((st) => foldText(st.name) === foldText(name.trim()) && cityKeyOf(st.city, st.state) === cityKeyOf(city, state));
      if (sameStore) {
        setDuplicate({ id: sameStore.id, name: sameStore.name });
        setError(`Esta loja já existe: ${sameStore.name}${sameStore.city ? ` (${sameStore.city}${sameStore.state ? `/${sameStore.state}` : ""})` : ""}. Você não precisa criar de novo — entre nela com o seu e-mail e a sua senha em "Já tenho loja — entrar", aqui nesta página mesmo ou em maiafood.com.br. Se é outra loja sua, em outra cidade, informe a cidade dela aqui em cima.`);
        return;
      }
      create.mutate();
    } catch {
      create.mutate();
    } finally { setChecking(false); }
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setError("");
        if (!name.trim()) { setError("Digite o nome da sua loja."); return; }
        if (!city.trim() || !state) { setError("Informe a cidade e a UF onde a loja fica — ela já vira a cidade de entrega padrão automática, sem recadastro depois."); return; }
        if (!email.trim() || !email.includes("@")) { setError("Digite um e-mail válido — é com ele que você acessa a loja."); return; }
        const taxDigits = taxId.replace(/\D/g, "");
        if (taxDigits.length !== 11 && taxDigits.length !== 14) { setError("Digite o CPF (11 números) ou o CNPJ (14 números) da loja."); return; }
        if (whatsapp.replace(/\D/g, "").length < 10) { setError("Digite o WhatsApp da loja com DDD — é o telefone que recebe os pedidos."); return; }
        if (password.length < 4) { setError("Crie uma senha com pelo menos 4 caracteres — é com ela que você entra na sua loja depois."); return; }
        if (password !== password2) { setError("As senhas não são iguais. Digite a mesma senha nos dois campos."); return; }
        void checkDuplicateThenCreate();
      }}
      className="grid gap-3"
    >
      {referralCode && referrer.data?.found && (
        <p role="status" className="rounded-xl bg-yellow-50 px-3 py-2 text-sm font-semibold text-yellow-900">Você foi indicado por <strong>{referrer.data.name}</strong>. Ao criar sua loja, ela fica vinculada a quem te indicou no Indique e ganhe.</p>
      )}
      <div>
        <label htmlFor="cs-name" className={labelCls}>Nome da loja *</label>
        <input id="cs-name" {...FIELDS.createStore.name} className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Pizzaria do Bairro" autoComplete="organization" />
      </div>
      <CityFields idPrefix="cs" city={city} state={state} onCity={setCity} onState={setState} required />
      <p className="-mt-1 text-xs text-[var(--dim)]">Cidade onde a loja fica: ela já vira sua cidade de entrega padrão automática — não precisa cadastrar de novo depois. O cliente da sua cidade acha sua loja sem misturar com outra cidade. Tem loja em mais de uma cidade? Crie uma para cada cidade, com o mesmo e-mail e a mesma senha — você gerencia todas juntas em Minhas lojas.</p>
      <div>
        <label htmlFor="cs-email" className={labelCls}>E-mail *</label>
        <input id="cs-email" {...FIELDS.createStore.email} type="email" className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="voce@sualoja.com.br" autoComplete="email" />
      </div>
      <div className={compact ? "grid gap-3" : "grid gap-3 sm:grid-cols-2"}>
        <div>
          <label htmlFor="cs-pass" className={labelCls}>Senha para entrar na loja *</label>
          <input id="cs-pass" {...FIELDS.createStore.password} type="password" className={inputCls} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Pelo menos 4 caracteres" autoComplete="new-password" />
        </div>
        <div>
          <label htmlFor="cs-pass2" className={labelCls}>Repita a senha *</label>
          <input id="cs-pass2" type="password" className={inputCls} value={password2} onChange={(e) => setPassword2(e.target.value)} placeholder="A mesma senha de novo" autoComplete="new-password" />
        </div>
      </div>
      <div className={compact ? "grid gap-3" : "grid gap-3 sm:grid-cols-2"}>
        <div>
          <label htmlFor="cs-tax" className={labelCls}>CPF ou CNPJ *</label>
          <input id="cs-tax" {...FIELDS.createStore.taxId} className={inputCls} value={taxId} onChange={(e) => setTaxId(e.target.value)} placeholder="Só números" inputMode="numeric" />
        </div>
        <div>
          <label htmlFor="cs-wa" className={labelCls}>WhatsApp / telefone da loja *</label>
          <input id="cs-wa" {...FIELDS.createStore.whatsapp} className={inputCls} value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} placeholder="(00) 00000-0000" inputMode="tel" autoComplete="tel" />
        </div>
      </div>
      {error && <p role="alert" className="text-sm font-semibold text-red-600 dark:text-red-400">{error}</p>}
      <SegmentPicker value={segment} onChange={setSegment} label="O que a sua loja vende? (segmento)" />
      {duplicate && (
        <p role="status" className="rounded-xl bg-yellow-50 px-3 py-2 text-sm font-semibold text-yellow-900">
          A loja {duplicate.name} já existe e o painel dela só abre com a senha do dono dela. Se ela é sua, entre em "Já tenho loja — entrar" (aqui nesta página ou em maiafood.com.br), com o seu e-mail/WhatsApp e a sua senha.
        </p>
      )}
      <button type="submit" disabled={create.isPending || checking} className={`${btnPrimary} w-full py-3.5 text-base`}>
        {create.isPending || checking ? "Criando sua loja…" : "Criar minha loja — é grátis"}
      </button>
      <p className="text-center text-xs text-[var(--dim)]">Sem foto da loja, sem complicação. A loja nova já nasce aprovada automaticamente: você monta o cardápio e ela já aparece no marketplace da cidade dela e recebe pedidos, sem esperar aprovação. O plano começa Grátis. Depois de criar, você fica conectado neste aparelho e entra direto no painel pelo link normal, maiafood.com.br — o link de indicação é só para este primeiro acesso. Em outro aparelho, entre em "Já tenho loja — entrar" com o seu e-mail e a sua senha.</p>
    </form>
  );
}

/* Home enxuta (pedido do Eduardo): só a entrada/login (com Sou
   Entregador, Esqueci a Senha, Suporte e Sou da equipe). O cadastro
   "Criar minha loja" NÃO aparece embaixo direto: só abre depois de
   clicar em "Criar conta gratuita" (no convite, em "Criar minha loja").
   Sem explicação/marketing embaixo: as lojas da cidade o cliente vê
   no cardápio ("Todas as lojas de [cidade]") e cada loja divulga o
   link dela. */
function HomeView({
  onPainel,
  onStoreCreated,
  savedStore,
  referralLanding,
  onExit,
  onMotoboy,
  onEquipe,
}: {
  onPainel: (id: number) => void;
  onStoreCreated: (id: number) => void;
  savedStore?: Store | null;
  // Visita pelo link de indicação: indicado só cria a loja dele — sem login
  // de loja existente, sem equipe/motoboy, sem marketplace/demo de outra loja.
  referralLanding?: boolean;
  onExit?: () => void;
  onMotoboy?: () => void;
  onEquipe?: () => void;
}) {
  const [showCreate, setShowCreate] = useState(false);
  const openCreate = () => {
    setShowCreate(true);
    // Espera a seção do cadastro entrar na tela para rolar até ela.
    window.setTimeout(() => document.getElementById("criar-loja")?.scrollIntoView({ behavior: "smooth" }), 50);
  };
  return (
    <div>
      {savedStore && (
        <section className="mt-4 rounded-3xl border-2 border-[var(--accent)] bg-[var(--surface)] p-5">
          <p className="text-sm font-semibold text-[var(--dim)]">Sua loja está conectada neste aparelho: pode fechar o aplicativo e voltar quando quiser, que você cai direto no painel — sem digitar e-mail e senha de novo. A sessão só acaba se você tocar em Sair.</p>
          <button type="button" onClick={() => onPainel(savedStore.id)} className="mt-3 flex w-full items-center justify-between rounded-2xl bg-[var(--accent)] px-5 py-4 text-left font-display text-xl font-black text-[var(--on-accent)]">
            Entrar na minha loja: {savedStore.name} <ArrowRight size={22} />
          </button>
          {onExit && <button type="button" onClick={onExit} className="mt-2 text-sm font-semibold text-[var(--dim)] underline underline-offset-2">Sair desta loja neste aparelho</button>}
        </section>
      )}
      {referralLanding && (
        <section className="mt-4 rounded-3xl border-2 border-[var(--accent)] bg-[var(--surface)] p-5">
          <h2 className="font-display text-2xl font-black">Você foi convidado para o MaiaFood 🎉</h2>
          <p className="mt-1 text-[var(--dim)]">Toque no botão abaixo e crie a <strong>sua</strong> loja, com os <strong>seus</strong> dados e a <strong>sua</strong> senha. Ela nasce aprovada, com link próprio, e você cai direto no painel dela — sem acesso à loja de quem te indicou.</p>
          <button type="button" onClick={openCreate} className="mt-3 inline-flex items-center gap-2 rounded-xl bg-[var(--accent)] px-5 py-3 font-display text-base font-black text-[var(--on-accent)]">
            Criar minha loja <ArrowRight size={18} />
          </button>
          <p className="mt-3 text-sm text-[var(--dim)]">Este link de convite é só para o <strong>primeiro acesso</strong>. Depois que criar a sua loja, você fica conectado neste aparelho e entra direto no painel pelo link normal, <strong>maiafood.com.br</strong>. Não precisa usar este link de novo.</p>
          <div className="mt-5 border-t border-[var(--border)] pt-5">
            <h3 className="font-display text-xl font-black">Já tenho loja — entrar</h3>
            <p className="mt-1 text-sm text-[var(--dim)]">Já criou a sua loja (por este link ou antes)? Entre aqui com o <strong>seu e-mail</strong> (ou WhatsApp/CPF-CNPJ) e a <strong>sua senha</strong>, a que você criou no cadastro. Você cai só no painel da <strong>sua</strong> loja — este login não mostra nem abre a loja de quem te indicou.</p>
            <div className="mt-4 max-w-xl">
              <EnterStoreForm onEnter={onPainel} />
            </div>
          </div>
        </section>
      )}
      {!referralLanding && (
      <section className="mx-auto mt-4 max-w-md rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 sm:p-8" aria-label="Entrar no MaiaFood">
        <MaiaFoodLogo large />
        <p className="mt-3 text-center font-display text-lg font-bold leading-snug">Sistema completo pra sua loja<br />vender todo dia!</p>
        <div className="mt-5">
          <EnterStoreForm
            onEnter={onPainel}
            onMotoboy={onMotoboy}
            onEquipe={onEquipe}
            onCreateStore={openCreate}
          />
        </div>
        <p className="mt-4 text-center text-xs text-[var(--dim)]">Depois de entrar uma vez, você fica conectado neste aparelho e cai direto no painel — só pede login de novo se tocar em Sair.</p>
      </section>
      )}
      {showCreate && (
      <section id="criar-loja" className="mt-8 scroll-mt-24 rounded-3xl border-2 border-[var(--accent)] bg-[var(--surface)] p-6 sm:p-8">
        <button type="button" onClick={() => { setShowCreate(false); window.scrollTo({ top: 0, behavior: "smooth" }); }} className="mb-3 text-sm font-semibold text-[var(--dim)] underline underline-offset-2">← Voltar para entrar</button>
        <h2 className="font-display text-2xl font-black sm:text-3xl">Criar minha loja</h2>
        <p className="mt-1 max-w-xl text-[var(--dim)]">
          Preencha os campos abaixo — nome, cidade/UF, e-mail, CPF ou CNPJ, WhatsApp e uma senha — e pronto: sua loja nasce no plano Grátis e você cai direto no painel dela para montar o cardápio.
        </p>
        <div className="mt-5 max-w-xl">
          <CreateStoreForm onCreated={onStoreCreated} />
        </div>
      </section>
      )}
    </div>
  );
}

/* -------------------------------- Store menu ------------------------------- */

type CartLine = { key: string; item: MenuItem; qty: number; note: string; unitPriceCents: number; optionsText: string; selections: ItemSelections };
const EMPTY_SEL: ItemSelections = { sizeName: "", flavorNames: [], extraNames: [], compSelections: [] };

/* Último pedido do cliente nesta loja, guardado no aparelho: ao reabrir o
   link, o acompanhamento volta sozinho já mostrando o status atual
   (saiu para entrega / entregue), sem precisar digitar número e telefone.
   Pedido finalizado (entregue/cancelado) fica ~6 horas e depois some da
   tela do cliente: o servidor marca trackingExpired e o aparelho apaga o
   pedido salvo, para o cardápio abrir limpo na próxima vez. */
function lastOrderKey(storeId: number) { return `maia-food:last-order:${storeId}`; }
function readLastOrder(storeId: number): { orderId: number; phone: string } | null {
  try {
    const raw = window.localStorage.getItem(lastOrderKey(storeId));
    if (!raw) return null;
    const j = JSON.parse(raw) as { orderId?: number; phone?: string };
    return j.orderId && j.orderId > 0 ? { orderId: j.orderId, phone: j.phone ?? "" } : null;
  } catch { return null; }
}
function saveLastOrder(storeId: number, orderId: number, phone: string) {
  try { window.localStorage.setItem(lastOrderKey(storeId), JSON.stringify({ orderId, phone })); } catch { /* sem armazenamento: acompanhamento manual continua */ }
}
function clearLastOrder(storeId: number) {
  try { window.localStorage.removeItem(lastOrderKey(storeId)); } catch { /* sem armazenamento: nada a limpar */ }
}

function LojaView({ storeId, onAtendimento, onLojaStore }: { storeId: number; onAtendimento: () => void; onLojaStore: (id: number) => void }) {
  const menu = useQuery({ queryKey: ["menu", storeId], queryFn: () => api.getMenu({ storeId }) });
  // Número de Visitantes: registra a abertura do cardápio pelo cliente
  // (aparelho identificado por chave local, sem dado pessoal; o servidor
  // ignora repetição do mesmo aparelho em menos de 30 minutos).
  useEffect(() => {
    try {
      let deviceKey = window.localStorage.getItem("maia-food:device-key") ?? "";
      if (!deviceKey) {
        deviceKey = Math.random().toString(36).slice(2) + Date.now().toString(36);
        window.localStorage.setItem("maia-food:device-key", deviceKey);
      }
      void api.trackMenuVisit({ storeId, deviceKey, source: "cardapio" }).catch(() => undefined);
    } catch { /* sem armazenamento: visita não registrada, cardápio segue normal */ }
  }, [storeId]);
  const queryClient = useQueryClient();
  const [cart, setCart] = useState<Record<string, CartLine>>({});
  const [cartOpen, setCartOpen] = useState(false);
  const [placed, setPlaced] = useState<{ orderId: number; waText: string; phone: string; pickupCode?: string; pix?: { pixCode: string; pixQrCode: string; expiresAt: string } | null; totalCents?: number } | null>(null);
  const [waCopied, setWaCopied] = useState(false);
  const [waShowMsg, setWaShowMsg] = useState(false);
  const [placedNotice, setPlacedNotice] = useState("");
  const [optItem, setOptItem] = useState<MenuItem | null>(null);

  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [customerCpf, setCustomerCpf] = useState("");
  const [cep, setCep] = useState("");
  const [pickup, setPickup] = useState(false);
  const [street, setStreet] = useState("");
  const [addrNumber, setAddrNumber] = useState("");
  const [neighborhood, setNeighborhood] = useState("");
  const [addrComplement, setAddrComplement] = useState("");
  const [notes, setNotes] = useState("");
  const [scheduledAt, setScheduledAt] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("Pix");
  const [changeFor, setChangeFor] = useState("");
  const [formError, setFormError] = useState("");
  const [couponInput, setCouponInput] = useState("");
  const [couponApplied, setCouponApplied] = useState<{ code: string; discountCents: number; freeDelivery: boolean; message: string } | null>(null);
  const [couponMsg, setCouponMsg] = useState("");
  const [trackId, setTrackId] = useState("");
  const [trackPhone, setTrackPhone] = useState("");
  // manual=true quando o cliente digitou nº/telefone agora: se já passou
  // das ~6h, ele vê o aviso; o acompanhamento que voltou sozinho do
  // aparelho simplesmente some, sem aviso, e limpa o pedido salvo.
  const [tracking, setTracking] = useState<{ orderId: number; phone: string; manual?: boolean } | null>(() => readLastOrder(storeId));
  const [menuSearch, setMenuSearch] = useState("");
  const [loyalty, setLoyalty] = useState<ApiResponse<typeof api, "getCustomerLoyalty"> | null>(null);
  const [loyaltyMsg, setLoyaltyMsg] = useState("");
  const [useCashback, setUseCashback] = useState(false);
  const [linkCouponTried, setLinkCouponTried] = useState(false);
  const [deliveryCityId, setDeliveryCityId] = useState<number | null>(null);
  // Cidade da loja (informada na abertura) = entrega padrão automática.
  // Sem tela de Multi Cidades: segunda loja cadastra em Minhas lojas.
  const storeCitiesQ = useQuery({ queryKey: ["store-cities", storeId], queryFn: () => api.getStoreCities({ storeId }) });
  // Todas as lojas da cidade: o link abre só esta loja primeiro; o cliente
  // pode abrir a lista das outras lojas da mesma cidade quando quiser.
  const [cityStoresOpen, setCityStoresOpen] = useState(false);
  const allStoresQ = useQuery({ queryKey: ["stores"], queryFn: () => api.listStores({}), enabled: cityStoresOpen });

  const lines = useMemo(() => Object.values(cart), [cart]);
  const itemCount = lines.reduce((sum, l) => sum + l.qty, 0);
  const subtotal = lines.reduce((sum, l) => sum + l.qty * l.unitPriceCents, 0);
  const store = menu.data?.store;
  const cityStores = store?.city ? (allStoresQ.data?.stores ?? []).filter((st) => st.approvalStatus === "aprovada" && st.city && cityKeyOf(st.city, st.state) === cityKeyOf(store.city, store.state)) : [];
  // Tipos de pedido que a loja aceita (Configurações > Tipos de Pedido):
  // o cliente só vê/escolhe os ligados. Loja só delivery nunca mostra retirada.
  const feat = store?.optionalFeatures;
  const acceptsDelivery = store?.acceptsDelivery ?? true;
  const acceptsPickup = store?.acceptsPickup ?? true;
  const isPickup = acceptsPickup && (!acceptsDelivery || pickup);
  const finalAddress = isPickup ? "" : [street.trim() ? `${street.trim()}${addrNumber.trim() ? `, ${addrNumber.trim()}` : ""}` : "", neighborhood.trim(), addrComplement.trim()].filter(Boolean).join(" — ");
  const hasFreeShippingItem = lines.some((l) => l.item.freeShipping);
  const needsSchedule = lines.some((l) => l.item.requiresSchedule);
  const deliveryCities = (storeCitiesQ.data?.cities ?? []).filter((c) => c.active);
  // Seletor só se já houver outra cidade cadastrada de antes; com só a
  // cidade da loja, nada para escolher — ela já é a entrega padrão.
  const multiCityOn = deliveryCities.length > 1;
  // Cidade da loja = entrega padrão automática: já vem escolhida no checkout,
  // cliente só troca se for receber em outra cidade cadastrada (opcional).
  const defaultDeliveryCity = deliveryCities.find((c) => c.isDefault) ?? null;
  const chosenDeliveryCity = !isPickup ? (deliveryCities.find((c) => c.id === deliveryCityId) ?? defaultDeliveryCity) : null;
  const cityDeliveryFee = chosenDeliveryCity?.deliveryFeeCents ?? store?.deliveryFeeCents ?? 0;
  const cityMinOrder = chosenDeliveryCity?.minOrderCents ?? store?.minOrderCents ?? 0;
  const deliveryFee = finalAddress && store && !feat?.freeDelivery && !hasFreeShippingItem ? cityDeliveryFee : 0;
  const nightSurcharge = feat?.nightSurchargeEnabled && feat.nightSurchargeCents > 0 && new Date().getHours() >= feat.nightSurchargeHour ? feat.nightSurchargeCents : 0;
  const couponDiscount = couponApplied ? Math.min(couponApplied.discountCents, subtotal) : 0;
  const effectiveFee = couponApplied?.freeDelivery ? 0 : deliveryFee;
  const cashbackDiscount = useCashback && store?.loyaltyMode === "cashback" && loyalty?.found ? Math.min(loyalty.cashbackCents, Math.max(0, subtotal - couponDiscount + effectiveFee + nightSurcharge)) : 0;
  const total = subtotal - couponDiscount + effectiveFee + nightSurcharge - cashbackDiscount;
  const payMethods = (store?.paymentMethods ?? "Pix,Cartão,Dinheiro").split(",").map((m) => m.trim()).filter(Boolean);
  const deviceKey = useMemo(() => getDeviceKey(), []);
  // QR Code Mesa: link ?mesa=Nome identifica a mesa no pedido.
  const mesaName = useMemo(() => { try { return (new URLSearchParams(window.location.search).get("mesa") ?? "").trim().slice(0, 40); } catch { return ""; } }, []);
  // Carrinho abandonado: sacola com WhatsApp informado e sem finalizar é
  // registrada para a loja recuperar (Marketing). Ao fechar o pedido, sai.
  useEffect(() => {
    if (subtotal <= 0 || customerPhone.replace(/\D/g, "").length < 10) return;
    const t = window.setTimeout(() => {
      void api.trackAbandonedCart({ storeId, deviceKey, customerName: customerName.trim(), customerPhone: customerPhone.trim(), itemsText: lines.map((l) => `${l.qty}x ${l.item.name}`).join(", "), subtotalCents: subtotal }).catch(() => undefined);
    }, 2000);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subtotal, customerPhone, customerName, storeId]);
  const social = useQuery({ queryKey: ["social-feed", deviceKey], queryFn: () => api.listSocialFeed({ deviceKey }) });
  const storePosts = (social.data?.posts ?? []).filter((p) => p.storeId === storeId);

  const simpleKey = (item: MenuItem) => `${item.id}:`;
  const addSimple = (item: MenuItem, delta: number) => {
    setCart((prev) => {
      const k = simpleKey(item);
      const cur = prev[k];
      const qty = (cur?.qty ?? 0) + delta;
      const next = { ...prev };
      if (qty <= 0) delete next[k];
      else next[k] = { key: k, item, qty, note: cur?.note ?? "", unitPriceCents: item.priceCents, optionsText: "", selections: EMPTY_SEL };
      return next;
    });
  };
  const addWithOptions = (item: MenuItem, sel: ItemSelections, qty: number, note: string) => {
    const text = selectionsText(sel);
    const k = `${item.id}:${text}`;
    setCart((prev) => {
      const cur = prev[k];
      return { ...prev, [k]: { key: k, item, qty: (cur?.qty ?? 0) + qty, note: note || (cur?.note ?? ""), unitPriceCents: selectionsUnitPrice(item, sel), optionsText: text, selections: sel } };
    });
    setOptItem(null);
    setCartOpen(true);
  };
  const setLineQty = (line: CartLine, qty: number) => {
    setCart((prev) => {
      const next = { ...prev };
      if (qty <= 0) delete next[line.key];
      else next[line.key] = { ...line, qty };
      return next;
    });
  };
  const setNote = (key: string, note: string) => {
    setCart((prev) => (prev[key] ? { ...prev, [key]: { ...prev[key]!, note } } : prev));
  };
  const applyCoupon = async (code: string) => {
    const c = code.trim().toUpperCase();
    if (!c) { setCouponMsg("Digite o código do cupom."); return; }
    try {
      const r = await api.validateCoupon({ storeId, code: c, subtotalCents: subtotal });
      setCouponMsg(r.message);
      setCouponApplied(r.valid ? { code: c, discountCents: r.discountCents, freeDelivery: r.freeDelivery, message: r.message } : null);
    } catch (e) { setCouponMsg(e instanceof Error ? e.message : "Não foi possível validar o cupom."); }
  };
  const loadLoyalty = async () => {
    if (customerPhone.replace(/\D/g, "").length < 8) { setLoyaltyMsg("Digite seu WhatsApp acima para ver seu saldo nesta loja."); return; }
    try { const r = await api.getCustomerLoyalty({ storeId, phone: customerPhone.trim() }); setLoyalty(r); setLoyaltyMsg(r.loyaltyMode === "cashback" ? (r.found && r.cashbackCents > 0 ? `Você tem ${fmt(r.cashbackCents)} de cashback nesta loja.` : `Você ainda não tem cashback nesta loja — cada pedido entregue devolve ${r.cashbackPercent}% em saldo.`) : (r.found ? `Você tem ${r.points} pontos nesta loja.` : "Você ainda não tem pontos nesta loja — eles chegam quando um pedido seu é entregue.")); }
    catch (e) { setLoyaltyMsg(e instanceof Error ? e.message : "Não foi possível consultar seus pontos."); }
  };
  const redeem = async (rewardId: number) => {
    try {
      const r = await api.redeemReward({ storeId, phone: customerPhone.trim(), rewardId });
      setLoyaltyMsg(`Troca feita! Use o cupom ${r.couponCode} neste pedido. Saldo agora: ${r.pointsRestantes} pontos.`);
      setCouponInput(r.couponCode);
      await applyCoupon(r.couponCode);
      await loadLoyalty();
    } catch (e) { setLoyaltyMsg(e instanceof Error ? e.message : "Não foi possível trocar os pontos."); }
  };

  // Link de desconto (?cupom=CODIGO): preenche e aplica sozinho quando a sacola tem item.
  useEffect(() => {
    if (linkCouponTried || subtotal <= 0 || !store?.couponsTextEnabled) return;
    const code = couponCodeFromAddress();
    if (!code) { setLinkCouponTried(true); return; }
    setLinkCouponTried(true); setCouponInput(code); void applyCoupon(code);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subtotal, store?.couponsTextEnabled, linkCouponTried]);

  const placeOrder = useMutation({
    mutationFn: async () =>
      api.placeOrder({
        storeId,
        orderType: isPickup ? "retirada" : "delivery",
        customerCpf: customerCpf.trim(),
        cep: cep.trim(),
        customerName: customerName.trim(),
        customerPhone: customerPhone.trim(),
        address: finalAddress,
        notes: [mesaName ? `Pedido da ${mesaName} (QR da mesa)` : "", notes.trim()].filter(Boolean).join(" — "),
        paymentMethod,
        changeForCents: paymentMethod.toLowerCase().includes("dinheiro") ? parseBRL(changeFor) : null,
        couponCode: couponApplied?.code ?? "",
        useCashback: cashbackDiscount > 0,
        deliveryCityId: chosenDeliveryCity?.id ?? null,
        scheduledAt: scheduledAt.trim(),
        lines: lines.map((l) => ({ itemId: l.item.id, qty: l.qty, note: l.note, sizeName: l.selections.sizeName, flavorNames: l.selections.flavorNames, extraNames: l.selections.extraNames, compSelections: l.selections.compSelections })),
      }),
    onSuccess: (result) => {
      const textLines = [
        `*Novo pedido — ${store?.name ?? ""}*`,
        `Pedido #${result.orderId}`,
        "",
        ...lines.map(
          (l) => `${l.qty}x ${l.item.name} — ${fmt(l.qty * l.unitPriceCents)}${l.optionsText ? `\n   ${l.optionsText}` : ""}${l.note ? `\n   Obs: ${l.note}` : ""}`,
        ),
        "",
        `Subtotal: ${fmt(subtotal)}`,
        couponDiscount > 0 ? `Desconto (cupom ${couponApplied?.code}): -${fmt(couponDiscount)}` : "",
        cashbackDiscount > 0 ? `Cashback usado: -${fmt(cashbackDiscount)}` : "",
        effectiveFee > 0 ? `Entrega: ${fmt(effectiveFee)}` : finalAddress ? "Entrega grátis" : "Retirada no balcão",
        `*Total: ${fmt(result.totalCents)}*`,
        "",
        `Nome: ${customerName.trim()}`,
        customerPhone.trim() ? `Telefone: ${customerPhone.trim()}` : "",
        finalAddress ? `Endereço: ${finalAddress}` : "",
        chosenDeliveryCity ? `Cidade: ${chosenDeliveryCity.label}` : "",
        `Pagamento: ${result.pix ? "Pix automático (pagar no QR Code — pedido libera depois de pago)" : paymentMethod}${paymentMethod === "Dinheiro" && changeFor.trim() ? ` (troco para ${changeFor.trim()})` : ""}`,
        scheduledAt.trim() ? `Agendado: ${scheduledAt.trim()}` : "",
        notes.trim() ? `Observações: ${notes.trim()}` : "",
      ].filter(Boolean);
      void api.trackAbandonedCart({ storeId, deviceKey, converted: true }).catch(() => undefined);
      setPlaced({ orderId: result.orderId, waText: textLines.join("\n"), phone: customerPhone.trim(), pickupCode: result.pickupCode, pix: result.pix, totalCents: result.totalCents });
      saveLastOrder(storeId, result.orderId, customerPhone.trim());
      setTracking({ orderId: result.orderId, phone: customerPhone.trim() });
      setWaCopied(false);
      setWaShowMsg(false);
      setCart({});
      queryClient.invalidateQueries({ queryKey: ["orders", storeId] });
      queryClient.invalidateQueries({ queryKey: ["stores"] });
    },
    onError: (error) => setFormError(error instanceof Error ? error.message : "Não foi possível enviar o pedido."),
  });

  const submitOrder = (event: FormEvent) => {
    event.preventDefault();
    setFormError("");
    if (store && store.approvalStatus !== "aprovada") {
      setFormError(`${store.name} não está recebendo pedidos agora.`);
      return;
    }
    if (needsSchedule && !scheduledAt.trim()) { setFormError("Este pedido tem item que só pode ser pedido com agendamento — escolha o dia e o horário."); return; }
    if (!customerName.trim()) {
      setFormError("Digite seu nome para a loja identificar o pedido.");
      return;
    }
    if (feat?.requireCpf && customerCpf.replace(/\D/g, "").length !== 11) { setFormError("Informe o CPF (11 números) para fechar o pedido."); return; }
    if (!isPickup && feat?.cepMode === "obrigatorio" && cep.replace(/\D/g, "").length !== 8) { setFormError("Informe o CEP de entrega (8 números)."); return; }
    if (!isPickup && feat?.deliveryMinOrderEnabled && subtotal < feat.deliveryMinOrderCents) { setFormError(`O pedido mínimo para delivery é ${fmt(feat.deliveryMinOrderCents)}.`); return; }
    if (!isPickup && (!street.trim() || !addrNumber.trim() || !neighborhood.trim())) {
      setFormError("Informe o endereço de entrega completo: rua, número e bairro.");
      return;
    }
    if (store && subtotal < cityMinOrder) {
      setFormError(chosenDeliveryCity
        ? `O pedido mínimo para entrega em ${chosenDeliveryCity.label} é ${fmt(cityMinOrder)}.`
        : `O pedido mínimo desta loja é ${fmt(cityMinOrder)}.`);
      return;
    }
    placeOrder.mutate();
  };

  if (menu.isPending) return <p className="py-10 text-[var(--dim)]">Carregando cardápio…</p>;
  if (menu.error || !menu.data) return <p className="py-10 text-[var(--dim)]">Não foi possível carregar o cardápio desta loja.</p>;

  const waNumber = waIntlPhone(store!.whatsapp);
  const waLink = placed && waNumber ? `https://wa.me/${waNumber}?text=${encodeURIComponent(placed.waText)}` : null;

  return (
    <div className="pt-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-black">{store!.name}</h1>
          <p className="mt-1 flex flex-wrap gap-1.5">
            <span className="rounded-full bg-[var(--surface-alt)] px-2.5 py-1 text-xs font-bold text-[var(--text)]">{store!.segment}</span>
            {store!.cityLabel && <span className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-alt)] px-2.5 py-1 text-xs font-bold text-[var(--text)]"><MapPin size={12} /> {store!.cityLabel}</span>}
          </p>
          {store!.description && <p className="mt-1 max-w-xl text-[var(--dim)]">{store!.description}</p>}
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-[var(--dim)]">
            {store!.address && !feat?.hideAddress && <span className="inline-flex items-center gap-1"><MapPin size={14} /> {store!.address}</span>}
            {(store!.hours || store!.hoursLabel) && <span className="inline-flex items-center gap-1"><Clock size={14} /> {store!.hours || store!.hoursLabel}</span>}
            {acceptsDelivery && feat?.showDeliveryFee !== false && <span className="inline-flex items-center gap-1"><Bike size={14} /> Entrega {feat?.freeDelivery || store!.deliveryFeeCents === 0 ? "grátis" : fmt(store!.deliveryFeeCents)}</span>}
            {acceptsPickup && <span className="inline-flex items-center gap-1">Retirada na loja</span>}
            {!acceptsPickup && <span className="inline-flex items-center gap-1 font-semibold">Somente delivery</span>}
            {store!.ratingCount > 0 && store!.ratingAvg !== null && (!feat?.showReviews4Plus || store!.ratingAvg >= 4) && (
              <span className="inline-flex items-center gap-1 font-bold text-amber-600"><Star size={14} fill="currentColor" /> {store!.ratingAvg.toLocaleString("pt-BR", { minimumFractionDigits: 1 })} ({store!.ratingCount} {store!.ratingCount === 1 ? "avaliação" : "avaliações"})</span>
            )}
          </div>
        </div>
        <div className="flex flex-col items-end gap-2">
          <span className={`rounded-full px-3 py-1.5 text-sm font-bold ${store!.isOpen ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-100" : "bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-100"}`}>
            {store!.isOpen && store!.onlineOpen ? "Aberta agora" : "Fechada no momento"}
          </span>
          {feat?.showWhatsAppButton !== false && waIntlPhone(store!.whatsapp) && (
            <a href={`https://wa.me/${waIntlPhone(store!.whatsapp)}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-3 py-1.5 text-sm font-bold text-white"><MessageCircle size={15} /> Chamar no WhatsApp</a>
          )}
          {store!.city && (
            <button type="button" onClick={() => { setCityStoresOpen(true); window.setTimeout(() => document.getElementById("lojas-da-cidade")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50); }} className="inline-flex items-center gap-1.5 rounded-full border-2 border-[var(--accent)] bg-[var(--surface)] px-3 py-1.5 text-sm font-bold text-[var(--accent)]">
              <MapPin size={15} /> Todas as lojas de {store!.city}
            </button>
          )}
        </div>
      </div>

      {store!.approvalStatus !== "aprovada" && (
        <div role="status" className="mt-4 rounded-xl border-2 border-amber-300 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-100">
          {store!.approvalStatus === "aguardando" && <p><strong>{store!.name}</strong> está aguardando aprovação e ainda não recebe pedidos. Dá para ver o cardápio — volte depois da aprovação.</p>}
          {store!.approvalStatus === "suspensa" && <p><strong>{store!.name}</strong> não está recebendo pedidos agora.</p>}
          {store!.approvalStatus === "recusada" && <p><strong>{store!.name}</strong> não está recebendo pedidos agora.</p>}
        </div>
      )}

      {(!store!.isOpen || !store!.onlineOpen) && store!.approvalStatus === "aprovada" && (
        <p className="mt-4 rounded-xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-800 dark:bg-red-950 dark:text-red-200">
          {store!.name} não está recebendo pedidos agora.{store!.hoursOpen === false && store!.manualIsOpen ? ` Fora do horário de funcionamento${store!.hoursLabel ? ` (${store!.hoursLabel})` : ""}.` : store!.isOpen && !store!.onlineOpen ? " Mesa e retirada continuam na loja." : " Volte no horário de funcionamento."}
        </p>
      )}
      {store!.isOpen && store!.onlineOpen && !store!.deliveryOpen && store!.approvalStatus === "aprovada" && (
        <p className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-900 dark:bg-amber-950 dark:text-amber-100">
          O delivery da {store!.name} está fechado no momento — mesa e retirada continuam funcionando.
        </p>
      )}

      <div className="mt-5">
        <label htmlFor="menu-search" className={labelCls}>Buscar no cardápio</label>
        <input id="menu-search" className={inputCls} value={menuSearch} onChange={(e) => setMenuSearch(e.target.value)} placeholder="Ex.: bacon, refrigerante, sobremesa…" />
        {menuSearch.trim() && (
          <p role="status" className="mt-1.5 text-sm font-semibold text-[var(--dim)]">
            {menu.data.categories.filter((c) => c.available !== false).reduce((n, c) => n + c.items.filter((ci) => !ci.deleted && itemVisibleNow(ci) && (ci.name + " " + ci.description + " " + c.name).toLowerCase().includes(menuSearch.trim().toLowerCase())).length, 0)} item(ns) encontrado(s) para “{menuSearch.trim()}”.
            <button type="button" onClick={() => setMenuSearch("")} className="ml-2 font-bold text-[var(--accent)] underline underline-offset-2">Limpar busca</button>
          </p>
        )}
      </div>

      {(() => {
        const highlights = menu.data.categories.filter((c) => c.available !== false).flatMap((c) => c.items).filter((ci) => !ci.deleted && ci.isHighlight && itemVisibleNow(ci));
        if (highlights.length === 0 || menuSearch.trim()) return null;
        return (
          <section className="mt-8" aria-label="Destaques da loja">
            <h2 className="font-display text-xl font-black">⭐ Destaques</h2>
            <div className="mt-3 flex gap-3 overflow-x-auto pb-1">
              {highlights.map((item) => {
                const img = itemImage(item);
                return (
                  <article key={item.id} className="w-44 shrink-0 rounded-2xl border-2 border-[var(--gold)] bg-[var(--surface)] p-3">
                    {img ? <img src={img} alt={item.name} className="h-24 w-full rounded-xl object-cover" loading="lazy" /> : <div className="flex h-24 items-center justify-center rounded-xl bg-[var(--surface-alt)] text-[var(--dim)]"><ShoppingBag size={28} /></div>}
                    <h3 className="mt-2 font-display font-bold leading-tight">{item.name}</h3>
                    <p className="font-display font-black text-[var(--accent)]">{item.priceFromCents ? `a partir de ${fmt(item.priceFromCents)}` : fmt(item.priceCents)}{item.priceByKg ? " /kg" : ""}</p>
                    <button type="button" onClick={() => { if (itemHasOptions(item)) setOptItem(item); else addSimple(item, 1); }} disabled={!store!.isOpen || !store!.onlineOpen || !item.available} className="mt-2 w-full rounded-full bg-[var(--accent)] px-3 py-2 font-display text-sm font-bold text-[var(--on-accent)] disabled:opacity-40">Adicionar</button>
                  </article>
                );
              })}
            </div>
          </section>
        );
      })()}
      {menu.data.categories.filter((cat) => cat.available !== false).map((cat) => {
        const q = menuSearch.trim().toLowerCase();
        const visibleItems = cat.items.filter((ci) => !ci.deleted && itemVisibleNow(ci) && (!q || (ci.name + " " + ci.description + " " + cat.name).toLowerCase().includes(q)));
        if (q && visibleItems.length === 0) return null;
        return (
        <section key={cat.id} className="mt-8">
          <h2 className="font-display text-xl font-black">{cat.name}</h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            {visibleItems.map((item) => {
              const img = itemImage(item);
              const outOfStock = item.stockControlled && item.stock !== null && item.stock <= 0;
              const blocked = !store!.isOpen || !store!.onlineOpen || !item.available || outOfStock || store!.approvalStatus !== "aprovada";
              return (
                <article key={item.id} className={`flex gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-3 ${!item.available ? "opacity-60" : ""}`}>
                  {img ? (
                    <img src={img} alt={item.name} className="h-24 w-24 shrink-0 rounded-xl object-cover" loading="lazy" />
                  ) : (
                    <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-xl bg-[var(--surface-alt)] text-[var(--dim)]">
                      <ShoppingBag size={28} />
                    </div>
                  )}
                  <div className="flex min-w-0 flex-1 flex-col">
                    <h3 className="font-display font-bold leading-tight">{item.name}</h3>
                    {(() => {
                      const tags = [
                        item.tagPromo ? "Promoção" : "",
                        item.tagBestSeller ? "Mais vendido" : "",
                        item.tagNew ? "Novidade!" : "",
                        item.isAlcoholic ? "+18" : "",
                        item.freeShipping ? "Frete grátis" : "",
                        item.customTag1, item.customTag2, item.customTag3, item.tag,
                      ].filter(Boolean);
                      return tags.length > 0 ? (<p className="mt-1 flex flex-wrap gap-1">{tags.map((t) => (<span key={t} className="rounded-full bg-[var(--gold)] px-2 py-0.5 text-[11px] font-black text-black">{t}</span>))}</p>) : null;
                    })()}
                    {item.description && <p className="mt-0.5 line-clamp-2 text-sm text-[var(--dim)]">{item.description}</p>}
                    {([item.imageUrl2 ?? (item.imageKey2 ? DEMO_IMAGES[item.imageKey2] : null), item.imageUrl3 ?? (item.imageKey3 ? DEMO_IMAGES[item.imageKey3] : null), item.imageUrl4 ?? (item.imageKey4 ? DEMO_IMAGES[item.imageKey4] : null), item.imageUrl5 ?? (item.imageKey5 ? DEMO_IMAGES[item.imageKey5] : null)].filter(Boolean).length > 0) && (
                      <span className="mt-1.5 flex gap-1.5">
                        {[item.imageUrl2 ?? (item.imageKey2 ? DEMO_IMAGES[item.imageKey2] : null), item.imageUrl3 ?? (item.imageKey3 ? DEMO_IMAGES[item.imageKey3] : null), item.imageUrl4 ?? (item.imageKey4 ? DEMO_IMAGES[item.imageKey4] : null), item.imageUrl5 ?? (item.imageKey5 ? DEMO_IMAGES[item.imageKey5] : null)].filter(Boolean).map((u, i) => (<img key={i} src={u!} alt={`Foto extra de ${item.name}`} className="h-9 w-9 rounded-lg object-cover" loading="lazy" />))}
                      </span>
                    )}
                    <div className="mt-auto flex items-center justify-between pt-2">
                      <span className="flex flex-col leading-tight">
                        {item.strikePriceCents ? <span className="text-xs font-semibold text-[var(--dim)] line-through">{fmt(item.strikePriceCents)}</span> : null}
                        <span className="font-display text-lg font-black text-[var(--accent)]">{item.priceFromCents ? `a partir de ${fmt(item.priceFromCents)}` : fmt(item.priceCents)}{item.priceByKg ? <span className="text-xs font-bold"> /kg</span> : null}</span>
                      </span>
                      {!item.available || outOfStock ? (
                        <span className="text-sm font-bold text-[var(--dim)]">{outOfStock ? "Esgotado" : "Indisponível"}</span>
                      ) : cart[simpleKey(item)] ? (
                        <span className="inline-flex items-center gap-1">
                          <button type="button" aria-label={`Diminuir ${item.name}`} onClick={() => addSimple(item, -1)} className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border)]" disabled={blocked}>
                            <Minus size={16} />
                          </button>
                          <span className="min-w-6 text-center font-display font-black" aria-label={`Quantidade de ${item.name}`}>{cart[simpleKey(item)]!.qty}</span>
                          <button type="button" aria-label={`Aumentar ${item.name}`} onClick={() => addSimple(item, 1)} className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--on-accent)]" disabled={blocked}>
                            <Plus size={16} />
                          </button>
                        </span>
                      ) : itemHasOptions(item) ? (
                        <button type="button" onClick={() => setOptItem(item)} disabled={blocked} className="rounded-full bg-[var(--accent)] px-4 py-2 font-display text-sm font-bold text-[var(--on-accent)] disabled:opacity-40">
                          Escolher opções
                        </button>
                      ) : (
                        <button type="button" onClick={() => addSimple(item, 1)} disabled={blocked} className="rounded-full bg-[var(--accent)] px-4 py-2 font-display text-sm font-bold text-[var(--on-accent)] disabled:opacity-40">
                          Adicionar
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
            {visibleItems.length === 0 && <p className="text-sm text-[var(--dim)]">Nenhum item nesta categoria ainda.</p>}
          </div>
        </section>
        );
      })}

      <section className="mt-8 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <h2 className="font-display text-xl font-black">Acompanhar meu pedido</h2>
        <p className="mt-1 text-sm text-[var(--dim)]">Digite o número do pedido e o telefone usado na compra. O status atualiza sozinho. Depois de entregue ou cancelado, o pedido fica aqui por 6 horas e depois sai do acompanhamento.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <input aria-label="Número do pedido para acompanhar" className={inputCls + " max-w-40"} value={trackId} onChange={(e) => setTrackId(e.target.value)} placeholder="Nº do pedido" inputMode="numeric" />
          <input aria-label="Telefone usado no pedido" className={inputCls + " max-w-52"} value={trackPhone} onChange={(e) => setTrackPhone(e.target.value)} placeholder="Seu telefone" inputMode="tel" />
          <button type="button" className={btnPrimary} onClick={() => { const id = Number(trackId); if (id > 0) { setTracking({ orderId: id, phone: trackPhone.trim(), manual: true }); saveLastOrder(storeId, id, trackPhone.trim()); } }}>Acompanhar</button>
        </div>
        {tracking && (
          <OrderTracking
            orderId={tracking.orderId}
            phone={tracking.phone}
            showExpiredNotice={Boolean(tracking.manual)}
            onExpired={() => { clearLastOrder(storeId); if (!tracking.manual) setTracking(null); }}
          />
        )}
      </section>

      {store && store.aiSupportEnabled && (
        <section className="mt-8 rounded-3xl border-2 border-[#7c3aed] bg-[var(--surface)] p-5">
          <h2 className="flex items-center gap-2 font-display text-xl font-black"><Bot size={22} className="text-[#7c3aed]" /> Atendimento da loja</h2>
          <p className="mt-1 text-sm text-[var(--dim)]">Converse com o atendimento virtual da {store.name}: ele conhece o cardápio e os preços de verdade, monta seu pedido pela conversa e acompanha o status do seu pedido. Se precisar, ele chama o lojista para te atender.</p>
          <button type="button" onClick={onAtendimento} className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#7c3aed] px-4 py-3.5 font-display text-base font-black text-white">
            <MessageCircle size={20} /> Conversar com a loja
          </button>
        </section>
      )}

      {store!.city && (
        <section id="lojas-da-cidade" className="mt-8 scroll-mt-4 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-xl font-black">Todas as lojas de {store!.city}{store!.state ? `/${store!.state}` : ""}</h2>
              <p className="mt-1 text-sm text-[var(--dim)]">Você está no cardápio da {store!.name}. Quer ver as outras lojas da cidade?</p>
            </div>
            <button type="button" aria-expanded={cityStoresOpen} onClick={() => setCityStoresOpen((v) => !v)} className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)] px-4 py-2.5 font-display text-sm font-bold text-[var(--on-accent)]">
              <MapPin size={16} /> {cityStoresOpen ? "Fechar lista" : `Todas as lojas de ${store!.city}`}
            </button>
          </div>
          {cityStoresOpen && (
            allStoresQ.isPending ? <p className="mt-4 text-sm text-[var(--dim)]">Carregando lojas de {store!.city}…</p>
            : allStoresQ.error ? <p className="mt-4 text-sm font-semibold text-red-700">Não foi possível carregar as lojas agora. Tente de novo.</p>
            : cityStores.length === 0 ? <p className="mt-4 text-sm text-[var(--dim)]">Nenhuma outra loja em {store!.city} por enquanto.</p>
            : (
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                {cityStores.map((st) => (
                  <article key={st.id} className="rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-4">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="font-display font-black leading-tight">{st.name}</h3>
                      <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${st.isOpen && st.onlineOpen ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"}`}>{st.isOpen && st.onlineOpen ? "Aberta" : "Fechada"}</span>
                    </div>
                    <p className="mt-1.5 flex flex-wrap gap-1.5">
                      <span className="rounded-full bg-[var(--surface-alt)] px-2.5 py-1 text-xs font-bold">{st.segment}</span>
                      {st.cityLabel && <span className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-alt)] px-2.5 py-1 text-xs font-bold"><MapPin size={12} /> {st.cityLabel}</span>}
                    </p>
                    <p className="mt-2 text-sm text-[var(--dim)]">{st.itemCount} {st.itemCount === 1 ? "item" : "itens"} no cardápio · Entrega {st.deliveryFeeCents === 0 ? "grátis" : fmt(st.deliveryFeeCents)}</p>
                    {st.id === storeId
                      ? <p className="mt-3 rounded-xl bg-[var(--surface-alt)] px-3 py-2.5 text-center font-display text-sm font-bold">Você está aqui</p>
                      : <button type="button" onClick={() => onLojaStore(st.id)} className="mt-3 w-full rounded-xl bg-[var(--accent)] px-3 py-2.5 font-display text-sm font-bold text-[var(--on-accent)]">Ver cardápio</button>}
                  </article>
                ))}
              </div>
            )
          )}
        </section>
      )}

      {storePosts.length > 0 && (
        <section className="mt-8">
          <h2 className="font-display text-xl font-black">Novidades desta loja</h2>
          <div className="mt-3 grid gap-4 lg:grid-cols-2">
            {storePosts.map((p) => (<SocialPostCard key={p.id} post={p} deviceKey={deviceKey} />))}
          </div>
        </section>
      )}

      {optItem && <OptionsSheet item={optItem} onClose={() => setOptItem(null)} onAdd={(sel, qty, note) => addWithOptions(optItem, sel, qty, note)} />}

      {itemCount > 0 && !cartOpen && (
        <div className="fixed inset-x-0 bottom-0 z-40 px-4 pb-safe">
          <button
            type="button"
            onClick={() => setCartOpen(true)}
            className="mx-auto flex w-full max-w-5xl items-center justify-between rounded-2xl bg-[var(--accent)] px-5 py-4 font-display font-black text-[var(--on-accent)] shadow-lg"
          >
            <span className="inline-flex items-center gap-2"><ShoppingBag size={20} /> Ver sacola · {itemCount} {itemCount === 1 ? "item" : "itens"}</span>
            <span>{fmt(subtotal)}</span>
          </button>
        </div>
      )}

      {cartOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center" role="dialog" aria-label="Sua sacola">
          <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-[var(--surface)] p-5 pb-safe sm:rounded-3xl">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-xl font-black">Sua sacola</h2>
              <button type="button" aria-label="Fechar sacola" onClick={() => setCartOpen(false)} className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border)]">
                <X size={18} />
              </button>
            </div>

            {placed ? (
              <div className="py-4 text-center">
                <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-900 dark:text-emerald-100">
                  <Check size={28} />
                </span>
                <h3 className="mt-3 font-display text-lg font-black">{placed.pix ? `Pedido #${placed.orderId} — falta pagar o Pix` : `Pedido #${placed.orderId} registrado!`}</h3>
                {placed.pix && <PixPaymentPanel orderId={placed.orderId} phone={placed.phone} pixCode={placed.pix.pixCode} pixQrCode={placed.pix.pixQrCode} expiresAt={placed.pix.expiresAt} totalCents={placed.totalCents ?? total} />}
                {placed.pickupCode && <p className="mt-1 text-sm">Senha do pedido: <strong className="font-display text-xl tracking-[0.3em]">{placed.pickupCode}</strong><span className="block text-[var(--dim)]">Apresente essa senha ao retirar/receber.</span></p>}
                {feat?.showPhoneOnConfirm && store?.whatsapp && <p className="mt-1 text-sm">Telefone da loja: <strong>{fmtPhoneBR(store.whatsapp)}</strong></p>}
                <p className="mt-1 text-sm text-[var(--dim)]">
                  {placed.pix
                    ? "Assim que o Pix cair, o pedido aparece no painel da loja sozinho. Se quiser, avise a loja no WhatsApp depois de pagar:"
                    : waLink
                    ? "Seu pedido já está salvo no painel da loja — ele vale mesmo sem o WhatsApp. Para avisar a loja na hora, envie o pedido também no WhatsApp dela:"
                    : "A loja já recebeu seu pedido no painel dela. Esta loja ainda não configurou um WhatsApp válido para o envio direto."}
                </p>
                {waLink && (
                  <>
                    <a href={waLink} target="_blank" rel="noreferrer" className={`${btnPrimary} mt-4 w-full`}>
                      Enviar pedido no WhatsApp da loja
                    </a>
                    <p className="mt-2 text-xs text-[var(--dim)]">
                      Abre a conversa com <strong>{store!.name}</strong> no número <strong>{fmtPhoneBR(store!.whatsapp)}</strong>, com a mensagem do pedido já pronta — é só apertar enviar lá.
                    </p>
                  </>
                )}
                <div className="mt-4 border-t border-[var(--border)] pt-3">
                  {placedNotice && <p role="status" className="mb-2 rounded-xl bg-emerald-50 px-3 py-2 text-left text-sm font-semibold text-emerald-900">{placedNotice}</p>}
                  <button
                    type="button"
                    className={`${btnGhost} w-full`}
                    onClick={() => {
                      if (!nativeShareSupported()) {
                        const copied = copyTextSync(placed.waText);
                        setWaCopied(copied);
                        if (!copied) setWaShowMsg(true);
                        setPlacedNotice(copied
                          ? "A folha de compartilhar não abre dentro deste aplicativo — já copiei a mensagem do pedido. Abra o WhatsApp da loja, cole e envie."
                          : "A folha de compartilhar não abre dentro deste aplicativo e a cópia automática foi bloqueada. Copie a mensagem no campo aqui embaixo.");
                        return;
                      }
                      void shareTextNative(`Pedido #${placed.orderId}`, placed.waText).then((r) => {
                        if (r === "shared") setPlacedNotice("Pronto — você compartilhou a mensagem do pedido.");
                        else if (r === "cancelled") setPlacedNotice("Você fechou a folha de compartilhar sem enviar — o pedido continua registrado no painel da loja.");
                        else {
                          const copied = copyTextSync(placed.waText);
                          setWaCopied(copied);
                          if (!copied) setWaShowMsg(true);
                          setPlacedNotice(copied
                            ? "O aplicativo bloqueou a folha de compartilhar — já copiei a mensagem do pedido. Abra o WhatsApp da loja, cole e envie."
                            : "O aplicativo bloqueou a folha de compartilhar e a cópia automática. Copie a mensagem no campo aqui embaixo.");
                        }
                      });
                    }}
                  >
                    Compartilhar a mensagem do pedido
                  </button>
                  <button
                    type="button"
                    className={`${btnGhost} mt-2 w-full`}
                    onClick={() => { if (copyTextSync(placed.waText)) { setWaCopied(true); setPlacedNotice("Mensagem do pedido copiada! Abra o WhatsApp da loja, cole e envie."); } else { void copyTextToClipboard(placed.waText).then((ok) => { setWaCopied(ok); if (!ok) setWaShowMsg(true); setPlacedNotice(ok ? "Mensagem do pedido copiada! Abra o WhatsApp da loja, cole e envie." : "A cópia automática foi bloqueada neste aparelho. Copie a mensagem no campo aqui embaixo."); }); } }}
                  >
                    {waCopied ? "Mensagem do pedido copiada!" : "Copiar a mensagem do pedido"}
                  </button>
                  <p className="mt-1.5 text-xs text-[var(--dim)]">Se o WhatsApp não abrir, copie a mensagem e cole na conversa da loja — o pedido continua registrado no painel dela do mesmo jeito.</p>
                  {waShowMsg && (
                    <textarea
                      readOnly
                      aria-label="Mensagem do pedido para copiar"
                      value={placed.waText}
                      rows={8}
                      onFocus={(e) => e.target.select()}
                      className="mt-2 w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-left text-sm"
                    />
                  )}
                </div>
                <button type="button" className={`${btnGhost} mt-3 w-full`} onClick={() => { setPlaced(null); setCartOpen(false); }}>
                  Voltar ao cardápio
                </button>
                <OrderTracking orderId={placed.orderId} phone={placed.phone} showExpiredNotice onExpired={() => clearLastOrder(storeId)} />
              </div>
            ) : lines.length === 0 ? (
              <p className="py-6 text-center text-[var(--dim)]">Sua sacola está vazia.</p>
            ) : (
              <form onSubmit={submitOrder} className="mt-3">
                <ul className="divide-y divide-[var(--border)]">
                  {lines.map((line) => (
                    <li key={line.key} className="py-3">
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-semibold leading-tight">{line.item.name}</p>
                          {line.optionsText && <p className="text-xs font-semibold text-[var(--accent)]">{line.optionsText}</p>}
                          <p className="text-sm text-[var(--dim)]">{fmt(line.unitPriceCents)} cada</p>
                        </div>
                        <span className="inline-flex items-center gap-1">
                          <button type="button" aria-label={`Diminuir ${line.item.name} na sacola`} onClick={() => setLineQty(line, line.qty - 1)} className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border)]">
                            <Minus size={16} />
                          </button>
                          <span className="min-w-6 text-center font-display font-black">{line.qty}</span>
                          <button type="button" aria-label={`Aumentar ${line.item.name} na sacola`} onClick={() => setLineQty(line, line.qty + 1)} className="flex h-9 w-9 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--on-accent)]">
                            <Plus size={16} />
                          </button>
                        </span>
                        <span className="min-w-20 text-right font-display font-bold">{fmt(line.unitPriceCents * line.qty)}</span>
                      </div>
                      <input
                        aria-label={`Observação para ${line.item.name}`}
                        className="mt-2 w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-sm"
                        placeholder={line.item.noteLabel || "Observação (ex.: sem cebola)"}
                        value={line.note}
                        {...FIELDS.placeOrder.lines.note}
                        onChange={(e) => setNote(line.key, e.target.value)}
                      />
                    </li>
                  ))}
                </ul>
                {(() => {
                  const inCart = new Set(lines.map((l) => l.item.id));
                  const upsells = (menu.data?.categories ?? []).filter((c) => c.available !== false).flatMap((c) => c.items)
                    .filter((ci) => ci.isUpsell && !ci.deleted && ci.available && itemVisibleNow(ci) && !inCart.has(ci.id)
                      && !(ci.stockControlled && ci.stock !== null && ci.stock <= 0)).slice(0, 6);
                  if (upsells.length === 0) return null;
                  return (
                    <div className="mt-4 rounded-2xl border-2 border-dashed border-[var(--gold)] bg-[var(--surface-alt)] p-3">
                      <p className="font-display font-black">Que tal adicionar também?</p>
                      <div className="mt-2 flex gap-2 overflow-x-auto pb-1">
                        {upsells.map((item) => {
                          const img = itemImage(item);
                          return (
                            <div key={item.id} className="w-32 shrink-0 rounded-xl bg-[var(--surface)] p-2">
                              {img ? <img src={img} alt={item.name} className="h-16 w-full rounded-lg object-cover" loading="lazy" /> : <div className="flex h-16 items-center justify-center rounded-lg bg-[var(--surface-alt)] text-[var(--dim)]"><ShoppingBag size={22} /></div>}
                              <p className="mt-1 truncate text-sm font-bold">{item.name}</p>
                              <p className="font-display font-black text-[var(--accent)]">{fmt(item.priceCents)}</p>
                              <button type="button" onClick={() => { if (itemHasOptions(item)) { setCartOpen(false); setOptItem(item); } else addSimple(item, 1); }} className="mt-1 w-full rounded-full bg-[var(--accent)] px-2 py-1.5 text-xs font-bold text-[var(--on-accent)]">Adicionar</button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })()}

                <div className="mt-4 space-y-3">
                  <div>
                    <label htmlFor="cust-name" className={labelCls}>Seu nome *</label>
                    <input id="cust-name" {...FIELDS.placeOrder.customerName} className={inputCls} value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="Como a loja te chama?" />
                  </div>
                  <div>
                    <label htmlFor="cust-phone" className={labelCls}>Seu telefone / WhatsApp</label>
                    <input id="cust-phone" {...FIELDS.placeOrder.customerPhone} className={inputCls} value={customerPhone} onChange={(e) => setCustomerPhone(e.target.value)} placeholder="(00) 00000-0000" />
                  </div>
                  {acceptsDelivery && acceptsPickup && (
                  <label className="flex cursor-pointer items-center gap-2 font-display text-sm font-bold">
                    <input type="checkbox" checked={pickup} onChange={(e) => setPickup(e.target.checked)} className="h-5 w-5 accent-[var(--accent)]" /> Vou retirar na loja (sem taxa de entrega)
                  </label>
                  )}
                  {!acceptsPickup && <p className="rounded-xl bg-[var(--surface-alt)] px-3 py-2 text-sm font-semibold">Esta loja trabalha só com delivery — informe o endereço de entrega.</p>}
                  {isPickup && !acceptsDelivery && <p className="rounded-xl bg-[var(--surface-alt)] px-3 py-2 text-sm font-semibold">Retirada na loja — sem taxa de entrega.</p>}
                  {!isPickup && multiCityOn && (
                    <div>
                      <span className={labelCls}>Cidade de entrega *</span>
                      {deliveryCities.length === 0 && !store?.city ? (
                        <p role="status" className="rounded-xl bg-yellow-50 px-3 py-2 text-sm font-semibold text-yellow-900">Esta loja ainda não informou a cidade onde fica. Fale com a loja pelo WhatsApp para fechar o pedido.</p>
                      ) : deliveryCities.length === 0 ? (
                        <p role="status" className="rounded-xl bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-900">Entrega em {store!.cityLabel || store!.city} (cidade da loja).</p>
                      ) : (
                        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Escolher a cidade de entrega">
                          {deliveryCities.map((c) => (
                            <button
                              key={c.id}
                              type="button"
                              role="radio"
                              aria-checked={chosenDeliveryCity?.id === c.id}
                              onClick={() => setDeliveryCityId(c.id)}
                              className={chosenDeliveryCity?.id === c.id
                                ? "rounded-full bg-[var(--accent)] px-4 py-2.5 font-display text-sm font-black text-[var(--on-accent)]"
                                : "rounded-full border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 font-display text-sm font-bold text-[var(--text)]"}
                            >
                              {c.label}{c.isDefault ? " · cidade da loja" : ""}
                              <span className="block text-xs font-semibold opacity-80">
                                Entrega {(c.deliveryFeeCents ?? store!.deliveryFeeCents) === 0 ? "grátis" : fmt(c.deliveryFeeCents ?? store!.deliveryFeeCents)}
                                {(c.minOrderCents ?? store!.minOrderCents) > 0 ? ` · mínimo ${fmt(c.minOrderCents ?? store!.minOrderCents)}` : ""}
                                {c.deliveryTimeMin ? ` · ~${c.deliveryTimeMin} min` : ""}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                      <p className="mt-1 text-xs text-[var(--dim)]">Já vem na cidade da loja — troque só se for receber em outra cidade.</p>
                    </div>
                  )}
                  {!isPickup && (
                    <div className="grid gap-3">
                      <div>
                        <label htmlFor="cust-street" className={labelCls}>Rua</label>
                        <input id="cust-street" className={inputCls} value={street} onChange={(e) => setStreet(e.target.value)} placeholder="Nome da rua" maxLength={120} />
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label htmlFor="cust-number" className={labelCls}>Número</label>
                          <input id="cust-number" className={inputCls} value={addrNumber} onChange={(e) => setAddrNumber(e.target.value)} placeholder="123" maxLength={20} />
                        </div>
                        <div>
                          <label htmlFor="cust-neighborhood" className={labelCls}>Bairro</label>
                          <input id="cust-neighborhood" className={inputCls} value={neighborhood} onChange={(e) => setNeighborhood(e.target.value)} placeholder="Seu bairro" maxLength={80} />
                        </div>
                      </div>
                      <div>
                        <label htmlFor="cust-complement" className={labelCls}>Complemento / referência</label>
                        <input id="cust-complement" className={inputCls} value={addrComplement} onChange={(e) => setAddrComplement(e.target.value)} placeholder="Apto, bloco, ponto de referência" maxLength={120} />
                      </div>
                    </div>
                  )}
                  {(feat?.requireCpf || feat?.cpfOnReceipt) && (
                  <div>
                    <label htmlFor="cust-cpf" className={labelCls}>CPF {feat?.requireCpf ? "*" : "(para a nota)"}</label>
                    <input id="cust-cpf" className={inputCls} value={customerCpf} onChange={(e) => setCustomerCpf(e.target.value)} placeholder="Só números" inputMode="numeric" maxLength={14} />
                  </div>
                  )}
                  {!isPickup && feat && feat.cepMode !== "nao_exibir" && (
                  <div>
                    <label htmlFor="cust-cep" className={labelCls}>CEP {feat.cepMode === "obrigatorio" ? "*" : "(opcional)"}</label>
                    <input id="cust-cep" className={inputCls} value={cep} onChange={(e) => setCep(e.target.value)} placeholder="Ex.: 86602-578" inputMode="numeric" maxLength={9} />
                  </div>
                  )}
                  {needsSchedule && (
                  <div>
                    <label htmlFor="cust-scheduled" className={labelCls}>Agendar pedido * (item só com agendamento)</label>
                    <input id="cust-scheduled" aria-label="Dia e horário do agendamento" className={inputCls} value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} placeholder="Ex.: amanhã às 19h" />
                  </div>
                  )}
                  <div>
                    <label htmlFor="cust-notes" className={labelCls}>{feat?.observationsLabel || "Observações do pedido"}</label>
                    <input id="cust-notes" {...FIELDS.placeOrder.notes} className={inputCls} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ponto de referência, etc." />
                  </div>
                  <div>
                    <label htmlFor="cust-payment" className={labelCls}>Pagamento</label>
                    <select id="cust-payment" className={inputCls} value={payMethods.includes(paymentMethod) ? paymentMethod : (payMethods[0] ?? "Pix")} onChange={(e) => setPaymentMethod(e.target.value)}>
                      {payMethods.map((m) => {
                        const isPix = m.toLowerCase().includes("pix");
                        const isCard = m.toLowerCase().includes("cart");
                        const label = isPix && store?.mpPixConnected && store?.mpPixEnabled
                          ? "Pix automático (pagar agora)"
                          : isCard ? `${m} (maquininha na entrega/retirada)` : m;
                        return (<option key={m} value={m}>{label}</option>);
                      })}
                    </select>
                    {paymentMethod.toLowerCase().includes("pix") && store?.mpPixConnected && store?.mpPixEnabled && (
                      <p className="mt-1 text-sm font-semibold text-emerald-700">Você paga o Pix na próxima tela (QR Code e copia e cola) e o pedido só vai para a loja depois de pago. Sem pagar em 15 minutos, cancela sozinho.</p>
                    )}
                  </div>
                  {paymentMethod.toLowerCase().includes("dinheiro") && (
                    <div>
                      <label htmlFor="cust-change" className={labelCls}>Troco para quanto?</label>
                      <input id="cust-change" aria-label="Troco para quanto, em reais" className={inputCls} value={changeFor} onChange={(e) => setChangeFor(e.target.value)} placeholder="Ex.: 50,00" inputMode="decimal" />
                    </div>
                  )}
                </div>

                {(store!.couponsTextEnabled || store!.loyaltyMode !== "desativado") && (
                <div className="mt-4 rounded-xl border border-[var(--border)] p-4">
                  {store!.couponsTextEnabled && (<>
                  <p className="font-display font-black">Cupom de desconto</p>
                  <div className="mt-2 flex gap-2">
                    <input aria-label="Código do cupom" {...FIELDS.validateCoupon.code} className={inputCls} value={couponInput} onChange={(e) => setCouponInput(e.target.value)} placeholder="Ex.: BEMVINDO10" />
                    <button type="button" className={btnGhost} onClick={() => void applyCoupon(couponInput)}>Aplicar</button>
                  </div>
                  {couponMsg && <p role="status" className="mt-2 text-sm font-semibold">{couponMsg}</p>}
                  </>)}
                  {store!.loyaltyMode === "fidelidade" && !feat?.hideCashbackTags && (<>
                  <p className="mt-3 font-display font-black">Fidelidade — seus pontos nesta loja</p>
                  <button type="button" className={`${btnGhost} mt-2`} onClick={() => void loadLoyalty()}>Ver meus pontos e recompensas</button>
                  {loyaltyMsg && <p role="status" className="mt-2 text-sm font-semibold">{loyaltyMsg}</p>}
                  {loyalty && loyalty.rewards.length > 0 && (
                    <ul className="mt-2 space-y-2">
                      {loyalty.rewards.map((r) => (
                        <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--surface-alt)] px-3 py-2 text-sm">
                          <span><strong>{r.name}</strong> · {r.pointsCost} pontos</span>
                          <button type="button" disabled={!loyalty.found || loyalty.points < r.pointsCost} onClick={() => void redeem(r.id)} className="rounded-lg bg-[var(--accent)] px-3 py-1.5 font-display text-xs font-black text-[var(--on-accent)] disabled:opacity-40">Trocar pontos</button>
                        </li>
                      ))}
                    </ul>
                  )}
                  {loyalty && loyalty.history.length > 0 && (
                    <ul className="mt-2 space-y-1 text-xs text-[var(--dim)]">
                      {loyalty.history.slice(0, 5).map((h, i) => (<li key={i} className="flex justify-between gap-2"><span>{new Date(h.createdAt).toLocaleDateString("pt-BR")} · {h.reason || h.kind}</span><strong>{h.pointsDelta >= 0 ? "+" : ""}{h.pointsDelta}</strong></li>))}
                    </ul>
                  )}
                  </>)}
                  {store!.loyaltyMode === "cashback" && !feat?.hideCashbackTags && (<>
                  <p className="mt-3 font-display font-black">Cashback — {store!.cashbackPercent}% de volta em cada pedido entregue</p>
                  <button type="button" className={`${btnGhost} mt-2`} onClick={() => void loadLoyalty()}>Ver meu saldo de cashback</button>
                  {loyaltyMsg && <p role="status" className="mt-2 text-sm font-semibold">{loyaltyMsg}</p>}
                  {loyalty?.found && loyalty.cashbackCents > 0 && (
                    <label className="mt-2 flex cursor-pointer items-center gap-3 rounded-lg bg-emerald-50 px-3 py-2.5 text-sm font-semibold text-emerald-900">
                      <input type="checkbox" checked={useCashback} onChange={(e) => setUseCashback(e.target.checked)} className="h-5 w-5 accent-emerald-600" />
                      Usar meu cashback de {fmt(loyalty.cashbackCents)} neste pedido
                    </label>
                  )}
                  </>)}
                </div>
                )}

                <dl className="mt-4 space-y-1 rounded-xl bg-[var(--surface-alt)] p-4 text-sm">
                  <div className="flex justify-between"><dt>Subtotal</dt><dd className="font-semibold">{fmt(subtotal)}</dd></div>
                  {couponDiscount > 0 && <div className="flex justify-between text-emerald-600"><dt>Desconto (cupom {couponApplied?.code})</dt><dd className="font-semibold">-{fmt(couponDiscount)}</dd></div>}
                  {cashbackDiscount > 0 && <div className="flex justify-between text-emerald-600"><dt>Cashback usado</dt><dd className="font-semibold">-{fmt(cashbackDiscount)}</dd></div>}
                  <div className="flex justify-between"><dt>{finalAddress ? "Entrega" : "Retirada"}</dt><dd className="font-semibold">{effectiveFee > 0 ? fmt(effectiveFee) : "Grátis"}</dd></div>
                  {nightSurcharge > 0 && <div className="flex justify-between"><dt>Adicional noturno</dt><dd className="font-semibold">{fmt(nightSurcharge)}</dd></div>}
                  {cityMinOrder > 0 && <div className="flex justify-between text-[var(--dim)]"><dt>Pedido mínimo{chosenDeliveryCity ? ` (${chosenDeliveryCity.label})` : ""}</dt><dd>{fmt(cityMinOrder)}</dd></div>}
                  <div className="flex justify-between border-t border-[var(--border)] pt-2 font-display text-base font-black"><dt>Total</dt><dd>{fmt(total)}</dd></div>
                </dl>

                {formError && <p role="alert" className="mt-3 text-sm font-semibold text-red-600 dark:text-red-400">{formError}</p>}
                {/* formNoValidate de propósito: as conferências de verdade deste formulário (nome, pedido mínimo, loja aprovada) são feitas no submitOrder, com o erro escrito em português na própria tela. A validação nativa do navegador bloqueava o envio por causa do campo OPCIONAL de cupom (obrigatório/mínimo no esquema do validateCoupon) — todo cliente sem cupom ficava travado numa dica genérica em inglês, sem conseguir pedir. Era um dos bloqueios do fluxo de pedido. */}
                <button type="submit" formNoValidate disabled={placeOrder.isPending || !store!.isOpen} className={`${btnPrimary} mt-4 w-full py-3.5 text-base`}>
                  {placeOrder.isPending ? "Enviando…" : paymentMethod.toLowerCase().includes("pix") && store?.mpPixConnected && store?.mpPixEnabled ? "Fazer pedido e pagar com Pix" : "Fazer pedido"}
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* -------------------------------- Store panel ------------------------------ */

type PanelScreen = "inicio" | "minhaslojas" | "equipe" | "pedidos" | "pdv" | "mesas" | "caixa" | "cardapio" | "pausar" | "estoque" | "cmv" | "disparos" | "cupons" | "fidelidade" | "marketing" | "relatorios" | "contas" | "mensalidade" | "config" | "impressoras" | "integracoes" | "suporte" | "parceiros" | "indicacoes" | "perfil" | "social" | "consultor" | "fechar" | "treinamento" | "sugestoes" | "meulink" | "atendimento" | "saude";

export const PANEL_TITLES: Record<PanelScreen, string> = {
  inicio: "Início",
  minhaslojas: "Minhas lojas",
  equipe: "Equipe e permissões",
  pedidos: "Pedidos",
  pdv: "PDV — novo pedido",
  mesas: "Mesas / Comandas",
  caixa: "Controle de Caixa",
  cardapio: "Editar Cardápio",
  pausar: "Pausar Itens",
  estoque: "Estoque",
  cmv: "CMV — Custo do produto",
  disparos: "Disparos WhatsApp",
  cupons: "Cupons de Desconto",
  fidelidade: "Fidelidade/Cashback",
  marketing: "Marketing",
  relatorios: "Relatórios",
  contas: "Contas a Pagar e Receber",
  mensalidade: "Pagamento Mensalidade",
  config: "Configurações",
  impressoras: "Configurações de Impressoras",
  integracoes: "Integrações / iFood",
  suporte: "Suporte",
  parceiros: "Parceiros",
  indicacoes: "Indicações",
  perfil: "Perfil do lojista",
  social: "Publicações / Rede social",
  consultor: "Consultor IA",
  meulink: "Meu Link",
  fechar: "Fechar Temporariamente",
  treinamento: "Treinamento",
  sugestoes: "Sugestões e Atualizações",
  atendimento: "Atendimento IA",
  saude: "Saúde do Sistema",
};

/** O que cada tela do painel exige da equipe. Dono abre tudo; gerente/
    funcionário só abre a tela se o dono liberou a permissão dela. */
export function canAccessScreen(access: PanelAccess, screen: PanelScreen): boolean {
  if (access.kind === "dono") return true;
  const has = (perm: StaffPermission) => access.staff.permissions.includes(perm);
  switch (screen) {
    case "inicio": case "suporte": case "treinamento": case "sugestoes": return true;
    case "minhaslojas": case "perfil": return false; // só o dono, em todas as lojas dele
    case "pedidos": case "atendimento": return has("pedidos");
    case "pdv": return has("pdv");
    case "mesas": return has("mesas");
    case "caixa": return has("caixa");
    case "cardapio": return has("cardapio");
    case "pausar": return has("cardapio") || has("estoque");
    case "estoque": return has("estoque");
    case "cmv": return has("financeiro"); // custo/margem: so dono ou quem ele liberar no financeiro
    case "disparos": case "cupons": case "fidelidade": case "marketing": case "social": case "parceiros": case "meulink": return has("marketing");
    case "relatorios": case "consultor": return has("relatorios");
    case "contas": case "indicacoes": return has("financeiro");
    case "mensalidade": return has("mensalidade");
    case "config": case "impressoras": case "integracoes": case "fechar": case "saude": return has("configuracoes");
    case "equipe": return has("equipe");
  }
}

export const CONFIG_SUB_TITLES: Record<ConfigSub, string> = {
  gerais: "Gerais", tipos: "Tipos de Pedido", opcionais: "Funcionalidades Opcionais", logo: "Logo e Design",
  redes: "Redes Sociais e Rastreamento", usuarios: "Equipe e permissões", motoboys: "Motoboys", horarios: "Horários de Funcionamento",
  agendamento: "Agendamento e Estimativas", descontos: "Descontos e Acréscimos", taxa: "Taxa de Entrega",
  pagamento: "Formas de Pagamento", ifood: "Integração iFood", food99: "Integração 99Food",
  entregas99: "Integração 99Entregas", api: "Integrações/API aberta", automacao: "Automação WhatsApp",
  nota: "Emissão de Nota Fiscal", bloquear: "Bloquear Cliente", mapamesas: "Mapa de Mesas",
};
export const RELATORIO_TITLES: Record<string, string> = {
  consultor: "Consultor IA", vendas: "Vendas", dre: "Receitas e Despesas (DRE)", clientes: "Meus Clientes",
  inativos: "Clientes sem pedir há 30 dias", fidelidade: "Adição pontos fidelidade", bairros: "Bairros/cidades",
  avaliacoes: "Avaliações", agendados: "Pedidos agendados", motoboys: "Taxas de Motoboys",
  cupons: "Cupons e Links de Desconto", inteligencia: "Inteligência de Dados", visitantes: "Número de Visitantes",
  fiado: "Fiado / À Receber", "itens-audit": "Itens editados ou removidos",
  "pagamento-audit": "Alterações de Formas de Pagamento", "materia-prima": "Custo matéria prima",
  anual: "Relatório Anual", lucratividade: "Relatório de Lucratividade",
};

/** Linha limpa de lista: ícone, nome e seta — um item por linha, igual aos prints. */
export function ListRow({ label, desc, onClick, icon }: { label: string; desc?: string; onClick: () => void; icon?: ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="flex w-full items-center gap-3 bg-white px-4 py-4 text-left text-[#14201b]">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#f3f3f0] text-[#14201b]">{icon ?? <Settings size={19} />}</span>
      <span className="min-w-0 flex-1">
        <span className="block font-display text-base font-bold leading-tight">{label}</span>
        {desc && <span className="block text-sm text-[#5c6b62]">{desc}</span>}
      </span>
      <ChevronRight size={20} className="shrink-0 text-[#5c6b62]" />
    </button>
  );
}

const ORDER_STATUS: { key: Exclude<Order["status"], "aguardando_pagamento">; label: string; next?: Exclude<Order["status"], "aguardando_pagamento">; nextLabel?: string }[] = [
  { key: "novo", label: "Recebido", next: "preparando", nextLabel: "Aceitar e preparar" },
  { key: "preparando", label: "Em preparação", next: "pronto", nextLabel: "Marcar pronto" },
  { key: "pronto", label: "Pronto", next: "saiu", nextLabel: "Saiu para entrega" },
  { key: "saiu", label: "Saiu para entrega", next: "entregue", nextLabel: "Marcar entregue" },
  { key: "entregue", label: "Entregue" },
  { key: "cancelado", label: "Cancelado" },
  { key: "recusado", label: "Recusado" },
];

function InicioTab({ store, menu, onNavigate, onLoja, access = OWNER_ACCESS }: { store: Store; menu: Menu | undefined; onNavigate: (k: PanelScreen) => void; onLoja: () => void; access?: PanelAccess }) {
  const onTab = onNavigate;
  const aiChats = useQuery({ queryKey: ["ai-chats", store.id], queryFn: () => api.listAiChats({ storeId: store.id }) });
  const aiWaiting = (aiChats.data?.chats ?? []).filter((c) => c.needsHuman).length;
  const health = useQuery({ queryKey: ["health-events", store.id], queryFn: () => api.listHealthEvents({ storeId: store.id }) });
  const healthOpen = (health.data?.events ?? []).filter((e) => e.status === "aberto").length;
  const qc = useQueryClient();
  const [copiedLink, setCopiedLink] = useState(false);
  const [copyMsg, setCopyMsg] = useState("");
  const [msg, setMsg] = useState("");
  const [busca, setBusca] = useState("");
  const [qrTarget, setQrTarget] = useState<{ title: string; url: string } | null>(null);
  const [qrUrl, setQrUrl] = useState("");
  const link = storeFullLink(store.slug);
  const mesaLink = `${link}?mesa=Mesa`;
  const [copiedMesa, setCopiedMesa] = useState(false);
  useEffect(() => {
    if (!qrTarget) return;
    let alive = true;
    QRCode.toDataURL(qrTarget.url, { width: 320, margin: 2 }).then((url) => { if (alive) setQrUrl(url); }).catch(() => { if (alive) setQrUrl(""); });
    return () => { alive = false; };
  }, [qrTarget]);
  const [showSchedule, setShowSchedule] = useState(false);
  const [schedScope, setSchedScope] = useState<"tudo" | "delivery" | "plataformas">(store.scheduledCloseScope);
  const [schedClose, setSchedClose] = useState(store.scheduledCloseAt ? store.scheduledCloseAt.slice(0, 16) : "");
  const [schedReopen, setSchedReopen] = useState(store.scheduledReopenAt ? store.scheduledReopenAt.slice(0, 16) : "");
  const [okMsg, setOkMsg] = useState("");
  type ChannelsArgs = { isOpen: boolean; deliveryOpen: boolean; onlineOpen: boolean; ifoodOpen: boolean; scheduledCloseAt?: string; scheduledReopenAt?: string; scheduledCloseScope?: "tudo" | "delivery" | "plataformas"; clearScheduledClose?: boolean };
  const channels = useMutation({
    mutationFn: async (a: ChannelsArgs) => api.setStoreChannels({ storeId: store.id, scheduledPause: store.scheduledPause, ...a }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["stores"] }); qc.invalidateQueries({ queryKey: ["menu", store.id] }); },
    onError: (e) => setMsg(e instanceof Error ? e.message : "Não foi possível atualizar a loja."),
  });
  const cur = { isOpen: store.isOpen, deliveryOpen: store.deliveryOpen, onlineOpen: store.onlineOpen, ifoodOpen: store.ifoodOpen };
  const doChannels = (a: ChannelsArgs, ok: string) => { setMsg(""); setOkMsg(ok); channels.mutate(a); };
  const fmtWhen = (iso: string) => iso ? new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
  const scopeLabel = (sc: string) => sc === "tudo" ? "Tudo" : sc === "delivery" ? "Delivery" : "MaiaFood + iFood";
  const itemCount = menu?.categories.reduce((s, c) => s + c.items.filter((i) => !i.deleted).length, 0) ?? store.itemCount;
  // Alerta no botão Estoque: insumo acabando (principal) + item pronto
  // controlado acabando (opcional, 5 ou menos, incl. zerado).
  const rawStock = useQuery({ queryKey: ["raw-materials", store.id], queryFn: () => api.listRawMaterials({ storeId: store.id }) });
  const lowRawCount = (rawStock.data?.materials ?? []).filter((m) => m.stockMilli !== null && m.stockMilli <= m.minStockMilli).length;
  const lowStockCount = lowRawCount + (menu?.categories.reduce((s, c) => s + c.items.filter((i) => !i.deleted && (i.stockControlled || i.stock !== null) && (i.stock ?? 0) <= 5).length, 0) ?? 0);
  const checklist: { label: string; done: boolean; action: () => void; cta: string }[] = [
    { label: "Nome, WhatsApp e cidade da loja confirmados", done: Boolean(store.name.trim() && store.whatsapp.trim() && store.city.trim()), action: () => onTab("config"), cta: "Conferir" },
    { label: "Horário de funcionamento", done: Boolean(store.hours.trim()), action: () => onTab("config"), cta: "Preencher" },
    { label: "Taxa de entrega definida (ou grátis, se você não cobra)", done: store.deliveryFeeCents > 0 || Boolean(store.hours.trim()) || store.minOrderCents > 0, action: () => onTab("config"), cta: "Definir" },
    { label: "Formas de pagamento", done: Boolean(store.paymentMethods.trim()), action: () => onTab("config"), cta: "Conferir" },
    { label: "Primeiro item do cardápio criado", done: itemCount > 0, action: () => onTab("cardapio"), cta: "Criar item" },
  ];
  const doneCount = checklist.filter((c) => c.done).length;
  const allDone = doneCount === checklist.length;

  type ColorBtn = { key: PanelScreen; label: string; icon: ReactNode; bg: string; text?: string; badge?: string; desktopOnly?: boolean };
  const groups: { title: string; desktopTitle: string; buttons: ColorBtn[] }[] = [
    { title: "Pedidos", desktopTitle: "Pedidos", buttons: [
      { key: "pedidos", label: "Pedidos", icon: <ShoppingBag size={22} />, bg: "#25b2be", badge: store.pendingOrders > 0 ? String(store.pendingOrders) : undefined },
      { key: "pdv", label: "PDV", icon: <Plus size={22} />, bg: "#dd3b3b" },
      { key: "mesas", label: "Mesas", icon: <LayoutDashboard size={22} />, bg: "#f59e0b" },
      { key: "caixa", label: "Caixa", icon: <Wallet size={22} />, bg: "#2c3e50" },
      { key: "pedidos", label: "KDS", icon: <Monitor size={22} />, bg: "#0ea5e9", desktopOnly: true },
      { key: "fechar", label: "Fechar", icon: <Power size={22} />, bg: "#2563eb", desktopOnly: true },
    ]},
    { title: "Marketing", desktopTitle: "Gestão", buttons: [
      { key: "fidelidade", label: "Fidelidade/ Cashback", icon: <Gift size={22} />, bg: "#14b8a6" },
      { key: "cupons", label: "Cupons de Desconto", icon: <Ticket size={22} />, bg: "#9333a6" },
      { key: "disparos", label: "Disparos WhatsApp", icon: <MessageCircle size={22} />, bg: "#22c55e" },
      { key: "atendimento", label: "Atendimento IA", icon: <Bot size={22} />, bg: "#7c3aed", badge: aiWaiting > 0 ? String(aiWaiting) : undefined },
      { key: "marketing", label: "Marketing - Outros", icon: <Megaphone size={22} />, bg: "#2c3e50" },
    ]},
    { title: "Gestão", desktopTitle: "Gestão", buttons: [
      { key: "cardapio", label: "Editar Cardápio", icon: <Pencil size={22} />, bg: "#333333" },
      { key: "pausar", label: "Pausar Itens", icon: <PauseCircle size={22} />, bg: "#333333" },
      { key: "estoque", label: "Estoque", icon: <Package size={22} />, bg: "#7e22ce", badge: lowStockCount > 0 ? String(lowStockCount) : undefined },
      { key: "cmv", label: "CMV", icon: <Calculator size={22} />, bg: "#b45309" },
      { key: "config", label: "Configurações", icon: <Settings size={22} />, bg: "#3b9eff" },
      { key: "minhaslojas", label: "Minhas lojas", icon: <MapPin size={22} />, bg: "#0e7490" },
      { key: "equipe", label: "Equipe", icon: <Users size={22} />, bg: "#0f766e" },
      { key: "relatorios", label: "Relatórios", icon: <TrendingUp size={22} />, bg: "#808080" },
      { key: "consultor", label: "Consultor IA", icon: <Bot size={22} />, bg: "#14b8a6" },
      { key: "saude", label: "Saúde do Sistema", icon: <HeartPulse size={22} />, bg: "#0e7490", badge: healthOpen > 0 ? String(healthOpen) : undefined },
      { key: "contas", label: "Contas a Pagar e Receber", icon: <Calculator size={22} />, bg: "#f59e0b" },
      { key: "fechar", label: "Fechar Temporariamente", icon: <Power size={22} />, bg: "#dd3b3b" },
    ]},
    { title: "Suporte", desktopTitle: "Suporte/Outros", buttons: [
      { key: "mensalidade", label: "Pagamento Mensalidade", icon: <Wallet size={22} />, bg: "#f59e0b" },
      { key: "suporte", label: "Suporte", icon: <MessageCircle size={22} />, bg: "#22c55e" },
      { key: "impressoras", label: "Impressoras", icon: <Printer size={22} />, bg: "#808080" },
      { key: "indicacoes", label: "Indique e ganhe", icon: <span className="font-display text-lg font-black">R$</span>, bg: "#fde047", text: "#14201b" },
      { key: "treinamento", label: "Treinamento", icon: <GraduationCap size={22} />, bg: "#9333a6" },
      { key: "sugestoes", label: "Sugestões e Atualizações", icon: <Lightbulb size={22} />, bg: "#808080" },
      { key: "parceiros", label: "Parceiros", icon: <Users size={22} />, bg: "#14b8a6" },
    ]},
  ];
  const norm = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const q = norm(busca.trim());
  // Grade única, sem títulos de grupo (Eduardo, 2026-12-15): todos os
  // botões juntos na mesma janela, na mesma ordem e cores de antes.
  // O título do grupo continua só por dentro, para a busca achar
  // "gestão"/"marketing" mesmo sem o nome na tela.
  const visibleButtons = groups.flatMap((g) => g.buttons.filter((b) => canAccessScreen(access, b.key) && (!q || norm(b.label).includes(q) || norm(g.title).includes(q))));
  const totalVisible = visibleButtons.length;

  const shareText = storeShareText(store.name, store.slug);
  const doCopyLink = async () => {
    const ok = await copyTextToClipboard(link);
    setCopiedLink(ok);
    setCopyMsg(ok ? "" : "A cópia automática foi bloqueada neste aparelho. A mensagem pronta está logo abaixo: toque nela, selecione tudo e copie — ou use o botão Compartilhar.");
  };
  const doShare = () => {
    void shareTextNative(`Cardápio da ${store.name} no MaiaFood`, shareText).then((r) => {
      if (r === "shared" || r === "cancelled") { setCopyMsg(""); return; }
      const copied = copyTextSync(shareText);
      setCopyMsg(copied
        ? "A folha de compartilhar não abre dentro deste aplicativo — já copiei a mensagem pronta da sua loja. Abra o WhatsApp, escolha a conversa e cole."
        : "A folha de compartilhar não abre dentro deste aplicativo e a cópia automática também foi bloqueada. Toque na mensagem pronta abaixo, selecione tudo e copie na mão.");
    });
  };

  const stars = [1, 2, 3, 4, 5];
  return (
    <section className="mt-4 space-y-3 lg:relative lg:left-1/2 lg:mt-2 lg:w-[min(78rem,calc(100vw_-_2.5rem))] lg:-translate-x-1/2 lg:space-y-2">
      {/* ===== PC/desktop compacto (celular não muda) ===== */}
      <div className="hidden items-center gap-4 rounded-xl bg-[#22384f] px-4 py-2 text-white lg:flex">
        <span className="font-display text-lg font-black">Maia<span className="text-[#f2a93b]">Food</span></span>
        <span className="min-w-0 flex-1 truncate text-center font-display text-base font-black uppercase tracking-wide underline underline-offset-4">{store.name}</span>
        <form className="flex items-center gap-2" onSubmit={(e) => e.preventDefault()}>
          <label htmlFor="home-busca-pc" className="sr-only">Pesquise a página</label>
          <input id="home-busca-pc" className="w-56 rounded-md border-0 bg-white px-3 py-1.5 text-sm text-[#14201b] placeholder:text-[#8a968e]" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Pesquise a página" />
          <button type="button" onClick={() => { setBusca(""); window.scrollTo({ top: 0, behavior: "smooth" }); }} className="rounded-md bg-white px-3 py-1.5 font-display text-sm font-bold text-[#22384f]">Início</button>
        </form>
      </div>
      <div className="hidden flex-wrap items-center gap-x-5 gap-y-1.5 rounded-xl border border-[#e7e7e0] bg-white px-4 py-2.5 text-sm lg:flex">
        <span className="flex items-center gap-2">
          <strong className="font-display">{store.name}</strong>
          {hasStaffPermission(access, "mensalidade") && (
          <button type="button" onClick={() => onNavigate("mensalidade")} className={`rounded px-2 py-0.5 text-xs font-bold text-white ${store.billingBlocked ? "bg-red-600" : "bg-[#d97757]"}`}>
            {store.billingBlocked ? "Mensalidade vencida" : `Mensalidade · ${store.tierLabel}`}
          </button>
          )}
          <span className={`rounded px-2 py-0.5 text-xs font-black text-white ${store.isOpen ? "bg-emerald-500" : "bg-red-600"}`}>{store.isOpen ? "Aberto!" : "Fechado!"}</span>
        </span>
        <button type="button" onClick={() => onNavigate("relatorios")} className="flex items-center gap-1.5" aria-label="Ver avaliações da loja">
          {stars.map((n) => <Star key={n} size={15} className="text-[#0ea5e9]" fill={store.ratingAvg !== null && n <= Math.round(store.ratingAvg) ? "currentColor" : "none"} />)}
          <span className="font-bold">{store.ratingAvg !== null ? store.ratingAvg.toLocaleString("pt-BR", { minimumFractionDigits: 1 }) : "—"}</span>
          <span className="text-[#2563eb] underline underline-offset-2">(ver avaliações{store.ratingCount > 0 ? ` · ${store.ratingCount}` : ""})</span>
        </button>
        {hasStaffPermission(access, "financeiro") && (
        <span className="ml-auto flex items-center gap-2">
          <span>Faturamento do mês: <strong>{fmt(store.monthSalesCents)}</strong> · {store.monthOrdersCount} pedidos</span>
          <button type="button" onClick={() => onNavigate("relatorios")} className="rounded-md bg-[#0284c7] px-3 py-1.5 font-display text-sm font-bold text-white">Ver resumo mensal</button>
        </span>
        )}
      </div>
      <div className="hidden space-y-1.5 rounded-xl border border-[#e7e7e0] bg-white px-4 py-3 text-sm lg:block">
        <div className="flex items-center gap-3">
          <span className="w-64 shrink-0">Link cardápio delivery/retirada:</span>
          <button type="button" onClick={onLoja} className="min-w-0 flex-1 truncate text-left font-semibold text-[#2563eb] underline underline-offset-2">https://{link}</button>
          <button type="button" onClick={() => { void doCopyLink(); }} className="shrink-0 rounded-md border border-[#d8d8d2] px-3 py-1.5 font-display font-bold">{copiedLink ? "Link copiado!" : "Copiar LINK"}</button>
          <button type="button" onClick={() => setQrTarget({ title: "QR Code do cardápio", url: link })} className="shrink-0 rounded-md border border-[#d8d8d2] px-3 py-1.5 font-display font-bold">QR Code do cardápio</button>
        </div>
        <div className="flex items-center gap-3">
          <span className="w-64 shrink-0">Link cardápio mesa:</span>
          <span className="min-w-0 flex-1 truncate font-semibold text-[#2563eb] underline underline-offset-2">https://{mesaLink}</span>
          <button type="button" onClick={() => { void copyTextToClipboard(mesaLink).then(setCopiedMesa); }} className="shrink-0 rounded-md border border-[#d8d8d2] px-3 py-1.5 font-display font-bold">{copiedMesa ? "Link copiado!" : "Copiar LINK"}</button>
          <button type="button" onClick={() => setQrTarget({ title: "QR Code cardápio mesa", url: mesaLink })} className="shrink-0 rounded-md border border-[#d8d8d2] px-3 py-1.5 font-display font-bold">QR Code cardápio mesa</button>
        </div>
        <p className="text-xs text-[#5c6b62]">O link de mesa identifica o pedido como de mesa. Para um QR por mesa com o número dela, use Marketing - Outros → QR Code Mesa.</p>
        <div className="flex flex-wrap items-center gap-3 border-t border-[#eeeeea] pt-2.5">
          <span className="flex items-center gap-2"><Printer size={16} /> Impressão automática: <strong>{store.autoPrint ? "ligada" : "desligada"}</strong>
            <button type="button" onClick={() => onNavigate("impressoras")} className="rounded-md border border-[#d8d8d2] px-2.5 py-1 font-display font-bold">Configurar</button>
          </span>
          <button type="button" onClick={() => onNavigate("pdv")} className="rounded-md bg-[#f2a93b] px-3 py-1.5 font-display font-black text-[#14201b]">PDV Lateral</button>
          <span className="ml-auto text-xs text-[#5c6b62]">App lojista/garçom/motoboy: em breve na Play Store — por enquanto, maiafood.com.br no navegador do celular.</span>
        </div>
      </div>

      {/* Topo igual ao print: nome + Aberto!/Fechado!, link embaixo tocável (celular) */}
      <div className="rounded-2xl border border-[#e7e7e0] bg-white p-4 lg:hidden">
        <div className="flex items-center gap-2">
          <h2 className="min-w-0 flex-1 truncate font-display text-2xl font-black leading-tight">{store.name}</h2>
          <span className={`shrink-0 rounded-lg px-3 py-1.5 font-display text-base font-black text-white ${store.isOpen ? "bg-emerald-500" : "bg-red-600"}`}>{store.isOpen ? "Aberto!" : "Fechado!"}</span>
        </div>
        <button type="button" onClick={onLoja} aria-label={`Abrir o cardápio da loja ${store.name} pelo link ${link}`} className="mt-1 block max-w-full truncate text-left text-lg font-semibold text-[#2563eb] underline underline-offset-2">
          {link}
        </button>
        <div className="mt-3 flex items-stretch gap-2">
          <button type="button" onClick={() => { void doCopyLink(); }} className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#1a1a1a] px-3 py-3 font-display text-base font-bold text-white">
            <Copy size={19} /> {copiedLink ? "Link copiado!" : "Copiar Link"}
          </button>
          <button type="button" onClick={() => { void doShare(); }} className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#1faa55] px-3 py-3 font-display text-base font-bold text-white">
            <MessageCircle size={19} /> Compartilhar
          </button>
          <button type="button" onClick={() => setQrTarget({ title: "QR Code da sua loja", url: link })} aria-label="Ver QR Code da loja" className="flex w-12 items-center justify-center rounded-xl bg-[#1a1a1a] text-white">
            <QrCode size={22} />
          </button>
        </div>
        <div className="mt-3 flex flex-wrap gap-1.5 text-xs font-bold">
          <span className={`rounded-full px-2.5 py-1 ${store.deliveryOpen ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"}`}>Delivery {store.deliveryOpen ? "aberto" : "fechado"}</span>
          <span className={`rounded-full px-2.5 py-1 ${store.onlineOpen ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"}`}>MaiaFood {store.onlineOpen ? "aberto" : "fechado"}</span>
          <span className={`rounded-full px-2.5 py-1 ${store.ifoodOpen ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"}`}>iFood {store.ifoodOpen ? "aberto" : "fechado"}{store.ifoodStatus !== "conectado" ? " (não conectado)" : ""}</span>
        </div>
      </div>
      {store.hoursOpen === false && store.manualIsOpen && <p role="status" className="rounded-xl bg-amber-50 px-3 py-2.5 text-sm font-semibold text-amber-900">Fora do horário de funcionamento{store.hoursLabel ? ` (${store.hoursLabel})` : ""} — o cliente não pede pelo cardápio agora; abre sozinho no horário. O PDV manual continua lançando.</p>}
      {msg && <p role="alert" className="text-sm font-semibold text-red-600">{msg}</p>}
      {okMsg && !msg && <p role="status" className="rounded-xl bg-emerald-50 px-3 py-2.5 text-sm font-semibold text-emerald-900">{okMsg}</p>}
      {copyMsg && <p role="status" className="rounded-xl bg-emerald-50 px-3 py-2.5 text-sm font-semibold text-emerald-900">{copyMsg}</p>}

      {/* Fechamentos igual ao print — efeito real nos pedidos */}
      {hasStaffPermission(access, "configuracoes") && (
      <div className="space-y-2 lg:grid lg:grid-cols-4 lg:gap-2 lg:space-y-0">
        <button type="button" disabled={channels.isPending} onClick={() => store.isOpen ? doChannels({ isOpen: false, deliveryOpen: false, onlineOpen: false, ifoodOpen: false, clearScheduledClose: true }, "Loja fechada: tudo parado (delivery, mesa, retirada, MaiaFood e iFood).") : doChannels({ isOpen: true, deliveryOpen: true, onlineOpen: true, ifoodOpen: true, clearScheduledClose: true }, "Loja aberta: tudo funcionando de novo.")} className="flex w-full items-center gap-3 rounded-xl bg-[#dd3b3b] px-4 py-4 text-left font-display text-lg lg:px-3 lg:py-2 lg:text-sm font-bold text-white disabled:opacity-50">
          <Home size={22} className="shrink-0" /><span className="flex-1">{store.isOpen ? "Fechar Tudo" : "Abrir Tudo"}</span><ChevronRight size={22} />
        </button>
        <button type="button" disabled={channels.isPending} onClick={() => doChannels({ ...cur, isOpen: true, deliveryOpen: !store.deliveryOpen, clearScheduledClose: store.scheduledCloseActive }, store.deliveryOpen ? "Delivery fechado — mesa e retirada continuam funcionando." : "Delivery aberto de novo.")} className="flex w-full items-center gap-3 rounded-xl bg-[#f59e0b] px-4 py-4 text-left font-display text-lg lg:px-3 lg:py-2 lg:text-sm font-bold text-white disabled:opacity-50">
          <Home size={22} className="shrink-0" />
          <span className="flex-1">{store.deliveryOpen ? "Fechar Delivery" : "Abrir Delivery"}<span className="block text-sm font-semibold opacity-95">(mesa e retirada continuam funcionando)</span></span>
          <ChevronRight size={22} />
        </button>
        <button type="button" disabled={channels.isPending} onClick={() => { const open = !(store.onlineOpen && store.ifoodOpen); doChannels({ ...cur, isOpen: true, onlineOpen: open, ifoodOpen: open, clearScheduledClose: store.scheduledCloseActive }, open ? "MaiaFood e iFood abertos de novo." : "MaiaFood e iFood fechados — mesa, retirada e PDV continuam."); }} className="flex w-full items-center gap-3 rounded-xl bg-[#2c3e50] px-4 py-4 text-left font-display text-lg lg:px-3 lg:py-2 lg:text-sm font-bold text-white disabled:opacity-50">
          <Store size={22} className="shrink-0" /><span className="flex-1">{store.onlineOpen && store.ifoodOpen ? "Fechar MaiaFood + iFood" : "Abrir MaiaFood + iFood"}</span><ChevronRight size={22} />
        </button>
        <button type="button" onClick={() => setShowSchedule((v) => !v)} aria-expanded={showSchedule} className="flex w-full items-center gap-3 rounded-xl bg-[#3b9eff] px-4 py-4 text-left font-display text-lg lg:px-3 lg:py-2 lg:text-sm font-bold text-white">
          <Clock size={22} className="shrink-0" /><span className="flex-1">Agendar Fechamento</span><ChevronRight size={22} className={showSchedule ? "rotate-90" : ""} />
        </button>
        {store.scheduledCloseAt && (
          <p role="status" className="rounded-xl bg-blue-50 px-3 py-2.5 text-sm font-semibold text-blue-900">
            {store.scheduledCloseActive ? "Fechamento agendado valendo agora" : "Fechamento agendado"}: {scopeLabel(store.scheduledCloseScope)} fecha {fmtWhen(store.scheduledCloseAt)}{store.scheduledReopenAt ? ` e reabre ${fmtWhen(store.scheduledReopenAt)}` : " (sem reabertura automática)"}.
          </p>
        )}
        {showSchedule && (
          <form className="space-y-3 rounded-2xl border border-[#e7e7e0] bg-white p-4" onSubmit={(e) => { e.preventDefault(); if (!schedClose) { setMsg("Escolha o dia e a hora do fechamento."); return; } doChannels({ ...cur, scheduledCloseAt: new Date(schedClose).toISOString(), scheduledReopenAt: schedReopen ? new Date(schedReopen).toISOString() : "", scheduledCloseScope: schedScope }, `Fechamento agendado: ${scopeLabel(schedScope)} fecha ${fmtWhen(new Date(schedClose).toISOString())}${schedReopen ? ` e reabre ${fmtWhen(new Date(schedReopen).toISOString())}` : ""}.`); }}>
            <div>
              <label htmlFor="agendar-alcance" className="text-sm font-semibold">O que vai fechar?</label>
              <select id="agendar-alcance" className="mt-1 w-full rounded-xl border border-[#d8d8d2] bg-white px-3 py-3 text-base" value={schedScope} onChange={(e) => setSchedScope(e.target.value as "tudo" | "delivery" | "plataformas")}>
                <option value="tudo">Tudo (loja inteira)</option>
                <option value="delivery">Só o Delivery (mesa e retirada continuam)</option>
                <option value="plataformas">MaiaFood + iFood (mesa, retirada e PDV continuam)</option>
              </select>
            </div>
            <div>
              <label htmlFor="agendar-fecha" className="text-sm font-semibold">Fecha em</label>
              <input id="agendar-fecha" type="datetime-local" required className="mt-1 w-full rounded-xl border border-[#d8d8d2] bg-white px-3 py-3 text-base" value={schedClose} onChange={(e) => setSchedClose(e.target.value)} />
            </div>
            <div>
              <label htmlFor="agendar-reabre" className="text-sm font-semibold">Reabre em (opcional)</label>
              <input id="agendar-reabre" type="datetime-local" className="mt-1 w-full rounded-xl border border-[#d8d8d2] bg-white px-3 py-3 text-base" value={schedReopen} onChange={(e) => setSchedReopen(e.target.value)} />
              <p className="mt-1 text-xs text-[#5c6b62]">Sem reabertura, fica fechado até você abrir no botão aqui em cima.</p>
            </div>
            <button type="submit" disabled={channels.isPending} className="w-full rounded-xl bg-[#3b9eff] px-4 py-3.5 font-display font-black text-white disabled:opacity-50">Salvar agendamento</button>
            {store.scheduledCloseAt && (
              <button type="button" disabled={channels.isPending} onClick={() => { setSchedClose(""); setSchedReopen(""); doChannels({ ...cur, clearScheduledClose: true }, "Agendamento cancelado."); }} className="w-full rounded-xl border border-[#d8d8d2] bg-white px-4 py-3 font-display font-bold text-[#14201b] disabled:opacity-50">Cancelar agendamento</button>
            )}
          </form>
        )}
      </div>

      )}
      {qrTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label="QR Code da loja">
          <div className="w-full max-w-xs rounded-3xl bg-white p-5 text-center text-[#14201b]">
            <h3 className="font-display text-lg font-black">{qrTarget.title}</h3>
            <p className="mt-1 text-sm text-[#5c6b62]">Este QR Code guarda o link da sua loja. Dentro do MaiaFood, quem abrir cai direto no seu cardápio.</p>
            {qrUrl
              ? <img src={qrUrl} alt={`QR Code do cardápio de ${store.name}`} className="mx-auto mt-3 h-56 w-56" />
              : <p className="mt-3 py-10 text-sm text-[#5c6b62]">Gerando o QR Code…</p>}
            <p className="mt-2 break-all text-sm font-bold">{qrTarget.url}</p>
            <div className="mt-3 flex gap-2">
              <button type="button" onClick={() => { void doCopyLink(); }} className="flex-1 rounded-xl bg-[#1a1a1a] px-3 py-3 font-display font-bold text-white">{copiedLink ? "Link copiado!" : "Copiar Link"}</button>
              <button type="button" onClick={() => setQrTarget(null)} className="flex-1 rounded-xl border border-[#d8d8d2] px-3 py-3 font-display font-bold">Fechar</button>
            </div>
            {copyMsg && <p role="status" className="mt-2 text-left text-sm font-semibold text-amber-700">{copyMsg}</p>}
          </div>
        </div>
      )}

      {/* Buscar Funcionalidade */}
      <form className="flex items-stretch gap-2 lg:hidden" onSubmit={(e) => e.preventDefault()}>
        <label htmlFor="home-busca" className="sr-only">Buscar Funcionalidade</label>
        <input id="home-busca" className="min-w-0 flex-1 rounded-xl border border-[#d8d8d2] bg-white px-4 py-3 text-base text-[#14201b] placeholder:text-[#8a968e]" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar Funcionalidade" />
        <button type="submit" aria-label="Buscar" className="flex w-12 items-center justify-center rounded-xl bg-[#2c3e50] text-white"><Search size={21} /></button>
      </form>

      {/* Grade colorida única — todos os botões juntos, sem títulos */}
      {totalVisible === 0 && <p className="rounded-2xl border border-dashed border-[#d8d8d2] p-5 text-center text-[#5c6b62]">Nenhuma funcionalidade encontrada para “{busca}”. Limpe a busca para ver tudo de novo.</p>}
      <div className="grid grid-cols-2 items-stretch gap-2 rounded-2xl border border-[#e7e7e0] bg-white p-2.5 lg:flex lg:flex-wrap lg:gap-1.5 lg:rounded-xl lg:px-4 lg:py-3">
        {visibleButtons.map((b) => (
          <button key={b.key + b.label} type="button" onClick={() => onNavigate(b.key)} style={{ backgroundColor: b.bg, color: b.text ?? "#ffffff" }} className={`relative min-h-[64px] w-full items-center gap-2 rounded-xl px-2.5 py-2.5 text-left shadow-sm lg:min-h-9 lg:w-auto lg:rounded-md lg:px-3 lg:py-1.5 ${b.desktopOnly ? "hidden lg:flex" : "flex"}`}>
            <span className="shrink-0 lg:scale-75">{b.icon}</span>
            <span className="min-w-0 flex-1 text-center font-display text-[15px] font-bold leading-tight lg:flex-none lg:text-sm">{b.label}</span>
            {b.badge && <span className="absolute -right-1 -top-1 flex h-6 min-w-6 items-center justify-center rounded-full bg-[#d92323] px-1.5 text-xs font-black text-white ring-2 ring-white">{b.badge}</span>}
          </button>
        ))}
      </div>

      {/* Resumo rápido da loja: vendas são financeiro — equipe só vê se o dono liberou */}
      {hasStaffPermission(access, "financeiro") && (
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-2xl border border-[#e7e7e0] bg-white p-3">
          <p className="font-display text-lg font-black leading-tight">{fmt(store.todaySalesCents)}</p>
          <p className="text-[11px] font-semibold leading-tight text-[#5c6b62]">Hoje · {store.todayOrdersCount} pedidos</p>
        </div>
        <div className="rounded-2xl border border-[#e7e7e0] bg-white p-3">
          <p className="font-display text-lg font-black leading-tight">{fmt(store.monthSalesCents)}</p>
          <p className="text-[11px] font-semibold leading-tight text-[#5c6b62]">Mês ({store.billingMonthLabel}) · {store.monthOrdersCount} pedidos</p>
        </div>
        <div className="rounded-2xl bg-[#14201b] p-3 text-white">
          <p className="font-display text-lg font-black leading-tight">{store.monthOrdersCount > 0 ? fmt(Math.round(store.monthSalesCents / store.monthOrdersCount)) : "—"}</p>
          <p className="mt-0.5 text-[11px] leading-tight opacity-85">Ticket médio do mês</p>
        </div>
      </div>

      )}
      {access.kind === "dono" && !allDone && (
        <details className="rounded-2xl border-2 border-[#d92323] bg-white p-4">
          <summary className="cursor-pointer font-display font-black">Primeiros passos — deixe sua loja pronta ({doneCount} de {checklist.length})</summary>
          <ul className="mt-3 space-y-2">
            {checklist.map((c) => (
              <li key={c.label} className="flex items-center gap-3 rounded-xl bg-[#f6f6f3] px-3 py-2.5">
                <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${c.done ? "bg-emerald-600 text-white" : "border-2 border-[#d8d8d2] text-transparent"}`}><Check size={15} /></span>
                <span className={`flex-1 text-sm font-semibold ${c.done ? "text-[#5c6b62] line-through" : ""}`}>{c.label}</span>
                {!c.done && <button type="button" onClick={c.action} className="rounded-lg bg-[#d92323] px-3 py-2 text-sm font-bold text-white">{c.cta}</button>}
              </li>
            ))}
          </ul>
        </details>
      )}


      {/* Mais da sua loja — funções que não estão na grade do print */}
      {!q && (
        <div>
          <h3 className="mb-2 font-display text-sm font-black uppercase tracking-wide text-[#5c6b62]">Mais da sua loja</h3>
          <div className="divide-y divide-[#eeeeea] overflow-hidden rounded-2xl border border-[#e7e7e0] bg-white">
            {canAccessScreen(access, "meulink") && <ListRow label="Meu Link" desc={`Seu link: ${storeFullLink(store.slug)} — copiar, compartilhar, QR Code e trocar o final`} icon={<Link2 size={19} />} onClick={() => onNavigate("meulink")} />}
            {canAccessScreen(access, "integracoes") && <ListRow label="Integrações / iFood" desc="Configurar a integração com o iFood" icon={<Link2 size={19} />} onClick={() => onNavigate("integracoes")} />}
            {canAccessScreen(access, "social") && <ListRow label="Publicações / Rede social" desc="Publique fotos, promoções e novidades para seus clientes" icon={<Megaphone size={19} />} onClick={() => onNavigate("social")} />}
            {canAccessScreen(access, "perfil") && <ListRow label="Perfil do lojista" desc="Seus dados, senha e status da loja" icon={<Users size={19} />} onClick={() => onNavigate("perfil")} />}
          </div>
        </div>
      )}
    </section>
  );
}

function MeuLinkTab({ store, stores, onLoja }: { store: Store; stores: Store[]; onLoja: () => void }) {
  const qc = useQueryClient();
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedMsg, setCopiedMsg] = useState(false);
  const [copyMsg, setCopyMsg] = useState("");
  const [qrUrl, setQrUrl] = useState("");
  const [draft, setDraft] = useState(store.slug);
  const [msg, setMsg] = useState("");
  const [ok, setOk] = useState("");
  const link = storeFullLink(store.slug);

  useEffect(() => { setDraft(store.slug); }, [store.slug]);
  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(link, { width: 320, margin: 2 }).then((url) => { if (alive) setQrUrl(url); }).catch(() => { if (alive) setQrUrl(""); });
    return () => { alive = false; };
  }, [link]);

  const normalized = draft.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim().replace(/\s+/g, "-").replace(/[^a-z0-9-]+/g, "").replace(/-{2,}/g, "-").replace(/^-+|-+$/g, "");
  const conflict = normalized && normalized !== store.slug ? stores.find((s) => s.id !== store.id && slugKey(s.slug) === slugKey(normalized)) : undefined;
  const tooShort = normalized.length > 0 && normalized.length < 3;
  const tooLong = normalized.length > 40;
  const changed = normalized !== store.slug;

  const save = useMutation({
    mutationFn: async () => api.updateStoreSlug({ storeId: store.id, slug: draft }),
    onSuccess: (r) => { setOk(`Pronto! Seu link agora é ${storeFullLink(r.slug)}.`); setMsg(""); qc.invalidateQueries({ queryKey: ["stores"] }); qc.invalidateQueries({ queryKey: ["menu", store.id] }); },
    onError: (e) => { setOk(""); setMsg(e instanceof Error ? e.message : "Não foi possível salvar o link."); },
  });

  const shareText = storeShareText(store.name, store.slug);
  const waShareHref = `https://wa.me/?text=${encodeURIComponent(shareText)}`;
  const doCopy = async (text: string, which: "link" | "msg") => {
    const ok = await copyTextToClipboard(text);
    if (which === "link") setCopiedLink(ok); else setCopiedMsg(ok);
    setCopyMsg(ok ? "" : "A cópia automática foi bloqueada neste aparelho. Toque no campo da mensagem pronta abaixo, selecione tudo e copie na mão — ou use o Compartilhar.");
  };
  const doShare = () => {
    void shareTextNative(`Cardápio da ${store.name} no MaiaFood`, shareText).then((r) => {
      if (r === "shared" || r === "cancelled") { setCopyMsg(""); return; }
      const copied = copyTextSync(shareText);
      setCopiedMsg(copied);
      setCopyMsg(copied
        ? "A folha de compartilhar não abre dentro deste aplicativo — já copiei a mensagem pronta da sua loja. Abra o WhatsApp, escolha a conversa e cole."
        : "A folha de compartilhar não abre dentro deste aplicativo e a cópia automática também foi bloqueada. Toque na mensagem pronta abaixo, selecione tudo e copie na mão.");
    });
  };

  return (
    <section className="mt-5 max-w-2xl space-y-4">
      <p className="text-sm text-[#5c6b62]">Este é o link da sua loja no MaiaFood, criado automaticamente do nome dela quando ela foi cadastrada. É ele que você manda para os seus clientes pedirem.</p>

      <div className="rounded-2xl border border-[#e7e7e0] bg-white p-4">
        <p className="text-xs font-black uppercase tracking-wide text-[#5c6b62]">Seu link — toque para entrar no cardápio</p>
        <button type="button" onClick={onLoja} aria-label={`Abrir o cardápio da loja ${store.name} pelo link ${link}`} className="mt-1 flex w-full items-center gap-2 text-left">
          <span className="min-w-0 break-all font-display text-2xl font-black text-[#14201b] underline decoration-[#d92323] decoration-2 underline-offset-4">{link}</span>
          <ExternalLink size={22} className="shrink-0 text-[#d92323]" />
        </button>
        <p className="mt-1 text-xs font-semibold text-[#d92323]">Toque no link para abrir seu cardápio agora →</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" onClick={() => { void doCopy(link, "link"); }} className="inline-flex items-center gap-2 rounded-xl bg-[#1a1a1a] px-4 py-3 font-display font-bold text-white">
            <Copy size={17} /> {copiedLink ? "Link copiado!" : "Copiar Link"}
          </button>
          <button type="button" onClick={() => { void doShare(); }} className="inline-flex items-center gap-2 rounded-xl bg-[#1faa55] px-4 py-3 font-display font-bold text-white">
            <Share2 size={17} /> Compartilhar
          </button>
          <a href={waShareHref} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-xl bg-[#1faa55] px-4 py-3 font-display font-bold text-white">
            <MessageCircle size={17} /> WhatsApp
          </a>
          <button type="button" onClick={onLoja} className="inline-flex items-center gap-2 rounded-xl border border-[#d8d8d2] bg-white px-4 py-3 font-display font-bold text-[#14201b]">
            <ExternalLink size={17} /> Abrir meu cardápio
          </button>
        </div>
        {copyMsg && <p role="status" className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800">{copyMsg}</p>}
        <div className="mt-4 border-t border-[#eeeeea] pt-4">
          <label htmlFor="meulink-msg-pronta" className="text-xs font-black uppercase tracking-wide text-[#5c6b62]">Mensagem pronta que vai para o cliente</label>
          <textarea id="meulink-msg-pronta" readOnly rows={3} value={shareText} onFocus={(e) => e.target.select()} className="mt-1.5 w-full rounded-xl border border-[#d8d8d2] bg-[#f6f6f3] px-3 py-2.5 text-sm text-[#14201b] outline-none" />
          <button type="button" onClick={() => { void doCopy(shareText, "msg"); }} className="mt-2 inline-flex items-center gap-2 rounded-xl border border-[#d8d8d2] bg-white px-3 py-2.5 font-display text-sm font-bold text-[#14201b]">
            <Copy size={16} /> {copiedMsg ? "Mensagem copiada!" : "Copiar a mensagem inteira"}
          </button>
          <p className="mt-2 text-xs text-[#5c6b62]">Se a cópia automática não funcionar no seu aparelho, toque na mensagem, selecione tudo e copie na mão — ela já vai com o seu link dentro.</p>
        </div>
        <div className="mt-4 flex flex-col items-center gap-2 border-t border-[#eeeeea] pt-4 text-center">
          {qrUrl
            ? <img src={qrUrl} alt={`QR Code do link da loja ${store.name}`} className="h-48 w-48" />
            : <p className="py-8 text-sm text-[#5c6b62]">Gerando o QR Code…</p>}
          <p className="text-sm text-[#5c6b62]">QR Code do seu link — dentro do MaiaFood, ele abre direto o seu cardápio.</p>
        </div>
      </div>

      {store.approvalStatus !== "aprovada" && (
        <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-4" role="status">
          <p className="font-display font-black">Seu link já existe, mas a loja ainda não recebe pedidos por ele</p>
          <p className="mt-1 text-sm text-[#5c6b62]">{store.approvalStatus === "aguardando" ? "Sua loja está aguardando a aprovação do Maia Food. Quem abrir o link vê o aviso de aguardando aprovação; os pedidos começam depois que o administrador aprovar." : store.approvalStatus === "recusada" ? "Sua loja foi recusada pelo Maia Food. Quem abrir o link vê o aviso e não consegue pedir." : "Sua loja está suspensa no Maia Food. Quem abrir o link vê o aviso e não consegue pedir."}</p>
        </div>
      )}

      <form className="rounded-2xl border border-[#e7e7e0] bg-white p-4" onSubmit={(e) => { e.preventDefault(); if (changed && !conflict && !tooShort && !tooLong) save.mutate(); }}>
        <h3 className="font-display text-lg font-black">Trocar o final do meu link</h3>
        <p className="mt-1 text-sm text-[#5c6b62]">Use o nome da sua loja, sem espaços nem acentos, com hífen entre as palavras — por exemplo: <strong>pizzaria-do-bairro</strong>. Cada loja tem um final só seu: se outra loja já usar o final que você quer, aparece o aviso aqui.</p>
        <label htmlFor="meu-link-final" className="mt-3 block text-sm font-semibold">Final do link</label>
        <div className="mt-1 flex items-stretch overflow-hidden rounded-xl border border-[#d8d8d2] bg-white focus-within:border-[#d92323]">
          <span className="flex items-center bg-[#f6f6f3] px-3 font-display text-base font-black text-[#5c6b62]">maiafood.com.br/</span>
          <input id="meu-link-final" {...FIELDS.updateStoreSlug.slug} className="min-w-0 flex-1 px-3 py-3 text-base text-[#14201b] outline-none" value={draft} onChange={(e) => { setDraft(e.target.value); setOk(""); }} placeholder="nome-da-sua-loja" autoCapitalize="none" autoCorrect="off" />
        </div>
        {normalized && normalized !== draft.trim().toLowerCase() && <p className="mt-1 text-xs text-[#5c6b62]">Vai ficar assim: <strong>{storeFullLink(normalized)}</strong> (espaços e acentos são retirados automaticamente).</p>}
        {conflict && <p role="alert" className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">Este final já está em uso pela loja {conflict.name}. Escolha outro final para o seu link.</p>}
        {tooShort && !conflict && <p role="alert" className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">O final precisa de pelo menos 3 letras ou números.</p>}
        {tooLong && !conflict && <p role="alert" className="mt-2 rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">O final pode ter no máximo 40 caracteres.</p>}
        {changed && !conflict && !tooShort && !tooLong && <p className="mt-2 rounded-xl bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-700">Final disponível! Seu link vai ficar {storeFullLink(normalized)}.</p>}
        {!changed && <p className="mt-2 text-sm text-[#5c6b62]">Este já é o final atual do seu link.</p>}
        {msg && <p role="alert" className="mt-2 text-sm font-semibold text-red-600">{msg}</p>}
        {ok && <p role="status" className="mt-2 text-sm font-semibold text-emerald-600">{ok}</p>}
        <button type="submit" disabled={!changed || Boolean(conflict) || tooShort || tooLong || save.isPending} className="mt-3 w-full rounded-xl bg-[#d92323] px-4 py-3.5 font-display font-black text-white disabled:opacity-40">
          {save.isPending ? "Salvando…" : "Salvar novo final do link"}
        </button>
        <p className="mt-2 text-xs text-[#5c6b62]">Atenção: se trocar o final, o link antigo para de abrir a sua loja. Avise seus clientes e passe a usar o link novo.</p>
      </form>

      <div className="rounded-2xl border border-[#e7e7e0] bg-[#f6f6f3] p-4">
        <p className="font-display font-black">Como o link funciona hoje</p>
        <p className="mt-1 text-sm text-[#5c6b62]">{LINK_STATUS_NOTE}</p>
      </div>
    </section>
  );
}

function ConsultorTab({ store, menu, onNavigate }: { store: Store; menu: Menu | undefined; onNavigate: (k: PanelScreen) => void }) {
  const itemCount = menu?.categories.reduce((s, c) => s + c.items.filter((i) => !i.deleted).length, 0) ?? store.itemCount;
  const pausedCount = menu?.categories.reduce((s, c) => s + c.items.filter((i) => !i.deleted && !i.available).length, 0) ?? 0;
  const ticket = store.monthOrdersCount > 0 ? Math.round(store.monthSalesCents / store.monthOrdersCount) : 0;
  const tips: { text: string; cta: string; go: PanelScreen }[] = [];
  if (itemCount === 0) tips.push({ text: "Sua loja ainda não tem itens no cardápio. Crie o primeiro item para começar a vender.", cta: "Criar item", go: "cardapio" });
  if (pausedCount > 0) tips.push({ text: `Você tem ${pausedCount} ${pausedCount === 1 ? "item pausado" : "itens pausados"}. Confira se algum já pode voltar a vender.`, cta: "Ver itens pausados", go: "pausar" });
  if (store.pendingOrders > 0) tips.push({ text: `Há ${store.pendingOrders} ${store.pendingOrders === 1 ? "pedido novo esperando" : "pedidos novos esperando"} aceitação. Responder rápido aumenta a chance do cliente voltar.`, cta: "Ver pedidos", go: "pedidos" });
  if (!store.loyaltyEnabled && store.loyaltyMode === "desativado") tips.push({ text: "Fidelidade/Cashback está desligado. Ativar faz o cliente voltar para gastar os pontos.", cta: "Ativar fidelidade", go: "fidelidade" });
  if (store.todayOrdersCount === 0) tips.push({ text: "Nenhum pedido hoje ainda. Um disparo de WhatsApp no horário de pico costuma movimentar a loja.", cta: "Fazer um disparo", go: "disparos" });
  tips.push({ text: "Descrições de item geradas com IA já estão no formulário do item (Editar Cardápio → item → Gerar com IA).", cta: "Abrir cardápio", go: "cardapio" });
  return (
    <section className="mt-5 max-w-2xl space-y-3">
      <p className="text-sm text-[#5c6b62]">Dicas do Consultor IA a partir dos números reais da sua loja — sem inventar vendas nem clientes.</p>
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-2xl border border-[#e7e7e0] bg-white p-3"><p className="font-display text-lg font-black">{fmt(store.monthSalesCents)}</p><p className="text-[11px] font-semibold text-[#5c6b62]">Vendas do mês</p></div>
        <div className="rounded-2xl border border-[#e7e7e0] bg-white p-3"><p className="font-display text-lg font-black">{ticket > 0 ? fmt(ticket) : "—"}</p><p className="text-[11px] font-semibold text-[#5c6b62]">Ticket médio do mês</p></div>
        <div className="rounded-2xl border border-[#e7e7e0] bg-white p-3"><p className="font-display text-lg font-black">{itemCount}</p><p className="text-[11px] font-semibold text-[#5c6b62]">Itens no cardápio</p></div>
      </div>
      {tips.map((t) => (
        <div key={t.text} className="flex flex-wrap items-center gap-3 rounded-2xl border border-[#e7e7e0] bg-white p-4">
          <Bot size={22} className="shrink-0 text-[#14b8a6]" />
          <p className="min-w-0 flex-1 text-sm font-semibold">{t.text}</p>
          <button type="button" onClick={() => onNavigate(t.go)} className="rounded-lg bg-[#14b8a6] px-3 py-2 text-sm font-bold text-white">{t.cta}</button>
        </div>
      ))}
      <p className="text-xs text-[#5c6b62]">O consultor completo com conversa por IA entra num próximo módulo. Por enquanto, os relatórios completos estão na tela Relatórios.</p>
      <button type="button" onClick={() => onNavigate("relatorios")} className={btnGhost}>Abrir Relatórios</button>
    </section>
  );
}

function FecharTab({ store }: { store: Store }) {
  const qc = useQueryClient();
  const [msg, setMsg] = useState("");
  const [ok, setOk] = useState("");
  const channels = useMutation({
    mutationFn: async (a: { isOpen: boolean; deliveryOpen: boolean; onlineOpen?: boolean; ifoodOpen?: boolean; clearScheduledClose?: boolean }) => api.setStoreChannels({ storeId: store.id, scheduledPause: store.scheduledPause, ...a }),
    onSuccess: () => { setOk("Pronto — o status da loja foi atualizado."); qc.invalidateQueries({ queryKey: ["stores"] }); qc.invalidateQueries({ queryKey: ["menu", store.id] }); },
    onError: (e) => setMsg(e instanceof Error ? e.message : "Não foi possível atualizar a loja."),
  });
  return (
    <section className="mt-5 max-w-2xl space-y-3">
      <p className="text-sm text-[#5c6b62]">Só fechar e reabrir aqui: feche a loja inteira, só o delivery, ou agende um fechamento (férias, feriado).</p>
      <div className={`rounded-2xl border-2 p-4 ${store.isOpen ? "border-emerald-200 bg-emerald-50" : "border-red-200 bg-red-50"}`}>
        <p className="font-display font-black">{store.isOpen ? "Sua loja está aberta agora" : "Sua loja está fechada agora"}</p>
        <p className="mt-1 text-sm text-[#5c6b62]">Delivery: {store.deliveryOpen ? "aberto" : "fechado"}{store.scheduledPause ? ` · Fechamento agendado: ${store.scheduledPause}` : ""}</p>
      </div>
      {msg && <p role="alert" className="text-sm font-semibold text-red-600">{msg}</p>}
      {ok && <p role="status" className="text-sm font-semibold text-emerald-600">{ok}</p>}
      <div className="grid gap-2">
        <button type="button" disabled={channels.isPending} onClick={() => { setMsg(""); setOk(""); channels.mutate({ isOpen: false, deliveryOpen: false }); }} className="rounded-xl bg-[#dd3b3b] px-4 py-3.5 text-left font-display font-bold text-white">Fechar a loja temporariamente<span className="block text-xs font-semibold opacity-90">para tudo: delivery, mesa e retirada</span></button>
        <button type="button" disabled={channels.isPending} onClick={() => { setMsg(""); setOk(""); channels.mutate({ isOpen: true, deliveryOpen: false }); }} className="rounded-xl bg-amber-500 px-4 py-3.5 text-left font-display font-bold text-white">Fechar só o delivery<span className="block text-xs font-semibold opacity-90">mesa e retirada continuam funcionando</span></button>
        <button type="button" disabled={channels.isPending} onClick={() => { setMsg(""); setOk(""); channels.mutate({ isOpen: true, deliveryOpen: store.deliveryOpen, onlineOpen: false, ifoodOpen: false }); }} className="rounded-xl bg-[#2c3e50] px-4 py-3.5 text-left font-display font-bold text-white">Fechar MaiaFood + iFood<span className="block text-xs font-semibold opacity-90">mesa, retirada e PDV continuam funcionando</span></button>
        <button type="button" disabled={channels.isPending} onClick={() => { setMsg(""); setOk(""); channels.mutate({ isOpen: true, deliveryOpen: true, onlineOpen: true, ifoodOpen: true, clearScheduledClose: true }); }} className="rounded-xl bg-emerald-600 px-4 py-3.5 text-left font-display font-bold text-white">Reabrir tudo</button>
      </div>
      <p className="text-sm text-[#5c6b62]">Para agendar um fechamento com data e hora (férias, feriado), use <strong>Agendar Fechamento</strong> no Início do painel, logo abaixo do nome da loja.</p>
    </section>
  );
}

/* --------------------- Atendimento IA (tela do lojista) --------------------- */

export function AtendimentoIaTab({ store, onLoja }: { store: Store; onLoja: () => void }) {
  const qc = useQueryClient();
  const [enabled, setEnabled] = useState(store.aiSupportEnabled);
  const [welcome, setWelcome] = useState(store.aiWelcomeMessage);
  const [rules, setRules] = useState(store.aiHandoffRules);
  const [msg, setMsg] = useState("");
  const [selectedChat, setSelectedChat] = useState<number | null>(null);
  const chats = useQuery({ queryKey: ["ai-chats", store.id], queryFn: () => api.listAiChats({ storeId: store.id }), refetchInterval: 10000 });
  const detail = useQuery({ queryKey: ["ai-chat-detail", store.id, selectedChat], queryFn: () => api.getAiChatMessages({ storeId: store.id, chatId: selectedChat ?? 0 }), enabled: selectedChat !== null });
  const save = useMutation({
    mutationFn: async () => api.saveAiSupportConfig({ storeId: store.id, enabled, welcomeMessage: welcome.trim(), handoffRules: rules.trim() }),
    onSuccess: () => { setMsg("Configuração do Atendimento IA salva."); qc.invalidateQueries({ queryKey: ["stores"] }); qc.invalidateQueries({ queryKey: ["menu", store.id] }); },
    onError: (e) => setMsg(e instanceof Error ? e.message : "Não foi possível salvar agora."),
  });
  const handled = useMutation({
    mutationFn: async (chatId: number) => api.markAiChatHandled({ storeId: store.id, chatId }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["ai-chats", store.id] }); qc.invalidateQueries({ queryKey: ["ai-chat-detail", store.id, selectedChat] }); },
    onError: (e) => setMsg(e instanceof Error ? e.message : "Não foi possível marcar como atendido."),
  });
  const waiting = (chats.data?.chats ?? []).filter((c) => c.needsHuman).length;

  return (
    <section className="mt-4 space-y-4">
      <div>
        <p className="mt-1 text-sm text-[#5c6b62]">O atendimento virtual da sua loja, dentro do MaiaFood: responde o cliente com o seu cardápio, seus preços e o status real dos pedidos dele, monta o pedido pela conversa e cria o pedido de verdade no seu painel. Quando não souber — ou o cliente pedir uma pessoa — ele chama você e mostra a conversa inteira aqui.</p>
        <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800">Por enquanto ele atende só dentro do MaiaFood. Responder direto no WhatsApp do cliente depende da integração oficial do WhatsApp Business, que ainda não está conectada — nada é fingido como enviado.</p>
      </div>

      <div className="rounded-2xl border border-[#e7e7e0] bg-white p-4">
        <h3 className="font-display text-lg font-black">Configuração</h3>
        <label className="mt-3 flex cursor-pointer items-center gap-3 rounded-xl border border-[#e7e7e0] px-4 py-3">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} className="h-6 w-6 shrink-0 accent-[#7c3aed]" aria-label="Ligar o Atendimento IA da loja" />
          <span><strong className="block font-display">Atendimento IA ligado</strong><span className="text-sm text-[#5c6b62]">Desligado, o botão de conversa some da página da sua loja.</span></span>
        </label>
        <div className="mt-3">
          <label htmlFor="ai-welcome" className={labelCls}>Mensagem de boas-vindas</label>
          <textarea id="ai-welcome" {...FIELDS.saveAiSupportConfig.welcomeMessage} rows={3} className={inputCls} value={welcome} onChange={(e) => setWelcome(e.target.value)} placeholder={`Ex.: Olá! Sou o atendimento virtual da ${store.name}. Posso mostrar o cardápio, montar seu pedido e acompanhar seu pedido. Como posso ajudar?`} />
          <p className="mt-1 text-xs text-[#5c6b62]">Se deixar vazio, o MaiaFood usa uma mensagem padrão com o nome da sua loja.</p>
        </div>
        <div className="mt-3">
          <label htmlFor="ai-rules" className={labelCls}>Quando a IA deve chamar você (atendimento humano)</label>
          <textarea id="ai-rules" {...FIELDS.saveAiSupportConfig.handoffRules} rows={3} className={inputCls} value={rules} onChange={(e) => setRules(e.target.value)} placeholder="Ex.: pedidos acima de R$ 200; encomendas para festa; qualquer reclamação; cliente pedindo desconto fora de cupom." />
          <p className="mt-1 text-xs text-[#5c6b62]">Além das suas regras, a IA sempre chama você quando: o cliente pede para falar com uma pessoa, reclama de um pedido, quer cancelar ou alterar um pedido já feito, ou ela não entende o que o cliente quer.</p>
        </div>
        {msg && <p role="status" className="mt-2 text-sm font-semibold">{msg}</p>}
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" disabled={save.isPending} onClick={() => { setMsg(""); save.mutate(); }} className="rounded-xl bg-[#7c3aed] px-4 py-3 font-display font-bold text-white disabled:opacity-50">{save.isPending ? "Salvando…" : "Salvar configuração"}</button>
          <button type="button" onClick={onLoja} className={btnGhost}>Ver como o cliente vê (abrir minha loja)</button>
        </div>
      </div>

      <div className="rounded-2xl border border-[#e7e7e0] bg-white p-4">
        <h3 className="font-display text-lg font-black">Conversas dos clientes {waiting > 0 && <span className="ml-1 rounded-full bg-[#d92323] px-2.5 py-0.5 text-sm font-black text-white">{waiting} chamando você</span>}</h3>
        {chats.isPending && <p className="mt-2 text-sm text-[#5c6b62]">Carregando conversas…</p>}
        {chats.data && chats.data.chats.length === 0 && <p className="mt-2 text-sm text-[#5c6b62]">Nenhuma conversa ainda. Quando um cliente falar com o atendimento na página da sua loja, a conversa aparece aqui.</p>}
        <ul className="mt-2 divide-y divide-[#eeeeea]">
          {(chats.data?.chats ?? []).map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => setSelectedChat(selectedChat === c.id ? null : c.id)} className="flex w-full items-start gap-3 px-1 py-3 text-left" aria-expanded={selectedChat === c.id}>
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <strong className="font-display">{c.customerName || "Cliente"}</strong>
                    {c.customerPhone && <span className="text-xs font-semibold text-[#5c6b62]">{c.customerPhone}</span>}
                    {c.needsHuman && <span className="rounded-full bg-[#d92323] px-2 py-0.5 text-[11px] font-black text-white">CHAMOU VOCÊ</span>}
                  </span>
                  <span className="mt-0.5 block truncate text-sm text-[#5c6b62]">{c.lastMessage || "—"}</span>
                  {c.needsHuman && c.handoffReason && <span className="mt-0.5 block text-xs font-bold text-[#d92323]">Motivo: {c.handoffReason}</span>}
                  <span className="mt-0.5 block text-xs text-[#5c6b62]">{c.messageCount} mensagens · última em {new Date(c.updatedAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</span>
                </span>
                <ChevronDown size={18} className={`mt-1 shrink-0 text-[#5c6b62] ${selectedChat === c.id ? "rotate-180" : ""}`} />
              </button>
              {selectedChat === c.id && (
                <div className="pb-4 pl-1 pr-1">
                  {detail.isPending && <p className="text-sm text-[#5c6b62]">Carregando a conversa…</p>}
                  {detail.data && (
                    <>
                      <div className="grid max-h-80 gap-2 overflow-y-auto rounded-2xl bg-[#f6f6f3] p-3">
                        {detail.data.messages.map((m) => (
                          <div key={m.id} className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm leading-snug ${m.role === "cliente" ? "justify-self-end bg-[#7c3aed] text-white" : "justify-self-start bg-white text-[#14201b] border border-[#e7e7e0]"}`}>
                            <span className="mb-0.5 block text-[10px] font-black uppercase tracking-wide opacity-70">{m.role === "cliente" ? (detail.data.customerName || "Cliente") : "Atendimento IA"}</span>
                            {m.text}
                          </div>
                        ))}
                      </div>
                      {detail.data.needsHuman && (
                        <button type="button" disabled={handled.isPending} onClick={() => handled.mutate(c.id)} className="mt-2 rounded-xl bg-emerald-600 px-4 py-2.5 font-display text-sm font-bold text-white disabled:opacity-50">
                          <Check size={16} className="mr-1 inline" /> Já atendi — marcar como atendido
                        </button>
                      )}
                      <p className="mt-2 text-xs text-[#5c6b62]">Os pedidos que a IA cria aparecem em Pedidos, como qualquer pedido — lá você aceita, corrige ou cancela normalmente.</p>
                    </>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/* --------------------- Saúde do Sistema (tela do lojista) --------------------- */

type HealthEvent = ApiResponse<typeof api, "listHealthEvents">["events"][number];

export function HealthEventCard({ ev, onResolve, onOpenRef, showStore }: { ev: HealthEvent; onResolve?: () => void; onOpenRef?: () => void; showStore?: boolean }) {
  const sev = ev.severity === "critico"
    ? { label: "Importante", cls: "bg-red-100 text-red-800" }
    : ev.severity === "alerta"
      ? { label: "Atenção", cls: "bg-amber-100 text-amber-900" }
      : { label: "Informação", cls: "bg-sky-100 text-sky-900" };
  const status = ev.status === "corrigido"
    ? { label: "Corrigido sozinho", cls: "bg-emerald-100 text-emerald-800" }
    : ev.status === "resolvido"
      ? { label: "Resolvido", cls: "bg-emerald-100 text-emerald-800" }
      : { label: "Esperando você", cls: "bg-[#14201b] text-white" };
  return (
    <article className="rounded-2xl border border-[#e7e7e0] bg-white p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-black ${sev.cls}`}>{sev.label}</span>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-black ${status.cls}`}>{status.label}</span>
        {showStore && ev.storeName && <span className="text-xs font-bold text-[#5c6b62]">{ev.storeName}</span>}
        <span className="ml-auto text-xs text-[#5c6b62]">{new Date(ev.createdAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</span>
      </div>
      <h4 className="mt-2 font-display font-black leading-tight">{ev.title}</h4>
      {ev.detail && <p className="mt-1 text-sm text-[#5c6b62]">{ev.detail}</p>}
      {ev.actionTaken && <p className="mt-2 rounded-xl bg-[#f6f6f3] px-3 py-2 text-sm"><strong>{ev.status === "corrigido" ? "O que foi feito: " : "O que fazer: "}</strong>{ev.actionTaken}</p>}
      {(onResolve || onOpenRef) && ev.status === "aberto" && (
        <div className="mt-3 flex flex-wrap gap-2">
          {onOpenRef && <button type="button" onClick={onOpenRef} className="rounded-xl bg-[#0e7490] px-3.5 py-2.5 font-display text-sm font-bold text-white">Abrir onde resolve</button>}
          {onResolve && <button type="button" onClick={onResolve} className="rounded-xl border border-[#d8d8d2] px-3.5 py-2.5 font-display text-sm font-bold">Marcar como resolvido</button>}
        </div>
      )}
    </article>
  );
}

export function SaudeTab({ store, onNavigate }: { store: Store; onNavigate: (k: PanelScreen) => void }) {
  const qc = useQueryClient();
  const check = useQuery({ queryKey: ["health-check", store.id], queryFn: () => api.runHealthCheck({ storeId: store.id }) });
  const resolve = useMutation({
    mutationFn: async (eventId: number) => api.resolveHealthEvent({ eventId, storeId: store.id }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["health-check", store.id] }); qc.invalidateQueries({ queryKey: ["health-events", store.id] }); },
  });
  const openRef = (ev: HealthEvent) => {
    if (ev.refType === "item") onNavigate("cardapio");
    else if (ev.refType === "pedido") onNavigate("pedidos");
    else if (ev.refType === "chat") onNavigate("atendimento");
    else onNavigate("config");
  };
  const events = check.data?.events ?? [];
  const open = events.filter((e) => e.status === "aberto");
  const fixedTotal = events.filter((e) => e.status === "corrigido").length;
  return (
    <section className="mt-4 space-y-4">
      <div>
        <p className="mt-1 text-sm text-[#5c6b62]">A IA de monitoramento confere sua loja por dentro: pedidos travados, item sem preço, item sem grupo, estoque errado, loja fechada com pedido andando, total que não confere e cliente esperando no Atendimento IA. O que é seguro, ela corrige sozinha e registra aqui — <strong>sem nunca apagar pedido, cliente, item ou configuração</strong>. O que precisa da sua decisão, ela só avisa e sugere o caminho.</p>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <div className="rounded-2xl border border-[#e7e7e0] bg-white p-3 text-center">
          <p className="font-display text-2xl font-black">{check.isPending ? "…" : open.length}</p>
          <p className="text-[11px] font-semibold leading-tight text-[#5c6b62]">Avisos esperando você</p>
        </div>
        <div className="rounded-2xl border border-[#e7e7e0] bg-white p-3 text-center">
          <p className="font-display text-2xl font-black">{check.isPending ? "…" : fixedTotal}</p>
          <p className="text-[11px] font-semibold leading-tight text-[#5c6b62]">Corrigidos sozinhos (histórico)</p>
        </div>
        <div className="rounded-2xl border border-[#e7e7e0] bg-white p-3 text-center">
          <p className="font-display text-2xl font-black">{check.data ? check.data.fixedNow : "…"}</p>
          <p className="text-[11px] font-semibold leading-tight text-[#5c6b62]">Corrigidos nesta verificação</p>
        </div>
      </div>
      <button type="button" disabled={check.isFetching} onClick={() => { void check.refetch(); }} className="w-full rounded-xl bg-[#0e7490] px-4 py-3.5 font-display text-base font-black text-white disabled:opacity-50">
        {check.isFetching ? "Verificando sua loja…" : "Verificar agora"}
      </button>
      {check.isError && <p role="alert" className="text-sm font-semibold text-red-600">Não foi possível verificar agora. Toque em "Verificar agora" para tentar de novo.</p>}
      {check.data && open.length === 0 && (
        <p className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 font-display font-bold text-emerald-900">Tudo certo por aqui: nenhum problema aberto na sua loja nesta verificação.</p>
      )}
      {open.length > 0 && (
        <div className="space-y-3">
          <h3 className="font-display text-lg font-black">Precisa da sua atenção</h3>
          {open.map((ev) => (<HealthEventCard key={ev.id} ev={ev} onResolve={() => resolve.mutate(ev.id)} onOpenRef={() => openRef(ev)} />))}
        </div>
      )}
      {events.filter((e) => e.status !== "aberto").length > 0 && (
        <div className="space-y-3">
          <h3 className="font-display text-lg font-black">Histórico — corrigidos e resolvidos</h3>
          {events.filter((e) => e.status !== "aberto").map((ev) => (<HealthEventCard key={ev.id} ev={ev} />))}
        </div>
      )}
      <p className="text-xs text-[#5c6b62]">A verificação roda quando você abre esta tela e quando toca em "Verificar agora". Nenhuma correção automática apaga dados: as únicas correções sozinhas são pausar um item quebrado (sem preço ou sem grupo) e zerar um estoque negativo — tudo registrado acima, e você desfaz quando quiser no cardápio.</p>
    </section>
  );
}

/* --------------- Saúde do Sistema (administrador geral) --------------- */

export function SaudeGeralSection() {
  const qc = useQueryClient();
  const [ran, setRan] = useState(false);
  const check = useQuery({ queryKey: ["health-platform"], queryFn: () => api.runPlatformHealthCheck({ adminToken: readOwnerToken() }), enabled: ran });
  const events = useQuery({ queryKey: ["health-events-all"], queryFn: () => api.listHealthEvents({ storeId: null, adminToken: readOwnerToken() }) });
  const resolve = useMutation({
    mutationFn: async (eventId: number) => api.resolveHealthEvent({ eventId, storeId: null, adminToken: readOwnerToken() }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["health-events-all"] }); qc.invalidateQueries({ queryKey: ["health-platform"] }); },
  });
  const shown = (ran && check.data ? check.data.events : events.data?.events) ?? [];
  const open = shown.filter((e) => e.status === "aberto");
  return (
    <section className="mt-6 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
      <h2 className="flex items-center gap-2 font-display text-xl font-black"><HeartPulse size={21} className="text-[#0e7490]" /> Saúde do Sistema — todas as lojas</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">A IA de monitoramento confere todas as lojas: pedidos travados, itens sem preço, loja fechada com pedidos e o resto. Ela corrige sozinha só o que é seguro (sem apagar nada) e registra tudo aqui e no painel de cada lojista.</p>
      <button type="button" disabled={check.isFetching} onClick={() => { setRan(true); void check.refetch(); }} className="mt-3 rounded-xl bg-[#0e7490] px-4 py-3 font-display font-bold text-white disabled:opacity-50">
        {check.isFetching ? "Verificando todas as lojas…" : "Verificar todas as lojas agora"}
      </button>
      {ran && check.data && (
        <ul className="mt-3 divide-y divide-[var(--border)]">
          {check.data.stores.map((s) => (
            <li key={s.storeId} className="flex flex-wrap items-center gap-2 py-2 text-sm">
              <strong className="font-display">{s.storeName}</strong>
              <span className={s.openCount === 0 ? "font-semibold text-emerald-700" : "font-semibold text-amber-700"}>{s.openCount === 0 ? "Tudo certo" : `${s.openCount} ${s.openCount === 1 ? "aviso aberto" : "avisos abertos"}${s.criticalCount > 0 ? ` (${s.criticalCount} importante${s.criticalCount > 1 ? "s" : ""})` : ""}`}</span>
              {s.fixedNow > 0 && <span className="font-semibold text-emerald-700">· {s.fixedNow} corrigido(s) agora</span>}
            </li>
          ))}
        </ul>
      )}
      {open.length > 0 && (
        <div className="mt-4 space-y-3">
          <h3 className="font-display font-black">Avisos abertos em todas as lojas ({open.length})</h3>
          {open.slice(0, 20).map((ev) => (<HealthEventCard key={ev.id} ev={ev} showStore onResolve={() => resolve.mutate(ev.id)} />))}
        </div>
      )}
      {!check.isFetching && open.length === 0 && (
        <p className="mt-3 text-sm font-semibold text-emerald-700">Nenhum aviso aberto no momento.</p>
      )}
    </section>
  );
}

/**
 * Aviso de mensalidade no painel (pedido do Eduardo, 2026-12-13): o lojista
 * vê no painel que a mensalidade está para vencer dia 10, com o valor e o
 * botão para Suporte > Pagamento Mensalidade. Dias 11-12 viram aviso de
 * tolerância; do dia 13 em diante, o aviso de loja bloqueada. Sem fatura
 * em aberto (paga ou faixa grátis), nenhum banner aparece.
 */
function MensalidadeBanner({ storeId, onOpen }: { storeId: number; onOpen: () => void }) {
  const q = useQuery({
    queryKey: ["mensalidade-notice", storeId],
    queryFn: () => api.getMensalidadeNotice({ storeId }),
    refetchInterval: 60_000,
  });
  const notice = q.data;
  if (!notice || notice.phase === "nenhuma") return null;
  const due = notice.dueDate ? new Date(`${notice.dueDate}T12:00:00`) : null;
  const dueDay = due ? due.getDate() : 10;
  const toleranceEndDay = due ? new Date(due.getFullYear(), due.getMonth(), due.getDate() + 2).getDate() : 12;
  const extra = notice.openCount > 1 ? ` (${notice.openCount} faturas em aberto, ${fmt(notice.totalAmountCents)} no total)` : "";
  // Quadradinho VERMELHO bem visível no topo do painel (especificação do
  // Eduardo, 2026-12-13), tocável inteiro: leva para Suporte > Pagamento
  // Mensalidade. Sem fatura em aberto, nada aparece (phase "nenhuma" acima).
  const text = notice.phase === "bloqueado"
    ? `⚠️ Loja bloqueada por mensalidade vencida — venceu dia ${dueDay} (${fmt(notice.amountCents)})${extra}. Toque para pagar e liberar.`
    : notice.phase === "tolerancia"
      ? `⚠️ Sua mensalidade venceu dia ${dueDay} (${fmt(notice.amountCents)})${extra} — tolerância até dia ${toleranceEndDay}, depois bloqueia. Toque para pagar.`
      : `⚠️ Sua mensalidade está para vencer — vencimento dia ${dueDay} (${fmt(notice.amountCents)})${extra}. Toque para pagar.`;
  return (
    <button
      type="button"
      onClick={onOpen}
      role={notice.phase === "vence" ? "status" : "alert"}
      aria-label={`${text} Abrir Pagamento Mensalidade.`}
      className="mt-4 flex w-full items-center gap-3 rounded-2xl border-2 border-red-700 bg-red-600 p-4 text-left text-white shadow-sm"
    >
      <Wallet size={24} className="shrink-0" />
      <span className="min-w-0 flex-1 font-display font-black leading-snug">{text}</span>
      <span className="shrink-0 rounded-xl bg-white px-3 py-2 font-display text-sm font-black text-red-700">Pagar</span>
    </button>
  );
}

/**
 * Minhas lojas (multicidade): todas as lojas do mesmo dono num lugar só —
 * achar pela busca/cidade, ver aberta/fechada, pendentes e vendas, trocar
 * de loja com um toque e criar outra loja (outra cidade) já com os dados dele.
 */
function MinhasLojasTab({ store, onSelectStore, onLoja }: {
  store: Store;
  onSelectStore: (id: number) => void;
  onLoja: (id: number) => void;
}) {
  const mine = useQuery({ queryKey: ["my-stores", store.id], queryFn: () => api.listMyStores({ storeId: store.id }) });
  const [search, setSearch] = useState("");
  const [creating, setCreating] = useState(false);
  const all = mine.data?.stores ?? [store];
  const q = foldText(search.trim());
  const visible = all.filter((st) => !q || foldText(st.name).includes(q) || foldText(st.cityLabel).includes(q) || foldText(st.segment).includes(q) || foldText(st.slug).includes(q));
  const byCity = new Map<string, Store[]>();
  for (const st of visible) {
    const key = st.cityLabel || "Sem cidade cadastrada";
    byCity.set(key, [...(byCity.get(key) ?? []), st]);
  }
  const totalPending = all.reduce((sum, st) => sum + st.pendingOrders, 0);
  const totalToday = all.reduce((sum, st) => sum + st.todaySalesCents, 0);
  const totalMonth = all.reduce((sum, st) => sum + st.monthSalesCents, 0);
  return (
    <section className="mt-5 space-y-4">
      <div className="rounded-2xl border border-[#e7e7e0] bg-white p-4">
        <p className="font-display text-lg font-black">
          {all.length === 1 ? "Você tem 1 loja no MaiaFood" : `Você tem ${all.length} lojas no MaiaFood`}
        </p>
        <p className="mt-1 text-sm text-[#5c6b62]">
          Todas as suas lojas juntas aqui: toque em <strong>Abrir painel</strong> para trocar de loja sem sair e sem digitar senha de novo.
          {all.length > 1 ? ` Hoje: ${fmt(totalToday)} · Mês: ${fmt(totalMonth)} · ${totalPending} pedido${totalPending === 1 ? "" : "s"} pendente${totalPending === 1 ? "" : "s"} somando todas.` : " Tem loja em outra cidade? Crie abaixo com o mesmo e-mail e a mesma senha — ela entra nesta lista."}
        </p>
        <div className="mt-3 max-w-md">
          <label htmlFor="my-stores-search" className={labelCls}>Buscar minha loja ou cidade</label>
          <input id="my-stores-search" className={inputCls} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Ex.: Rolândia, nome da loja…" />
        </div>
      </div>
      {mine.isPending && <p className="text-[#5c6b62]">Carregando suas lojas…</p>}
      {!mine.isPending && visible.length === 0 && (
        <p role="status" className="rounded-xl bg-[#f6f6f3] px-4 py-3 font-semibold">Nenhuma loja sua com “{search.trim()}”. Apague a busca para ver todas.</p>
      )}
      {[...byCity.entries()].map(([cityLabel, cityStores]) => (
        <div key={cityLabel}>
          <h3 className="flex items-center gap-1.5 font-display text-base font-black"><MapPin size={17} /> {cityLabel} <span className="text-sm font-bold text-[#5c6b62]">· {cityStores.length} {cityStores.length === 1 ? "loja" : "lojas"}</span></h3>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            {cityStores.map((st) => (
              <article key={st.id} className={`rounded-2xl border-2 bg-white p-4 ${st.id === store.id ? "border-[var(--accent)]" : "border-[#e7e7e0]"}`}>
                <div className="flex items-start justify-between gap-2">
                  <h4 className="font-display text-lg font-black">{st.name}</h4>
                  <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-black ${st.isOpen ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"}`}>{st.isOpen ? "Aberta" : "Fechada"}</span>
                </div>
                <p className="mt-0.5 text-sm font-semibold text-[#5c6b62]">{st.segment}{st.cityLabel ? ` · ${st.cityLabel}` : " · sem cidade cadastrada"}</p>
                <p className="mt-1 break-all text-sm font-semibold text-[var(--accent)]">{storeFullLink(st.slug)}</p>
                <dl className="mt-2 grid grid-cols-3 gap-2 text-center text-sm">
                  <div className="rounded-xl bg-[#f6f6f3] px-2 py-2"><dt className="text-xs font-bold text-[#5c6b62]">Pendentes</dt><dd className="font-display font-black">{st.pendingOrders}</dd></div>
                  <div className="rounded-xl bg-[#f6f6f3] px-2 py-2"><dt className="text-xs font-bold text-[#5c6b62]">Hoje</dt><dd className="font-display font-black">{fmt(st.todaySalesCents)}</dd></div>
                  <div className="rounded-xl bg-[#f6f6f3] px-2 py-2"><dt className="text-xs font-bold text-[#5c6b62]">Mês</dt><dd className="font-display font-black">{fmt(st.monthSalesCents)}</dd></div>
                </dl>
                {st.approvalStatus !== "aprovada" && <p className="mt-2 text-sm font-bold text-red-700">Marketplace: {st.approvalStatus === "aguardando" ? "aguardando aprovação" : st.approvalStatus === "recusada" ? "recusada" : "suspensa"}</p>}
                {!st.city && <p className="mt-2 rounded-xl bg-yellow-50 px-3 py-2 text-sm font-semibold text-yellow-900">Sem cidade cadastrada: ela não aparece no marketplace por cidade. Abra o painel dela e preencha em Configurações → Gerais.</p>}
                <div className="mt-3 flex flex-wrap gap-2">
                  {st.id === store.id ? (
                    <span className="inline-flex items-center rounded-xl bg-[var(--accent)] px-4 py-2.5 font-display text-sm font-black text-[var(--on-accent)]">Você está nesta loja</span>
                  ) : (
                    <button type="button" onClick={() => onSelectStore(st.id)} className="rounded-xl bg-[var(--accent)] px-4 py-2.5 font-display text-sm font-black text-[var(--on-accent)]">Abrir painel</button>
                  )}
                  <button type="button" onClick={() => onLoja(st.id)} className={btnGhost}>Ver cardápio</button>
                </div>
              </article>
            ))}
          </div>
        </div>
      ))}
      <div className="rounded-2xl border-2 border-dashed border-[#d8d8d2] bg-white p-4">
        <p className="font-display font-black">Outra loja sua, em outra cidade?</p>
        <p className="mt-1 text-sm text-[#5c6b62]">Crie com o mesmo e-mail, CPF/CNPJ e a mesma senha — ela nasce aprovada, com link próprio, e entra nesta lista para você trocar entre todas.</p>
        {!creating ? (
          <button type="button" onClick={() => setCreating(true)} className={`${btnPrimary} mt-3`}><Plus size={18} /> Criar outra loja</button>
        ) : (
          <div className="mt-4 max-w-xl">
            <CreateStoreForm
              compact
              initial={{ name: store.name, email: store.email, taxId: store.taxId, whatsapp: store.whatsapp, segment: store.segment }}
              onCreated={(id) => { setCreating(false); onSelectStore(id); }}
            />
            <button type="button" onClick={() => setCreating(false)} className="mt-3 text-sm font-semibold text-[#5c6b62] underline underline-offset-2">Cancelar</button>
          </div>
        )}
      </div>
    </section>
  );
}

/* ------------------------- Equipe e permissões ------------------------- */

function StaffLoginView({ onEnter }: { onEnter: (staff: StaffAccess, token: string) => void }) {
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [choices, setChoices] = useState<StaffAccess[]>([]);
  const login = async (staffId?: number) => {
    setError("");
    if (identifier.trim().length < 3) { setError("Digite o seu e-mail ou telefone cadastrado pelo dono."); return; }
    if (!password) { setError("Digite a sua senha."); return; }
    setBusy(true);
    try {
      const r = await api.loginStaff({ identifier: identifier.trim(), password, staffId: staffId ?? null });
      if (r.access && r.token) { onEnter(r.access, r.token); return; }
      setChoices(r.choices);
      if (r.choices.length === 0) setError("Não foi possível entrar agora. Tente de novo.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível entrar agora. Tente de novo.");
    } finally { setBusy(false); }
  };
  return (
    <section className="mx-auto mt-6 max-w-xl rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
      <h1 className="flex items-center gap-2 font-display text-2xl font-black"><Users size={26} className="text-[var(--accent)]" /> Sou da equipe — entrar</h1>
      <p className="mt-1 text-sm text-[var(--dim)]">Gerente ou funcionário: entre com o <strong>seu</strong> e-mail ou telefone e a <strong>sua</strong> senha, cadastrados pelo dono em Equipe e permissões. Você cai só na sua loja e só abre o que o dono liberou — financeiro e mensalidade ficam com o dono, a menos que ele libere.</p>
      <form className="mt-4 grid gap-3" onSubmit={(e) => { e.preventDefault(); void login(); }}>
        <div>
          <label htmlFor="staff-id" className={labelCls}>Seu e-mail ou telefone</label>
          <input id="staff-id" className={inputCls} value={identifier} onChange={(e) => setIdentifier(e.target.value)} placeholder="Ex.: gerente@email.com.br ou (00) 00000-0000" autoComplete="username" />
        </div>
        <div>
          <label htmlFor="staff-pass" className={labelCls}>Sua senha</label>
          <PasswordField id="staff-pass" value={password} onChange={setPassword} placeholder="A senha que o dono criou para você" autoComplete="current-password" />
        </div>
        {error && <p role="alert" className="text-sm font-semibold text-red-600">{error}</p>}
        <button type="submit" disabled={busy} className="w-full rounded-xl bg-[var(--accent)] px-4 py-3.5 font-display text-base font-black text-[var(--on-accent)] disabled:opacity-50">
          {busy ? "Entrando…" : "Entrar na minha loja"}
        </button>
      </form>
      {choices.length > 1 && (
        <div className="mt-4 grid gap-2">
          <p className="text-sm font-semibold">Você tem acesso em mais de uma loja. Toque na loja de hoje:</p>
          {choices.map((c) => (
            <button key={c.id} type="button" disabled={busy} onClick={() => void login(c.id)} className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-left font-display font-bold disabled:opacity-50">
              <span>{c.storeName}{c.cityLabel ? ` — ${c.cityLabel}` : ""}<span className="block text-sm font-semibold text-[var(--dim)]">{c.roleLabel}</span></span>
              <ChevronRight size={18} className="shrink-0 text-[var(--dim)]" />
            </button>
          ))}
        </div>
      )}
      <p className="mt-3 text-xs text-[var(--dim)]">Ainda não tem acesso? Peça para o dono cadastrar você no painel dele, em Gestão → Equipe. Não use a senha principal do dono — ela é só dele, em todas as lojas.</p>
    </section>
  );
}

function EquipeTab({ store, access }: { store: Store; access: PanelAccess }) {
  const qc = useQueryClient();
  const isOwner = access.kind === "dono";
  const [ownerPassword, setOwnerPassword] = useState("");
  const [unlocked, setUnlocked] = useState(false);
  const [error, setError] = useState("");
  const [okMsg, setOkMsg] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [role, setRole] = useState<StaffRole>("gerente");
  const [permissions, setPermissions] = useState<StaffPermission[]>(() => staffDefaultPermissionsClient("gerente"));
  const [password, setPassword] = useState("");
  const [active, setActive] = useState(true);

  const listArgs = isOwner
    ? { storeId: store.id, ownerPassword, adminToken: readOwnerToken(), staffId: null, staffToken: "" }
    : { storeId: store.id, ownerPassword: "", adminToken: "", staffId: access.staff.id, staffToken: access.token };
  const q = useQuery({
    queryKey: ["store-staff", store.id, isOwner ? (unlocked ? "dono" : "trancado") : access.staff.id],
    queryFn: () => api.listStoreStaff(listArgs),
    enabled: !isOwner || unlocked,
    retry: false,
  });
  const staff = q.data?.staff ?? [];
  const canManage = isOwner && unlocked && (q.data?.canManage ?? false);

  const resetForm = () => {
    setEditingId(null); setName(""); setEmail(""); setPhone("");
    setRole("gerente"); setPermissions(staffDefaultPermissionsClient("gerente"));
    setPassword(""); setActive(true);
  };
  const save = useMutation({
    mutationFn: () => api.saveStoreStaff({
      id: editingId, storeId: store.id, ownerPassword, adminToken: readOwnerToken(),
      name: name.trim(), email: email.trim(), phone: phone.trim(), role, permissions,
      password, active,
    }),
    onSuccess: (r) => {
      setError("");
      setOkMsg(editingId
        ? `${r.staff.name} atualizado! ${r.staff.active ? "O acesso dele já vale com as permissões novas." : "Acesso desativado: ele não entra mais."}`
        : `${r.staff.name} cadastrado! Ele entra em “Sou da equipe — entrar”, com o e-mail/telefone e a senha dele — só nesta loja.`);
      resetForm();
      qc.invalidateQueries({ queryKey: ["store-staff", store.id] });
    },
    onError: (e) => { setOkMsg(""); setError(e instanceof Error ? e.message : "Não foi possível salvar a pessoa da equipe."); },
  });
  const remove = useMutation({
    mutationFn: (id: number) => api.deleteStoreStaff({ id, storeId: store.id, ownerPassword, adminToken: readOwnerToken() }),
    onSuccess: () => { setError(""); setOkMsg("Acesso excluído. A pessoa não entra mais nesta loja."); if (editingId) resetForm(); qc.invalidateQueries({ queryKey: ["store-staff", store.id] }); },
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível excluir o acesso."),
  });
  const startEdit = (person: StaffAccess) => {
    setEditingId(person.id); setName(person.name); setEmail(person.email); setPhone(person.phone);
    setRole(person.role); setPermissions(person.permissions); setPassword(""); setActive(person.active);
    setError(""); setOkMsg("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const togglePermission = (perm: StaffPermission, on: boolean) =>
    setPermissions((cur) => on ? [...new Set([...cur, perm])] : cur.filter((x) => x !== perm));

  return (
    <section className="mt-5 max-w-2xl space-y-4">
      <div className="rounded-2xl border border-[#e7e7e0] bg-white p-4 text-sm leading-relaxed">
        <p className="font-display text-base font-black">Como funciona</p>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li><strong>Dono (acesso principal):</strong> entra com o e-mail/WhatsApp/CPF-CNPJ e a senha principal e acessa <strong>todas as suas lojas</strong> em Minhas lojas. Essa senha é só sua — não passe para gerente nem funcionário.</li>
          <li><strong>Gerente/funcionário:</strong> cada um tem <strong>login próprio</strong> (e-mail ou telefone + senha dele) e entra só <strong>nesta loja</strong>, pelo botão “Sou da equipe — entrar” na tela inicial.</li>
          <li><strong>Permissões:</strong> você liga só o que cada um pode abrir. <strong>Financeiro, Relatórios, Mensalidade e Equipe nascem desligados</strong> — só aparecem se você marcar aqui.</li>
          <li>Desativar, excluir ou trocar a senha derruba a sessão da pessoa na hora.</li>
        </ul>
      </div>

      {isOwner && !unlocked && (
        <form className="rounded-2xl border-2 border-teal-700 bg-teal-50 p-4" onSubmit={(e) => { e.preventDefault(); setError(""); setUnlocked(true); }}>
          <p className="font-display font-black">Confirme que é o dono</p>
          <p className="mt-1 text-sm text-[#5c6b62]">Digite a <strong>senha principal do dono</strong> para ver e mexer na equipe desta loja. Ela não fica salva neste aparelho.</p>
          <label htmlFor="equipe-owner-pass" className={`${labelCls} mt-3`}>Senha principal do dono</label>
          <input id="equipe-owner-pass" type="password" className={inputCls} value={ownerPassword} onChange={(e) => setOwnerPassword(e.target.value)} placeholder="A senha do acesso principal" autoComplete="current-password" />
          <button type="submit" disabled={!ownerPassword} className="mt-3 w-full rounded-xl bg-teal-700 px-4 py-3.5 font-display font-black text-white disabled:opacity-50">Abrir a equipe</button>
          <p className="mt-2 text-xs text-[#5c6b62]">Ainda não tem senha principal? Crie no Perfil do lojista antes de cadastrar a equipe.</p>
        </form>
      )}

      {q.isError && (
        <p role="alert" className="rounded-2xl bg-red-50 px-4 py-3 text-sm font-semibold text-red-700">
          {q.error instanceof Error ? q.error.message : "Não foi possível abrir a equipe."}
          {isOwner && <button type="button" className="ml-2 underline" onClick={() => { setUnlocked(false); setOwnerPassword(""); }}>Tentar outra senha</button>}
        </p>
      )}
      {error && <p role="alert" className="text-sm font-semibold text-red-600">{error}</p>}
      {okMsg && <p role="status" className="rounded-2xl bg-emerald-50 px-4 py-3 text-sm font-semibold text-emerald-800">{okMsg}</p>}

      {(canManage || !isOwner) && (
        <div className="rounded-2xl border border-[#e7e7e0] bg-white p-4">
          <p className="font-display font-black">Equipe de {store.name} ({staff.length})</p>
          {q.isPending && <p className="mt-2 text-sm text-[#5c6b62]">Carregando a equipe…</p>}
          {!q.isPending && staff.length === 0 && <p className="mt-2 text-sm text-[#5c6b62]">Ninguém cadastrado ainda. Cadastre o primeiro gerente ou funcionário no formulário abaixo.</p>}
          <ul className="mt-3 space-y-2">
            {staff.map((person) => (
              <li key={person.id} className="rounded-xl border border-[#eeeeea] bg-[#f6f6f3] p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="min-w-0 flex-1">
                    <strong>{person.name}</strong> <span className="text-sm text-[#5c6b62]">· {person.roleLabel}</span>
                    <span className={`ml-2 rounded-full px-2 py-0.5 text-xs font-black ${person.active ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"}`}>{person.active ? "Ativo" : "Desativado"}</span>
                    <span className="block truncate text-sm text-[#5c6b62]">{person.email || person.phone}{person.lastLoginAt ? ` · entrou ${new Date(person.lastLoginAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}` : " · ainda não entrou"}</span>
                  </span>
                  {canManage && (
                    <span className="flex shrink-0 gap-2">
                      <button type="button" onClick={() => startEdit(person)} className="rounded-lg border border-[#d8d8d2] bg-white px-3 py-2 text-sm font-display font-bold">Editar</button>
                      <button type="button" disabled={remove.isPending} onClick={() => { if (window.confirm(`Excluir o acesso de ${person.name} nesta loja? Ele não entra mais.`)) remove.mutate(person.id); }} className="rounded-lg bg-red-600 px-3 py-2 text-sm font-display font-bold text-white disabled:opacity-50">Excluir</button>
                    </span>
                  )}
                </div>
                <p className="mt-1.5 text-xs text-[#5c6b62]">Pode abrir: {person.permissions.length ? person.permissions.map((perm) => STAFF_PERMISSION_LABELS[perm]).join(", ") : "nada ainda — ligue as permissões na edição"}.</p>
              </li>
            ))}
          </ul>
          {!isOwner && <p className="mt-2 text-xs text-[#5c6b62]">Você só vê a lista. Quem cadastra, edita ou exclui é o dono, com a senha principal.</p>}
        </div>
      )}

      {canManage && (
        <form className="space-y-3 rounded-2xl border border-[#e7e7e0] bg-white p-4" onSubmit={(e) => {
          e.preventDefault(); setError(""); setOkMsg("");
          if (!name.trim()) { setError("Digite o nome da pessoa."); return; }
          if (!email.trim() && phone.replace(/\D/g, "").length < 10) { setError("Digite o e-mail ou o telefone/WhatsApp da pessoa."); return; }
          if (!editingId && password.length < 4) { setError("Defina uma senha de pelo menos 4 caracteres para a pessoa — não use a sua senha principal."); return; }
          save.mutate();
        }}>
          <p className="font-display text-lg font-black">{editingId ? "Editar acesso" : "Cadastrar gerente / funcionário"}</p>
          <div><label htmlFor="staff-name" className={labelCls}>Nome *</label><input id="staff-name" className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Maria Gerente" /></div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label htmlFor="staff-email" className={labelCls}>E-mail dele</label><input id="staff-email" type="email" className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="maria@email.com.br" autoComplete="off" /></div>
            <div><label htmlFor="staff-phone" className={labelCls}>Telefone / WhatsApp dele</label><input id="staff-phone" className={inputCls} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="(00) 00000-0000" inputMode="tel" autoComplete="off" /></div>
          </div>
          <p className="-mt-1 text-xs text-[#5c6b62]">Ele entra com o e-mail <strong>ou</strong> o telefone, mais a senha abaixo. Preencha pelo menos um dos dois.</p>
          <div>
            <label htmlFor="staff-role" className={labelCls}>Função</label>
            <select id="staff-role" className={inputCls} value={role} onChange={(e) => { const r = e.target.value as StaffRole; setRole(r); if (!editingId) setPermissions(staffDefaultPermissionsClient(r)); }}>
              {(Object.keys(STAFF_ROLE_LABELS_CLIENT) as StaffRole[]).map((r) => <option key={r} value={r}>{STAFF_ROLE_LABELS_CLIENT[r]}</option>)}
            </select>
            <p className="mt-1 text-xs text-[#5c6b62]">Ao trocar a função num cadastro novo, as permissões abaixo já vêm no padrão dela — ajuste uma a uma do seu jeito.</p>
          </div>
          <fieldset>
            <legend className="text-sm font-semibold">O que ele pode abrir nesta loja</legend>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {(Object.keys(STAFF_PERMISSION_LABELS) as StaffPermission[]).map((perm) => (
                <label key={perm} className={`flex cursor-pointer items-center justify-between gap-3 rounded-xl border px-3 py-2.5 ${["financeiro", "mensalidade", "relatorios", "equipe"].includes(perm) ? "border-amber-300 bg-amber-50" : "border-[#e7e7e0] bg-white"}`}>
                  <span className="text-sm font-semibold">{STAFF_PERMISSION_LABELS[perm]}{["financeiro", "mensalidade"].includes(perm) && <span className="block text-xs font-normal text-amber-800">Só ligue se você confiar — é dinheiro da loja.</span>}</span>
                  <input type="checkbox" aria-label={`Permitir ${STAFF_PERMISSION_LABELS[perm]}`} checked={permissions.includes(perm)} onChange={(e) => togglePermission(perm, e.target.checked)} className="h-6 w-6 shrink-0 accent-teal-700" />
                </label>
              ))}
            </div>
          </fieldset>
          <div>
            <label htmlFor="staff-new-pass" className={labelCls}>{editingId ? "Senha nova (vazio = mantém a atual)" : "Senha dele *"}</label>
            <input id="staff-new-pass" type="password" className={inputCls} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Senha só dele — nunca a sua senha principal" autoComplete="new-password" />
          </div>
          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[#e7e7e0] bg-white px-4 py-3">
            <span className="font-semibold">Acesso ativo<span className="block text-sm font-normal text-[#5c6b62]">Desligado, ele não entra mais (a sessão dele cai na hora).</span></span>
            <input type="checkbox" aria-label="Acesso ativo" checked={active} onChange={(e) => setActive(e.target.checked)} className="h-6 w-6 shrink-0 accent-teal-700" />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={save.isPending} className="flex-1 rounded-xl bg-teal-700 px-4 py-3.5 font-display font-black text-white disabled:opacity-50">{save.isPending ? "Salvando…" : editingId ? "Salvar alterações" : "Cadastrar na equipe"}</button>
            {editingId && <button type="button" onClick={resetForm} className="rounded-xl border border-[#d8d8d2] bg-white px-4 py-3.5 font-display font-bold">Cancelar edição</button>}
          </div>
        </form>
      )}
    </section>
  );
}

function PainelView({
  access = OWNER_ACCESS,
  storeId,
  stores,
  onSelectStore,
  onLoja,
  onLojaStore,
  onExit,
}: {
  access?: PanelAccess;
  storeId: number;
  stores: Store[];
  onSelectStore: (id: number) => void;
  onLoja: () => void;
  onLojaStore?: (id: number) => void;
  onExit?: () => void;
}) {
  const [screen, setScreen] = useState<PanelScreen>("inicio");
  // Navegação do painel (PC e celular): histórico de telas para o botão
  // Voltar voltar UM nível por vez, e sub-telas (Configurações, Relatórios,
  // Marketing) controladas aqui para o mesmo Voltar fechar a sub-tela antes
  // de sair da tela — sem botão Voltar duplicado dentro de cada tela.
  const [history, setHistory] = useState<PanelScreen[]>([]);
  const [configSub, setConfigSub] = useState<ConfigSub | null>(null);
  const [relView, setRelView] = useState("menu");
  const [marketingOpen, setMarketingOpen] = useState<string | null>(null);
  useEffect(() => { window.scrollTo({ top: 0 }); }, [screen, storeId]);
  const menu = useQuery({ queryKey: ["menu", storeId], queryFn: () => api.getMenu({ storeId }) });
  // Alarme de pedido novo em qualquer tela do painel: mesma consulta da tela
  // de Pedidos (cache compartilhado), repetindo alto enquanto houver pedido
  // "novo" esperando — para sozinho ao aceitar/recusar. O primeiro toque em
  // qualquer lugar destrava o áudio do navegador.
  // refetchIntervalInBackground: no PC o painel fica em aba atrás de outra
  // (WhatsApp/InstaDelivery) e, sem isto, o React Query PAUSA a consulta —
  // o pedido nem chegava ao painel para tocar. Idem foco/visibilidade.
  const panelOrders = useQuery({ queryKey: ["orders", storeId], queryFn: () => api.listOrders({ storeId, limit: 200 }), refetchInterval: 5000, refetchIntervalInBackground: true, refetchOnWindowFocus: true, staleTime: 0, enabled: canAccessScreen(access, "pedidos") });
  const waitingNew = panelOrders.data?.counts?.novo ?? (panelOrders.data?.orders ?? []).filter((o) => o.status === "novo").length;
  // Multicidade: o seletor troca só entre as lojas do MESMO dono (não mistura
  // loja de outro lojista). Dono da plataforma logado continua vendo todas.
  const myStoresQ = useQuery({ queryKey: ["my-stores", storeId], queryFn: () => api.listMyStores({ storeId }), enabled: access.kind === "dono" });
  const switcherStores = access.kind === "equipe" ? stores.filter((st) => st.id === storeId)
    : readOwnerToken() ? stores : (myStoresQ.data?.stores ?? stores.filter((st) => st.id === storeId));
  // Recém-chegado já aceito automaticamente (nunca foi "novo"): toca até o
  // lojista ver. Ver updateOrderAlertState acima.
  const orderAlertRef = useRef<OrderAlertState | null>(null);
  const orderAlertStoreRef = useRef<number | null>(null);
  const [unseenArrivals, setUnseenArrivals] = useState(0);
  useEffect(() => {
    const orders = panelOrders.data?.orders;
    if (!orders) return;
    if (orderAlertStoreRef.current !== storeId) {
      orderAlertStoreRef.current = storeId;
      orderAlertRef.current = loadOrderAlertState(storeId);
    }
    const next = updateOrderAlertState(orderAlertRef.current, orders, Date.now());
    orderAlertRef.current = next;
    saveOrderAlertState(storeId, next);
    setUnseenArrivals((cur) => (cur === next.unseenIds.length ? cur : next.unseenIds.length));
  }, [panelOrders.data, storeId]);
  const acknowledgeArrivals = () => {
    if (orderAlertRef.current && orderAlertRef.current.unseenIds.length > 0) {
      orderAlertRef.current = { ...orderAlertRef.current, unseenIds: [] };
      saveOrderAlertState(storeId, orderAlertRef.current);
    }
    setUnseenArrivals(0);
  };
  const waitingAlert = waitingNew + unseenArrivals;
  const [soundOn, setSoundOnState] = useState(orderSoundOn);
  const [audioReady, setAudioReady] = useState(orderAudioReady);
  useEffect(() => {
    const sync = () => setSoundOnState(orderSoundOn());
    window.addEventListener(ORDER_SOUND_EVENT, sync);
    return () => window.removeEventListener(ORDER_SOUND_EVENT, sync);
  }, []);
  useEffect(() => {
    const syncAudio = () => setAudioReady(orderAudioReady());
    const unlock = () => { void unlockOrderAudio().then(syncAudio); };
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    window.addEventListener("touchend", unlock);
    window.addEventListener(ORDER_AUDIO_EVENT, syncAudio);
    const onVisible = () => { if (!document.hidden) { void panelOrders.refetch(); unlock(); } };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
      window.removeEventListener("touchend", unlock);
      window.removeEventListener(ORDER_AUDIO_EVENT, syncAudio);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storeId]);
  useEffect(() => {
    if (waitingAlert > 0 && soundOn) startOrderAlarm(); else stopOrderAlarm();
    return () => stopOrderAlarm();
  }, [waitingAlert, soundOn, storeId, audioReady]);
  // Título da aba avisa mesmo com o painel atrás de outra aba no PC.
  useEffect(() => {
    if (waitingAlert <= 0) return;
    const original = document.title;
    document.title = `(${waitingAlert}) Pedido novo! — MaiaFood`;
    return () => { document.title = original; };
  }, [waitingAlert]);
  const store = menu.data?.store ?? stores.find((s) => s.id === storeId);
  // Impressão automática ao receber pedido novo (Configurações de
  // Impressoras): imprime a comanda direto na impressora deste aparelho
  // (Bluetooth BLE ou USB). Pedido que já estava na tela quando o painel abriu não
  // imprime (sem enxurrada de comanda antiga) e cada pedido imprime uma vez
  // só neste aparelho. Sem impressora conectada, avisa na tela — nunca finge
  // que imprimiu.
  const [autoPrintNotice, setAutoPrintNotice] = useState("");
  const seenOrderIdsRef = useRef<Set<number> | null>(null);
  useEffect(() => { seenOrderIdsRef.current = null; setAutoPrintNotice(""); }, [storeId]);
  useEffect(() => {
    const orders = panelOrders.data?.orders;
    if (!orders || !store) return;
    if (seenOrderIdsRef.current === null) {
      seenOrderIdsRef.current = new Set(orders.map((o) => o.id));
      return;
    }
    // Mesmo furo da sirene: aceito automaticamente nasce "preparando" e a
    // comanda automática também não saía. Imprime recém-chegado externo.
    const fresh = orders.filter((o) => !seenOrderIdsRef.current!.has(o.id) && (o.status === "novo" || isAutoAcceptedArrival(o)));
    for (const o of orders) seenOrderIdsRef.current.add(o.id);
    if (fresh.length === 0 || !store.autoPrint) return;
    const settings = loadPrinterSettings(storeId);
    // Bluetooth antiga/rede/agente: quem imprime é o programa no PC da loja,
    // pela fila do servidor — o navegador não tenta (e não duplica).
    if (settings.connection === "agente" || settings.connection === "spp" || settings.connection === "rede") {
      setAutoPrintNotice(`Pedido #${fresh[fresh.length - 1]!.id} chegou — comanda na fila do agente de impressão do PC.`);
      return;
    }
    void (async () => {
      for (const order of fresh) {
        const deviceName = settings.connection === "usb" ? settings.usbName : settings.btName;
        try {
          await printReceiptDirect(buildReceiptText(store, order, settings), settings);
          setAutoPrintNotice(`Comanda do pedido #${order.id} impressa automaticamente${deviceName ? ` em ${deviceName}` : ""}.`);
        } catch (e) {
          setAutoPrintNotice(`Pedido #${order.id} chegou e a impressão automática está ligada, mas não imprimiu: ${e instanceof Error ? e.message : "impressora não respondeu."} Abra Pedidos → Imprimir para imprimir na mão.`);
        }
      }
    })();
  }, [panelOrders.data, store, storeId]);
  const go = (s: PanelScreen) => {
    if (!canAccessScreen(access, s)) { setHistory([]); setScreen("inicio"); return; }
    if (s === screen) return;
    if (s === "inicio") { setHistory([]); setScreen("inicio"); return; }
    setHistory((h) => [...h.slice(-19), screen]);
    setScreen(s);
  };
  const goBack = () => {
    if (screen === "config" && configSub) { setConfigSub(null); return; }
    if (screen === "relatorios" && relView !== "menu") { setRelView("menu"); return; }
    if (screen === "marketing" && marketingOpen) { setMarketingOpen(null); return; }
    const prev = history[history.length - 1];
    setHistory((h) => h.slice(0, -1));
    setScreen(prev && prev !== screen ? prev : "inicio");
  };
  const backLabel = screen === "config" && configSub ? "Voltar para Configurações"
    : screen === "relatorios" && relView !== "menu" ? "Voltar para Relatórios"
    : screen === "marketing" && marketingOpen ? "Voltar para Marketing"
    : `Voltar para ${PANEL_TITLES[history[history.length - 1] ?? "inicio"]}`;
  const screenTitle = screen === "config" && configSub ? `Configurações › ${CONFIG_SUB_TITLES[configSub]}`
    : screen === "relatorios" && relView !== "menu" ? `Relatórios › ${RELATORIO_TITLES[relView] ?? "Relatórios"}`
    : PANEL_TITLES[screen];

  const quickNav: { key: PanelScreen; label: string; icon: ReactNode }[] = ([
    { key: "inicio", label: "Início", icon: <Home size={20} /> },
    { key: "pedidos", label: "Pedidos", icon: <ShoppingBag size={20} /> },
    { key: "cardapio", label: "Cardápio", icon: <LayoutDashboard size={20} /> },
    { key: "disparos", label: "Disparos", icon: <Megaphone size={20} /> },
    { key: "perfil", label: "Perfil", icon: <Users size={20} /> },
  ] as { key: PanelScreen; label: string; icon: ReactNode }[]).filter((t) => canAccessScreen(access, t.key));

  return (
    <div className="mx-[-1rem] min-h-screen bg-white px-4 pb-28 pt-4 text-[#14201b] [--bg:#ffffff] [--border:#e7e7e0] [--dim:#5c6b62] [--ink:#ffffff] [--on-ink:#14201b] [--surface:#ffffff] [--surface-alt:#f6f6f3] [--text:#14201b]">
      <div className="mx-auto max-w-5xl">
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={onLoja} className="inline-flex items-center gap-1 text-sm font-semibold text-[var(--dim)]">
          <ChevronLeft size={16} /> Ver meu cardápio
        </button>
        {access.kind === "equipe" && (
          <span className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-3 py-2 text-sm font-display font-black text-white">
            <Users size={16} /> {access.staff.name} · {access.staff.roleLabel}
          </span>
        )}
        {access.kind === "dono" && (<>
        <label className="sr-only" htmlFor="panel-store">Trocar de loja</label>
        <select id="panel-store" aria-label="Trocar de loja" className="max-w-[240px] rounded-xl border border-[var(--border)] bg-white px-3 py-2 font-display font-bold" value={storeId} onChange={(e) => { onSelectStore(Number(e.target.value)); setHistory([]); setConfigSub(null); setRelView("menu"); setMarketingOpen(null); setScreen("inicio"); }}>
          {switcherStores.map((s) => (
            <option key={s.id} value={s.id}>{s.name}{s.cityLabel ? ` — ${s.cityLabel}` : ""}</option>
          ))}
        </select>
        <button type="button" onClick={() => go("minhaslojas")} className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-sm font-display font-black">
          <MapPin size={16} /> Minhas lojas{switcherStores.length > 1 ? ` (${switcherStores.length})` : ""}
        </button>
        </>)}
        {store && (
          <span className={`rounded-full px-3 py-1.5 text-sm font-bold ${store.isOpen ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"}`}>
            {store.isOpen ? "Loja aberta" : "Loja fechada"}
          </span>
        )}
        <button
          type="button"
          className={`ml-auto inline-flex items-center gap-1.5 rounded-xl border-2 px-3 py-2 text-sm font-display font-black ${soundOn && audioReady ? "border-emerald-600 bg-emerald-50 text-emerald-800" : "border-red-600 bg-red-600 text-white"}`}
          onClick={() => {
            if (!soundOn) { setOrderSoundOn(true); void unlockOrderAudio().then(() => setAudioReady(orderAudioReady())); }
            else if (!audioReady) { void testOrderSound().then(() => setAudioReady(orderAudioReady())); }
            else setOrderSoundOn(false);
          }}
          title="Som de pedido novo neste aparelho"
        >
          {soundOn && audioReady ? <Volume2 size={16} /> : <BellOff size={16} />}
          {!soundOn ? "Som silenciado — ligar" : audioReady ? "Som ligado" : "Ativar som do pedido"}
        </button>
        {onExit && (
          <button type="button" onClick={onExit} className="text-sm font-semibold text-[var(--dim)] underline underline-offset-2">Sair</button>
        )}
      </div>

      {store && store.approvalStatus !== "aprovada" && (
        <div className={`mt-4 rounded-2xl border-2 p-4 ${store.approvalStatus === "aguardando" ? "border-amber-300 bg-amber-50" : "border-red-300 bg-red-50"}`} role="status">
          <p className="font-display font-black">{store.approvalStatus === "aguardando" ? "Sua loja está aguardando aprovação do Maia Food" : store.approvalStatus === "recusada" ? "Sua loja foi recusada pelo Maia Food" : "Sua loja está suspensa no marketplace"}</p>
          <p className="mt-1 text-sm text-[#5c6b62]">Você já pode montar o cardápio e as configurações aqui no painel. A loja só aparece no marketplace e recebe pedidos de clientes depois de aprovada pelo administrador.{store.approvalReason ? ` Motivo: ${store.approvalReason}` : ""}</p>
        </div>
      )}

      {/* Aviso de cidade só na tela inicial: cada função no
          seu lugar, sem misturar com Estoque/Insumos e outras telas. */}
      {store && !store.city && screen === "inicio" && (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl border-2 border-amber-300 bg-amber-50 p-4" role="status">
          <MapPin size={24} className="shrink-0 text-amber-700" />
          <p className="min-w-0 flex-1 font-semibold text-amber-900">
            Informe a cidade da <strong>{store.name}</strong> para ela aparecer no marketplace da cidade dela — o cliente escolhe a cidade e vê só as lojas de lá.
          </p>
          <button type="button" onClick={() => { setConfigSub("gerais"); go("config"); }} className="shrink-0 rounded-xl bg-amber-600 px-4 py-2 font-display text-sm font-black text-white">Informar cidade</button>
        </div>
      )}

      {screen !== "mensalidade" && hasStaffPermission(access, "mensalidade") && (
        <MensalidadeBanner storeId={storeId} onOpen={() => go("mensalidade")} />
      )}

      {waitingAlert > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-2xl border-2 border-red-600 bg-red-600 p-4 text-white" role="alert">
          <Bell size={26} className="animate-bounce" />
          <p className="font-display text-lg font-black">
            {waitingNew > 0
              ? (waitingAlert === 1 ? "Pedido novo esperando!" : `${waitingAlert} pedidos novos esperando!`)
              : (unseenArrivals === 1 ? "Pedido novo chegou — já aceito automaticamente!" : `${unseenArrivals} pedidos novos chegaram — já aceitos automaticamente!`)}
          </p>
          <span className="text-sm font-semibold">
            {soundOn
              ? (audioReady
                ? (waitingNew > 0 ? "O som repete até você aceitar ou recusar." : "O som repete até você ver o pedido.")
                : "Toque em qualquer lugar da tela para ativar o som.")
              : "Som silenciado neste aparelho."}
          </span>
          <span className="ml-auto flex flex-wrap gap-2">
            <button type="button" className="rounded-xl bg-white px-4 py-2 font-display font-black text-red-700" onClick={() => { acknowledgeArrivals(); go("pedidos"); }}>Ver pedidos</button>
            {unseenArrivals > 0 && (
              <button type="button" className="rounded-xl border-2 border-white px-4 py-2 font-display font-black text-white" onClick={acknowledgeArrivals}>Vi o pedido</button>
            )}
            {soundOn
              ? <button type="button" className="inline-flex items-center gap-1.5 rounded-xl border-2 border-white px-4 py-2 font-display font-black text-white" onClick={() => setOrderSoundOn(false)}><BellOff size={17} /> Silenciar</button>
              : <button type="button" className="inline-flex items-center gap-1.5 rounded-xl border-2 border-white px-4 py-2 font-display font-black text-white" onClick={() => { setOrderSoundOn(true); void unlockOrderAudio().then(() => setAudioReady(orderAudioReady())); }}><Volume2 size={17} /> Ligar som</button>}
          </span>
        </div>
      )}

      {autoPrintNotice && (
        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-2xl border border-[#e7e7e0] bg-[#f6f6f3] p-3 text-sm font-semibold" role="status">
          <Printer size={18} />
          <span className="min-w-0 flex-1">{autoPrintNotice}</span>
          <button type="button" className="rounded-lg border border-[#d8d8d2] bg-white px-3 py-1.5 font-display font-bold" onClick={() => setAutoPrintNotice("")}>Entendi</button>
        </div>
      )}

      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-[#e7e7e0] bg-white pb-safe" aria-label="Navegação inferior do painel">
        <div className="mx-auto grid max-w-5xl" style={{ gridTemplateColumns: `repeat(${Math.max(quickNav.length, 1)}, minmax(0, 1fr))` }}>
          {quickNav.map((t) => (
            <button
              key={t.key}
              type="button"
              aria-current={screen === t.key ? "page" : undefined}
              onClick={() => go(t.key)}
              className={`relative flex flex-col items-center gap-0.5 px-1 py-2.5 font-display text-[11px] font-bold sm:text-xs ${screen === t.key ? "text-[var(--accent)]" : "text-[#5c6b62]"}`}
            >
              {t.icon}
              {t.label}
              {t.key === "pedidos" && store && store.pendingOrders > 0 && (
                <span className="absolute right-[18%] top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--accent)] px-1 text-[10px] font-black text-white">{store.pendingOrders}</span>
              )}
            </button>
          ))}
        </div>
      </nav>

      {screen !== "inicio" && (
        <div className="sticky top-[49px] z-30 mt-5 flex items-center gap-2 border-b border-[#e7e7e0] bg-white/95 py-2 backdrop-blur sm:gap-3">
          <button type="button" onClick={goBack} aria-label={backLabel} title={backLabel} className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-sm font-bold shadow-sm">
            <ChevronLeft size={18} /> Voltar
          </button>
          <h2 className="min-w-0 flex-1 truncate font-display text-xl font-black sm:text-2xl">{screenTitle}</h2>
          <button type="button" onClick={() => go("inicio")} className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-sm font-bold shadow-sm">
            <Home size={16} /> Início
          </button>
        </div>
      )}

      {screen === "inicio" && store && <InicioTab store={store} menu={menu.data} onNavigate={go} onLoja={onLoja} access={access} />}
      {screen === "equipe" && store && canAccessScreen(access, "equipe") && <EquipeTab key={store.id} store={store} access={access} />}
      {screen !== "inicio" && !canAccessScreen(access, screen) && (
        <div className="mt-5 rounded-2xl border-2 border-amber-300 bg-amber-50 p-5" role="status">
          <p className="font-display text-lg font-black">Esta parte não foi liberada para o seu acesso</p>
          <p className="mt-1 text-sm text-[#5c6b62]">Você entra só na sua loja e só no que o dono liberou. Financeiro e mensalidade ficam com o dono, a menos que ele libere para você em Equipe e permissões.</p>
          <button type="button" onClick={() => go("inicio")} className="mt-3 rounded-xl bg-[#14201b] px-4 py-2.5 font-display font-black text-white">Voltar ao Início</button>
        </div>
      )}
      {screen === "minhaslojas" && store && (
        <MinhasLojasTab
          store={store}
          onSelectStore={(id) => { onSelectStore(id); setHistory([]); setConfigSub(null); setRelView("menu"); setMarketingOpen(null); setScreen("inicio"); }}
          onLoja={(id) => (onLojaStore ? onLojaStore(id) : onLoja())}
        />
      )}
      {screen === "inicio" && !store && <p className="mt-5 text-[var(--dim)]">Carregando sua loja…</p>}
      {screen === "pedidos" && store && <OrdersTab key={store.id} store={store} onGo={go} />}
      {screen === "pedidos" && !store && <p className="mt-5 text-[var(--dim)]">Carregando pedidos…</p>}
      {screen === "pdv" && <NovoPedidoTab storeId={storeId} menu={menu.data} loading={menu.isPending} onVerPedidos={() => go("pedidos")} />}
      {screen === "mesas" && <MesasTab storeId={storeId} onVerPedidos={() => go("pedidos")} onNovo={() => go("pdv")} />}
      {screen === "caixa" && store && <CaixaTab key={store.id} store={store} />}
      {screen === "cardapio" && <MenuEditTab storeId={storeId} menu={menu.data} loading={menu.isPending} />}
      {screen === "pausar" && <PauseTab storeId={storeId} menu={menu.data} loading={menu.isPending} onNavigate={go} />}
      {screen === "estoque" && <EstoqueTab storeId={storeId} menu={menu.data} loading={menu.isPending} />}
      {screen === "cmv" && store && <CmvTab key={store.id} storeId={storeId} />}
      {screen === "disparos" && store && <DisparosTab storeId={storeId} store={store} />}
      {screen === "cupons" && store && <CuponsTab key={store.id} storeId={storeId} store={store} />}
      {screen === "fidelidade" && store && <FidelidadeTab key={store.id} storeId={storeId} store={store} />}
      {screen === "marketing" && store && <MarketingTab storeId={storeId} store={store} openKey={marketingOpen} setOpenKey={setMarketingOpen} />}
      {screen === "relatorios" && <RelatoriosTab storeId={storeId} view={relView} setView={setRelView} />}
      {screen === "contas" && <ContasTab storeId={storeId} />}
      {screen === "mensalidade" && store && <MensalidadeTab storeId={storeId} store={store} />}
      {screen === "config" && store && <SettingsTab key={store.id} store={store} onNavigate={go} sub={configSub} setSub={setConfigSub} access={access} />}
      {screen === "config" && !store && <p className="mt-5 text-[var(--dim)]">Carregando configurações…</p>}
      {screen === "impressoras" && store && <ImpressorasTab key={store.id} store={store} />}
      {screen === "integracoes" && store && <IntegracoesTab key={store.id} store={store} />}
      {screen === "suporte" && store && <MaisTab storeId={storeId} store={store} only="suporte" />}
      {screen === "treinamento" && store && <MaisTab storeId={storeId} store={store} only="treinamento" />}
      {screen === "sugestoes" && store && <MaisTab storeId={storeId} store={store} only="sugestoes" />}
      {screen === "parceiros" && store && <MaisTab storeId={storeId} store={store} only="parceiros" />}
      {screen === "indicacoes" && store && <MaisTab storeId={storeId} store={store} only="indicacoes" />}
      {screen === "consultor" && store && <ConsultorTab store={store} menu={menu.data} onNavigate={go} />}
      {screen === "fechar" && store && <FecharTab key={store.id} store={store} />}
      {screen === "perfil" && store && <PerfilTab key={store.id} store={store} onExit={onExit} onConfig={() => go("config")} />}
      {screen === "social" && store && <SocialStoreTab key={store.id} storeId={storeId} store={store} menu={menu.data} />}
      {screen === "meulink" && store && <MeuLinkTab key={store.id} store={store} stores={stores} onLoja={onLoja} />}
      {screen === "atendimento" && store && <AtendimentoIaTab key={store.id} store={store} onLoja={onLoja} />}
      {screen === "saude" && store && <SaudeTab key={store.id} store={store} onNavigate={go} />}
      {screen !== "inicio" && (
        <div className="mt-8 flex flex-wrap items-center gap-2 border-t border-[#e7e7e0] pt-4">
          <button type="button" onClick={goBack} aria-label={backLabel} className="inline-flex items-center gap-1 rounded-xl border border-[var(--border)] bg-white px-4 py-2.5 text-sm font-bold shadow-sm">
            <ChevronLeft size={18} /> Voltar
          </button>
          <button type="button" onClick={() => go("inicio")} className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-white px-4 py-2.5 text-sm font-bold shadow-sm">
            <Home size={16} /> Início do painel
          </button>
        </div>
      )}
      </div>
    </div>
  );
}

function ImpressorasTab({ store }: { store: Store }) {
  const queryClient = useQueryClient();
  const [autoPrint, setAutoPrint] = useState(store.autoPrint);
  const [printerName, setPrinterName] = useState(store.printerName);
  const [settings, setSettings] = useState<PrinterSettings>(() => loadPrinterSettings(store.id));
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [scanning, setScanning] = useState(false);
  const [usbBusy, setUsbBusy] = useState(false);
  const [connected, setConnected] = useState(btPrinterConnected);
  const [pickMode, setPickMode] = useState(false);
  const [pickFont, setPickFont] = useState(false);
  const btSupported = bluetoothApi() !== null;
  const usbSupported = usbApi() !== null;
  // Agente local no PC (Bluetooth antiga/SPP via COM ou impressora instalada):
  // código de pareamento + estado da fila, direto do servidor.
  const [pairingCode, setPairingCode] = useState("");
  const [pairingExpires, setPairingExpires] = useState("");
  const agentStatus = useQuery({
    queryKey: ["print-agent", store.id],
    queryFn: () => api.getPrintAgentStatus({ storeId: store.id }),
    refetchInterval: 5000,
  });
  const genPairingCode = useMutation({
    mutationFn: () => api.createPrintPairingCode({ storeId: store.id }),
    onSuccess: (d) => { setPairingCode(d.code); setPairingExpires(d.expiresAt); setError(""); setNotice(`Código gerado — digite no programa do PC em até ${d.minutes} minutos.`); },
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível gerar o código."),
  });
  const agentTest = useMutation({
    mutationFn: () => api.enqueuePrintTest({ storeId: store.id }),
    onSuccess: () => { setError(""); setNotice("Comanda de teste entrou na fila do agente do PC — confira a impressora."); agentStatus.refetch(); },
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível mandar o teste."),
  });
  const revokeAgent = useMutation({
    mutationFn: (agentId: number) => api.revokePrintAgent({ storeId: store.id, agentId }),
    onSuccess: () => { setNotice("Agente desconectado. Para voltar, gere um código novo e pareie de novo no PC."); agentStatus.refetch(); },
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível desconectar."),
  });
  const retryJob = useMutation({
    mutationFn: (jobId: number) => api.retryPrintJob({ storeId: store.id, jobId }),
    onSuccess: () => agentStatus.refetch(),
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível tentar de novo."),
  });
  const cancelJob = useMutation({
    mutationFn: (jobId: number) => api.cancelPrintJob({ storeId: store.id, jobId }),
    onSuccess: () => agentStatus.refetch(),
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível cancelar."),
  });

  useEffect(() => {
    const sync = () => setConnected(btPrinterConnected());
    window.addEventListener("maia-food:printer-changed", sync);
    return () => window.removeEventListener("maia-food:printer-changed", sync);
  }, []);

  const update = (patch: Partial<PrinterSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...patch, fields: patch.fields ?? prev.fields };
      savePrinterSettings(store.id, next);
      return next;
    });
    setSaved(false);
  };

  const save = useMutation({
    mutationFn: async () => api.updateStoreSettingsFull({
      storeId: store.id, name: store.name, description: store.description, whatsapp: store.whatsapp, email: store.email, taxId: store.taxId, address: store.address, hours: store.hours,
      deliveryFeeCents: store.deliveryFeeCents, minOrderCents: store.minOrderCents, isOpen: store.manualIsOpen, pixKey: store.pixKey, paymentMethods: store.paymentMethods,
      prepTimeMin: store.prepTimeMin, deliveryTimeMin: store.deliveryTimeMin, deliveryRadiusKm: store.deliveryRadiusKm, neighborhoodFees: store.neighborhoodFees,
      autoPrint, printerName: (settings.connection === "usb" ? settings.usbName : settings.connection === "rede" && settings.networkHost ? `Rede ${settings.networkHost}:${settings.networkPort}` : settings.btName || printerName).trim(), openingHoursJson: store.openingHoursJson, scheduledPause: store.scheduledPause,
      loyaltyEnabled: store.loyaltyEnabled, cashbackPercent: store.cashbackPercent,
    }),
    onSuccess: () => { setSaved(true); queryClient.invalidateQueries({ queryKey: ["menu", store.id] }); queryClient.invalidateQueries({ queryKey: ["stores"] }); },
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível salvar."),
  });

  const scan = async () => {
    setError(""); setNotice(""); setScanning(true);
    try {
      const paired = await scanAndPairBtPrinter();
      update({ btName: paired.name, btId: paired.id });
      setPrinterName(paired.name);
      setConnected(true);
      setNotice(`Impressora ${paired.name} emparelhada neste aparelho. Toque em "Imprimir comanda de teste" para conferir.`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      // Cancelar a lista do navegador não é erro: só avisa que nada pareou.
      setError(/cancel|notfounderror|user/i.test(msg) && !/não suporta/i.test(msg)
        ? "Nenhum dispositivo foi escolhido — nada foi pareado. Toque em Escanear dispositivos e escolha a impressora na lista do navegador."
        : msg || "Não foi possível parear. Confira se a impressora está ligada e perto do aparelho.");
    } finally { setScanning(false); }
  };

  const scanUsb = async (showAll: boolean) => {
    setError(""); setNotice(""); setUsbBusy(true);
    try {
      const paired = await scanAndPairUsbPrinter(showAll);
      update({ usbName: paired.name, usbId: paired.id });
      setPrinterName(paired.name);
      setNotice(`Impressora USB ${paired.name} conectada neste aparelho. Toque em "Imprimir comanda de teste" para conferir.`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      setError(/cancel|notfounderror|user|no device/i.test(msg) && !/não suporta/i.test(msg)
        ? "Nenhuma impressora USB foi escolhida — nada foi conectado. Confira o cabo ligado e toque em Conectar impressora USB de novo."
        : msg || "Não foi possível conectar a impressora USB. Confira cabo, papel e se ela está ligada.");
    } finally { setUsbBusy(false); }
  };

  const testOrder: Order = {
    id: 0, status: "novo", orderType: "delivery", customerName: "Cliente de teste",
    customerPhone: "", address: "Rua de teste, 123", customerCpf: "", pickupCode: "",
    createdAt: new Date().toISOString(), lines: [
      { qty: 1, itemName: "Item de teste", optionsText: "", note: "Sem cebola", unitPriceCents: 1000 },
      { qty: 2, itemName: "Outro item", optionsText: "Adicional de teste", note: "", unitPriceCents: 500 },
    ],
    subtotalCents: 2000, deliveryFeeCents: 500, discountCents: 0, serviceFeeCents: 0,
    surchargeCents: 0, totalCents: 2500, paymentMethod: "PIX", paid: false,
    changeForCents: null, courier: "", couponCode: "", notes: "Comanda de teste do MaiaFood",
    refusalReason: "",
  } as unknown as Order;

  const printTestWindow = () => {
    setError("");
    try { window.print(); setNotice("A comanda de teste abriu na janela de impressão do aparelho — escolha a impressora instalada nele."); }
    catch { setError("Este aparelho bloqueou a janela de impressão. Abra o MaiaFood no navegador do aparelho e tente de novo."); }
  };
  const printTest = async () => {
    setError(""); setNotice("");
    if (settings.connection === "ble" || settings.connection === "usb") {
      try {
        await printReceiptDirect(buildReceiptText(store, testOrder, settings), settings);
        setConnected(btPrinterConnected());
        setNotice(`Comanda de teste enviada para a impressora ${settings.connection === "usb" ? "USB" : "Bluetooth"}. Se saiu cortada ou com acento trocado, ajuste papel/perfil acima e teste de novo.`);
      } catch (e) {
        setError(e instanceof Error ? e.message : "A impressora não respondeu.");
      }
      return;
    }
    if (settings.connection === "agente" || settings.connection === "spp") {
      agentTest.mutate();
      return;
    }
    if (settings.connection === "rede" && !settings.networkHost.trim()) {
      setError("Informe o IP da impressora de rede acima antes de testar.");
      return;
    }
    // SPP/rede/janela: o teste real neste aparelho é a janela de impressão
    // (com a impressora instalada) ou o arquivo .prn — sem fingir envio direto.
    printTestWindow();
  };

  const toggleRow = (title: string, desc: string, on: boolean, set: (v: boolean) => void) => (
    <div className="flex items-center gap-3 border-b border-[#e7e7e0] py-4 last:border-b-0">
      <div className="min-w-0 flex-1">
        <p className="font-display text-lg font-black">{title}</p>
        {desc && <p className="text-sm text-[#5c6b62]">{desc}</p>}
      </div>
      <button
        type="button" role="switch" aria-checked={on} aria-label={title}
        onClick={() => set(!on)}
        className={`relative h-8 w-14 shrink-0 rounded-full transition-colors ${on ? "bg-[#0f766e]" : "bg-[#c9c9c2]"}`}
      >
        <span className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all ${on ? "left-7" : "left-1"}`} />
      </button>
    </div>
  );

  const fieldLabels: { key: keyof PrinterFields; label: string }[] = [
    { key: "loja", label: "Nome da loja" },
    { key: "cliente", label: "Nome do cliente" },
    { key: "telefone", label: "Telefone do cliente" },
    { key: "endereco", label: "Endereço de entrega" },
    { key: "precos", label: "Preço de cada item" },
    { key: "total", label: "Subtotal, entrega e total" },
    { key: "pagamento", label: "Forma de pagamento e troco" },
    { key: "observacoes", label: "Observações do pedido" },
  ];

  const connectionBadge = (c: PrinterConnection): string =>
    c === "ble" ? (btSupported ? "Imprime direto aqui" : "Sem Bluetooth neste navegador")
    : c === "usb" ? (usbSupported ? "Imprime direto aqui" : "Sem USB direto neste navegador")
    : c === "janela" ? "Funciona em qualquer aparelho"
    : c === "agente" ? "Imprime sozinho pelo PC"
    : "Não imprime direto do navegador";

  return (
    <section className="mt-5 max-w-2xl">
      <div className="rounded-3xl bg-[#f6f6f3] p-4 sm:p-5">
        <p className="font-display text-lg font-black">Tipo de impressora</p>
        <p className="mt-0.5 text-sm text-[#5c6b62]">Escolha como a sua impressora liga — antiga ou nova. O que o navegador não alcança, a tela explica sem fingir conexão.</p>
        <div className="mt-3 space-y-2" role="radiogroup" aria-label="Tipo de impressora">
          {(Object.keys(PRINTER_CONNECTION_LABEL) as PrinterConnection[]).map((c) => (
            <button key={c} type="button" role="radio" aria-checked={settings.connection === c}
              onClick={() => { update({ connection: c }); setError(""); setNotice(""); }}
              className={`w-full rounded-2xl border-2 bg-white px-4 py-3 text-left ${settings.connection === c ? "border-[#0f766e]" : "border-transparent"}`}>
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-display font-black">{PRINTER_CONNECTION_LABEL[c]}</span>
                <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${connectionBadge(c).startsWith("Imprime") || connectionBadge(c).startsWith("Funciona") ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-900"}`}>{connectionBadge(c)}</span>
              </span>
              <span className="mt-0.5 block text-sm text-[#5c6b62]">{PRINTER_CONNECTION_DESC[c]}</span>
            </button>
          ))}
        </div>

        {settings.connection === "spp" && (
          <div role="alert" className="mt-3 rounded-2xl bg-amber-100 px-4 py-3 text-sm font-semibold text-amber-900">
            <p>Impressora Bluetooth antiga (clássico/SPP) só pareia nas configurações do celular — o navegador não tem acesso a esse Bluetooth, então o MaiaFood na web não consegue mandar a comanda direto para ela. Nada aqui finge que conectou.</p>
            <p className="mt-1.5">Quem imprime nela é o <strong>Agente no PC</strong>: programa simples instalado no computador da loja que fala com a impressora pela porta COM e imprime sozinho. Pareie a impressora no Bluetooth do Windows, instale o agente e gere o código aqui embaixo. Também dá para testar se ela aparece no <strong>Bluetooth nova (BLE)</strong> — alguns modelos têm os dois.</p>
            <button type="button" onClick={() => update({ connection: "ble" })} className="mt-2 rounded-xl border border-amber-700 px-3 py-2 font-display font-bold text-amber-900">Testar se ela aparece no Bluetooth nova (BLE)</button>
          </div>
        )}

        {(settings.connection === "agente" || settings.connection === "spp") && (
          <div className="mt-3 rounded-2xl bg-white px-4 py-3">
            <p className="font-display text-lg font-black">Agente no PC — MaiaFood Impressora</p>
            <ol className="mt-1.5 list-decimal space-y-1 pl-5 text-sm text-[#5c6b62]">
              <li>No PC, pareie a impressora no <strong>Bluetooth do Windows</strong> (Configurações → Bluetooth e dispositivos → Adicionar dispositivo). Ela vira uma porta COM.</li>
              <li>Instale o programa <strong>MaiaFood Impressora</strong> no PC (arquivo <strong>Instalar-MaiaFood-Impressora.bat</strong>) e escolha a porta COM ou a impressora instalada.</li>
              <li>Gere o código aqui embaixo e digite no programa do PC.</li>
              <li>Deixe o agente rodando no PC e ligue a <strong>Impressão Automática</strong> aqui embaixo.</li>
            </ol>
            {pairingCode ? (
              <div className="mt-3 rounded-2xl bg-[#f3ede2] px-4 py-3 text-center">
                <p className="text-sm font-bold text-[#5c6b62]">Código de pareamento (digite no PC)</p>
                <p className="font-display text-4xl font-black tracking-widest">{pairingCode}</p>
                <p className="mt-1 text-xs font-semibold text-[#5c6b62]">Vale uma vez, até {pairingExpires ? new Date(pairingExpires).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" }) : "15 minutos"}. Não passe este código para ninguém.</p>
              </div>
            ) : null}
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" disabled={genPairingCode.isPending} onClick={() => genPairingCode.mutate()} className="rounded-xl bg-[#0f766e] px-4 py-2.5 font-display font-bold text-white disabled:opacity-40">
                {genPairingCode.isPending ? "Gerando…" : pairingCode ? "Gerar outro código" : "Gerar código de pareamento"}
              </button>
              <button type="button" disabled={agentTest.isPending} onClick={() => agentTest.mutate()} className="rounded-xl border border-[#0f766e] px-4 py-2.5 font-display font-bold text-[#0f766e] disabled:opacity-40">
                {agentTest.isPending ? "Mandando…" : "Mandar comanda de teste"}
              </button>
            </div>
            <div className="mt-3 border-t border-[#e7e7e0] pt-3">
              {agentStatus.isLoading ? (
                <p className="text-sm font-semibold text-[#5c6b62]">Procurando o agente do PC…</p>
              ) : (agentStatus.data?.agents.length ?? 0) === 0 ? (
                <p className="text-sm font-semibold text-[#5c6b62]">Nenhum agente pareado ainda. Depois de parear no PC, ele aparece aqui como online.</p>
              ) : (
                <ul className="space-y-2">
                  {agentStatus.data!.agents.map((a) => (
                    <li key={a.id} className="flex flex-wrap items-center gap-2 rounded-xl bg-[#f6f6f3] px-3 py-2">
                      <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${a.online ? "bg-emerald-500" : "bg-[#c9c9c2]"}`} aria-hidden />
                      <span className="min-w-0 flex-1 text-sm">
                        <strong>{a.name}</strong>{a.printerLabel ? ` · ${a.printerLabel}` : ""}
                        <span className="block text-xs font-semibold text-[#5c6b62]">{a.online ? "Online agora" : a.lastSeenAt ? `Offline — último sinal ${new Date(a.lastSeenAt).toLocaleString("pt-BR")}` : "Offline"}</span>
                      </span>
                      <button type="button" disabled={revokeAgent.isPending} onClick={() => revokeAgent.mutate(a.id)} className="text-sm font-bold text-red-600 underline underline-offset-2 disabled:opacity-40">Desconectar</button>
                    </li>
                  ))}
                </ul>
              )}
              {agentStatus.data && (agentStatus.data.pending > 0 || agentStatus.data.printing > 0 || agentStatus.data.failed > 0) && (
                <p className="mt-2 text-sm font-semibold text-[#5c6b62]">
                  Fila: {agentStatus.data.pending} aguardando · {agentStatus.data.printing} imprimindo · {agentStatus.data.failed} com erro
                </p>
              )}
              {(agentStatus.data?.recentJobs.length ?? 0) > 0 && (
                <ul className="mt-2 space-y-1.5">
                  {agentStatus.data!.recentJobs.map((j) => (
                    <li key={j.id} className="flex flex-wrap items-center gap-2 text-sm">
                      <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${j.status === "impresso" ? "bg-emerald-100 text-emerald-800" : j.status === "erro" ? "bg-red-100 text-red-700" : j.status === "cancelado" ? "bg-[#e7e7e0] text-[#5c6b62]" : "bg-amber-100 text-amber-900"}`}>
                        {j.status === "impresso" ? "Impressa" : j.status === "erro" ? "Erro" : j.status === "imprimindo" ? "Imprimindo" : j.status === "cancelado" ? "Cancelada" : "Aguardando"}
                      </span>
                      <span className="min-w-0 flex-1 font-semibold">{j.title}{j.status === "erro" && j.lastError ? <span className="block text-xs font-semibold text-red-600">{j.lastError}</span> : null}</span>
                      {(j.status === "erro" || j.status === "pendente" || j.status === "imprimindo") && (
                        <>
                          {j.status === "erro" && <button type="button" disabled={retryJob.isPending} onClick={() => retryJob.mutate(j.id)} className="font-bold text-[#0f766e] underline underline-offset-2 disabled:opacity-40">Tentar de novo</button>}
                          <button type="button" disabled={cancelJob.isPending} onClick={() => cancelJob.mutate(j.id)} className="font-bold text-red-600 underline underline-offset-2 disabled:opacity-40">Cancelar</button>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
        {settings.connection === "usb" && (
          <div className="mt-3 rounded-2xl bg-white px-4 py-3">
            {!usbSupported && (
              <p role="alert" className="rounded-xl bg-amber-100 px-3 py-2 text-sm font-semibold text-amber-900">
                Este navegador não suporta USB direto (WebUSB) — no iPhone/Safari é assim mesmo. Use o Chrome no PC ou no Android (com adaptador OTG no celular), ou imprima pela janela de impressão do aparelho.
              </p>
            )}
            {settings.usbName ? (
              <div className="flex flex-wrap items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-display text-lg font-black">{settings.usbName}</p>
                  <p className="text-sm text-[#5c6b62]">Impressora USB deste aparelho — reconecta ao imprimir</p>
                </div>
                <button type="button" onClick={() => { disconnectUsbPrinter(); update({ usbName: "", usbId: "" }); setNotice("Impressora USB desconectada deste aparelho."); }} className="text-sm font-bold text-red-600 underline underline-offset-2">Desconectar</button>
              </div>
            ) : (
              <p className="text-sm font-semibold text-[#5c6b62]">Nenhuma impressora USB conectada ainda. Ligue o cabo neste aparelho e toque no botão abaixo — a lista abre no próprio navegador.</p>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <button type="button" disabled={usbBusy || !usbSupported} onClick={() => void scanUsb(false)} className="rounded-xl bg-[#0f766e] px-4 py-2.5 font-display font-bold text-white disabled:opacity-40">
                {usbBusy ? "Conectando…" : "Conectar impressora USB"}
              </button>
              <button type="button" disabled={usbBusy || !usbSupported} onClick={() => void scanUsb(true)} className="rounded-xl border border-[#0f766e] px-4 py-2.5 font-display font-bold text-[#0f766e] disabled:opacity-40">
                Não apareceu? Mostrar todos os USB
              </button>
            </div>
            <p className="mt-2 text-xs text-[#5c6b62]">No Windows, o driver da impressora pode segurar o USB e o navegador não conseguir acessar — se acontecer, a tela avisa e a comanda sai pela janela de impressão, com ela instalada no PC.</p>
          </div>
        )}
        {settings.connection === "rede" && (
          <div className="mt-3 rounded-2xl bg-white px-4 py-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_8rem]">
              <div>
                <label htmlFor="imp-ip" className="text-sm font-bold">IP da impressora na rede da loja</label>
                <input id="imp-ip" className={`${inputCls} mt-1.5`} value={settings.networkHost} inputMode="decimal"
                  onChange={(e) => update({ networkHost: e.target.value.replace(/[^0-9a-zA-Z.\-]/g, "") })} placeholder="Ex.: 192.168.0.50" />
              </div>
              <div>
                <label htmlFor="imp-port" className="text-sm font-bold">Porta</label>
                <input id="imp-port" className={`${inputCls} mt-1.5`} value={settings.networkPort} inputMode="numeric"
                  onChange={(e) => update({ networkPort: Math.min(65535, Math.max(1, Number(e.target.value.replace(/\D/g, "")) || 9100)) })} />
              </div>
            </div>
            <p role="alert" className="mt-3 rounded-xl bg-amber-100 px-3 py-2 text-sm font-semibold text-amber-900">
              O IP fica salvo neste aparelho, mas o navegador não abre conexão direta com a impressora de rede e o servidor do MaiaFood fica na nuvem, fora da rede da sua loja — ninguém aqui finge que imprimiu no IP. Caminhos reais: instale a impressora neste aparelho/PC e imprima pela <strong>janela de impressão</strong>, ou baixe o <strong>arquivo da comanda (.prn)</strong> no teste abaixo para o programa/agente local dela. Impressão direta no IP pede um agente instalado na loja ou o aplicativo MaiaFood.
            </p>
          </div>
        )}
        {settings.connection === "janela" && (
          <p className="mt-3 rounded-2xl bg-white px-4 py-3 text-sm font-semibold text-[#5c6b62]">
            A comanda abre na janela de impressão do aparelho e você escolhe a impressora já instalada nele (USB, rede ou Bluetooth do sistema). É o caminho que funciona com praticamente qualquer impressora, antiga ou nova.
          </p>
        )}

        <div className="mt-4 border-t border-[#e7e7e0] pt-4">
          <p className="font-display text-lg font-black">Perfil da impressora</p>
          <p className="mt-2 text-sm font-bold">Largura do papel</p>
          <div className="mt-1.5 grid grid-cols-2 gap-2">
            {(["58", "80"] as const).map((paper) => (
              <button key={paper} type="button" aria-pressed={settings.paper === paper} onClick={() => update({ paper })}
                className={`rounded-xl px-3 py-2.5 font-display font-bold ${settings.paper === paper ? "bg-[#0f766e] text-white" : "border border-[#d8d8d2] bg-white"}`}>
                {paper} mm{paper === "58" ? " (bobina estreita)" : " (bobina larga)"}
              </button>
            ))}
          </div>
          <p className="mt-3 text-sm font-bold">Modelo</p>
          <div className="mt-1.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button type="button" aria-pressed={settings.compat === "nova"} onClick={() => update({ compat: "nova" })}
              className={`rounded-xl px-3 py-2.5 text-left font-display font-bold ${settings.compat === "nova" ? "bg-[#0f766e] text-white" : "border border-[#d8d8d2] bg-white"}`}>
              Nova / rápida
              <span className="block text-xs font-semibold opacity-80">Envio rápido da comanda.</span>
            </button>
            <button type="button" aria-pressed={settings.compat === "antiga"} onClick={() => update({ compat: "antiga" })}
              className={`rounded-xl px-3 py-2.5 text-left font-display font-bold ${settings.compat === "antiga" ? "bg-[#0f766e] text-white" : "border border-[#d8d8d2] bg-white"}`}>
              Antiga / compatível
              <span className="block text-xs font-semibold opacity-80">Envio devagar, em pedaços pequenos, para não perder o meio da comanda.</span>
            </button>
          </div>
          {toggleRow("Corta o papel sozinha", "Desligue se a sua impressora não tem guilhotina — a comanda só avança o papel no fim.", settings.cutter, (v) => update({ cutter: v }))}
        </div>
      </div>

      <div className="mt-4 rounded-3xl bg-[#f6f6f3] p-4 sm:p-5">
        {toggleRow("Impressão customizada", "Montar o conteúdo da impressão no dispositivo, escolhendo o que imprimir em cada linha.", settings.custom, (v) => update({ custom: v }))}
        {settings.custom && (
          <div className="mb-2 grid grid-cols-1 gap-1.5 rounded-2xl bg-white p-3 sm:grid-cols-2">
            {fieldLabels.map((f) => (
              <label key={f.key} className="flex cursor-pointer items-center gap-2.5 rounded-xl px-2 py-2 text-sm font-semibold hover:bg-[#f6f6f3]">
                <input
                  type="checkbox" checked={settings.fields[f.key]}
                  onChange={(e) => update({ fields: { ...settings.fields, [f.key]: e.target.checked } })}
                  className="h-5 w-5 accent-[#0f766e]"
                />
                {f.label}
              </label>
            ))}
            <p className="px-2 text-xs text-[#5c6b62] sm:col-span-2">Os itens do pedido sempre saem na comanda. O resto é você quem escolhe aqui.</p>
          </div>
        )}
        {toggleRow("Modo Avançado", "", settings.advanced, (v) => update({ advanced: v }))}
        {settings.advanced && (
          <div className="mb-2 space-y-3 rounded-2xl bg-white p-3">
            <div>
              <p className="text-sm font-bold">Cópias por pedido</p>
              <div className="mt-1.5 grid grid-cols-3 gap-2">
                {[1, 2, 3].map((n) => (
                  <button key={n} type="button" aria-pressed={settings.copies === n} onClick={() => update({ copies: n })}
                    className={`rounded-xl px-3 py-2.5 font-display font-bold ${settings.copies === n ? "bg-[#0f766e] text-white" : "border border-[#d8d8d2] bg-white"}`}>
                    {n} {n === 1 ? "via" : "vias"}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label htmlFor="imp-name" className="text-sm font-bold">Nome da impressora nesta loja</label>
              <input id="imp-name" {...FIELDS.updateStoreSettingsFull.printerName} className={`${inputCls} mt-1.5`} value={printerName}
                onChange={(e) => { setPrinterName(e.target.value); setSaved(false); }} placeholder="Ex.: Térmica cozinha — USB" />
              <p className="mt-1 text-xs text-[#5c6b62]">Nome que aparece no painel para identificar a impressora desta loja.</p>
            </div>
          </div>
        )}
        {toggleRow("Impressão Automática", settings.connection === "ble" || settings.connection === "usb" ? "Imprime sozinha ao receber pedido novo, na impressora deste aparelho." : settings.connection === "agente" || settings.connection === "spp" ? "Pedido novo entra na fila e o agente do PC imprime sozinho (precisa do agente pareado e rodando)." : "Neste tipo de impressora ela não imprime sozinha pelo navegador — o painel avisa e você imprime em Pedidos → Imprimir.", autoPrint, (v) => { setAutoPrint(v); setSaved(false); })}

        <div className="border-b border-[#e7e7e0] py-4">
          <p className="font-display text-lg font-black">Modo de impressão</p>
          <div className="mt-2 rounded-2xl bg-white p-2">
            <p className="rounded-xl bg-[#0f766e] px-4 py-3 font-display text-lg font-bold text-white">{PRINTER_MODE_LABEL[settings.mode]}</p>
            {pickMode ? (
              <div className="mt-2 space-y-1.5">
                {(Object.keys(PRINTER_MODE_LABEL) as PrinterMode[]).map((m) => (
                  <button key={m} type="button" onClick={() => { update({ mode: m, custom: false }); setPickMode(false); }}
                    className={`w-full rounded-xl border px-4 py-2.5 text-left font-display font-bold ${settings.mode === m && !settings.custom ? "border-[#0f766e] text-[#0f766e]" : "border-[#d8d8d2]"}`}>
                    {PRINTER_MODE_LABEL[m]}
                  </button>
                ))}
                <p className="px-1 text-xs text-[#5c6b62]">Escolher um modo desliga a impressão customizada. Para montar linha a linha, ligue a customizada acima.</p>
              </div>
            ) : (
              <button type="button" onClick={() => setPickMode(true)} className="mt-2 w-full rounded-xl border border-[#0f766e] px-4 py-2.5 font-display font-bold text-[#0f766e]">Alterar</button>
            )}
          </div>
        </div>

        <div className="border-b border-[#e7e7e0] py-4">
          <p className="font-display text-lg font-black">Tamanho da Fonte</p>
          <div className="mt-2 rounded-2xl bg-white p-2">
            <p className="rounded-xl bg-[#0f766e] px-4 py-3 font-display text-lg font-bold text-white">{PRINTER_FONT_LABEL[settings.font]}</p>
            {pickFont ? (
              <div className="mt-2 space-y-1.5">
                {(Object.keys(PRINTER_FONT_LABEL) as PrinterFont[]).map((f) => (
                  <button key={f} type="button" onClick={() => { update({ font: f }); setPickFont(false); }}
                    className={`w-full rounded-xl border px-4 py-2.5 text-left font-display font-bold ${settings.font === f ? "border-[#0f766e] text-[#0f766e]" : "border-[#d8d8d2]"}`}
                    style={{ fontSize: PRINTER_FONT_PX[f] + 2 }}>
                    {PRINTER_FONT_LABEL[f]}
                  </button>
                ))}
              </div>
            ) : (
              <button type="button" onClick={() => setPickFont(true)} className="mt-2 w-full rounded-xl border border-[#0f766e] px-4 py-2.5 font-display font-bold text-[#0f766e]">Alterar</button>
            )}
          </div>
        </div>

        {settings.connection === "ble" && (<>
        <div className="flex items-center gap-3 pt-4">
          <p className="min-w-0 flex-1 font-display text-lg font-black">Escanear dispositivos</p>
          <button type="button" onClick={() => void scan()} disabled={scanning || !btSupported}
            aria-label="Escanear dispositivos Bluetooth"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[#0284c7] disabled:opacity-40">
            <RefreshCw size={26} className={scanning ? "animate-spin" : ""} />
          </button>
        </div>
        {!btSupported && (
          <p role="alert" className="mt-2 rounded-xl bg-amber-100 px-3 py-2 text-sm font-semibold text-amber-900">
            Este navegador não suporta Bluetooth (Web Bluetooth) — no iPhone/Safari é assim mesmo. Para parear a impressora, abra o MaiaFood no Chrome do Android. Aqui, a comanda imprime pela janela de impressão do aparelho.
          </p>
        )}
        {btSupported && (
          <p className="mt-1 text-sm text-[#5c6b62]">Toque no botão de escanear: a lista de dispositivos abre no próprio navegador e você escolhe a impressora para parear. Se a sua não aparece aqui, ela pode ser Bluetooth antiga (clássico/SPP) — troque o tipo no topo da tela.</p>
        )}
        </>)}
      </div>

      {settings.connection === "ble" && (
      <div className="mt-4 rounded-3xl bg-[#f6f6f3] p-4 sm:p-5">
        {settings.btName ? (
          <div className={`flex items-center gap-3 rounded-2xl border-2 bg-white px-4 py-3 ${connected ? "border-emerald-500" : "border-[#e7e7e0]"}`}>
            <div className="min-w-0 flex-1">
              <p className="truncate font-display text-lg font-black">{settings.btName}</p>
              <p className="text-sm text-[#5c6b62]">Impressora Bluetooth deste aparelho</p>
            </div>
            {connected ? (
              <span className="shrink-0 font-display font-black text-emerald-600">EMPARELHADO</span>
            ) : (
              <button type="button" onClick={() => void scan()} disabled={scanning || !btSupported} className="shrink-0 font-display text-lg font-bold text-[#0284c7] disabled:opacity-40">Parear</button>
            )}
          </div>
        ) : (
          <p className="text-sm font-semibold text-[#5c6b62]">Nenhum dispositivo pareado ainda. Escaneie acima e escolha a impressora na lista do navegador.</p>
        )}
        {settings.btName && (
          <button type="button" onClick={() => { disconnectBtPrinter(); update({ btName: "", btId: "" }); setConnected(false); setNotice("Impressora despareada deste aparelho."); }}
            className="mt-3 text-sm font-bold text-red-600 underline underline-offset-2">
            Desparear impressora
          </button>
        )}
      </div>
      )}

      <div className="mt-4 rounded-3xl bg-[#f6f6f3] p-4 sm:p-5">
        <p className="font-display text-lg font-black">Comanda de teste</p>
        <p className="mt-0.5 text-sm text-[#5c6b62]">É assim que a comanda vai sair com as escolhas acima ({PRINTER_CONNECTION_LABEL[settings.connection]}, papel {settings.paper} mm, {PRINTER_MODE_LABEL[settings.mode].toLowerCase()}, fonte {PRINTER_FONT_LABEL[settings.font].toLowerCase()}).</p>
        <div id="comanda-print" data-paper={settings.paper} className="mt-3 rounded-2xl border-2 border-dashed border-[#c9c9c2] bg-white p-4">
          <pre className="whitespace-pre-wrap font-mono leading-snug" style={{ fontSize: PRINTER_FONT_PX[settings.font] }}>{buildReceiptText(store, testOrder, settings)}</pre>
        </div>
        <button type="button" onClick={() => void printTest()} className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-[#1a1a1a] px-3 py-3 font-display font-bold text-white">
          <Printer size={18} /> {settings.connection === "ble" || settings.connection === "usb" ? "Imprimir comanda de teste" : settings.connection === "agente" || settings.connection === "spp" ? "Mandar teste para o agente do PC" : "Testar pela janela de impressão"}
        </button>
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
          <button type="button" onClick={printTestWindow} className="rounded-xl border border-[#d8d8d2] bg-white px-3 py-2.5 font-display font-bold">
            Janela de impressão
          </button>
          <button type="button" onClick={() => { downloadEscPosFile(buildReceiptText(store, testOrder, settings), settings, "comanda-teste.prn"); setNotice("Arquivo de teste (.prn) baixado — é a comanda em ESC/POS, para o programa/agente local da impressora."); }} className="rounded-xl border border-[#d8d8d2] bg-white px-3 py-2.5 font-display font-bold">
            Baixar teste (.prn)
          </button>
        </div>
      </div>

      {error && <p role="alert" className="mt-4 text-sm font-semibold text-red-600">{error}</p>}
      {notice && <p role="status" className="mt-4 text-sm font-semibold text-emerald-700">{notice}</p>}
      {saved && <p role="status" className="mt-4 text-sm font-semibold text-emerald-600">Configurações de impressora salvas.</p>}
      <button type="button" disabled={save.isPending} onClick={() => { setSaved(false); setError(""); save.mutate(); }} className={`${btnPrimary} mt-4 w-full py-3`}>
        {save.isPending ? "Salvando…" : "Salvar configurações"}
      </button>
      <p className="mt-2 text-xs text-[#5c6b62]">Tipo, perfil, modo, fonte e dispositivo valem neste aparelho (cada aparelho tem a sua impressora). A impressão automática e o nome da impressora ficam salvos na loja.</p>
    </section>
  );
}

function OrdersTab({ store, onGo }: { store: Store; onGo: (s: PanelScreen) => void }) {
  const storeId = store.id;
  const queryClient = useQueryClient();
  const [textSearch, setTextSearch] = useState("");
  const [dateSearch, setDateSearch] = useState("");
  const searchFrom = dateSearch ? new Date(`${dateSearch}T00:00:00`).toISOString() : "";
  const searchTo = dateSearch ? new Date(new Date(`${dateSearch}T00:00:00`).getTime() + 24 * 60 * 60 * 1000).toISOString() : "";
  const searching = textSearch.trim() !== "" || dateSearch !== "";
  const orders = useQuery({ queryKey: ["orders", storeId], queryFn: () => api.listOrders({ storeId, limit: 200 }), refetchInterval: 5000, refetchIntervalInBackground: true, refetchOnWindowFocus: true, staleTime: 0 });
  // Busca separada no servidor (nº/nome/data, dentro dos 30 dias): o quadro
  // e os indicadores continuam com a listagem normal enquanto busca.
  const searchOrders = useQuery({
    queryKey: ["orders-search", storeId, textSearch.trim(), dateSearch],
    queryFn: () => api.listOrders({ storeId, limit: 200, search: textSearch.trim(), dateFrom: searchFrom, dateTo: searchTo }),
    enabled: searching,
  });
  const customers = useQuery({ queryKey: ["customers", storeId], queryFn: () => api.listCustomers({ storeId }) });
  const [dayFilter, setDayFilter] = useState<"hoje" | "ontem" | "agendados" | "todos">("hoje");
  const [view, setView] = useState<"quadro" | "recebido" | "aceito" | "pronto" | "saiu" | "entregue" | "cancelados" | "cozinha">("quadro");
  const [showAcoes, setShowAcoes] = useState(false);
  const [typeFilter, setTypeFilter] = useState<string>("todos");
  const [dispatchDraft, setDispatchDraft] = useState<Record<number, string>>({});
  const couriersQ = useQuery({ queryKey: ["couriers", storeId], queryFn: () => api.listCouriers({ storeId }) });
  const activeCouriers = (couriersQ.data?.couriers ?? []).filter((c) => c.active);
  const [refusalDraft, setRefusalDraft] = useState<Record<number, string>>({});
  const [soundOn, setSoundOnState] = useState(orderSoundOn);
  useEffect(() => {
    const sync = () => setSoundOnState(orderSoundOn());
    window.addEventListener(ORDER_SOUND_EVENT, sync);
    return () => window.removeEventListener(ORDER_SOUND_EVENT, sync);
  }, []);
  const [newAlert, setNewAlert] = useState(false);
  const [error, setError] = useState("");
  const [showQr, setShowQr] = useState(false);
  const [qrUrl, setQrUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [printView, setPrintView] = useState<Order | null>(null);
  const [printCopied, setPrintCopied] = useState(false);
  const [printTried, setPrintTried] = useState(false);
  const [printBtBusy, setPrintBtBusy] = useState(false);
  const [printBtMsg, setPrintBtMsg] = useState("");
  const [waSheet, setWaSheet] = useState<Order | null>(null);
  const [waSheetKind, setWaSheetKind] = useState<"pedido" | "saiu">("pedido");
  const [waSheetCopied, setWaSheetCopied] = useState(false);
  const [waSheetShowMsg, setWaSheetShowMsg] = useState(false);
  const [waSheetBlocked, setWaSheetBlocked] = useState(false);
  const [waSheetLinkCopied, setWaSheetLinkCopied] = useState(false);
  const [waTrying, setWaTrying] = useState(false);
  const [waNotice, setWaNotice] = useState<{ kind: "ok" | "warn"; text: string } | null>(null);
  const waOpenTimerRef = useRef<number | null>(null);
  const waLeftRef = useRef(false);
  const [waPhoneDraft, setWaPhoneDraft] = useState<Record<number, string>>({});
  const [waPhoneError, setWaPhoneError] = useState<Record<number, string>>({});
  const link = storeFullLink(store.slug);
  useEffect(() => {
    if (!showQr) return;
    let alive = true;
    QRCode.toDataURL(link, { width: 320, margin: 2 }).then((url) => { if (alive) setQrUrl(url); }).catch(() => { if (alive) setQrUrl(""); });
    return () => { alive = false; };
  }, [showQr, link]);

  /**
   * Vigia da abertura do WhatsApp na tela de envio: quando o WhatsApp (ou o
   * navegador) abre de verdade, esta página sai de vista/perde o foco — o
   * `markWaLeft` registra isso. Se o lojista toca num botão de abrir e o
   * prazo passa com a página continua visível, a abertura foi bloqueada pelo
   * aplicativo: aí a tela mostra o aviso de bloqueio com o link para copiar,
   * em vez de o toque "não acontecer nada" (era a queixa do Eduardo: os dois
   * botões de abrir não abriam e nenhum erro aparecia).
   */
  useEffect(() => {
    const markWaLeft = () => { waLeftRef.current = true; };
    const onVis = () => { if (document.visibilityState === "hidden") markWaLeft(); };
    window.addEventListener("blur", markWaLeft);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("blur", markWaLeft);
      document.removeEventListener("visibilitychange", onVis);
      if (waOpenTimerRef.current !== null) window.clearTimeout(waOpenTimerRef.current);
    };
  }, []);

  const armWaOpenCheck = (onBlocked: () => void, ms = 2000) => {
    waLeftRef.current = false;
    if (waOpenTimerRef.current !== null) window.clearTimeout(waOpenTimerRef.current);
    waOpenTimerRef.current = window.setTimeout(() => {
      waOpenTimerRef.current = null;
      setWaTrying(false);
      if (!waLeftRef.current && document.visibilityState === "visible") onBlocked();
    }, ms);
  };

  /**
   * Botão verde "Abrir o WhatsApp do cliente" — a abertura ESCALONADA.
   *
   * Causa real das falhas anteriores, confirmada pelo Eduardo no aparelho
   * dele (print da tela de envio: NENHUM botão de link abria nada): o
   * MaiaFood roda dentro de um quadro (iframe) do aplicativo do Muse, e
   * esse quadro bloqueia em silêncio TODA abertura por link — janela nova
   * (target=_blank), janela principal (target=_top) e a navegação do próprio
   * quadro. Não é o número (o +55 está certo) nem a mensagem: é o quadro que
   * não entrega link nenhum para fora. Por isso este botão NÃO é mais um
   * link: ele chama o aplicativo do WhatsApp DIRETO pelo endereço interno
   * dele (whatsapp://send), que não passa pelo wa.me nem por janela nenhuma;
   * se o aparelho recusar também esse chamado (o vigia percebe: a página
   * continua visível), ele tenta em seguida o link wa.me em janela nova; e
   * se esse também for bloqueado, a tela mostra NA HORA o aviso de bloqueio
   * com o link para copiar — nunca mais "toquei e não aconteceu nada". A
   * tela dá retorno imediato ("Abrindo o WhatsApp…") desde o primeiro toque.
   */
  const openCustomerWhatsApp = (num: string, msg: string) => {
    setWaSheetBlocked(false);
    setWaTrying(true);
    const waHref = `https://wa.me/${num}?text=${encodeURIComponent(msg)}`;
    const appHref = `whatsapp://send?phone=${num}&text=${encodeURIComponent(msg)}`;
    const tryWebLink = () => {
      try {
        const a = document.createElement("a");
        a.href = waHref;
        a.target = "_blank";
        a.rel = "noreferrer";
        a.style.display = "none";
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      } catch { /* o vigia abaixo mostra o aviso de bloqueio */ }
      armWaOpenCheck(() => setWaSheetBlocked(true));
    };
    try {
      const a = document.createElement("a");
      a.href = appHref;
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    } catch { /* aparelho sem o chamado direto — o vigia tenta o link */ }
    armWaOpenCheck(tryWebLink, 1600);
  };

  /**
   * Compartilhar a mensagem do pedido — o conserto do "nem compartilhando vai".
   *
   * Causa real, confirmada no celular do Eduardo: dentro do aplicativo, a
   * página NÃO tem folha de compartilhamento (o Android só oferece isso para
   * o navegador, não para a página dentro de aplicativo) e também não abre
   * link para fora. O botão antigo chamava um compartilhar que não existe
   * neste ambiente e o aviso de falha nascia embaixo de um bloco enorme,
   * fora da tela — o toque parecia não fazer nada.
   *
   * Agora o toque SEMPRE faz algo de verdade, na hora, com o aviso bem no
   * topo da tela: se a folha existe neste aparelho, ela abre; se não existe
   * ou o aplicativo bloqueia, a mensagem do pedido é COPIADA no mesmo toque
   * e a tela diz para abrir o WhatsApp e colar na conversa do cliente. Se
   * nem a cópia automática passar, a mensagem aparece em campo selecionável
   * para copiar na mão. Nada fica em silêncio.
   */
  const shareWaSheetMessage = (order: Order, msg: string) => {
    const firstName = order.customerName.split(" ")[0];
    const copyAndTell = (why: string) => {
      if (copyTextSync(msg)) {
        setWaSheetCopied(true);
        setWaNotice({ kind: "ok", text: `${why} Já copiei a mensagem do pedido para você: abra o WhatsApp, entre na conversa de ${firstName}, cole e envie.` });
      } else {
        setWaSheetShowMsg(true);
        setWaNotice({ kind: "warn", text: `${why} A cópia automática também foi bloqueada: a mensagem está no campo aqui embaixo — toque nela, selecione tudo, copie e cole na conversa de ${firstName} no WhatsApp.` });
      }
    };
    if (!nativeShareSupported()) {
      copyAndTell("A folha de compartilhar não abre dentro deste aplicativo.");
      return;
    }
    setWaNotice({ kind: "ok", text: "Abrindo a folha de compartilhar do celular…" });
    let done = false;
    const timer = window.setTimeout(() => {
      if (done) return;
      done = true;
      if (document.visibilityState === "visible") copyAndTell("A folha de compartilhar não abriu neste aparelho.");
    }, 3000);
    void shareTextNative(`Pedido #${order.id} — ${store.name}`, msg).then((r) => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      if (r === "shared") setWaNotice({ kind: "ok", text: "Pronto — você compartilhou a mensagem do pedido." });
      else if (r === "cancelled") setWaNotice({ kind: "warn", text: "Você fechou a folha de compartilhar sem enviar — nada foi enviado. Toque em Compartilhar de novo ou copie a mensagem aqui embaixo." });
      else copyAndTell("O aplicativo bloqueou a folha de compartilhar.");
    });
  };

  /** Copiar a mensagem do pedido no próprio toque, com aviso no topo da tela. */
  const copyWaSheetMessage = (msg: string) => {
    if (copyTextSync(msg)) {
      setWaSheetCopied(true);
      setWaNotice({ kind: "ok", text: "Mensagem do pedido copiada! Abra o WhatsApp, entre na conversa do cliente, cole e envie." });
      return;
    }
    void copyTextToClipboard(msg).then((ok) => {
      if (ok) {
        setWaSheetCopied(true);
        setWaNotice({ kind: "ok", text: "Mensagem do pedido copiada! Abra o WhatsApp, entre na conversa do cliente, cole e envie." });
      } else {
        setWaSheetShowMsg(true);
        setWaNotice({ kind: "warn", text: "A cópia automática foi bloqueada neste aparelho. A mensagem está no campo aqui embaixo: toque nela, selecione tudo e copie na mão." });
      }
    });
  };

  /** Copiar o link do WhatsApp (wa.me) no próprio toque, com aviso no topo. */
  const copyWaSheetLink = (waHref: string) => {
    if (copyTextSync(waHref)) {
      setWaSheetLinkCopied(true);
      setWaNotice({ kind: "ok", text: "Link do WhatsApp copiado! Cole no navegador do celular: ele abre a conversa do cliente com a mensagem pronta." });
      return;
    }
    void copyTextToClipboard(waHref).then((ok) => {
      setWaSheetLinkCopied(ok);
      setWaNotice(ok
        ? { kind: "ok", text: "Link do WhatsApp copiado! Cole no navegador do celular: ele abre a conversa do cliente com a mensagem pronta." }
        : { kind: "warn", text: "A cópia automática foi bloqueada neste aparelho. Use o botão “Copiar a mensagem do pedido” ou copie a mensagem no campo aqui embaixo." });
      if (!ok) setWaSheetShowMsg(true);
    });
  };

  const channels = useMutation({
    mutationFn: async (a: { isOpen: boolean; deliveryOpen: boolean }) => api.setStoreChannels({ storeId: store.id, isOpen: a.isOpen, deliveryOpen: a.deliveryOpen, scheduledPause: store.scheduledPause }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["stores"] }); queryClient.invalidateQueries({ queryKey: ["menu", store.id] }); },
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível atualizar a loja."),
  });
  const setStatus = useMutation({
    mutationFn: async (args: { orderId: number; status: Exclude<Order["status"], "aguardando_pagamento">; refusalReason?: string }) => {
      let cancelPassword = "";
      if ((args.status === "cancelado" || args.status === "recusado") && store.optionalFeatures.cancelPasswordEnabled) {
        cancelPassword = window.prompt("Senha de cancelamento do responsável:") ?? "";
      }
      const r = await api.updateOrderStatus({ orderId: args.orderId, status: args.status, refusalReason: args.refusalReason ?? "", cancelPassword });
      if (args.status === "pronto" && store.optionalFeatures.notifyOrderReady) setWaNotice({ kind: "ok", text: `Pedido #${args.orderId} pronto! Avise o cliente ou despache.` });
      return r;
    },
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["orders", storeId] }); queryClient.invalidateQueries({ queryKey: ["stores"] }); },
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível atualizar o pedido."),
  });
  const setPaidCourier = useMutation({
    mutationFn: async (args: { orderId: number; paid?: boolean; courier?: string }) => api.setOrderPaidCourier({ orderId: args.orderId, paid: args.paid ?? null, courier: args.courier ?? null }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["orders", storeId] }),
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível atualizar o pedido."),
  });
  const dispatch = useMutation({
    mutationFn: async (args: { order: Order; courierId: number | null; courierName: string }) => api.assignCourierAndDispatch({ orderId: args.order.id, courierId: args.courierId }),
    onSuccess: (_data, args) => {
      queryClient.invalidateQueries({ queryKey: ["orders", storeId] });
      queryClient.invalidateQueries({ queryKey: ["stores"] });
      // Despachou (com ou sem motoboy): abre na hora o aviso de WhatsApp do
      // cliente com a mensagem "seu pedido saiu para entrega" pronta. O botão
      // continua no cartão do pedido em Saiu, para avisar de novo se precisar.
      const num = waIntlPhone(args.order.customerPhone);
      if (num.length === 12 || num.length === 13) {
        openWaSheet({ ...args.order, status: "saiu", courier: args.courierName, courierId: args.courierId, dispatchedAt: new Date().toISOString() }, "saiu");
      }
    },
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível despachar o pedido."),
  });
  const saveCustPhone = useMutation({
    mutationFn: async (args: { orderId: number; phone: string }) => api.updateOrderCustomerPhone(args),
    onSuccess: (_data, args) => { setWaPhoneError((prev) => ({ ...prev, [args.orderId]: "" })); queryClient.invalidateQueries({ queryKey: ["orders", storeId] }); },
    onError: (e, args) => setWaPhoneError((prev) => ({ ...prev, [args.orderId]: e instanceof Error ? e.message : "Não foi possível salvar o telefone do cliente." })),
  });

  const all = orders.data?.orders ?? [];
  const newCount = all.filter((o) => o.status === "novo").length;
  const prevNewRef = useRef<number | null>(null);
  // O som alto repetindo é do painel inteiro (PainelView): aqui só o aviso
  // visual de que chegou pedido novo agora.
  useEffect(() => {
    if (prevNewRef.current !== null && newCount > prevNewRef.current) setNewAlert(true);
    prevNewRef.current = newCount;
  }, [newCount]);
  const scheduledCount = all.filter((o) => o.scheduledAt).length;
  const custByPhone = new Map((customers.data?.customers ?? []).map((c) => [c.phone.replace(/\D/g, ""), c]));

  const dayKeyOf = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  const todayK = dayKeyOf(new Date());
  const yestDate = new Date(); yestDate.setDate(yestDate.getDate() - 1);
  const yestK = dayKeyOf(yestDate);
  const base = all.filter((o) => {
    if (dayFilter === "hoje" && dayKeyOf(new Date(o.createdAt)) !== todayK) return false;
    if (dayFilter === "ontem" && dayKeyOf(new Date(o.createdAt)) !== yestK) return false;
    if (dayFilter === "agendados" && !o.scheduledAt) return false;
    if (typeFilter !== "todos" && o.orderType !== typeFilter) return false;
    return true;
  });
  // Resultados da busca: todos os status (entregue/cancelado antigos
  // inclusive), respeitando só o tipo de pedido escolhido.
  const searchResults = (searchOrders.data?.orders ?? []).filter((o) => typeFilter === "todos" || o.orderType === typeFilter);
  const inStatus = (ss: Order["status"][]) => base.filter((o) => ss.includes(o.status));
  const colRecebidos = inStatus(["novo"]);
  const colAceitos = inStatus(["preparando"]);
  const colProntos = inStatus(["pronto"]);
  const listSaiu = inStatus(["saiu"]);
  const listEntregues = inStatus(["entregue"]);
  const listCancelados = inStatus(["cancelado", "recusado"]);
  // Contadores Saiu/Entregues/Cancelados são TOTAIS da loja, sem filtro de
  // dia/tipo/busca: pedido entregue ou cancelado nunca "some" atrás do
  // filtro "Pedidos hoje" (queixa do Eduardo: entregou ~5 e o contador
  // marcava zero). Tocar no contador limpa os filtros e mostra a lista toda.
  // Contadores vêm do servidor (todos os pedidos da loja, sem limite da
  // listagem); a conta local é só reserva se a resposta vier sem counts.
  const serverCounts = orders.data?.counts;
  const totalRecebidos = serverCounts?.novo ?? all.filter((o) => o.status === "novo").length;
  const totalAceitos = serverCounts?.preparando ?? all.filter((o) => o.status === "preparando").length;
  const totalProntos = serverCounts?.pronto ?? all.filter((o) => o.status === "pronto").length;
  const totalSaiu = serverCounts?.saiu ?? all.filter((o) => o.status === "saiu").length;
  const totalEntregues = serverCounts?.entregue ?? all.filter((o) => o.status === "entregue").length;
  const totalCancelados = serverCounts ? serverCounts.cancelado + serverCounts.recusado : all.filter((o) => o.status === "cancelado" || o.status === "recusado").length;
  // "Todos" da referência não conta cancelado/recusado (no print dele:
  // Todos (0) com Cancelado (1)).
  const totalTodos = serverCounts ? serverCounts.total - totalCancelados : all.filter((o) => o.status !== "cancelado" && o.status !== "recusado").length;

  // Indicadores de HOJE, calculados só dos pedidos reais da loja (sem pedido, sem número).
  const todayOrders = all.filter((o) => dayKeyOf(new Date(o.createdAt)) === todayK);
  const deliveredToday = todayOrders.filter((o) => o.status === "entregue" && o.deliveredAt);
  const avgDeliveryMin = deliveredToday.length > 0 ? Math.round(deliveredToday.reduce((s, o) => s + (new Date(o.deliveredAt!).getTime() - new Date(o.createdAt).getTime()), 0) / deliveredToday.length / 60000) : null;
  const readyToday = todayOrders.filter((o) => o.readyAt);
  const avgPrepMin = readyToday.length > 0 ? Math.round(readyToday.reduce((s, o) => s + (new Date(o.readyAt!).getTime() - new Date(o.createdAt).getTime()), 0) / readyToday.length / 60000) : null;
  const nowMs = Date.now();
  const isLate = (o: Order) => {
    if (o.status !== "novo" && o.status !== "preparando" && o.status !== "pronto" && o.status !== "saiu") return false;
    const estMin = store.prepTimeMin + (o.orderType === "retirada" || o.orderType === "mesa" ? 0 : store.deliveryTimeMin);
    return nowMs - new Date(o.createdAt).getTime() > estMin * 60000;
  };
  const lateCount = todayOrders.filter(isLate).length;

  /** Texto puro da comanda — copiar e Bluetooth usam o mesmo texto, no modo/campos escolhidos em Impressoras. */
  const printerSettings = loadPrinterSettings(store.id);
  const receiptText = (order: Order): string => buildReceiptText(store, order, printerSettings);

  /**
   * Abre a comanda do pedido NA PRÓPRIA TELA. Era aqui que a impressão
   * quebrava no celular: o código antigo abria uma janelinha nova
   * (window.open), que o aplicativo bloqueia em silêncio — não imprimia, não
   * abria nada e não mostrava erro nenhum. Agora a comanda completa aparece
   * nesta tela, legível, com o estado da impressora configurada da loja e as
   * saídas que funcionam no aparelho (janela de impressão ou copiar a
   * comanda). O pedido já está salvo no painel de qualquer jeito.
   */
  const printOrder = (order: Order) => { setPrintCopied(false); setPrintTried(false); setPrintBtMsg(""); setPrintView(order); };

  /** Mensagem completa do pedido para o WhatsApp DO CLIENTE (itens, total, status, pagamento, endereço). Fonte única: o cartão do pedido e a tela de envio usam o mesmo texto. */
  const customerWaMessage = (order: Order, kind: "pedido" | "saiu" = "pedido"): string => {
    if (kind === "saiu") {
      return [
        `Olá, ${order.customerName.split(" ")[0]}! Aqui é da ${store.name}. 🛵`,
        "",
        `Seu pedido #${order.id} saiu para entrega${order.courier ? `, com o motoboy ${order.courier}` : ""}. Já já chega aí!`,
        deliveryCodeOf(order.customerPhone) ? `Na entrega, informe o código de confirmação: *${deliveryCodeOf(order.customerPhone)}*` : "",
        order.address ? `Entrega em: ${order.address}${order.deliveryCity ? ` — ${order.deliveryCity}` : ""}` : "",
        `Total: ${fmt(order.totalCents)} — pagamento: ${order.paymentMethod}${order.paid ? " (já pago)" : " (a receber)"}`,
      ].filter((l) => l !== "").join("\n");
    }
    const meta = ORDER_STATUS.find((s) => s.key === order.status)!;
    return [
      `Olá, ${order.customerName.split(" ")[0]}! Aqui é da ${store.name}.`,
      "",
      `*Pedido #${order.id} — ${meta.label}*`,
      ...order.lines.map((l) => `${l.qty}x ${l.itemName} — ${fmt(l.qty * l.unitPriceCents)}${l.optionsText ? `\n   ${l.optionsText}` : ""}${l.note ? `\n   Obs: ${l.note}` : ""}`),
      "",
      `*Total: ${fmt(order.totalCents)}*`,
      `Pagamento: ${order.paymentMethod}${order.paid ? " (já pago)" : " (a receber)"}`,
      order.address ? `Entrega em: ${order.address}${order.deliveryCity ? ` — ${order.deliveryCity}` : ""}` : "Retirada na loja",
    ].join("\n");
  };

  /**
   * Abre a tela de envio do WhatsApp do cliente NA PRÓPRIA PÁGINA. Era aqui
   * que o envio quebrava no celular do lojista: o botão era um link direto
   * (target=_blank) para o wa.me — dentro do aplicativo, essa abertura de
   * janela nova é bloqueada em silêncio e o toque "não ia" para lugar nenhum
   * (conferido no aparelho de teste: o toque disparava a abertura e ela morria
   * sem abrir nada nem mostrar erro). Agora o toque abre esta tela com o
   * número de destino conferido, o link de abrir e a mensagem pronta para
   * copiar — o envio tem saída mesmo quando o WhatsApp não abre.
   *
   * Dentro da tela, o botão verde chama o WhatsApp DIRETO pelo endereço do
   * aplicativo (whatsapp://send) — ver `openCustomerWhatsApp`: os links
   * wa.me (janela nova, janela principal ou o próprio quadro) foram testados
   * um por um no celular do Eduardo e o quadro do aplicativo bloqueou TODOS
   * em silêncio. Se o chamado direto e o link forem bloqueados, o vigia
   * mostra o aviso com o link para copiar, e a folha de compartilhamento do
   * aparelho fica como caminho que não depende de link.
   */
  const openWaSheet = (order: Order, kind: "pedido" | "saiu" = "pedido") => { setWaSheetCopied(false); setWaSheetShowMsg(false); setWaSheetBlocked(false); setWaSheetLinkCopied(false); setWaTrying(false); setWaNotice(null); setWaSheetKind(kind); setWaSheet(order); };

  const renderCard = (order: Order) => {
    const meta = ORDER_STATUS.find((s) => s.key === order.status)!;
    const cust = order.customerPhone ? custByPhone.get(order.customerPhone.replace(/\D/g, "")) : undefined;
    const prevOrders = cust ? cust.totalOrders : all.filter((o) => o.customerPhone && o.customerPhone === order.customerPhone).length;
    const payHighlight = order.paid ? `${order.paymentMethod.toUpperCase()} PAGO` : null;
    const waCust = waIntlPhone(order.customerPhone);
    const waCustValid = waCust.length === 12 || waCust.length === 13;
    return (
      <article key={order.id} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        {payHighlight && <p className="text-center font-display text-base font-black text-emerald-600">{payHighlight}</p>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-display text-lg font-black">Pedido #{order.id}</h3>
          <span className="flex flex-wrap gap-1.5">
            <span className="rounded-full bg-[var(--accent)]/15 px-2.5 py-1 text-xs font-bold text-[var(--accent)]">{order.orderType === "delivery" ? "DELIVERY" : order.orderType === "retirada" ? "RETIRADA" : order.orderType === "express" ? "EXPRESS" : "MESA"}</span>
            {order.source === "ifood" && <span className="rounded-full bg-red-600 px-2.5 py-1 text-xs font-bold text-white">iFood</span>}
            <span className="rounded-full bg-[var(--surface-alt)] px-3 py-1 text-sm font-bold">{meta.label}</span>
            {store.optionalFeatures.lateOrderAlert && isLate(order) && <span className="rounded-full bg-red-600 px-2.5 py-1 text-xs font-bold text-white">Atrasado</span>}
            {order.pickupCode && <span className="rounded-full bg-[var(--ink)] px-2.5 py-1 text-xs font-bold text-[var(--on-ink)]">Senha {order.pickupCode}</span>}
            {store.optionalFeatures.prepTimer && (order.status === "preparando" || order.status === "novo") && <span className="rounded-full bg-blue-100 px-2.5 py-1 text-xs font-bold text-blue-800">⏱ {Math.max(0, Math.floor((Date.now() - new Date(order.createdAt).getTime()) / 60000))} min</span>}
            {order.status === "recusado" && order.refusalReason && <span className="rounded-full bg-red-100 px-2.5 py-1 text-xs font-bold text-red-800">Motivo: {order.refusalReason}</span>}
            {order.status === "saiu" && <span className="rounded-full bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-800">Saiu {new Date(order.dispatchedAt ?? order.createdAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</span>}
            {order.paid && <span className="rounded-full bg-emerald-600 px-2.5 py-1 text-xs font-bold text-white">Pago</span>}
            {order.scheduledAt && <span className="rounded-full bg-blue-100 px-2.5 py-1 text-xs font-bold text-blue-800">Agendado: {order.scheduledAt}</span>}
            {order.couponCode && <span className="rounded-full bg-[var(--surface-alt)] px-2.5 py-1 text-xs font-bold">Cupom {order.couponCode}</span>}
          </span>
        </div>
        <p className="mt-1 text-sm text-[var(--dim)]">
          {new Date(order.createdAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })} ·{" "}
          <strong className="text-[var(--text)]">{order.customerName} ({prevOrders} {prevOrders === 1 ? "pedido" : "pedidos"})</strong>
          {order.customerPhone && <> · {order.customerPhone}</>}
          {order.address && <> · {order.address}</>}
          {order.deliveryCity && <> · <strong className="text-[var(--text)]">{order.deliveryCity}</strong></>}
        </p>
        <ul className="mt-2 space-y-1 text-sm">
          {order.lines.map((l, i) => (
            <li key={i} className="flex justify-between gap-3"><span>{l.qty}x {l.itemName}{l.optionsText && <em className="block text-xs font-semibold text-[var(--accent)]">{l.optionsText}</em>}{l.note && <em className="block text-xs text-[var(--dim)]">Obs: {l.note}</em>}</span><span className="font-semibold">{fmt(l.qty * l.unitPriceCents)}</span></li>
          ))}
        </ul>
        <div className="mt-2 space-y-0.5 border-t border-[var(--border)] pt-2 text-sm">
          <p className="flex justify-between"><span className="text-[var(--dim)]">Subtotal</span><span>{fmt(order.subtotalCents)}</span></p>
          <p className="flex justify-between"><span className="text-[var(--dim)]">{order.address ? "Entrega" : "Retirada"}</span><span>{order.deliveryFeeCents > 0 ? fmt(order.deliveryFeeCents) : "Grátis"}</span></p>
          {order.discountCents > 0 && <p className="flex justify-between text-emerald-600"><span>Desconto</span><span>-{fmt(order.discountCents)}</span></p>}
          {order.serviceFeeCents > 0 && <p className="flex justify-between"><span className="text-[var(--dim)]">Taxa de serviço</span><span>{fmt(order.serviceFeeCents)}</span></p>}
          {order.surchargeCents > 0 && <p className="flex justify-between"><span className="text-[var(--dim)]">Adicional noturno</span><span>{fmt(order.surchargeCents)}</span></p>}
          <p className="flex justify-between font-display text-base font-black"><span>Total</span><span>{fmt(order.totalCents)}</span></p>
        </div>
        <p className="mt-2 text-sm text-[var(--dim)]">
          Pagamento: <strong className="text-[var(--text)]">{order.paymentMethod}</strong>{order.paid ? " · pago" : " · a receber"}
          {order.changeForCents != null && <> · troco para {fmt(order.changeForCents)}</>}
          {order.courier && <><br />Motoboy: <strong className="text-[var(--text)]">{order.courier}</strong>{order.dispatchedAt && <> · saiu às {new Date(order.dispatchedAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</>}{order.deliveredAt && <> · entregue às {new Date(order.deliveredAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</>}</>}
          {(order.status === "pronto" || order.status === "saiu") && deliveryCodeOf(order.customerPhone) && <><br />Código de confirmação da entrega: <strong className="font-display text-base tracking-[0.2em] text-[var(--text)]">{deliveryCodeOf(order.customerPhone)}</strong> <span>(últimos 4 dígitos do telefone do cliente — conferir na entrega)</span></>}
          {order.deliveryProblem && <><br /><span className="font-bold text-amber-700 dark:text-amber-300">Problema na entrega avisado pelo motoboy: {order.deliveryProblem}</span></>}
          {order.notes && <><br />Obs: {order.notes}</>}
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {meta.next && order.status !== "pronto" && order.status !== "saiu" && (
            <button type="button" disabled={setStatus.isPending} onClick={() => setStatus.mutate({ orderId: order.id, status: meta.next! })} className={btnPrimary}>{meta.nextLabel}</button>
          )}
          {order.status === "saiu" && waCustValid && (
            <button type="button" onClick={() => openWaSheet(order, "saiu")} className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 font-display font-bold text-white"><MessageCircle size={16} /> Avisar no WhatsApp do cliente</button>
          )}
          {(order.status === "novo" || order.status === "preparando" || order.status === "pronto" || order.status === "saiu") && (
            <button type="button" disabled={setStatus.isPending} onClick={() => setStatus.mutate({ orderId: order.id, status: "entregue" })} className={order.status === "saiu" ? btnPrimary : btnGhost}>{order.status === "saiu" ? "Confirmar entregue" : "Marcar Entregue"}</button>
          )}
          {!order.paid && (
            <button type="button" disabled={setPaidCourier.isPending} onClick={() => setPaidCourier.mutate({ orderId: order.id, paid: true })} className={btnGhost}>Marcar Como Pago</button>
          )}
          <button type="button" aria-label={`Ver comanda completa do pedido ${order.id}`} onClick={() => printOrder(order)} className={btnGhost}>Ver comanda completa</button>
          <button type="button" aria-label={`Imprimir comanda do pedido ${order.id}`} onClick={() => printOrder(order)} className={btnGhost}><Printer size={16} /> Imprimir</button>
          {waCustValid ? (
            <button type="button" onClick={() => openWaSheet(order)} className={btnGhost}><MessageCircle size={16} /> WhatsApp do cliente</button>
          ) : (
            <span className="flex w-full flex-col gap-1.5 rounded-xl bg-amber-50 px-3 py-2.5 text-xs font-semibold text-amber-800 sm:w-auto sm:max-w-md">
              <span>{order.customerPhone.trim()
                ? `O telefone do cliente neste pedido (“${order.customerPhone}”) não é um WhatsApp válido com DDD — confira o número e corrija aqui mesmo:`
                : "Este pedido está sem o telefone do cliente — sem ele, não dá para chamar o cliente no WhatsApp. Preencha o número aqui mesmo:"}</span>
              <span className="flex flex-wrap items-center gap-1.5">
                <input {...FIELDS.updateOrderCustomerPhone.phone} inputMode="tel" aria-label={`WhatsApp do cliente do pedido ${order.id}`} className={inputCls + " max-w-52 bg-white"} placeholder="Ex.: 43 98823-8587" value={waPhoneDraft[order.id] ?? order.customerPhone} onChange={(e) => setWaPhoneDraft((prev) => ({ ...prev, [order.id]: e.target.value }))} />
                <button type="button" disabled={saveCustPhone.isPending} onClick={() => saveCustPhone.mutate({ orderId: order.id, phone: (waPhoneDraft[order.id] ?? order.customerPhone).trim() })} className="rounded-lg bg-amber-600 px-3 py-2 font-display text-xs font-bold text-white disabled:opacity-50">Salvar telefone</button>
              </span>
              {waPhoneError[order.id] ? <span role="alert" className="text-red-700">{waPhoneError[order.id]}</span> : null}
              <span className="font-normal">Nos próximos pedidos, o telefone do cliente é preenchido na hora da compra (no cardápio ou no PDV).</span>
            </span>
          )}
          <span className="text-xs text-[var(--dim)]">Estimativa da loja: preparo {store.prepTimeMin} min · entrega {store.deliveryTimeMin} min</span>
          {(order.status === "preparando" || order.status === "pronto") && (
            <>
              <label className="sr-only" htmlFor={`dispatch-${order.id}`}>Motoboy para despachar o pedido {order.id}</label>
              <select id={`dispatch-${order.id}`} className={inputCls + " max-w-52"} value={dispatchDraft[order.id] ?? ""} onChange={(e) => setDispatchDraft((prev) => ({ ...prev, [order.id]: e.target.value }))}>
                <option value="">Escolher motoboy…</option>
                {activeCouriers.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
              </select>
              <button type="button" disabled={dispatch.isPending || !(dispatchDraft[order.id] ?? "")} onClick={() => dispatch.mutate({ order, courierId: Number(dispatchDraft[order.id]), courierName: activeCouriers.find((c) => c.id === Number(dispatchDraft[order.id]))?.name ?? "" })} className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#14201b] px-4 py-2.5 font-display font-bold text-white disabled:opacity-50"><Bike size={16} /> Despachar para entrega</button>
              <button type="button" disabled={dispatch.isPending} onClick={() => dispatch.mutate({ order, courierId: null, courierName: "" })} className="inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2.5 font-display font-bold text-white disabled:opacity-50"><Bike size={16} /> Saiu para entrega (sem motoboy)</button>
              {activeCouriers.length === 0 && <span className="text-xs font-semibold text-amber-700">Sem motoboy cadastrado? Toque em “Saiu para entrega (sem motoboy)” — ou cadastre em Configurações &gt; Motoboys para despachar para ele.</span>}
            </>
          )}
          {order.status !== "cancelado" && order.status !== "recusado" && order.status !== "entregue" && (
            <button type="button" disabled={setStatus.isPending} onClick={() => setStatus.mutate({ orderId: order.id, status: "cancelado" })} className={btnGhost}>Excluir / Cancelar</button>
          )}
          {order.status === "novo" && (
            <>
              <input aria-label={`Motivo da recusa do pedido ${order.id}`} {...FIELDS.updateOrderStatus.refusalReason} className={inputCls + " max-w-52"} placeholder="Motivo da recusa" value={refusalDraft[order.id] ?? ""} onChange={(e) => setRefusalDraft((prev) => ({ ...prev, [order.id]: e.target.value }))} />
              <button type="button" disabled={setStatus.isPending} onClick={() => setStatus.mutate({ orderId: order.id, status: "recusado", refusalReason: (refusalDraft[order.id] ?? "").trim() || "Loja não conseguiu atender agora" })} className="rounded-xl border border-red-300 px-4 py-2 font-display text-sm font-bold text-red-700">Recusar pedido</button>
            </>
          )}
        </div>
      </article>
    );
  };

  const columns: { key: string; title: string; headerCls: string; orders: Order[]; empty: string }[] = [
    { key: "recebidos", title: "RECEBIDOS", headerCls: "bg-[#f7c948] text-[#14201b]", orders: colRecebidos, empty: "Nenhum pedido novo agora." },
    { key: "aceitos", title: "ACEITOS / EM PREPARAÇÃO", headerCls: "bg-[#3b9eff] text-white", orders: colAceitos, empty: "Nada em preparação. Aceite um pedido recebido para ele vir para cá." },
    { key: "prontos", title: "PRONTOS", headerCls: "bg-[#14201b] text-white", orders: colProntos, empty: "Nenhum pedido pronto. Daqui você despacha escolhendo o motoboy — ou sem motoboy, direto." },
  ];
  const viewList = view === "recebido" ? colRecebidos : view === "aceito" ? colAceitos : view === "pronto" ? colProntos : view === "saiu" ? listSaiu : view === "entregue" ? listEntregues : listCancelados;
  const viewTitle = view === "recebido" ? "Recebidos" : view === "aceito" ? "Aceitos / em preparação" : view === "pronto" ? "Prontos" : view === "saiu" ? "Saiu para entrega" : view === "entregue" ? "Entregues (histórico)" : "Cancelados e recusados";
  const acaoBtn = "inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#5b7a8c] px-3 py-2 font-display text-sm font-bold text-white";
  // Botões coloridos da referência do Eduardo: tocar num status limpa os
  // filtros e mostra a lista inteira dele (contador é total da loja, a
  // lista não pode ficar escondida atrás do filtro de hoje); tocar de novo
  // volta ao quadro Recebidos → Aceitos → Prontos.
  const openStatusView = (key: typeof view) => {
    if (view === key && !searching) { setView("quadro"); return; }
    setDayFilter("todos"); setTypeFilter("todos"); setTextSearch(""); setDateSearch(""); setView(key);
  };
  const refBtn = "flex min-h-[4.25rem] flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-2 text-center font-display text-[13px] font-bold leading-tight shadow-sm transition sm:text-base";
  const statusBtn = (key: typeof view, label: string, n: number, bg: string, fg = "#ffffff") => (
    <button key={key} type="button" onClick={() => openStatusView(key)} aria-pressed={view === key && !searching} className={`${refBtn} ${view === key && !searching ? "ring-2 ring-red-600 ring-offset-1" : ""}`} style={{ background: bg, color: fg }}>
      <span>{label}</span>
      <span>({n})</span>
    </button>
  );
  const dayPill = (key: typeof dayFilter, label: string) => (
    <button key={key} type="button" onClick={() => { setDayFilter(key); setView("quadro"); }} aria-pressed={dayFilter === key && view === "quadro"} className={`rounded-full px-3 py-1.5 font-display text-xs font-bold ${dayFilter === key && view === "quadro" ? "bg-[#2c3e50] text-white" : "border border-[var(--border)] bg-white text-[var(--dim)]"}`}>{label}</button>
  );
  const pedidosTitle = dayFilter === "ontem" && view === "quadro" ? "Pedidos de Ontem" : dayFilter === "agendados" && view === "quadro" ? "Pedidos Agendados" : dayFilter === "todos" && view === "quadro" ? "Todos os Pedidos" : "Pedidos de Hoje";

  return (
    <section className="mt-5">
      {/* Cabeçalho no layout da referência do Eduardo: Voltar + Aberto! +
          Ações, título Pedidos de Hoje, botões coloridos, filtro e seletor.
          O fluxo Recebidos → Aceitos → Prontos → Saiu → Entregues e os
          contadores totais continuam os mesmos por baixo. */}
      <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-3 shadow-sm sm:p-4">
        <div className="flex items-center gap-2">
          <button type="button" disabled={channels.isPending} onClick={() => channels.mutate({ isOpen: !store.isOpen, deliveryOpen: store.isOpen ? false : store.deliveryOpen })} title={store.isOpen ? "Loja aberta — toque para fechar" : "Loja fechada — toque para abrir"} className={`rounded-lg px-3 py-1.5 font-display text-base font-black text-white disabled:opacity-50 ${store.isOpen ? "bg-emerald-500" : "bg-red-600"}`}>
            {store.isOpen ? "Aberto!" : "Fechado!"}
          </button>
          {newCount > 0 && <span className="rounded-full bg-[var(--accent)] px-2.5 py-1 text-xs font-black text-white">{newCount} novo{newCount > 1 ? "s" : ""}</span>}
          <span className="ml-auto flex items-center gap-1">
            <button type="button" aria-expanded={showAcoes} onClick={() => setShowAcoes(!showAcoes)} className="inline-flex items-center gap-1 px-1 py-1 font-display text-base font-bold text-[var(--dim)]">
              Ações <ChevronDown size={18} className={showAcoes ? "rotate-180" : ""} />
            </button>
            <button type="button" aria-label="Abrir ações dos pedidos" aria-expanded={showAcoes} onClick={() => setShowAcoes(!showAcoes)} className="p-1 text-[var(--dim)]">
              <Menu size={24} />
            </button>
          </span>
        </div>

        <h3 className="mt-2 flex items-center justify-center gap-2 text-center font-display text-2xl font-black">
          <button type="button" aria-label="Atualizar pedidos" title="Atualizar pedidos" onClick={() => void orders.refetch()} className="text-sky-600">
            <RefreshCw size={22} className={orders.isFetching ? "animate-spin" : ""} />
          </button>
          {pedidosTitle}
        </h3>
        <p className="mt-0.5 text-center text-xs font-semibold text-[var(--dim)]">{store.name} · {link}</p>

        {showAcoes && (
          <div className="mt-3 rounded-2xl border border-[var(--border)] bg-[var(--surface-alt)] p-3">
            <div className="flex flex-wrap justify-center gap-2">
              <button type="button" onClick={() => onGo("disparos")} className={acaoBtn}><MessageCircle size={16} /> Mensagem</button>
              {store.address.trim()
                ? <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(store.address)}`} target="_blank" rel="noreferrer" className={acaoBtn}><MapPin size={16} /> Mapa</a>
                : <button type="button" disabled title="Cadastre o endereço da loja em Configurações para abrir o mapa" className={acaoBtn + " opacity-50"}><MapPin size={16} /> Mapa</button>}
              <button type="button" onClick={() => onGo("fechar")} className={acaoBtn}><PauseCircle size={16} /> Pausar loja</button>
              <button type="button" onClick={() => onGo("config")} className={acaoBtn}><LayoutDashboard size={16} /> Dados da loja</button>
              <button type="button" onClick={() => setShowQr(true)} className={acaoBtn}><QrCode size={16} /> QR Code</button>
              <button type="button" onClick={() => onGo("caixa")} className={acaoBtn}><Wallet size={16} /> Caixa</button>
              <button type="button" onClick={() => onGo("cardapio")} className={acaoBtn}><Pencil size={16} /> Cardápio</button>
              <button type="button" onClick={() => onGo("marketing")} className={acaoBtn}><Megaphone size={16} /> Marketing</button>
              <button type="button" onClick={() => onGo("relatorios")} className={acaoBtn}><TrendingUp size={16} /> Relatórios</button>
              <button type="button" aria-pressed={view === "cozinha"} onClick={() => setView(view === "cozinha" ? "quadro" : "cozinha")} className={acaoBtn}><Monitor size={16} /> {view === "cozinha" ? "Voltar ao quadro" : "Tela da Cozinha"}</button>
              <button type="button" onClick={() => onGo("config")} className={acaoBtn}><Settings size={16} /> Configurações</button>
              <button type="button" disabled={channels.isPending} onClick={() => channels.mutate({ isOpen: !store.isOpen, deliveryOpen: store.isOpen ? false : store.deliveryOpen })} className={acaoBtn}><Power size={16} /> {store.isOpen ? "Fechar loja" : "Abrir loja"}</button>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-3">
              <label className="flex items-center gap-2 text-sm font-semibold text-[var(--dim)]"><input type="checkbox" checked={soundOn} onChange={(e) => setOrderSoundOn(e.target.checked)} className="h-5 w-5 accent-[var(--accent)]" /> Som alto de pedido novo</label>
              <button type="button" className={btnGhost} onClick={() => void testOrderSound()}><Volume2 size={15} /> Testar som</button>
            </div>
          </div>
        )}

        {/* Primeira fileira da referência */}
        <div className="mt-3 grid grid-cols-4 gap-2" role="group" aria-label="Ações rápidas de pedidos">
          <button type="button" onClick={() => onGo("pdv")} className={`${refBtn} text-white`} style={{ background: "#e23b3b" }}>
            <span>Lançar</span>
            <span>Pedido</span>
          </button>
          <button type="button" onClick={() => onGo("mesas")} className={`${refBtn} text-white`} style={{ background: "#6b7280" }}>
            <span>Ver Mesas /</span>
            <span>Comandas</span>
          </button>
          <button type="button" onClick={() => { setDayFilter("agendados"); setTypeFilter("todos"); setTextSearch(""); setDateSearch(""); setView("quadro"); }} aria-pressed={dayFilter === "agendados" && view === "quadro"} className={`${refBtn} text-white ${dayFilter === "agendados" && view === "quadro" ? "ring-2 ring-red-600 ring-offset-1" : ""}`} style={{ background: "#f59e0b" }}>
            <span>Agendados</span>
            <span>({scheduledCount})</span>
          </button>
          <button type="button" onClick={() => openStatusView("cancelados")} aria-pressed={view === "cancelados" && !searching} className={`${refBtn} text-white ${view === "cancelados" && !searching ? "ring-2 ring-red-600 ring-offset-1" : ""}`} style={{ background: "#f08080" }}>
            <span>Cancelado</span>
            <span>({totalCancelados})</span>
          </button>
        </div>

        {/* Segunda fileira: status com contadores totais da loja */}
        <div className="mt-2 grid grid-cols-5 gap-2" role="group" aria-label="Pedidos por status">
          <button type="button" onClick={() => { setDayFilter("hoje"); setTypeFilter("todos"); setTextSearch(""); setDateSearch(""); setView("quadro"); }} aria-pressed={view === "quadro" && !searching} className={`${refBtn} text-white ${view === "quadro" && !searching ? "ring-2 ring-red-600 ring-offset-1" : ""}`} style={{ background: "#9ca3af" }}>
            <span>Todos</span>
            <span>({totalTodos})</span>
          </button>
          {statusBtn("recebido", "Recebido", totalRecebidos, "#f7c948", "#14201b")}
          {statusBtn("aceito", "Aceito", totalAceitos, "#3b9eff")}
          {statusBtn("pronto", "Pronto", totalProntos, "#22c55e")}
          {statusBtn("entregue", "Entregue", totalEntregues, "#9333a6")}
        </div>

        {/* Período + Saiu (o fluxo continua: Pronto → Saiu → Entregue) */}
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5" role="group" aria-label="Período dos pedidos">
          {dayPill("hoje", "Pedidos hoje")}
          {dayPill("ontem", "Pedidos ontem")}
          {dayPill("todos", "Todos os pedidos")}
          <button type="button" onClick={() => openStatusView("saiu")} aria-pressed={view === "saiu" && !searching} className={`ml-auto rounded-full px-3 py-1.5 font-display text-xs font-black text-white ${view === "saiu" && !searching ? "ring-2 ring-red-600 ring-offset-1" : ""}`} style={{ background: "#0284c7" }}>
            Saiu para entrega ({totalSaiu})
          </button>
        </div>

        <div className="mt-2.5">
          <label htmlFor="ord-search" className="sr-only">Filtrar por nome ou ID</label>
          <input id="ord-search" className={inputCls} value={textSearch} onChange={(e) => setTextSearch(e.target.value)} placeholder="Filtrar por nome ou ID" />
        </div>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <div>
            <label htmlFor="ord-type" className="sr-only">Tipo de pedido</label>
            <select id="ord-type" className={inputCls} value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
              <option value="todos">Todos pedidos</option>
              <option value="delivery">Delivery</option>
              <option value="retirada">Retirada</option>
              <option value="express">Express</option>
              <option value="mesa">Mesa</option>
            </select>
          </div>
          <div>
            <label htmlFor="ord-date" className="sr-only">Buscar por data (últimos 30 dias)</label>
            <input id="ord-date" type="date" className={inputCls} value={dateSearch} onChange={(e) => setDateSearch(e.target.value)} />
          </div>
        </div>
        {searching && (
          <p className="mt-2 flex flex-wrap items-center gap-2 text-sm font-semibold">
            Buscando nos pedidos dos últimos 30 dias{dateSearch ? ` do dia ${new Date(`${dateSearch}T00:00:00`).toLocaleDateString("pt-BR")}` : ""}{textSearch.trim() ? ` por “${textSearch.trim()}”` : ""}.
            <button type="button" onClick={() => { setTextSearch(""); setDateSearch(""); }} className="rounded-lg border border-[var(--border)] bg-white px-2.5 py-1 text-xs font-black">Limpar busca</button>
          </p>
        )}

        {/* Indicadores reais de hoje */}
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[var(--dim)]">
          <span>Média de entrega (hoje): <strong className="text-[var(--text)]">{avgDeliveryMin !== null ? `${avgDeliveryMin} min` : "—"}</strong></span>
          <span>Média de preparo (hoje): <strong className="text-[var(--text)]">{avgPrepMin !== null ? `${avgPrepMin} min` : "—"}</strong></span>
          {store.optionalFeatures.lateOrderAlert && <span className={lateCount > 0 ? "font-bold text-red-600" : ""}>Pedidos atrasados: <strong>{lateCount}</strong></span>}
          <span>Estimativas da loja: <strong className="text-[var(--text)]">delivery {store.deliveryTimeMin} min · retirada {store.prepTimeMin} min</strong></span>
        </div>
        <p className="mt-1.5 text-xs text-[var(--dim)]">O quadro anda sozinho: aceitar move para Aceitos, marcar pronto move para Prontos, despachar tira do quadro e soma em Saiu; confirmada a entrega, fica só em Entregues. Os contadores dos botões são o total da loja, sem filtro de dia — toque num status para ver a lista dele, toque de novo para voltar ao quadro. Pedido finalizado fica nesta tela por 30 dias; depois sai da listagem (arquivado, sem apagar os relatórios).</p>
      </div>

      {newAlert && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-2xl border-2 border-[var(--accent)] bg-red-50 p-3" role="alert">
          <p className="font-display font-black text-red-700">Pedido novo chegou agora!</p>
          <button type="button" className={btnGhost} onClick={() => setNewAlert(false)}>Entendi</button>
          <span className="text-sm text-[var(--dim)]">O som alto repete até aceitar ou recusar. A lista atualiza sozinha a cada poucos segundos. Notificação push fora do app ainda não está conectada.</span>
        </div>
      )}

      {error && <p role="alert" className="mt-3 text-sm font-semibold text-red-600 dark:text-red-400">{error}</p>}
      {orders.isError && (
        <div role="alert" className="mt-4 rounded-2xl border-2 border-red-300 bg-red-50 p-4">
          <p className="font-display font-black text-red-700">Não consegui carregar os pedidos agora.</p>
          <p className="mt-1 text-sm text-red-700">Os contadores podem estar desatualizados — nenhum pedido foi apagado. Confira a internet e tente de novo.</p>
          <button type="button" onClick={() => void orders.refetch()} className="mt-3 rounded-xl bg-red-600 px-4 py-2.5 font-display text-sm font-black text-white">Tentar de novo</button>
        </div>
      )}
      {orders.isPending && <p className="mt-4 text-[var(--dim)]">Carregando pedidos…</p>}
      {!orders.isPending && !orders.isError && !searching && all.length === 0 && (
        <p className="mt-6 rounded-2xl border border-dashed border-[var(--border)] p-6 text-center text-[var(--dim)]">Nenhum pedido visível nesta loja agora ({link}). Quando um cliente pedir por esse link — ou você lançar pelo PDV — o pedido aparece nesta tela; finalizados com mais de 30 dias ficam arquivados fora da listagem. Se você pediu por outro link/cadastro, o pedido fica naquela outra loja.</p>
      )}

      {!orders.isPending && view === "cozinha" && (
        <div className="mt-4">
          <h4 className="font-display text-xl font-black">Cozinha — preparar agora ({colAceitos.length + colRecebidos.length})</h4>
          <p className="mt-1 text-sm text-[var(--dim)]">Tela grande para a cozinha: pedidos recebidos e em preparação, do mais antigo para o mais novo. Toque em “Marcar pronto” quando sair da cozinha.</p>
          {colAceitos.length + colRecebidos.length === 0 && <p className="mt-3 rounded-2xl border border-dashed border-[var(--border)] p-6 text-center text-[var(--dim)]">Nada para preparar agora. Pedido novo aparece aqui na hora.</p>}
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            {[...colRecebidos, ...colAceitos].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()).map((o) => (
              <article key={o.id} className={`rounded-2xl border-2 p-4 ${o.status === "novo" ? "border-[#f7c948] bg-amber-50" : "border-[#3b9eff] bg-white"}`}>
                <p className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-display text-2xl font-black">Pedido #{o.id}</span>
                  <span className="rounded-full bg-[#14201b] px-3 py-1 text-sm font-black text-white">{o.status === "novo" ? "RECEBIDO" : "EM PREPARAÇÃO"} · {new Date(o.createdAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</span>
                </p>
                <p className="mt-1 font-semibold">{o.customerName} · {o.orderType === "delivery" ? "Delivery" : o.orderType === "retirada" ? "Retirada" : o.orderType === "express" ? "Express" : "Mesa"}</p>
                <ul className="mt-2 space-y-1.5">
                  {o.lines.map((l, i) => (
                    <li key={i} className="font-display text-lg font-bold leading-snug">{l.qty}x {l.itemName}{l.optionsText && <em className="block text-base font-semibold text-[var(--accent)]">{l.optionsText}</em>}{l.note && <em className="block text-base font-semibold text-amber-700">Obs: {l.note}</em>}</li>
                  ))}
                </ul>
                {o.notes && <p className="mt-2 rounded-xl bg-amber-100 px-3 py-2 font-semibold text-amber-900">Obs do pedido: {o.notes}</p>}
                <div className="mt-3 flex flex-wrap gap-2">
                  {o.status === "novo" && <button type="button" disabled={setStatus.isPending} onClick={() => setStatus.mutate({ orderId: o.id, status: "preparando" })} className="flex-1 rounded-xl bg-[#3b9eff] px-4 py-3 font-display text-lg font-black text-white disabled:opacity-50">Aceitar e preparar</button>}
                  <button type="button" disabled={setStatus.isPending} onClick={() => setStatus.mutate({ orderId: o.id, status: "pronto" })} className="flex-1 rounded-xl bg-emerald-600 px-4 py-3 font-display text-lg font-black text-white disabled:opacity-50">Marcar pronto</button>
                </div>
              </article>
            ))}
          </div>
        </div>
      )}
      {searching && view !== "cozinha" && (
        <div className="mt-4">
          <h4 className="font-display text-lg font-black">Resultados da busca ({searchResults.length})</h4>
          <p className="mt-1 text-sm text-[var(--dim)]">Pedidos dos últimos 30 dias, de qualquer status. Toque em “Ver comanda completa” no pedido para abrir todos os detalhes.</p>
          {searchOrders.isPending && <p className="mt-3 text-[var(--dim)]">Buscando pedidos…</p>}
          {searchOrders.isError && <p role="alert" className="mt-3 font-semibold text-red-600">Não consegui buscar agora — confira a internet e tente de novo.</p>}
          {!searchOrders.isPending && !searchOrders.isError && searchResults.length === 0 && (
            <p className="mt-3 rounded-2xl border border-dashed border-[var(--border)] p-6 text-center text-[var(--dim)]">Nenhum pedido encontrado nessa busca nos últimos 30 dias. Pedido finalizado há mais de 30 dias sai do painel (arquivado) e não aparece aqui.</p>
          )}
          <div className="mt-3 space-y-3">{searchResults.map((o) => renderCard(o))}</div>
        </div>
      )}
      {!orders.isPending && !searching && view === "quadro" && (
        <div className="mt-4 grid items-start gap-4 lg:grid-cols-3">
          {columns.map((col) => (
            <section key={col.key} aria-label={`Coluna ${col.title}`} className="rounded-2xl border border-[var(--border)] bg-[var(--surface-alt)] p-2.5">
              <h4 className={`rounded-xl px-3 py-2 text-center font-display text-sm font-black tracking-wide ${col.headerCls}`}>{col.title} ({col.orders.length})</h4>
              <div className="mt-2.5 space-y-3">
                {col.orders.length === 0 && <p className="rounded-xl border border-dashed border-[var(--border)] bg-white p-4 text-center text-sm text-[var(--dim)]">{col.empty}</p>}
                {col.orders.map((o) => renderCard(o))}
              </div>
            </section>
          ))}
        </div>
      )}
      {!orders.isPending && !searching && view !== "quadro" && view !== "cozinha" && (
        <div className="mt-4">
          <h4 className="font-display text-lg font-black">{viewTitle} ({viewList.length})</h4>
          {viewList.length === 0 && <p className="mt-3 rounded-2xl border border-dashed border-[var(--border)] p-6 text-center text-[var(--dim)]">{view === "recebido" ? "Nenhum pedido recebido." : "Nenhum pedido aqui neste filtro."}</p>}
          <div className="mt-3 space-y-3">{viewList.map((o) => renderCard(o))}</div>
        </div>
      )}

      {showQr && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-modal="true" aria-label="QR Code da loja">
          <div className="w-full max-w-xs rounded-3xl bg-white p-5 text-center text-[#14201b]">
            <h3 className="font-display text-lg font-black">QR Code da sua loja</h3>
            <p className="mt-1 text-sm text-[#5c6b62]">Este QR Code guarda o link da sua loja. Dentro do MaiaFood, quem abrir cai direto no seu cardápio.</p>
            {qrUrl
              ? <img src={qrUrl} alt={`QR Code do cardápio de ${store.name}`} className="mx-auto mt-3 h-56 w-56" />
              : <p className="mt-3 py-10 text-sm text-[#5c6b62]">Gerando o QR Code…</p>}
            <p className="mt-2 break-all text-sm font-bold">{link}</p>
            <div className="mt-3 flex gap-2">
              <button type="button" onClick={() => { void copyTextToClipboard(link).then((ok) => setCopied(ok)); }} className="flex-1 rounded-xl bg-[#1a1a1a] px-3 py-3 font-display font-bold text-white">{copied ? "Link copiado!" : "Copiar Link"}</button>
              <button type="button" onClick={() => setShowQr(false)} className="flex-1 rounded-xl border border-[#d8d8d2] px-3 py-3 font-display font-bold">Fechar</button>
            </div>
          </div>
        </div>
      )}

      {printView && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={`Comanda do pedido ${printView.id} para imprimir`}>
          <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-5 pb-safe text-[#14201b] sm:rounded-3xl">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-lg font-black">Comanda do pedido #{printView.id}</h3>
              <button type="button" aria-label="Fechar comanda" onClick={() => setPrintView(null)} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#d8d8d2]">
                <X size={18} />
              </button>
            </div>

            {(printerSettings.connection === "ble" && printerSettings.btName) || (printerSettings.connection === "usb" && printerSettings.usbName) ? (
              <p className="mt-2 rounded-xl bg-[#f3ede2] px-3 py-2 text-sm">
                {printerSettings.connection === "usb" ? "Impressora USB" : "Impressora Bluetooth"} deste aparelho: <strong>{printerSettings.connection === "usb" ? printerSettings.usbName : printerSettings.btName}</strong>
                {printerSettings.connection === "ble" ? (btPrinterConnected() ? " · emparelhada agora" : " · pareada, reconecta ao imprimir") : ""}
                {store.autoPrint ? " · impressão automática ligada" : ""}. Papel {printerSettings.paper} mm, modo {PRINTER_MODE_LABEL[printerSettings.mode].toLowerCase()}, fonte {PRINTER_FONT_LABEL[printerSettings.font].toLowerCase()} — muda em Impressoras.
              </p>
            ) : printerSettings.connection === "rede" || printerSettings.connection === "spp" || printerSettings.connection === "agente" ? (
              <p className="mt-2 rounded-xl bg-[#f3ede2] px-3 py-2 text-sm">
                {printerSettings.connection === "rede"
                  ? `Impressora de rede ${printerSettings.networkHost || "(IP não informado)"}:${printerSettings.networkPort}: o navegador não imprime direto nela. Envie para o agente do PC, imprima pela janela do aparelho ou baixe o arquivo da comanda (.prn) abaixo.`
                  : "Impressora Bluetooth antiga (clássico/SPP): quem imprime é o agente MaiaFood Impressora no PC da loja. Toque em Enviar para o agente do PC."}
              </p>
            ) : store.printerName ? (
              <p className="mt-2 rounded-xl bg-[#f3ede2] px-3 py-2 text-sm">Impressora configurada nesta loja: <strong>{store.printerName}</strong>{store.autoPrint ? " · impressão automática ligada nas configurações" : ""}. A comanda está aqui embaixo — quem envia para a impressora é a janela de impressão do seu aparelho ou navegador.</p>
            ) : (
              <p role="alert" className="mt-2 rounded-xl bg-amber-100 px-3 py-2 text-sm font-semibold text-amber-900">Nenhuma impressora configurada — pareie uma em Impressoras → Escanear dispositivos. Sem impressora ligada ao aparelho, use “Copiar comanda” ou a janela de impressão do navegador.</p>
            )}

            <div id="comanda-print" data-paper={printerSettings.paper} className="mt-3 rounded-2xl border-2 border-dashed border-[#c9c9c2] bg-white p-4">
              <pre className="whitespace-pre-wrap font-mono leading-snug" style={{ fontSize: PRINTER_FONT_PX[printerSettings.font] }}>{receiptText(printView)}</pre>
            </div>

            <div className="mt-4 flex flex-col gap-2">
              {(printerSettings.connection === "ble" || printerSettings.connection === "usb") && (
                <button type="button" disabled={printBtBusy} onClick={() => {
                  setPrintBtBusy(true); setPrintBtMsg("");
                  void printReceiptDirect(receiptText(printView), printerSettings)
                    .then(() => setPrintBtMsg(`Comanda enviada para ${printerSettings.connection === "usb" ? printerSettings.usbName || "a impressora USB" : printerSettings.btName || "a impressora Bluetooth"}.`))
                    .catch((e) => setPrintBtMsg(e instanceof Error ? e.message : "A impressora não respondeu."))
                    .finally(() => setPrintBtBusy(false));
                }} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#0f766e] px-3 py-3 font-display font-bold text-white disabled:opacity-50">
                  <Printer size={18} /> {printBtBusy ? "Imprimindo…" : printerDirectLabel(printerSettings)}
                </button>
              )}
              {(printerSettings.connection === "agente" || printerSettings.connection === "spp" || printerSettings.connection === "rede") && (
                <button type="button" disabled={printBtBusy} onClick={() => {
                  setPrintBtBusy(true); setPrintBtMsg("");
                  void api.enqueuePrintJob({ storeId: store.id, orderId: printView.id })
                    .then(() => setPrintBtMsg("Comanda entrou na fila do agente do PC — ela imprime sozinha se o agente estiver rodando."))
                    .catch((e) => setPrintBtMsg(e instanceof Error ? e.message : "Não foi possível mandar para o agente."))
                    .finally(() => setPrintBtBusy(false));
                }} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#0f766e] px-3 py-3 font-display font-bold text-white disabled:opacity-50">
                  <Printer size={18} /> {printBtBusy ? "Enviando…" : "Enviar para o agente do PC"}
                </button>
              )}
              {(printerSettings.connection === "rede" || printerSettings.connection === "spp") && (
                <button type="button" onClick={() => { downloadEscPosFile(receiptText(printView), printerSettings, `comanda-pedido-${printView.id}.prn`); setPrintBtMsg("Arquivo da comanda (.prn) baixado — envie para a impressora pelo programa/agente local dela."); }} className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#0f766e] px-3 py-3 font-display font-bold text-[#0f766e]">
                  <Printer size={18} /> Baixar arquivo da comanda (.prn)
                </button>
              )}
              {printBtMsg && <p role="status" className="text-sm font-semibold text-[#5c6b62]">{printBtMsg}</p>}
              <button type="button" onClick={() => { setPrintTried(true); try { window.print(); } catch { /* aparelho sem janela de impressão */ } }} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#1a1a1a] px-3 py-3 font-display font-bold text-white">
                <Printer size={18} /> Imprimir / salvar em PDF
              </button>
              <button type="button" onClick={() => { void copyTextToClipboard(receiptText(printView)).then((ok) => setPrintCopied(ok)); }} className="w-full rounded-xl border border-[#d8d8d2] px-3 py-3 font-display font-bold">
                {printCopied ? "Comanda copiada!" : "Copiar comanda"}
              </button>
              {printTried && (
                <p className="text-xs text-[#5c6b62]">Se a janela de impressão não abriu, o aplicativo bloqueou a abertura — nada foi marcado como impresso. A comanda continua completa aqui na tela: copie o texto dela ou abra o MaiaFood no navegador do aparelho e toque em imprimir de novo.</p>
              )}
              <button type="button" onClick={() => setPrintView(null)} className="w-full rounded-xl border border-[#d8d8d2] px-3 py-3 font-display font-bold">Fechar</button>
            </div>
          </div>
        </div>
      )}

      {waSheet && (() => {
        const num = waIntlPhone(waSheet.customerPhone);
        const msg = customerWaMessage(waSheet, waSheetKind);
        const waHref = `https://wa.me/${num}?text=${encodeURIComponent(msg)}`;
        return (
          <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={`Enviar o pedido ${waSheet.id} no WhatsApp do cliente`}>
            <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-5 pb-safe text-[#14201b] sm:rounded-3xl">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-lg font-black">WhatsApp do cliente — Pedido #{waSheet.id}</h3>
                <button type="button" aria-label="Fechar envio no WhatsApp" onClick={() => setWaSheet(null)} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#d8d8d2]">
                  <X size={18} />
                </button>
              </div>
              <p className="mt-2 rounded-xl bg-[#f3ede2] px-3 py-2 text-sm">
                Vai para <strong>{waSheet.customerName}</strong> no WhatsApp <strong>{fmtPhoneBR(waSheet.customerPhone)}</strong> (número +{num}), com {waSheetKind === "saiu" ? "o aviso “seu pedido saiu para entrega”" : "a mensagem do pedido"} já pronto.
              </p>
              {waNotice && (
                <p role="status" className={`mt-2 rounded-xl px-3 py-2.5 text-sm font-semibold ${waNotice.kind === "ok" ? "bg-emerald-50 text-emerald-900" : "bg-amber-50 text-amber-900"}`}>{waNotice.text}</p>
              )}
              {waTrying && (
                <p role="status" className="mt-2 rounded-xl bg-[#f3ede2] px-3 py-2 text-sm">Chamando o WhatsApp no número +{num}… Se ele não abrir em alguns segundos, esta tela avisa aqui mesmo — nada é marcado como enviado sem abrir.</p>
              )}
              {waSheetBlocked && (
                <p role="alert" className="mt-2 rounded-xl bg-red-50 px-3 py-2.5 text-sm font-semibold text-red-800">O WhatsApp não abriu — o aplicativo bloqueou a abertura e nada foi enviado. Use um dos jeitos aqui embaixo: eles funcionam.</p>
              )}
              <div className="mt-3 flex flex-col gap-2">
                <button type="button" onClick={() => copyWaSheetMessage(msg)} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#14201b] px-3 py-3.5 font-display text-base font-black text-white">
                  <Copy size={18} /> {waSheetCopied ? "Mensagem copiada — cole no WhatsApp" : "Copiar a mensagem do pedido"}
                </button>
                <p className="-mt-1 text-center text-xs font-semibold text-[#5c6b62]">Jeito que funciona aqui dentro: copie, abra o WhatsApp, cole na conversa de {waSheet.customerName.split(" ")[0]} e envie.</p>
                <button type="button" onClick={() => shareWaSheetMessage(waSheet, msg)} className="flex w-full items-center justify-center gap-2 rounded-xl border-2 border-emerald-700 px-3 py-3 font-display font-bold text-emerald-800">
                  <Share2 size={18} /> Compartilhar a mensagem do pedido
                </button>
                <button type="button" disabled={waTrying} onClick={() => { setWaNotice(null); openCustomerWhatsApp(num, msg); }} className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-3 py-3 font-display font-bold text-white disabled:opacity-60">
                  <MessageCircle size={18} /> {waTrying ? "Abrindo o WhatsApp…" : "Abrir o WhatsApp do cliente"}
                </button>
                <button type="button" onClick={() => copyWaSheetLink(waHref)} className="w-full rounded-xl border border-[#d8d8d2] px-3 py-3 font-display font-bold">
                  {waSheetLinkCopied ? "Link do WhatsApp copiado!" : "Copiar o link do WhatsApp"}
                </button>
                {waSheetShowMsg && (
                  <textarea readOnly aria-label="Mensagem do pedido para copiar" value={msg} rows={9} onFocus={(e) => e.target.select()} className="w-full rounded-xl border border-[#d8d8d2] bg-[#faf6f0] p-3 text-left text-sm" />
                )}
                <p className="text-xs text-[#5c6b62]">Dentro deste aplicativo, abrir o WhatsApp direto e a folha de compartilhar podem ser bloqueados pelo aparelho — por isso o Copiar fica em primeiro lugar e sempre avisa o que aconteceu. O pedido fica registrado no seu painel do mesmo jeito.</p>
                <button type="button" onClick={() => setWaSheet(null)} className="w-full rounded-xl border border-[#d8d8d2] px-3 py-3 font-display font-bold">Fechar</button>
              </div>
            </div>
          </div>
        );
      })()}
    </section>
  );
}


function ItemExtrasForm({ item, onClose, onSaved }: { item: MenuItem; onClose: () => void; onSaved: () => void }) {
  const [code, setCode] = useState(item.code);
  const [tag, setTag] = useState(item.tag);
  const [stock, setStock] = useState(item.stock === null ? "" : String(item.stock));
  const [isUpsell, setIsUpsell] = useState(item.isUpsell);
  const [isHighlight, setIsHighlight] = useState(item.isHighlight);
  const [complements, setComplements] = useState(item.complements);
  const [deleted, setDeleted] = useState(item.deleted);
  const [err, setErr] = useState("");
  const save = useMutation({
    mutationFn: async () => api.updateItemExtras({ id: item.id, code: code.trim(), tag: tag.trim(), stock: stock.trim() === "" ? null : Number(stock), isUpsell, isHighlight, complements: complements.trim(), deleted }),
    onSuccess: onSaved,
    onError: (e) => setErr(e instanceof Error ? e.message : "Erro ao salvar."),
  });
  return (
    <form className="mt-2 grid gap-2 rounded-xl bg-[var(--surface-alt)] p-3" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      <div className="grid grid-cols-2 gap-2">
        <div><label htmlFor={`ex-code-${item.id}`} className={labelCls}>Código</label><input id={`ex-code-${item.id}`} {...FIELDS.updateItemExtras.code} className={inputCls} value={code} onChange={(e) => setCode(e.target.value)} /></div>
        <div><label htmlFor={`ex-tag-${item.id}`} className={labelCls}>Etiqueta</label><input id={`ex-tag-${item.id}`} {...FIELDS.updateItemExtras.tag} className={inputCls} value={tag} onChange={(e) => setTag(e.target.value)} /></div>
        <div><label htmlFor={`ex-stock-${item.id}`} className={labelCls}>Estoque (vazio = sem controle)</label><input id={`ex-stock-${item.id}`} {...FIELDS.updateItemExtras.stock} type="number" className={inputCls} value={stock} onChange={(e) => setStock(e.target.value)} /></div>
        <div><label htmlFor={`ex-comp-${item.id}`} className={labelCls}>Complementos / matéria-prima</label><input id={`ex-comp-${item.id}`} {...FIELDS.updateItemExtras.complements} className={inputCls} value={complements} onChange={(e) => setComplements(e.target.value)} placeholder="Ex.: bacon, cheddar, molho" /></div>
      </div>
      <div className="flex flex-wrap gap-3 text-sm font-semibold">
        <label className="flex items-center gap-2"><input type="checkbox" checked={isUpsell} onChange={(e) => setIsUpsell(e.target.checked)} className="h-5 w-5 accent-[var(--accent)]" /> Item upsell</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={isHighlight} onChange={(e) => setIsHighlight(e.target.checked)} className="h-5 w-5 accent-[var(--accent)]" /> Destaque</label>
        <label className="flex items-center gap-2"><input type="checkbox" checked={deleted} onChange={(e) => setDeleted(e.target.checked)} className="h-5 w-5 accent-red-600" /> Excluído (lixeira)</label>
      </div>
      {err && <p role="alert" className="text-sm font-semibold text-red-600">{err}</p>}
      <div className="flex gap-2"><button type="submit" disabled={save.isPending} className={btnPrimary}>Salvar ações</button><button type="button" onClick={onClose} className={btnGhost}>Fechar</button></div>
    </form>
  );
}

/** Monta os argumentos completos do saveItem a partir de um item do cardápio (para edição rápida de preço e reordenação). */
export function itemToSaveArgs(storeId: number, item: MenuItem, patch: Partial<MenuItem> = {}) {
  const it = { ...item, ...patch };
  return {
    id: it.id, storeId, categoryId: it.categoryId, name: it.name, description: it.description,
    priceCents: it.priceCents, imageKey: it.imageKey, sortOrder: it.sortOrder,
    stock: it.stock, stockControlled: it.stockControlled, priceFromCents: it.priceFromCents,
    pdvId: it.pdvId, strikePriceCents: it.strikePriceCents, costCents: it.costCents,
    activeDays: it.activeDays, tagPromo: it.tagPromo, tagBestSeller: it.tagBestSeller, tagNew: it.tagNew,
    showDelivery: it.showDelivery, showTable: it.showTable, noLoyalty: it.noLoyalty,
    isHighlight: it.isHighlight, isAlcoholic: it.isAlcoholic, priceByKg: it.priceByKg,
    freeShipping: it.freeShipping, requiresSchedule: it.requiresSchedule,
    customTag1: it.customTag1, customTag2: it.customTag2, customTag3: it.customTag3,
    noteLabel: it.noteLabel, specificHours: it.specificHours, specificStart: it.specificStart, specificEnd: it.specificEnd,
    complements: it.complements, optionsJson: it.optionsJson ?? "",
    imageKey2: it.imageKey2, imageKey3: it.imageKey3, imageKey4: it.imageKey4, imageKey5: it.imageKey5,
  };
}

export function QuickPriceEditor({ storeId, item, onSaved }: { storeId: number; item: MenuItem; onSaved: () => void }) {
  const [price, setPrice] = useState((item.priceCents / 100).toFixed(2).replace(".", ","));
  const [msg, setMsg] = useState("");
  const save = useMutation({
    mutationFn: async () => {
      const cents = parseBRL(price);
      if (cents === null || cents < 0) throw new Error("Preço inválido.");
      return api.saveItem(itemToSaveArgs(storeId, item, { priceCents: cents }));
    },
    onSuccess: () => { setMsg("Preço salvo!"); onSaved(); },
    onError: (e) => setMsg(e instanceof Error ? e.message : "Erro ao salvar o preço."),
  });
  return (
    <span className="flex items-center gap-1.5">
      <label className="sr-only" htmlFor={`qp-${item.id}`}>Preço rápido de {item.name}</label>
      <input id={`qp-${item.id}`} className="w-24 rounded-lg border border-[var(--border)] bg-white px-2 py-1.5 text-sm font-semibold" value={price} onChange={(e) => { setPrice(e.target.value); setMsg(""); }} inputMode="decimal" />
      <button type="button" disabled={save.isPending} onClick={() => save.mutate()} className="rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-bold text-white disabled:opacity-50">Salvar preço</button>
      {msg && <span className="text-xs font-semibold text-emerald-700">{msg}</span>}
    </span>
  );
}

function StockPanel({ storeId, menu, onChanged }: { storeId: number; menu: Menu; onChanged: () => void }) {
  const [err, setErr] = useState("");
  const adjust = useMutation({
    mutationFn: async (a: { id: number; delta?: number; quantity?: number }) =>
      api.adjustItemStock({ id: a.id, storeId, delta: a.delta ?? 0, quantity: a.quantity ?? null }),
    onSuccess: onChanged,
    onError: (e) => setErr(e instanceof Error ? e.message : "Erro ao ajustar o estoque."),
  });
  const items = menu.categories.flatMap((c) => c.items.map((i) => ({ ...i, catName: c.name }))).filter((i) => !i.deleted);
  const controlled = items.filter((i) => i.stockControlled || i.stock !== null);
  const uncontrolled = items.filter((i) => !i.stockControlled && i.stock === null);
  const row = (item: (typeof items)[number]) => (
    <li key={item.id} className="flex flex-wrap items-center gap-2 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold">{item.name}</p>
        <p className="text-sm text-[var(--dim)]">{item.catName} · {fmt(item.priceCents)}{item.stock !== null && item.stock <= 5 ? " · ⚠️ estoque baixo" : ""}</p>
      </div>
      {item.stock === null && !item.stockControlled ? (
        <button type="button" disabled={adjust.isPending} onClick={() => adjust.mutate({ id: item.id, quantity: 0 })} className="rounded-lg bg-purple-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-50">Controlar estoque</button>
      ) : (
        <span className="inline-flex items-center gap-1.5">
          <button type="button" aria-label={`Tirar 1 do estoque de ${item.name}`} disabled={adjust.isPending} onClick={() => adjust.mutate({ id: item.id, delta: -1 })} className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border)] disabled:opacity-50"><Minus size={16} /></button>
          <span className={`min-w-14 text-center font-display font-black ${(item.stock ?? 0) <= 0 ? "text-red-600" : ""}`}>{item.stock ?? 0} un.</span>
          <button type="button" aria-label={`Somar 1 ao estoque de ${item.name}`} disabled={adjust.isPending} onClick={() => adjust.mutate({ id: item.id, delta: 1 })} className="flex h-9 w-9 items-center justify-center rounded-full bg-purple-700 text-white disabled:opacity-50"><Plus size={16} /></button>
          <button type="button" disabled={adjust.isPending} onClick={() => adjust.mutate({ id: item.id, delta: 10 })} className="rounded-lg border border-[var(--border)] px-2 py-2 text-xs font-bold disabled:opacity-50">+10</button>
        </span>
      )}
    </li>
  );
  return (
    <div className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
      <p className="font-display text-lg font-black">Estoque de item pronto (opcional)</p>
      <p className="text-sm text-[var(--dim)]">Só para item que já vem pronto e contado (ex.: lata de refrigerante, sobremesa pronta). Lanche montado na hora não precisa disto — controle os <strong>insumos</strong> dele. Item controlado aqui baixa sozinho a cada pedido e esgota quando zera.</p>
      {err && <p role="alert" className="mt-2 text-sm font-semibold text-red-600">{err}</p>}
      {controlled.length > 0 && <ul className="mt-2 divide-y divide-[var(--border)]">{controlled.map(row)}</ul>}
      {controlled.length === 0 && <p className="mt-2 text-sm text-[var(--dim)]">Nenhum item com estoque controlado ainda.</p>}
      {uncontrolled.length > 0 && (
        <>
          <p className="mt-4 font-display font-bold">Sem controle de estoque</p>
          <ul className="divide-y divide-[var(--border)]">{uncontrolled.map(row)}</ul>
        </>
      )}
    </div>
  );
}

function RawMaterialsPanel({ storeId, menu, onChanged }: { storeId: number; menu: Menu; onChanged: () => void }) {
  const queryClient = useQueryClient();
  const list = useQuery({ queryKey: ["raw-materials", storeId], queryFn: () => api.listRawMaterials({ storeId }) });
  const [err, setErr] = useState("");
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("un");
  const [cost, setCost] = useState("");
  const [yieldPct, setYieldPct] = useState("100");
  const [stock, setStock] = useState("");
  const [minStock, setMinStock] = useState("");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [recipeItemId, setRecipeItemId] = useState<number | null>(null);
  const [recipeQty, setRecipeQty] = useState<Record<number, string>>({});
  const invalidate = () => { queryClient.invalidateQueries({ queryKey: ["raw-materials", storeId] }); onChanged(); };
  const onErr = (e: unknown) => setErr(e instanceof Error ? e.message : "Algo deu errado.");
  const parseQty = (raw: string) => {
    const n = Number(raw.replace(",", "."));
    return raw.trim() === "" || Number.isNaN(n) || n < 0 ? null : Math.round(n * 1000);
  };
  const save = useMutation({
    mutationFn: async () => api.saveRawMaterial({
      id: editingId, storeId, name: name.trim(), unit: unit.trim() || "un",
      costCents: parseBRL(cost) ?? 0,
      yieldPercent: Math.min(100, Math.max(1, Math.round(Number(yieldPct.replace(",", ".")) || 100))),
      stockMilli: stock.trim() === "" ? null : parseQty(stock),
      minStockMilli: parseQty(minStock) ?? 0,
    }),
    onSuccess: () => { setName(""); setCost(""); setYieldPct("100"); setStock(""); setMinStock(""); setEditingId(null); setErr(""); invalidate(); },
    onError: onErr,
  });
  const remove = useMutation({
    mutationFn: async (id: number) => api.deleteRawMaterial({ id, storeId }),
    onSuccess: invalidate,
    onError: onErr,
  });
  const recipe = useQuery({
    queryKey: ["item-recipe", recipeItemId],
    queryFn: () => api.getItemRecipe({ itemId: recipeItemId!, storeId }),
    enabled: recipeItemId !== null,
  });
  const saveRecipe = useMutation({
    mutationFn: async (qtyMap: Record<number, string>) => {
      const ingredients = Object.entries(qtyMap)
        .map(([rawId, q]) => ({ rawMaterialId: Number(rawId), quantityMilli: parseQty(q) ?? 0 }))
        .filter((i) => i.quantityMilli > 0);
      return api.saveItemRecipe({ itemId: recipeItemId!, storeId, ingredients });
    },
    onSuccess: () => { setErr(""); queryClient.invalidateQueries({ queryKey: ["item-recipe", recipeItemId] }); invalidate(); },
    onError: onErr,
  });
  const materials = list.data?.materials ?? [];
  const allItems = menu.categories.flatMap((c) => c.items).filter((i) => !i.deleted);
  return (
    <div className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
      <p className="font-display text-lg font-black">Meus insumos — quantidade</p>
      <p className="text-sm text-[var(--dim)]">Cada loja cria os seus insumos do seu jeito (pão, carne, cheddar, bacon…). Só o nome já cria; quanto tem e mínimo são opcionais. Os mesmos insumos do <strong>CMV</strong>: preço, ficha técnica e quantidade num cadastro só.</p>
      {err && <p role="alert" className="mt-2 text-sm font-semibold text-red-600">{err}</p>}
      <form className="mt-3 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (!name.trim()) { setErr("Digite o nome do insumo."); return; } save.mutate(); }}>
        <div><label htmlFor="raw-name" className={labelCls}>Nome do produto / ingrediente</label><input id="raw-name" className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Pão brioche" /></div>
        <div><label htmlFor="raw-stock" className={labelCls}>Quanto tem agora? (opcional)</label><input id="raw-stock" className={inputCls} value={stock} onChange={(e) => setStock(e.target.value)} placeholder="Ex.: 100 — vazio = sem controle" inputMode="decimal" /></div>
        <div><label htmlFor="raw-unit" className={labelCls}>Unidade</label>
          <select id="raw-unit" className={inputCls} value={unit} onChange={(e) => setUnit(e.target.value)}>
            {[["un","unidade (un)"],["fatia","fatia"],["kg","quilo (kg)"],["g","grama (g)"],["L","litro (L)"],["ml","ml"],["pct","pacote (pct)"]].map(([u,rotulo]) => (<option key={u} value={u}>{rotulo}</option>))}
          </select>
        </div>
        <div><label htmlFor="raw-min" className={labelCls}>Avisar quando chegar em (opcional)</label><input id="raw-min" className={inputCls} value={minStock} onChange={(e) => setMinStock(e.target.value)} placeholder="Ex.: 20" inputMode="decimal" /></div>
        <div className="flex items-end gap-2">
          <button type="submit" disabled={save.isPending} className={`${btnPrimary} flex-1 justify-center py-3 text-base`}><Plus size={18} /> {editingId ? "Salvar insumo" : "Criar insumo"}</button>
          {editingId && <button type="button" className={btnGhost} onClick={() => { setEditingId(null); setName(""); setCost(""); setYieldPct("100"); setStock(""); setMinStock(""); }}>Cancelar</button>}
        </div>
      </form>
      {list.isLoading ? <p className="mt-3 text-sm text-[var(--dim)]">Carregando insumos…</p> : materials.length === 0 ? (
        <p className="mt-3 rounded-xl bg-[var(--surface-alt)] p-3 text-sm text-[var(--dim)]">Nenhum insumo ainda. Crie o primeiro aqui em cima — só o nome já basta, do seu jeito.</p>
      ) : (
        <ul className="mt-3 divide-y divide-[var(--border)]">
          {materials.map((m) => {
            const low = m.stockMilli !== null && m.stockMilli <= m.minStockMilli;
            return (
              <li key={m.id} className="flex flex-wrap items-center gap-2 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{m.name}{low ? " ⚠️" : ""}</p>
                  <p className="text-sm text-[var(--dim)]">
                    {m.stockMilli !== null ? `tem ${(m.stockMilli / 1000).toString().replace(".", ",")} ${m.unit}` : "sem controle de quantidade"}
                    {m.minStockMilli > 0 ? ` · mínimo ${(m.minStockMilli / 1000).toString().replace(".", ",")}` : ""}
                    {` · entra em ${m.usedInItems} ${m.usedInItems === 1 ? "item" : "itens"}`}
                  </p>
                </div>
                <button type="button" aria-label={`Editar insumo ${m.name}`} className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border)]" onClick={() => { setEditingId(m.id); setName(m.name); setUnit(m.unit); setCost((m.costCents / 100).toFixed(2).replace(".", ",")); setYieldPct(String(m.yieldPercent ?? 100)); setStock(m.stockMilli === null ? "" : String(m.stockMilli / 1000).replace(".", ",")); setMinStock(m.minStockMilli ? String(m.minStockMilli / 1000).replace(".", ",") : ""); }}>
                  <Pencil size={16} />
                </button>
                <button type="button" aria-label={`Excluir insumo ${m.name}`} disabled={remove.isPending} className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--dim)] disabled:opacity-50" onClick={() => remove.mutate(m.id)}>
                  <Trash2 size={16} />
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="mt-5 border-t border-[var(--border)] pt-4">
        <p className="font-display font-black">Ficha técnica do item</p>
        <label htmlFor="recipe-item" className={labelCls}>Item</label>
        <select id="recipe-item" className={inputCls} value={recipeItemId ?? ""} onChange={(e) => {
          const id = e.target.value ? Number(e.target.value) : null;
          setRecipeItemId(id); setRecipeQty({});
        }}>
          <option value="">Escolha um item…</option>
          {allItems.map((i) => (<option key={i.id} value={i.id}>{i.name}</option>))}
        </select>
        {recipeItemId !== null && (
          <div className="mt-3">
            {recipe.isLoading ? <p className="text-sm text-[var(--dim)]">Carregando ficha…</p> : materials.length === 0 ? (
              <p className="text-sm text-[var(--dim)]">Cadastre um insumo primeiro.</p>
            ) : (
              <>
                <p className="text-sm text-[var(--dim)]">Quanto de cada insumo entra em 1 unidade deste item (vazio ou 0 = não entra).</p>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {materials.map((m) => {
                    const saved = recipe.data?.ingredients.find((i) => i.rawMaterialId === m.id);
                    const value = recipeQty[m.id] ?? (saved ? String(saved.quantityMilli / 1000).replace(".", ",") : "");
                    return (
                      <div key={m.id}>
                        <label htmlFor={`recipe-qty-${m.id}`} className={labelCls}>{m.name} ({m.unit})</label>
                        <input id={`recipe-qty-${m.id}`} className={inputCls} value={value} inputMode="decimal" placeholder="0"
                          onChange={(e) => setRecipeQty((prev) => ({ ...prev, [m.id]: e.target.value }))} />
                      </div>
                    );
                  })}
                </div>
                <p className="mt-2 text-sm text-[var(--dim)]">Quantidade que baixa do estoque a cada pedido, pela ficha técnica do produto (CMV).</p>
                <button type="button" disabled={saveRecipe.isPending} className={`${btnPrimary} mt-2`} onClick={() => {
                  // quantidades já salvas e não tocadas entram no salvamento
                  const merged: Record<number, string> = {};
                  for (const ing of recipe.data?.ingredients ?? []) merged[ing.rawMaterialId] = String(ing.quantityMilli / 1000);
                  saveRecipe.mutate({ ...merged, ...recipeQty });
                }}>Salvar ficha técnica</button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** Tela própria de Estoque (botão na grade Gestão, celular e PC): foco nos
 * insumos que cada lojista cria (matéria-prima), com alertas no topo.
 * Estoque de item pronto é opcional/secundário. */

/* CMV simples, do jeito que o Eduardo pediu: tres paineis.
   1) Custos fixos do mes: so a lista que o lojista monta (adicionar custo
      com nome/valor, editar na linha, apagar na lixeira) — sem campo
      travado de agua/luz/etc; valor antigo ja vem como item da lista.
      Rateio por produto embaixo.
   2) Calculo de insumo: calculadora da compra + lista com o valor de cada
      quilo/litro/unidade em verdinho, Editar e Apagar.
   3) Calculo de produtos: escolhe o produto, coloca quanto usa de cada
      insumo e o sistema soma insumos + rateio dos custos fixos = custo
      final do produto (salva na ficha tecnica que ja existe).
   O servidor continua com ficha tecnica/PDV/relatorios guardados; aqui a
   tela fica enxuta para nao virar bagunca. */
function CmvTab({ storeId }: { storeId: number }) {
  const qc = useQueryClient();
  const report = useQuery({ queryKey: ["cmv-report", storeId], queryFn: () => api.getCmv({ storeId }) });
  const materials = useQuery({ queryKey: ["cmv-ingredients", storeId], queryFn: () => api.listRawMaterials({ storeId }) });
  const [aba, setAba] = useState<"fixos" | "insumo" | "produtos">("fixos");
  const [msg, setMsg] = useState("");
  const [erro, setErro] = useState("");
  const num = (v: string) => Number(String(v).replace(",", ".")) || 0;
  const fator = (u: string) => (u === "kg" || u === "L" ? 1000 : 1);
  const familia = (u: string) => (u === "kg" || u === "g" ? "peso" : u === "L" || u === "ml" ? "volume" : "contagem");
  const baseLabel = (u: string) => (familia(u) === "peso" ? "grama" : familia(u) === "volume" ? "ml" : "unidade");
  const unidades = [
    { v: "kg", label: "Quilo" }, { v: "g", label: "Grama" }, { v: "L", label: "Litro" },
    { v: "ml", label: "ML" }, { v: "un", label: "Unidade" }, { v: "pacote", label: "Pacote" },
    { v: "caixa", label: "Caixa" }, { v: "fatia", label: "Fatia" },
  ];
  const unitLabel = (u: string) => unidades.find((x) => x.v === u)?.label.toLowerCase() ?? u;
  const qtdBR = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 3 });
  const fmtPreciso = (cents: number) => `R$ ${(cents / 100).toFixed(4).replace(".", ",")}`;
  const card = "rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4";
  const invalidar = () => {
    qc.invalidateQueries({ queryKey: ["cmv-report", storeId] });
    qc.invalidateQueries({ queryKey: ["cmv-ingredients", storeId] });
    qc.invalidateQueries({ queryKey: ["raw-materials", storeId] });
  };
  const okMsg = (m: string) => { setErro(""); setMsg(m); invalidar(); };
  const errMsg = (e: unknown) => { setMsg(""); setErro(e instanceof Error ? e.message : "Não foi possível. Tente de novo."); };

  const rep = report.data;
  const mats = materials.data?.materials ?? [];

  /* ---------- Painel 1: custos fixos ---------- */
  const [cfg, setCfg] = useState<Record<string, string> | null>(null);
  // So a lista de custos do lojista (agua, luz, internet, contador...):
  // ele adiciona quantos quiser, edita nome/valor na propria linha e apaga.
  // Sem campo travado em cima; valor antigo de agua/luz/etc ja vem do
  // servidor convertido em item editavel desta lista (settings.custosExtras).
  type CustoExtraForm = { nome: string; valor: string; grupo: string; observacao: string; ativo: boolean };
  const [extras, setExtras] = useState<CustoExtraForm[] | null>(null);
  useEffect(() => {
    if (!rep || cfg) return;
    const s = rep.settings;
    const brl = (c: number) => (c / 100).toFixed(2).replace(".", ",");
    setCfg({ produtosMes: String(s.produtosMes || "") });
    setExtras((s.custosExtras ?? []).map((c) => ({
      nome: c.nome, valor: brl(c.valorCents), grupo: c.grupo || "Outros",
      observacao: c.observacao ?? "", ativo: c.ativo !== false,
    })));
  }, [rep, cfg]);
  const extrasList = extras ?? [];
  const extraCents = (c: CustoExtraForm) => parseBRL(c.valor) ?? 0;
  const totalFixoCents = extrasList.reduce((s, c) => s + (c.ativo ? extraCents(c) : 0), 0);
  const produtosMes = Math.round(num(cfg?.produtosMes ?? ""));
  const rateioCents = produtosMes > 0 ? Math.round(totalFixoCents / produtosMes) : 0;
  const setExtra = (i: number, patch: Partial<CustoExtraForm>) =>
    setExtras(extrasList.map((c, j) => (j === i ? { ...c, ...patch } : c)));
  const adicionarExtra = () => {
    if (extrasList.length >= 60) { setErro("Você já tem muitos custos fixos adicionados (máximo 60). Apague algum para adicionar outro."); return; }
    setErro("");
    setExtras([...extrasList, { nome: "", valor: "", grupo: "Outros", observacao: "", ativo: true }]);
  };
  const apagarExtra = (i: number) => setExtras(extrasList.filter((_, j) => j !== i));
  const salvarFixos = useMutation({
    mutationFn: async () => {
      if (!rep || !cfg) throw new Error("Carregando…");
      // So os fixos mudam aqui; o resto das configuracoes salvas fica como esta.
      return api.saveCmv({ storeId, settings: {
        ...rep.settings,
        // Campos antigos zerados: tudo vive na lista editavel abaixo.
        luzCents: 0, gasCents: 0, aguaCents: 0,
        aluguelCents: 0, funcionariosCents: 0, outrosCents: 0,
        custosDesativados: [], observacoes: {}, produtosMes,
        custosExtras: extrasList.filter((c) => c.nome.trim()).map((c) => ({
          grupo: c.grupo || "Outros", nome: c.nome.trim(), valorCents: extraCents(c),
          observacao: c.observacao, ativo: c.ativo,
        })),
      } });
    },
    onSuccess: () => okMsg("Custos fixos salvos."),
    onError: errMsg,
  });
  const salvarFixosClick = () => {
    for (const c of extrasList) {
      const nome = c.nome.trim();
      if (!nome && !c.valor.trim()) continue; // linha vazia: ignora
      if (!nome) { setErro("Dê um nome pro custo fixo que você adicionou (ex.: Internet)."); return; }
      if (extraCents(c) <= 0) { setErro(`Coloque o valor do custo fixo "${nome}" do mês.`); return; }
    }
    setErro(""); salvarFixos.mutate();
  };
  const campoFixo = (key: string, label: string, hint?: string) => (
    <div>
      <label className={labelCls}>{label}</label>
      <input aria-label={label} className={inputCls} inputMode="decimal" value={cfg?.[key] ?? ""}
        onChange={(e) => setCfg({ ...(cfg ?? {}), [key]: e.target.value })} />
      {hint && <p className="mt-0.5 text-xs text-[#6b6252]">{hint}</p>}
    </div>
  );

  /* ---------- Painel 2: calculo de insumo ---------- */
  const [f, setF] = useState({ nome: "", valor: "", qtdCompra: "", unidade: "kg", perda: "" });
  const [editingId, setEditingId] = useState<number | null>(null);
  const valorCents = parseBRL(f.valor) ?? 0;
  const compraBase = num(f.qtdCompra) * fator(f.unidade);
  const perda = Math.min(99, Math.max(0, num(f.perda)));
  const custoBaseCents = compraBase > 0 && valorCents > 0 ? valorCents / compraBase / (1 - perda / 100) : 0;
  // Resultado direto da compra: quanto vale cada quilo/litro/unidade.
  const custoCadaCents = num(f.qtdCompra) > 0 && valorCents > 0
    ? Math.round(valorCents / num(f.qtdCompra) / (1 - perda / 100)) : null;
  const limparCalc = () => {
    setEditingId(null);
    setF({ nome: "", valor: "", qtdCompra: "", unidade: "kg", perda: "" });
  };
  const adicionar = useMutation({
    mutationFn: async () => api.addCmvIngredient({
      storeId, rawMaterialId: editingId, name: f.nome.trim(), unit: f.unidade,
      costCents: num(f.qtdCompra) > 0 ? Math.round(valorCents / num(f.qtdCompra)) : 0,
      yieldPercent: Math.max(1, 100 - Math.round(perda)),
      packageCents: valorCents,
      packageQuantityMilli: Math.round(num(f.qtdCompra) * 1000),
      itemId: null,
      quantityMilli: 0,
    }),
    onSuccess: () => {
      okMsg(editingId ? `${f.nome.trim()} atualizado.` : `${f.nome.trim()} adicionado à lista.`);
      limparCalc();
    },
    onError: errMsg,
  });
  const apagarIngrediente = useMutation({
    mutationFn: async (id: number) => api.deleteRawMaterial({ id, storeId }),
    onSuccess: () => okMsg("Ingrediente apagado da lista."),
    onError: errMsg,
  });
  const submitInsumo = () => {
    if (!f.nome.trim()) { setErro("Digite o nome do produto / ingrediente."); return; }
    if (valorCents <= 0) { setErro("Coloque quanto você pagou na compra."); return; }
    if (!(num(f.qtdCompra) > 0)) { setErro("Coloque a quantidade que veio na compra."); return; }
    setErro(""); adicionar.mutate();
  };
  type MaterialCmv = (typeof mats)[number];
  const editarIngrediente = (m: MaterialCmv) => {
    const semPacote = !(m.packageCents > 0 && m.packageQuantityMilli > 0);
    setEditingId(m.id); setErro("");
    setMsg(semPacote
      ? `Editando ${m.name}: falta a quantidade da compra — você pagou ${fmt(m.costCents)} em quanto? Coloque no passo 2 e salve.`
      : `Editando ${m.name} — mude o que precisar e toque em Salvar edição.`);
    setF({
      nome: m.name,
      valor: ((semPacote ? m.costCents : m.packageCents) / 100).toFixed(2).replace(".", ","),
      qtdCompra: semPacote ? "" : String(m.packageQuantityMilli / 1000).replace(".", ","),
      unidade: m.unit,
      perda: m.yieldPercent < 100 ? String(100 - m.yieldPercent) : "",
    });
    document.getElementById("cmv-calculadora")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const chips = (valor: string, onPick: (u: string) => void) => (
    <div className="mt-2 flex flex-wrap gap-1.5">
      {unidades.map((u) => (
        <button key={u.v} type="button" onClick={() => onPick(u.v)}
          className={`rounded-full px-3.5 py-1.5 text-sm font-bold ${valor === u.v ? "bg-[#171310] text-white" : "bg-[#f1ead9] text-[#6b6252]"}`}>
          {u.label}
        </button>
      ))}
    </div>
  );

  /* ---------- Painel 3: calculo de produtos ---------- */
  // Escolhe o produto, coloca quanto usa de cada insumo (em g/ml/unidade,
  // do jeito que se monta) e o custo final sai na hora:
  // insumos + rateio dos custos fixos (+ embalagem, se o produto tiver).
  // Salvar grava na ficha tecnica que ja existe (saveItemRecipe), sem
  // mexer em rendimento/embalagem ja salvos.
  const [produtoId, setProdutoId] = useState<number | null>(null);
  const [produtoQty, setProdutoQty] = useState<Record<number, string>>({});
  const produtos = rep?.items ?? [];
  const produtoSel = produtos.find((p) => p.id === produtoId) ?? null;
  // Rateio que vale na tela: o dos custos fixos como estao no painel 1
  // (mesmo antes de salvar); sem painel carregado, o salvo no servidor.
  const rateioProdutoCents = cfg && extras ? rateioCents : (rep?.overheadPerUnitCents ?? 0);
  const baseUnidade = (u: string) => (familia(u) === "peso" ? "g" : familia(u) === "volume" ? "ml" : unitLabel(u));
  const qtdTexto = (n: number) => String(Math.round(n * 1000) / 1000).replace(".", ",");
  const abrirProduto = (id: number | null) => {
    setProdutoId(id); setErro("");
    const p = produtos.find((x) => x.id === id);
    const q: Record<number, string> = {};
    for (const g of p?.ingredients ?? []) {
      const m = mats.find((x) => x.id === g.rawMaterialId);
      if (!m) continue;
      // quantityMilli e da receita inteira; na tela e quanto entra em 1 produto.
      q[m.id] = qtdTexto((g.quantityMilli / 1000) * fator(m.unit) / Math.max(1, p?.portions ?? 1));
    }
    setProdutoQty(q);
  };
  const linhaProduto = (m: MaterialCmv) => {
    const qtd = num(produtoQty[m.id] ?? "");
    const custoUnit = m.unitCostCents / (Math.max(1, m.yieldPercent) / 100);
    return { qtd, custoCents: qtd > 0 ? Math.round((qtd / fator(m.unit)) * custoUnit) : 0 };
  };
  const insumosProdutoCents = mats.reduce((s, m) => s + linhaProduto(m).custoCents, 0);
  const embalagemProdutoCents = produtoSel?.packagingCents ?? 0;
  const custoFinalProdutoCents = insumosProdutoCents + embalagemProdutoCents + rateioProdutoCents;
  const salvarProduto = useMutation({
    mutationFn: async () => {
      if (!produtoSel) throw new Error("Escolha o produto primeiro.");
      const portions = Math.max(1, produtoSel.portions || 1);
      const ingredients = mats.flatMap((m) => {
        const { qtd } = linhaProduto(m);
        if (!(qtd > 0)) return [];
        return [{ rawMaterialId: m.id, quantityMilli: Math.round((qtd * portions / fator(m.unit)) * 1000) }];
      }).filter((i) => i.quantityMilli > 0);
      if (ingredients.length === 0) throw new Error("Coloque quanto usa de pelo menos um insumo neste produto.");
      return api.saveItemRecipe({ itemId: produtoSel.id, storeId, ingredients });
    },
    onSuccess: () => okMsg(`Cálculo de ${produtoSel?.name ?? "produto"} salvo: custo final ${fmt(custoFinalProdutoCents)}.`),
    onError: errMsg,
  });
  const salvarProdutoClick = () => {
    if (!produtoSel) { setErro("Escolha o produto primeiro."); return; }
    if (mats.length === 0) { setErro("Cadastre os insumos no painel Cálculo de insumo primeiro."); return; }
    if (!mats.some((m) => linhaProduto(m).qtd > 0)) { setErro("Coloque quanto usa de pelo menos um insumo neste produto."); return; }
    setErro(""); salvarProduto.mutate();
  };
  // Custo final de cada produto da lista (insumos salvos + fixo da tela).
  const custoFinalDe = (p: (typeof produtos)[number]) =>
    p.ingredientCostCents === null ? null : p.ingredientCostCents + p.packagingCents + rateioProdutoCents;

  if (report.isPending || materials.isPending) return <p className="mt-5 text-[var(--dim)]">Carregando o CMV…</p>;
  if (!rep) return <p className="mt-5 text-[var(--dim)]">Não foi possível carregar o CMV. Recarregue a página.</p>;

  return (
    <div className="mt-4 space-y-4">
      <section className={card}>
        <h2 className="font-display text-xl font-black">CMV</h2>
        <p className="mt-1 text-sm text-[#6b6252]">Três painéis: os custos fixos do mês, o cálculo de cada insumo e o cálculo de cada produto.</p>
        <div className="mt-3 grid grid-cols-3 gap-2">
          {([
            { v: "fixos", label: "Custos fixos" },
            { v: "insumo", label: "Cálculo de insumo" },
            { v: "produtos", label: "Cálculo de produtos" },
          ] as const).map((a) => (
            <button key={a.v} type="button" aria-pressed={aba === a.v} onClick={() => setAba(a.v)}
              className={`rounded-full px-2 py-2.5 text-[13px] font-black leading-tight sm:text-sm ${aba === a.v ? "bg-[#171310] text-white" : "bg-[#f1ead9] text-[#6b6252]"}`}>
              {a.label}
            </button>
          ))}
        </div>
        {erro && <p className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-800">{erro}</p>}
        {msg && <p className="mt-3 rounded-xl bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-800">{msg}</p>}
      </section>

      {aba === "fixos" && cfg && (
        <section className={card}>
          <h3 className="font-display text-lg font-black">Custos fixos do mês</h3>
          <p className="mt-1 text-sm text-[#6b6252]">Adicione cada custo que a loja paga todo mês, vendendo ou não — água, luz, aluguel, internet, contador… com o nome que você quiser. Pra editar, é só mudar o nome ou o valor na linha; pra tirar, toque na lixeira.</p>
          {extrasList.length === 0
            ? <p className="mt-2 text-sm text-[#6b6252]">Nenhum custo fixo ainda — adicione o primeiro embaixo.</p>
            : <ul className="mt-3 space-y-2">
                {extrasList.map((c, i) => (
                  <li key={i} className="rounded-2xl border border-[var(--border)] p-3">
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <label className={labelCls}>Nome do custo</label>
                        <input aria-label={`Nome do custo fixo ${i + 1}`} className={inputCls} value={c.nome}
                          placeholder="Ex.: Água, Luz, Internet" onChange={(e) => setExtra(i, { nome: e.target.value })} />
                      </div>
                      <div className="w-28 shrink-0 sm:w-36">
                        <label className={labelCls}>Valor/mês (R$)</label>
                        <input aria-label={`Valor do custo fixo ${c.nome.trim() || i + 1}`} className={inputCls} value={c.valor}
                          inputMode="decimal" placeholder="0,00" onChange={(e) => setExtra(i, { valor: e.target.value })} />
                      </div>
                      <button type="button" aria-label={`Apagar custo fixo ${c.nome.trim() || i + 1}`} onClick={() => apagarExtra(i)}
                        className="mt-6 shrink-0 rounded-lg bg-[#f1ead9] p-2.5 text-[#6b6252]"><Trash2 size={16} /></button>
                    </div>
                    <label className="mt-2 flex items-center gap-2 text-sm font-semibold">
                      <input type="checkbox" checked={c.ativo} onChange={(e) => setExtra(i, { ativo: e.target.checked })} />
                      Entra na soma dos custos fixos
                    </label>
                    {!c.ativo && <p className="mt-0.5 text-xs text-[#6b6252]">Desligado: não entra no total nem no rateio, mas fica guardado aqui.</p>}
                  </li>
                ))}
              </ul>}
          <button type="button" onClick={adicionarExtra}
            className="mt-3 flex w-full items-center justify-center gap-2 rounded-full border-2 border-dashed border-[#cbbfa3] px-4 py-3 font-display text-base font-black">
            <Plus size={19} /> Adicionar custo fixo
          </button>
          <div className="mt-4">
            {campoFixo("produtosMes", "Produtos vendidos no mês", "Divide os custos fixos: cada produto carrega um pedaço.")}
          </div>
          <div className="mt-4 rounded-2xl bg-emerald-100 px-4 py-3">
            <p className="flex items-baseline justify-between">
              <span className="text-xs font-black uppercase tracking-wide text-emerald-900">Total dos custos fixos</span>
              <strong className="font-display text-3xl font-black text-emerald-700">{fmt(totalFixoCents)}<span className="text-base">/mês</span></strong>
            </p>
            <p className="mt-1 text-sm font-semibold text-emerald-900">
              {produtosMes > 0
                ? `Rateio: ${fmt(rateioCents)} de custo fixo em cada produto (${qtdBR(produtosMes)} produtos no mês).`
                : "Coloque quantos produtos você vende no mês para ver quanto de custo fixo vai em cada um."}
            </p>
          </div>
          <button type="button" disabled={salvarFixos.isPending} onClick={salvarFixosClick}
            className="mt-3 w-full rounded-full bg-[#171310] px-4 py-3.5 font-display text-base font-black text-white disabled:opacity-50">
            Salvar custos fixos
          </button>
        </section>
      )}

      {aba === "insumo" && (
        <>
          <section id="cmv-calculadora" className={`${card} scroll-mt-4`}>
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-display text-xl font-black">Calculadora de CMV</h3>
              <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-black text-emerald-800">{editingId ? "Editando" : "Ativa"}</span>
            </div>
            <h4 className="font-display mt-4 text-lg font-black">1. Identificação do ingrediente</h4>
            <label className={`${labelCls} mt-2`}>Nome do produto / ingrediente</label>
            <input aria-label="Nome do produto / ingrediente" className={inputCls} value={f.nome}
              placeholder="Ex.: Carne bovina, queijo, arroz, polpa de açaí…" onChange={(e) => setF({ ...f, nome: e.target.value })} />
            <h4 className="font-display mt-5 text-lg font-black">2. Valor da compra</h4>
            <label className={`${labelCls} mt-2`}>Quanto você pagou? (R$)</label>
            <input aria-label="Quanto você pagou" className={inputCls} value={f.valor} inputMode="decimal" placeholder="Ex.: 150" onChange={(e) => setF({ ...f, valor: e.target.value })} />
            <label className={`${labelCls} mt-3`}>Quantidade que veio na compra</label>
            <input aria-label="Quantidade que veio na compra" className={inputCls} value={f.qtdCompra} inputMode="decimal" placeholder="Ex.: 5" onChange={(e) => setF({ ...f, qtdCompra: e.target.value })} />
            {chips(f.unidade, (u) => setF({ ...f, unidade: u }))}
            <label className={`${labelCls} mt-3`}>Perda no preparo (opcional, %)</label>
            <input aria-label="Perda no preparo em porcentagem" className={inputCls} value={f.perda} inputMode="decimal" placeholder="0" onChange={(e) => setF({ ...f, perda: e.target.value })} />
            <p className="mt-1 text-sm text-[#6b6252]">Ex.: perda de peso da carne depois de limpar ou preparar. Deixe zero se não quiser considerar.</p>
            <h4 className="font-display mt-5 text-lg font-black">3. Resultado automático</h4>
            <div className="mt-2 rounded-2xl bg-[#171310] p-4 text-white">
              <p className="text-sm font-semibold text-[#cfc4ae]">Valor de cada {unitLabel(f.unidade)}{perda > 0 ? " (já com a perda)" : ""}</p>
              <p className="font-display text-4xl font-black text-emerald-400">{custoCadaCents === null ? "R$ 0,00" : fmt(custoCadaCents)}</p>
              <div className="mt-3 space-y-1.5 border-t border-white/15 pt-3 text-sm">
                <p className="flex justify-between gap-2"><span className="text-[#cfc4ae]">Custo por grama / ml / unidade</span><strong>{custoBaseCents > 0 ? fmtPreciso(custoBaseCents) : "—"}</strong></p>
                <p className="flex justify-between gap-2"><span className="text-[#cfc4ae]">Custo total da compra</span><strong>{valorCents > 0 ? fmt(valorCents) : "—"}</strong></p>
                <p className="flex justify-between gap-2"><span className="text-[#cfc4ae]">Quantidade comprada convertida</span><strong>{compraBase > 0 ? `${qtdBR(compraBase)} ${familia(f.unidade) === "peso" ? "g" : familia(f.unidade) === "volume" ? "ml" : unitLabel(f.unidade)}` : "—"}</strong></p>
              </div>
            </div>
            <button type="button" onClick={submitInsumo} disabled={adicionar.isPending}
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-full bg-[#171310] px-4 py-3.5 font-display text-base font-black text-white disabled:opacity-50">
              {editingId ? <><Pencil size={18} /> Salvar edição</> : <><Plus size={19} /> Adicionar ingrediente à lista</>}
            </button>
            <button type="button" onClick={limparCalc}
              className="mt-2 w-full rounded-full border border-[var(--border)] px-4 py-3 font-display text-base font-black">
              {editingId ? "Cancelar edição" : "Limpar calculadora"}
            </button>
          </section>

          <section className={card}>
            <h3 className="font-display text-lg font-black">Lista de ingredientes</h3>
            {mats.length === 0
              ? <p className="mt-1 text-sm text-[#6b6252]">Nenhum ingrediente ainda — cadastre o primeiro acima.</p>
              : <ul className="mt-2 divide-y divide-[var(--border)]">
                  {mats.map((m) => (
                    <li key={m.id} className="py-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-bold">{m.name}</p>
                          <p className="text-sm text-[#6b6252]">
                            {m.packageCents > 0 && m.packageQuantityMilli > 0
                              ? `Compra: ${fmt(m.packageCents)} ÷ ${qtdBR(m.packageQuantityMilli / 1000)} ${unitLabel(m.unit)}`
                              : `Compra: custo ${fmt(m.costCents)} / ${unitLabel(m.unit)}`}
                            {m.yieldPercent < 100 ? ` · perda ${100 - m.yieldPercent}%` : ""}
                          </p>
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <button type="button" aria-label={`Editar ${m.name}`} onClick={() => editarIngrediente(m)}
                            className="flex items-center gap-1 rounded-full bg-[#171310] px-3 py-1.5 text-sm font-black text-white">
                            <Pencil size={14} /> Editar
                          </button>
                          <button type="button" aria-label={`Apagar ${m.name}`} onClick={() => apagarIngrediente.mutate(m.id)}
                            className="rounded-lg bg-[#f1ead9] p-2 text-[#6b6252]"><Trash2 size={16} /></button>
                        </div>
                      </div>
                      <p className="mt-2 flex flex-wrap items-baseline justify-between gap-x-3 rounded-xl bg-emerald-100 px-3 py-2">
                        <span className="text-xs font-black uppercase tracking-wide text-emerald-900">
                          Valor de cada {unitLabel(m.unit)}{m.yieldPercent < 100 ? " (já com a perda)" : ""}
                        </span>
                        <strong className="font-display text-2xl font-black text-emerald-700">{fmt(m.effectiveCostCents)}</strong>
                        {fator(m.unit) > 1 && (
                          <span className="w-full text-sm font-semibold text-emerald-900">= {fmtPreciso(m.effectiveCostCents / fator(m.unit))} por {baseLabel(m.unit)}</span>
                        )}
                      </p>
                    </li>
                  ))}
                </ul>}
          </section>
        </>
      )}

      {aba === "produtos" && (
        <>
          <section id="cmv-produto-editor" className={`${card} scroll-mt-4`}>
            <h3 className="font-display text-lg font-black">Cálculo de produtos</h3>
            <p className="mt-1 text-sm text-[#6b6252]">Escolha o produto e coloque quanto usa de cada insumo. O sistema soma os insumos com o pedaço dos custos fixos e mostra o <strong>custo final</strong> do produto.</p>
            <p className="mt-2 rounded-xl bg-emerald-100 px-3 py-2 text-sm font-semibold text-emerald-900">
              {produtosMes > 0
                ? `Custo fixo em cada produto: ${fmt(rateioProdutoCents)} (${fmt(totalFixoCents)}/mês ÷ ${qtdBR(produtosMes)} produtos).`
                : "Custo fixo ainda sem rateio: coloque quantos produtos vende no mês no painel Custos fixos."}
            </p>
            {produtos.length === 0 ? (
              <p className="mt-3 text-sm text-[#6b6252]">Nenhum produto no cardápio ainda — crie o produto no Cardápio primeiro, depois monte o cálculo dele aqui.</p>
            ) : (
              <>
                <label className={`${labelCls} mt-3`}>Produto</label>
                <select aria-label="Produto do cálculo" className={inputCls} value={produtoId ?? ""}
                  onChange={(e) => abrirProduto(e.target.value ? Number(e.target.value) : null)}>
                  <option value="">Escolha um produto…</option>
                  {produtos.map((p) => (
                    <option key={p.id} value={p.id}>{p.name} — vende por {fmt(p.priceCents)}</option>
                  ))}
                </select>
                {produtoSel && (mats.length === 0 ? (
                  <p className="mt-3 text-sm text-[#6b6252]">Nenhum insumo cadastrado ainda — cadastre no painel <strong>Cálculo de insumo</strong> e volte aqui.</p>
                ) : (
                  <>
                    <p className="mt-3 text-sm font-semibold">Quanto de cada insumo entra em 1 {produtoSel.name}?</p>
                    <ul className="mt-2 space-y-2">
                      {mats.map((m) => {
                        const linha = linhaProduto(m);
                        return (
                          <li key={m.id} className="rounded-2xl border border-[var(--border)] p-3">
                            <div className="flex items-start gap-2">
                              <div className="min-w-0 flex-1">
                                <p className="font-bold">{m.name}</p>
                                <p className="text-sm text-[#6b6252]">Valor de cada {unitLabel(m.unit)}: {fmt(m.effectiveCostCents)}</p>
                              </div>
                              <div className="w-28 shrink-0 sm:w-32">
                                <label className={labelCls}>Usa ({baseUnidade(m.unit)})</label>
                                <input aria-label={`Quanto de ${m.name} entra no produto`} className={inputCls} inputMode="decimal"
                                  value={produtoQty[m.id] ?? ""} placeholder="0"
                                  onChange={(e) => setProdutoQty({ ...produtoQty, [m.id]: e.target.value })} />
                              </div>
                            </div>
                            {linha.qtd > 0 && (
                              <p className="mt-2 flex items-baseline justify-between rounded-xl bg-emerald-100 px-3 py-2">
                                <span className="text-xs font-black uppercase tracking-wide text-emerald-900">{m.name} neste produto</span>
                                <strong className="font-display text-xl font-black text-emerald-700">{fmt(linha.custoCents)}</strong>
                              </p>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                    <div className="mt-4 rounded-2xl bg-[#171310] p-4 text-white">
                      <div className="space-y-1.5 text-sm">
                        <p className="flex justify-between gap-2"><span className="text-[#cfc4ae]">Insumos do produto</span><strong>{fmt(insumosProdutoCents)}</strong></p>
                        {embalagemProdutoCents > 0 && (
                          <p className="flex justify-between gap-2"><span className="text-[#cfc4ae]">Embalagem</span><strong>{fmt(embalagemProdutoCents)}</strong></p>
                        )}
                        <p className="flex justify-between gap-2"><span className="text-[#cfc4ae]">Custo fixo (rateio)</span><strong>{fmt(rateioProdutoCents)}</strong></p>
                      </div>
                      <p className="mt-3 border-t border-white/15 pt-3 text-sm font-semibold text-[#cfc4ae]">Custo final do produto</p>
                      <p className="font-display text-4xl font-black text-emerald-400">{fmt(custoFinalProdutoCents)}</p>
                      <div className="mt-3 space-y-1.5 border-t border-white/15 pt-3 text-sm">
                        <p className="flex justify-between gap-2"><span className="text-[#cfc4ae]">Preço de venda</span><strong>{fmt(produtoSel.priceCents)}</strong></p>
                        <p className="flex justify-between gap-2">
                          <span className="text-[#cfc4ae]">Sobra na venda</span>
                          <strong className={produtoSel.priceCents - custoFinalProdutoCents < 0 ? "text-red-400" : "text-emerald-400"}>
                            {fmt(produtoSel.priceCents - custoFinalProdutoCents)}
                          </strong>
                        </p>
                      </div>
                    </div>
                    <button type="button" onClick={salvarProdutoClick} disabled={salvarProduto.isPending}
                      className="mt-3 w-full rounded-full bg-[#171310] px-4 py-3.5 font-display text-base font-black text-white disabled:opacity-50">
                      Salvar cálculo do produto
                    </button>
                  </>
                ))}
              </>
            )}
          </section>

          <section className={card}>
            <h3 className="font-display text-lg font-black">Produtos — custo final</h3>
            {produtos.length === 0
              ? <p className="mt-1 text-sm text-[#6b6252]">Nenhum produto no cardápio ainda.</p>
              : <ul className="mt-2 divide-y divide-[var(--border)]">
                  {produtos.map((p) => {
                    const final = custoFinalDe(p);
                    return (
                      <li key={p.id} className="py-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-bold">{p.name}</p>
                            <p className="text-sm text-[#6b6252]">
                              {p.categoryName ? `${p.categoryName} · ` : ""}vende por {fmt(p.priceCents)}
                              {p.available ? "" : " · pausado"}
                            </p>
                            {p.ingredients.length > 0 && (
                              <p className="mt-0.5 text-sm text-[#6b6252]">
                                {p.ingredients.map((g) => {
                                  const m = mats.find((x) => x.id === g.rawMaterialId);
                                  const qtd = m ? qtdTexto((g.quantityMilli / 1000) * fator(m.unit) / Math.max(1, p.portions || 1)) : qtdTexto(g.quantityMilli / 1000);
                                  return `${g.name} ${qtd} ${m ? baseUnidade(m.unit) : unitLabel(g.unit)}`;
                                }).join(" · ")}
                              </p>
                            )}
                          </div>
                          <button type="button" aria-label={`Editar cálculo de ${p.name}`}
                            onClick={() => { abrirProduto(p.id); document.getElementById("cmv-produto-editor")?.scrollIntoView({ behavior: "smooth", block: "start" }); }}
                            className="flex shrink-0 items-center gap-1 rounded-full bg-[#171310] px-3 py-1.5 text-sm font-black text-white">
                            <Pencil size={14} /> {final === null ? "Montar cálculo" : "Editar"}
                          </button>
                        </div>
                        {final === null ? (
                          <p className="mt-2 rounded-xl bg-[#f1ead9] px-3 py-2 text-sm font-semibold text-[#6b6252]">Ainda sem cálculo — toque em Montar cálculo e coloque os insumos dele.</p>
                        ) : (
                          <div className="mt-2 rounded-xl bg-emerald-100 px-3 py-2">
                            <p className="flex flex-wrap items-baseline justify-between gap-x-3">
                              <span className="text-xs font-black uppercase tracking-wide text-emerald-900">Custo final</span>
                              <strong className="font-display text-2xl font-black text-emerald-700">{fmt(final)}</strong>
                            </p>
                            <p className="text-sm font-semibold text-emerald-900">
                              Insumos {fmt(p.ingredientCostCents ?? 0)}
                              {p.packagingCents > 0 ? ` + embalagem ${fmt(p.packagingCents)}` : ""}
                              {` + custo fixo ${fmt(rateioProdutoCents)} · sobra ${fmt(p.priceCents - final)} na venda`}
                            </p>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>}
          </section>
        </>
      )}
    </div>
  );
}
function EstoqueTab({ storeId, menu, loading }: { storeId: number; menu: Menu | undefined; loading: boolean }) {
  const queryClient = useQueryClient();
  const [parte, setParte] = useState<"itens" | "materia">("materia");
  const rawList = useQuery({ queryKey: ["raw-materials", storeId], queryFn: () => api.listRawMaterials({ storeId }) });
  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["menu", storeId] });

  if (loading) return <p className="mt-5 text-[var(--dim)]">Carregando estoque…</p>;
  if (!menu) return <p className="mt-5 text-[var(--dim)]">Não foi possível carregar o estoque.</p>;

  const items = menu.categories.flatMap((c) => c.items).filter((i) => !i.deleted);
  const controlled = items.filter((i) => i.stockControlled || i.stock !== null);
  const outItems = controlled.filter((i) => (i.stock ?? 0) <= 0);
  const lowItems = controlled.filter((i) => (i.stock ?? 0) > 0 && (i.stock ?? 0) <= 5);
  const materials = rawList.data?.materials ?? [];
  const lowRaw = materials.filter((m) => m.stockMilli !== null && m.stockMilli <= m.minStockMilli);
  const alertCount = outItems.length + lowItems.length + lowRaw.length;
  const nothingControlled = controlled.length === 0 && materials.length === 0;

  const parteBtn = (v: typeof parte, label: string, bg: string) => (
    <button type="button" aria-pressed={parte === v} onClick={() => setParte(v)}
      className={`flex-1 rounded-xl px-4 py-3.5 font-display font-black text-white ${bg} ${parte === v ? "ring-4 ring-black/30" : "opacity-70"}`}>
      {label}
    </button>
  );

  return (
    <section className="mt-5">
      <p className="text-sm text-[var(--dim)]">Quanto tem de cada insumo, mínimo e aviso quando estiver acabando. Preço e cálculo ficam no <strong>CMV</strong>, no mesmo cadastro. Insumo ligado na ficha técnica baixa sozinho a cada pedido.</p>

      {alertCount > 0 ? (
        <div className="mt-3 rounded-2xl border-2 border-red-300 bg-red-50 p-4" role="alert">
          <p className="font-display font-black text-red-800">⚠️ {alertCount === 1 ? "1 alerta de estoque" : `${alertCount} alertas de estoque`}</p>
          <ul className="mt-1.5 space-y-0.5 text-sm font-semibold text-red-900">
            {lowRaw.map((m) => <li key={`raw-${m.id}`}>• {m.name} — insumo {(m.stockMilli ?? 0) <= 0 ? <strong>esgotado</strong> : "acabando"} ({((m.stockMilli ?? 0) / 1000).toString().replace(".", ",")} {m.unit})</li>)}
            {outItems.map((i) => <li key={`out-${i.id}`}>• {i.name} — item pronto <strong>esgotado</strong> (0 un.)</li>)}
            {lowItems.map((i) => <li key={`low-${i.id}`}>• {i.name} — item pronto acabando ({i.stock} un.)</li>)}
          </ul>
        </div>
      ) : nothingControlled ? (
        <p className="mt-3 rounded-2xl border border-[var(--border)] bg-[var(--surface-alt)] p-4 text-sm font-semibold" role="status">
          Nenhum insumo cadastrado ainda. Crie os insumos da sua loja aqui embaixo (pão, carne, cheddar… — só o nome já basta). Ligando cada insumo na ficha técnica do item, ele baixa sozinho a cada pedido e o sistema avisa quando estiver acabando.
        </p>
      ) : (
        <p className="mt-3 rounded-2xl border border-emerald-300 bg-emerald-50 p-4 text-sm font-semibold text-emerald-900" role="status">
          ✅ Estoque em dia: nenhum insumo acabando.
        </p>
      )}

      <div className="mt-4 flex gap-2.5">
        {parteBtn("materia", "Meus Insumos", "bg-emerald-700")}
        <button type="button" aria-pressed={parte === "itens"} onClick={() => setParte("itens")}
          className={`rounded-xl border-2 border-[var(--border)] px-3 py-3.5 text-sm font-bold text-[var(--dim)] ${parte === "itens" ? "bg-[var(--surface-alt)] ring-2 ring-black/20" : ""}`}>
          Item pronto (opcional)
        </button>
      </div>

      {parte === "itens"
        ? <StockPanel storeId={storeId} menu={menu} onChanged={invalidate} />
        : <RawMaterialsPanel storeId={storeId} menu={menu} onChanged={invalidate} />}
    </section>
  );
}

function MenuEditTab({ storeId, menu, loading }: { storeId: number; menu: Menu | undefined; loading: boolean }) {
  const [itemFilter, setItemFilter] = useState("");
  const [viewMode, setViewMode] = useState<"todos" | "upsell" | "destaques" | "estoque" | "excluidos" | "complementos" | "ordenar" | "materia">("todos");
  const [extrasItem, setExtrasItem] = useState<number | null>(null);
  const [actionsCat, setActionsCat] = useState<number | null>(null);
  const queryClient = useQueryClient();
  const [newCategory, setNewCategory] = useState("");
  const [error, setError] = useState("");
  const [editingItem, setEditingItem] = useState<{ item: MenuItem | null; categoryId: number } | null>(null);
  const [confirmDeleteCat, setConfirmDeleteCat] = useState<number | null>(null);
  const [confirmPurge, setConfirmPurge] = useState<number | null>(null);

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ["menu", storeId] });
  const onErr = (e: unknown) => setError(e instanceof Error ? e.message : "Algo deu errado. Tente de novo.");

  const addCategory = useMutation({
    mutationFn: async () => api.saveCategory({ id: null, storeId, name: newCategory.trim() }),
    onSuccess: () => { setNewCategory(""); invalidate(); },
    onError: onErr,
  });
  const renameCategory = useMutation({
    mutationFn: async (args: { id: number; name: string }) => api.saveCategory({ id: args.id, storeId, name: args.name }),
    onSuccess: invalidate,
    onError: onErr,
  });
  const deleteCategory = useMutation({
    mutationFn: async (id: number) => api.deleteCategory({ id }),
    onSuccess: () => { setConfirmDeleteCat(null); invalidate(); },
    onError: onErr,
  });
  const toggleCategory = useMutation({
    mutationFn: async (a: { id: number; available: boolean }) => api.setCategoryAvailable({ id: a.id, storeId, available: a.available }),
    onSuccess: invalidate,
    onError: onErr,
  });
  const trashItem = useMutation({
    mutationFn: async (id: number) => api.trashItem({ id, storeId }),
    onSuccess: invalidate,
    onError: onErr,
  });
  const restoreItem = useMutation({
    mutationFn: async (id: number) => api.restoreItem({ id, storeId }),
    onSuccess: invalidate,
    onError: onErr,
  });
  const purgeItem = useMutation({
    mutationFn: async (id: number) => api.purgeItem({ id, storeId }),
    onSuccess: () => { setConfirmPurge(null); invalidate(); },
    onError: onErr,
  });
  const duplicateItem = useMutation({
    mutationFn: async (id: number) => api.duplicateItem({ id, storeId }),
    onSuccess: invalidate,
    onError: onErr,
  });
  const toggleAvail = useMutation({
    mutationFn: async (a: { id: number; available: boolean }) => api.setItemAvailable({ id: a.id, available: a.available, storeId }),
    onSuccess: invalidate,
    onError: onErr,
  });
  const moveItem = useMutation({
    mutationFn: async (a: { item: MenuItem; other: MenuItem }) => {
      await api.saveItem(itemToSaveArgs(storeId, a.item, { sortOrder: a.other.sortOrder }));
      await api.saveItem(itemToSaveArgs(storeId, a.other, { sortOrder: a.item.sortOrder }));
      return true;
    },
    onSuccess: invalidate,
    onError: onErr,
  });
  const moveCategory = useMutation({
    mutationFn: async (a: { catId: number; catName: string; catOrder: number; otherId: number; otherName: string; otherOrder: number }) => {
      await api.saveCategory({ id: a.catId, storeId, name: a.catName, sortOrder: a.otherOrder });
      await api.saveCategory({ id: a.otherId, storeId, name: a.otherName, sortOrder: a.catOrder });
      return true;
    },
    onSuccess: invalidate,
    onError: onErr,
  });

  if (loading) return <p className="mt-5 text-[var(--dim)]">Carregando cardápio…</p>;
  if (!menu) return <p className="mt-5 text-[var(--dim)]">Não foi possível carregar o cardápio.</p>;

  const totalItems = menu.categories.reduce((s, c) => s + c.items.filter((i) => !i.deleted).length, 0);
  const deletedCount = menu.categories.reduce((s, c) => s + c.items.filter((i) => i.deleted).length, 0);
  const modeBtn = (v: typeof viewMode, label: string, bg: string) => (
    <button key={v} type="button" aria-pressed={viewMode === v}
      onClick={() => setViewMode(viewMode === v ? "todos" : v)}
      className={`rounded-xl px-4 py-3.5 font-display font-black text-white ${bg} ${viewMode === v ? "ring-4 ring-black/30" : ""}`}>
      {label}
    </button>
  );

  return (
    <section className="mt-5">
      {error && <p role="alert" className="mb-3 text-sm font-semibold text-red-600 dark:text-red-400">{error}</p>}
      <p className="font-display text-2xl font-black">Editar Cardápio</p>
      <p className="text-sm text-[var(--dim)]">Total de {menu.categories.length} {menu.categories.length === 1 ? "grupo" : "grupos"}, {totalItems} {totalItems === 1 ? "item cadastrado" : "itens cadastrados"}{deletedCount > 0 ? ` · ${deletedCount} na lixeira` : ""}</p>
      <div className="mt-4 grid grid-cols-2 gap-2.5">
        <button type="button" onClick={() => document.getElementById("new-category-name")?.focus()} className="rounded-xl bg-emerald-600 px-4 py-3.5 font-display font-black text-white">
          <Plus size={18} className="mr-1 inline" /> Criar Grupo
        </button>
        <button type="button" disabled={menu.categories.length === 0}
          onClick={() => { const first = menu.categories[0]; if (first) setEditingItem({ item: null, categoryId: first.id }); }}
          className="rounded-xl bg-blue-600 px-4 py-3.5 font-display font-black text-white disabled:opacity-50">
          <Plus size={18} className="mr-1 inline" /> Criar Item
        </button>
        {modeBtn("upsell", "Item Upsell", "bg-red-600")}
        {modeBtn("complementos", "Complementos", "bg-amber-500")}
        {modeBtn("excluidos", `Excluídos${deletedCount ? ` (${deletedCount})` : ""}`, "bg-red-900")}
        {modeBtn("materia", "Meus Insumos", "bg-emerald-700")}
        {modeBtn("ordenar", "Ordenar", "bg-sky-600")}
        {modeBtn("destaques", "★ Destaques", "bg-yellow-600")}
        {modeBtn("estoque", "Item Pronto (opcional)", "bg-purple-700")}
      </div>
      {viewMode !== "todos" && (
        <button type="button" onClick={() => setViewMode("todos")} className="mt-2 text-sm font-bold text-[var(--accent)] underline underline-offset-2">← Ver cardápio inteiro</button>
      )}
      {viewMode === "ordenar" && <p className="mt-2 text-sm text-[var(--dim)]">Ordenar: use as setas ↑ ↓ ao lado de cada grupo e de cada item para subir ou descer na ordem do cardápio do cliente.</p>}
      {viewMode === "upsell" && <p className="mt-2 text-sm text-[var(--dim)]">Item Upsell: estes itens são sugeridos na sacola do cliente (“Que tal adicionar também?”). Marque/desmarque em Ações de cada item.</p>}
      {viewMode === "destaques" && <p className="mt-2 text-sm text-[var(--dim)]">Destaques: aparecem na faixa “⭐ Destaques” no topo do cardápio do cliente. Marque/desmarque em Ações de cada item.</p>}
      {viewMode === "complementos" && <p className="mt-2 text-sm text-[var(--dim)]">Complementos: itens com listas de complementos/adicionais. Edite as listas no formulário do item (Editar) e o texto rápido em Ações.</p>}
      {viewMode === "excluidos" && <p className="mt-2 text-sm text-[var(--dim)]">Excluídos: lixeira do cardápio — restaure o item ou apague de vez.</p>}
      <div className="mt-3">
        <label htmlFor="menu-filter" className={labelCls}>Filtrar</label>
        <input id="menu-filter" className={inputCls} value={itemFilter} onChange={(e) => setItemFilter(e.target.value)} placeholder="Busca item por nome/código/etiqueta" />
      </div>
      <form
        className="flex gap-2 mt-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!newCategory.trim()) { setError("Digite o nome do novo grupo."); return; }
          setError("");
          addCategory.mutate();
        }}
      >
        <input id="new-category-name" aria-label="Nome do novo grupo" {...FIELDS.saveCategory.name} className={inputCls} value={newCategory} onChange={(e) => setNewCategory(e.target.value)} placeholder="Nome do novo grupo (ex.: Porções)" />
        <button type="submit" disabled={addCategory.isPending} className={btnPrimary}><Plus size={16} /> Criar Grupo</button>
      </form>

      {viewMode === "estoque" && <StockPanel storeId={storeId} menu={menu} onChanged={invalidate} />}
      {viewMode === "materia" && <RawMaterialsPanel storeId={storeId} menu={menu} onChanged={invalidate} />}

      <div className="mt-5 space-y-6">
        {menu.categories.map((cat, catIdx) => {
          const visible = cat.items.filter((item) => {
            if (viewMode === "excluidos") { if (!item.deleted) return false; }
            else if (item.deleted) return false;
            if (viewMode === "upsell" && !item.isUpsell) return false;
            if (viewMode === "destaques" && !item.isHighlight) return false;
            if (viewMode === "estoque" && item.stock === null && !item.stockControlled) return false;
            if (viewMode === "complementos" && !item.complements && !(item.optionsJson ?? "").trim()) return false;
            if (itemFilter.trim()) {
              const q = itemFilter.trim().toLowerCase();
              const tags = [item.tag, item.customTag1, item.customTag2, item.customTag3,
                item.tagPromo ? "promoção" : "", item.tagBestSeller ? "mais vendido" : "", item.tagNew ? "novidade" : ""].join(" ").toLowerCase();
              if (!item.name.toLowerCase().includes(q) && !item.code.toLowerCase().includes(q) && !item.pdvId.toLowerCase().includes(q) && !tags.includes(q)) return false;
            }
            return true;
          });
          if ((viewMode !== "todos" || itemFilter.trim()) && visible.length === 0) return null;
          return (
          <div key={cat.id} className={`rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 ${cat.available === false ? "opacity-70" : ""}`}>
            <div className="flex flex-wrap items-center gap-2">
              <CategoryNameEditor
                name={cat.name}
                onSave={(name) => renameCategory.mutate({ id: cat.id, name })}
              />
              <span className="text-sm text-[var(--dim)]">{cat.items.filter((i) => !i.deleted).length} itens{cat.available === false ? " · grupo desativado" : ""}</span>
              {viewMode === "ordenar" && (
                <span className="flex gap-1">
                  <button type="button" aria-label={`Subir grupo ${cat.name}`} disabled={catIdx === 0 || moveCategory.isPending} onClick={() => { const other = menu.categories[catIdx - 1]; if (other) moveCategory.mutate({ catId: cat.id, catName: cat.name, catOrder: catIdx, otherId: other.id, otherName: other.name, otherOrder: catIdx - 1 }); }} className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border)] disabled:opacity-40"><ChevronUp size={16} /></button>
                  <button type="button" aria-label={`Descer grupo ${cat.name}`} disabled={catIdx === menu.categories.length - 1 || moveCategory.isPending} onClick={() => { const other = menu.categories[catIdx + 1]; if (other) moveCategory.mutate({ catId: cat.id, catName: cat.name, catOrder: catIdx, otherId: other.id, otherName: other.name, otherOrder: catIdx + 1 }); }} className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border)] disabled:opacity-40"><ChevronDown size={16} /></button>
                </span>
              )}
              <span className="ml-auto flex flex-wrap items-center gap-2">
                <button type="button" aria-label={`Novo item no grupo ${cat.name}`} onClick={() => setEditingItem({ item: null, categoryId: cat.id })} className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--accent)] font-bold text-[var(--on-accent)]">
                  <Plus size={16} />
                </button>
                <button type="button" aria-label={`${cat.available === false ? "Ativar" : "Desativar"} grupo ${cat.name}`} aria-pressed={cat.available !== false} disabled={toggleCategory.isPending}
                  onClick={() => toggleCategory.mutate({ id: cat.id, available: cat.available === false })}
                  className={`relative h-7 w-12 rounded-full transition-colors disabled:opacity-50 ${cat.available === false ? "bg-gray-300" : "bg-emerald-500"}`}>
                  <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow ${cat.available === false ? "left-0.5" : "right-0.5"}`} />
                </button>
                <button type="button" aria-label={`Ações do grupo ${cat.name}`} aria-expanded={actionsCat === cat.id} onClick={() => setActionsCat(actionsCat === cat.id ? null : cat.id)} className="rounded-lg border border-[var(--border)] px-2.5 py-2 text-xs font-bold">Ações ▾</button>
              </span>
            </div>
            {actionsCat === cat.id && (
              <div className="mt-2 flex flex-wrap gap-2 rounded-xl bg-[var(--surface-alt)] p-3">
                <button type="button" onClick={() => setEditingItem({ item: null, categoryId: cat.id })} className="rounded-lg bg-[var(--accent)] px-3 py-2 text-sm font-bold text-[var(--on-accent)]">Novo item neste grupo</button>
                <button type="button" disabled={toggleCategory.isPending} onClick={() => toggleCategory.mutate({ id: cat.id, available: cat.available === false })} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-bold disabled:opacity-50">
                  {cat.available === false ? "Ativar grupo" : "Desativar grupo"}
                </button>
                {confirmDeleteCat === cat.id ? (
                  <button type="button" onClick={() => deleteCategory.mutate(cat.id)} className="rounded-lg bg-red-600 px-3 py-2 text-sm font-bold text-white">Excluir grupo e itens?</button>
                ) : (
                  <button type="button" onClick={() => setConfirmDeleteCat(cat.id)} className="rounded-lg border border-red-300 bg-[var(--surface)] px-3 py-2 text-sm font-bold text-red-600">Excluir grupo</button>
                )}
              </div>
            )}
            <ul className="mt-3 divide-y divide-[var(--border)]">
              {visible.map((item) => {
                const img = itemImage(item);
                return (
                  <li key={item.id} className="flex flex-wrap items-center gap-3 py-2.5">
                    {img ? (
                      <img src={img} alt="" className="h-12 w-12 rounded-lg object-cover" loading="lazy" />
                    ) : (
                      <span className="flex h-12 w-12 items-center justify-center rounded-lg bg-[var(--surface-alt)] text-[var(--dim)]"><ShoppingBag size={18} /></span>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold">{item.name}{item.isHighlight ? " ★" : ""}{item.isUpsell ? " · upsell" : ""}</p>
                      <p className="text-sm text-[var(--dim)]">{fmt(item.priceCents)}{!item.available && " · pausado"}{item.code && ` · cód. ${item.code}`}{item.tag && ` · ${item.tag}`}{item.stock !== null && ` · estoque ${item.stock}`}{item.deleted && " · excluído"}</p>
                      {extrasItem === item.id && (
                        <div>
                          <ItemExtrasForm item={item} onClose={() => setExtrasItem(null)} onSaved={() => { setExtrasItem(null); invalidate(); }} />
                          <div className="mt-2 flex flex-wrap gap-2">
                            <button type="button" disabled={duplicateItem.isPending} onClick={() => duplicateItem.mutate(item.id)} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm font-bold disabled:opacity-50">Duplicar item</button>
                            {item.deleted ? (
                              <>
                                <button type="button" disabled={restoreItem.isPending} onClick={() => restoreItem.mutate(item.id)} className="rounded-lg bg-emerald-600 px-3 py-2 text-sm font-bold text-white disabled:opacity-50">Restaurar</button>
                                {confirmPurge === item.id ? (
                                  <button type="button" disabled={purgeItem.isPending} onClick={() => purgeItem.mutate(item.id)} className="rounded-lg bg-red-600 px-3 py-2 text-sm font-bold text-white disabled:opacity-50">Apagar de vez?</button>
                                ) : (
                                  <button type="button" onClick={() => setConfirmPurge(item.id)} className="rounded-lg border border-red-300 bg-[var(--surface)] px-3 py-2 text-sm font-bold text-red-600">Apagar definitivamente</button>
                                )}
                              </>
                            ) : (
                              <button type="button" disabled={trashItem.isPending} onClick={() => trashItem.mutate(item.id)} className="rounded-lg border border-red-300 bg-[var(--surface)] px-3 py-2 text-sm font-bold text-red-600 disabled:opacity-50">Mandar para Excluídos</button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                    {!item.deleted && <QuickPriceEditor storeId={storeId} item={item} onSaved={invalidate} />}
                    {item.deleted ? (
                      <button type="button" disabled={restoreItem.isPending} onClick={() => restoreItem.mutate(item.id)} className="rounded-lg bg-emerald-600 px-2.5 py-2 text-xs font-bold text-white disabled:opacity-50">Restaurar</button>
                    ) : (
                      <button type="button" aria-label={`${item.available ? "Desativar" : "Ativar"} ${item.name}`} aria-pressed={item.available} disabled={toggleAvail.isPending} onClick={() => toggleAvail.mutate({ id: item.id, available: !item.available })}
                        className={`relative h-7 w-12 shrink-0 rounded-full transition-colors disabled:opacity-50 ${item.available ? "bg-emerald-500" : "bg-gray-300"}`}>
                        <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow ${item.available ? "right-0.5" : "left-0.5"}`} />
                      </button>
                    )}
                    {viewMode === "ordenar" && !item.deleted && (
                      <>
                        <button type="button" aria-label={`Subir ${item.name}`} disabled={moveItem.isPending} onClick={() => { const sibs = cat.items.filter((x) => !x.deleted); const ix = sibs.findIndex((x) => x.id === item.id); const other = ix > 0 ? sibs[ix - 1] : undefined; if (other) moveItem.mutate({ item, other }); }} className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border)]"><ChevronUp size={15} /></button>
                        <button type="button" aria-label={`Descer ${item.name}`} disabled={moveItem.isPending} onClick={() => { const sibs = cat.items.filter((x) => !x.deleted); const ix = sibs.findIndex((x) => x.id === item.id); const other = ix >= 0 && ix < sibs.length - 1 ? sibs[ix + 1] : undefined; if (other) moveItem.mutate({ item, other }); }} className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border)]"><ChevronDown size={15} /></button>
                      </>
                    )}
                    <button type="button" aria-label={`Ações de ${item.name}`} aria-expanded={extrasItem === item.id} onClick={() => setExtrasItem(extrasItem === item.id ? null : item.id)} className="rounded-lg border border-[var(--border)] px-2.5 py-2 text-xs font-bold">Ações ▾</button>
                    {!item.deleted && (
                      <button type="button" aria-label={`Editar ${item.name}`} onClick={() => setEditingItem({ item, categoryId: cat.id })} className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border)]">
                        <Pencil size={16} />
                      </button>
                    )}
                    {item.deleted ? (
                      confirmPurge === item.id ? (
                        <button type="button" disabled={purgeItem.isPending} onClick={() => purgeItem.mutate(item.id)} className="rounded-lg bg-red-600 px-2.5 py-2 text-xs font-bold text-white disabled:opacity-50">Apagar de vez?</button>
                      ) : (
                        <button type="button" aria-label={`Apagar definitivamente ${item.name}`} onClick={() => setConfirmPurge(item.id)} className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border)] text-red-600">
                          <Trash2 size={16} />
                        </button>
                      )
                    ) : (
                      <button type="button" aria-label={`Excluir ${item.name}`} disabled={trashItem.isPending} onClick={() => trashItem.mutate(item.id)} className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--dim)] disabled:opacity-50">
                        <Trash2 size={16} />
                      </button>
                    )}
                  </li>
                );
              })}
              {cat.items.length === 0 && viewMode === "todos" && !itemFilter.trim() && <li className="py-3 text-sm text-[var(--dim)]">Sem itens — toque em + para adicionar.</li>}
            </ul>
          </div>
          );
        })}
      </div>

      {editingItem && (
        <ItemForm
          storeId={storeId}
          categories={menu.categories}
          initial={editingItem.item}
          categoryId={editingItem.categoryId}
          onClose={() => setEditingItem(null)}
          onSaved={() => { setEditingItem(null); invalidate(); }}
        />
      )}
    </section>
  );
}

function CategoryNameEditor({ name, onSave }: { name: string; onSave: (name: string) => void }) {
  const [value, setValue] = useState(name);
  const [editing, setEditing] = useState(false);
  if (!editing) {
    return (
      <button type="button" onClick={() => { setValue(name); setEditing(true); }} className="inline-flex items-center gap-1.5 font-display text-lg font-black" aria-label={`Renomear categoria ${name}`}>
        {name} <Pencil size={14} className="text-[var(--dim)]" />
      </button>
    );
  }
  return (
    <form
      className="flex gap-2"
      onSubmit={(e) => { e.preventDefault(); if (value.trim()) { onSave(value.trim()); setEditing(false); } }}
    >
      <input aria-label="Novo nome da categoria" {...FIELDS.saveCategory.name} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 py-1.5 font-display font-bold" value={value} onChange={(e) => setValue(e.target.value)} autoFocus />
      <button type="submit" className="rounded-lg bg-[var(--accent)] px-3 py-1.5 text-sm font-bold text-[var(--on-accent)]">Salvar</button>
      <button type="button" onClick={() => setEditing(false)} className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm font-semibold">Cancelar</button>
    </form>
  );
}

function ItemForm({
  storeId,
  categories,
  initial,
  categoryId,
  onClose,
  onSaved,
}: {
  storeId: number;
  categories: Menu["categories"];
  initial: MenuItem | null;
  categoryId: number;
  onClose: () => void;
  onSaved: () => void;
}) {
  const centsText = (c: number | null | undefined) => (c === null || c === undefined ? "" : (c / 100).toFixed(2).replace(".", ","));
  const [name, setName] = useState(initial?.name ?? "");
  const [description, setDescription] = useState(initial?.description ?? "");
  const [price, setPrice] = useState(initial ? centsText(initial.priceCents) : "");
  const [priceFrom, setPriceFrom] = useState(centsText(initial?.priceFromCents));
  const [strikePrice, setStrikePrice] = useState(centsText(initial?.strikePriceCents));
  const [cost, setCost] = useState(centsText(initial?.costCents));
  const [catId, setCatId] = useState(initial?.categoryId ?? categoryId);
  const [position, setPosition] = useState(initial ? String(initial.sortOrder + 1) : "");
  const [pdvId, setPdvId] = useState(initial?.pdvId ?? "");
  const [stockControlled, setStockControlled] = useState(initial?.stockControlled ?? false);
  const [stock, setStock] = useState(initial?.stock === null || initial?.stock === undefined ? "" : String(initial.stock));
  const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
  const [activeDays, setActiveDays] = useState<number[]>(initial?.activeDays ? initial.activeDays.split(",").map((d) => Number(d.trim())).filter((n) => Number.isFinite(n)) : ALL_DAYS);
  const [compLists, setCompLists] = useState<string[]>(initial?.complements ? initial.complements.split(/[\n,]/).map((s) => s.trim()).filter(Boolean) : []);
  type OptRow = { name: string; price: string };
  type ParsedOpts = { sizes?: { name: string; priceCents: number }[]; flavors?: { mode?: string; options?: { name: string; priceCents: number }[] }; extras?: { name: string; priceCents: number; paused?: boolean }[]; compGroups?: { name: string; min?: number; max?: number; required?: boolean; options?: { name: string; priceCents: number; paused?: boolean }[] }[] };
  const initOpts: ParsedOpts | null = (() => { try { return initial?.optionsJson ? (JSON.parse(initial.optionsJson) as ParsedOpts) : null; } catch { return null; } })();
  const toOptRows = (arr?: { name: string; priceCents: number }[]): OptRow[] => (arr ?? []).map((o) => ({ name: o.name, price: (o.priceCents / 100).toFixed(2).replace(".", ",") }));
  const [sizes, setSizes] = useState<OptRow[]>(toOptRows(initOpts?.sizes));
  const [flavorMode, setFlavorMode] = useState<"single" | "multi">(initOpts?.flavors?.mode === "multi" ? "multi" : "single");
  const [flavors, setFlavors] = useState<OptRow[]>(toOptRows(initOpts?.flavors?.options));
  const [extras, setExtras] = useState<OptRow[]>(toOptRows(initOpts?.extras));
  type CompGroupForm = { name: string; min: string; max: string; required: boolean; optionsText: string };
  const [compGroups, setCompGroups] = useState<CompGroupForm[]>((initOpts?.compGroups ?? []).map((g) => ({ name: g.name, min: String(g.min ?? 0), max: String(g.max ?? 0), required: Boolean(g.required), optionsText: (g.options ?? []).map((o) => `${o.name}; ${(o.priceCents / 100).toFixed(2).replace(".", ",")}`).join("\n") })));
  const [newList, setNewList] = useState("");
  const [editListIdx, setEditListIdx] = useState<number | null>(null);
  const [editListVal, setEditListVal] = useState("");
  const [tagPromo, setTagPromo] = useState(initial?.tagPromo ?? false);
  const [tagBestSeller, setTagBestSeller] = useState(initial?.tagBestSeller ?? false);
  const [tagNew, setTagNew] = useState(initial?.tagNew ?? false);
  const [showDelivery, setShowDelivery] = useState(initial?.showDelivery ?? true);
  const [showTable, setShowTable] = useState(initial?.showTable ?? true);
  const [noLoyalty, setNoLoyalty] = useState(initial?.noLoyalty ?? false);
  const [highlight, setHighlight] = useState(initial?.isHighlight ?? false);
  const [alcoholic, setAlcoholic] = useState(initial?.isAlcoholic ?? false);
  const [priceByKg, setPriceByKg] = useState(initial?.priceByKg ?? false);
  const [freeShipping, setFreeShipping] = useState(initial?.freeShipping ?? false);
  const [requiresSchedule, setRequiresSchedule] = useState(initial?.requiresSchedule ?? false);
  const [customTag1, setCustomTag1] = useState(initial?.customTag1 ?? "");
  const [customTag2, setCustomTag2] = useState(initial?.customTag2 ?? "");
  const [customTag3, setCustomTag3] = useState(initial?.customTag3 ?? "");
  const [noteLabel, setNoteLabel] = useState(initial?.noteLabel ?? "");
  const [specificHours, setSpecificHours] = useState(initial?.specificHours ?? false);
  const [specificStart, setSpecificStart] = useState(initial?.specificStart ?? "");
  const [specificEnd, setSpecificEnd] = useState(initial?.specificEnd ?? "");
  type Slot = { key: string | null; url: string | null };
  const slotOf = (key: string | null | undefined, url: string | null | undefined): Slot => ({ key: key ?? null, url: url ?? (key ? DEMO_IMAGES[key] ?? null : null) });
  const [photos, setPhotos] = useState<Slot[]>([
    slotOf(initial?.imageKey, initial ? itemImage(initial) : null),
    slotOf(initial?.imageKey2, initial?.imageUrl2),
    slotOf(initial?.imageKey3, initial?.imageUrl3),
    slotOf(initial?.imageKey4, initial?.imageUrl4),
    slotOf(initial?.imageKey5, initial?.imageUrl5),
  ]);
  const [error, setError] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [uploadingSlot, setUploadingSlot] = useState<number | null>(null);
  // Aviso da foto bem embaixo dos botões Tirar Foto / Foto da Galeria: antes,
  // qualquer falha caía no erro do rodapé do formulário (fora da tela) e o
  // toque parecia não fazer nada.
  const [photoNotice, setPhotoNotice] = useState<{ slot: number; text: string; isError: boolean } | null>(null);
  const pickerWatchdog = useRef<number | null>(null);
  const queryClient = useQueryClient();
  // Biblioteca de Fotos da Loja: as fotos que a loja já usou em itens e as
  // fotos enviadas para a loja ficam salvas dentro do MaiaFood. O lojista
  // escolhe tocando na foto — sem depender da galeria do celular abrir aqui
  // dentro do aplicativo (que é o que não estava abrindo).
  const photoLibrary = useQuery({
    queryKey: ["store-photos", storeId],
    queryFn: () => api.listStorePhotos({ storeId }),
  });
  const [brokenLibraryKeys, setBrokenLibraryKeys] = useState<string[]>([]);

  const genDesc = useMutation({
    mutationFn: async () => api.generateItemDescription({ name: name.trim() }),
    onSuccess: (r) => setDescription(r.description),
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível gerar a descrição."),
  });

  const save = useMutation({
    mutationFn: async () => {
      const priceCents = parseBRL(price);
      if (priceCents === null) throw new Error("Digite um preço válido, ex.: 27,90.");
      const pos = position.trim() === "" ? null : Math.max(0, (Number(position) || 1) - 1);
      return api.saveItem({
        id: initial?.id ?? null,
        storeId,
        categoryId: catId,
        name: name.trim(),
        description: description.trim(),
        priceCents,
        imageKey: photos[0]?.key ?? null,
        sortOrder: pos,
        stock: stock.trim() === "" ? null : Math.max(0, Number(stock) || 0),
        stockControlled,
        priceFromCents: priceFrom.trim() === "" ? null : parseBRL(priceFrom),
        pdvId: pdvId.trim(),
        strikePriceCents: strikePrice.trim() === "" ? null : parseBRL(strikePrice),
        costCents: cost.trim() === "" ? null : parseBRL(cost),
        activeDays: activeDays.length >= 7 ? "" : [...activeDays].sort((a, b) => a - b).join(","),
        tagPromo, tagBestSeller, tagNew, showDelivery, showTable, noLoyalty,
        isHighlight: highlight, isAlcoholic: alcoholic, priceByKg, freeShipping, requiresSchedule,
        customTag1: customTag1.trim(), customTag2: customTag2.trim(), customTag3: customTag3.trim(),
        noteLabel: noteLabel.trim(),
        specificHours, specificStart: specificHours ? specificStart : "", specificEnd: specificHours ? specificEnd : "",
        complements: compLists.join(", "),
        optionsJson: JSON.stringify({
          sizes: sizes.filter((r) => r.name.trim()).map((r) => ({ name: r.name.trim(), priceCents: parseBRL(r.price) ?? 0 })),
          flavors: { mode: flavorMode, options: flavors.filter((r) => r.name.trim()).map((r) => ({ name: r.name.trim(), priceCents: parseBRL(r.price) ?? 0 })) },
          // Complemento/adicional pausado em Pausar Itens continua pausado ao editar o item.
          extras: extras.filter((r) => r.name.trim()).map((r) => ({ name: r.name.trim(), priceCents: parseBRL(r.price) ?? 0, paused: (initOpts?.extras ?? []).some((o) => o.name === r.name.trim() && o.paused) })),
          compGroups: compGroups.filter((g) => g.name.trim()).map((g) => ({
            name: g.name.trim(), min: Math.max(0, Number(g.min) || 0), max: Math.max(0, Number(g.max) || 0), required: g.required,
            options: g.optionsText.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => { const parts = l.split(";").map((s) => s.trim()); const nm = parts[0] ?? ""; return { name: nm, priceCents: parseBRL(parts[1] ?? "") ?? 0, paused: (initOpts?.compGroups ?? []).some((og) => og.name === g.name.trim() && (og.options ?? []).some((o) => o.name === nm && o.paused)) }; }).filter((o) => o.name),
          })),
        }),
        imageKey2: photos[1]?.key ?? null,
        imageKey3: photos[2]?.key ?? null,
        imageKey4: photos[3]?.key ?? null,
        imageKey5: photos[4]?.key ?? null,
      });
    },
    onSuccess: onSaved,
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível salvar o item."),
  });

  // Toque em Tirar Foto / Foto da Galeria: NENHUM código mexe na tela no
  // clique — o toque cai direto no campo de foto do aparelho, que cobre o
  // botão inteiro, e é ele quem abre a galeria/câmera. Só fica um vigia
  // silencioso: se em 6 segundos nada abrir (sem perder o foco, sem cancelar
  // e sem escolher foto), avisa embaixo dos botões em vez de ficar mudo.
  const startPhotoPicker = (slot: number, kind: "camera" | "galeria") => {
    if (pickerWatchdog.current !== null) window.clearTimeout(pickerWatchdog.current);
    const opened = () => {
      if (pickerWatchdog.current !== null) window.clearTimeout(pickerWatchdog.current);
      pickerWatchdog.current = null;
    };
    window.addEventListener("blur", opened, { once: true });
    document.addEventListener("visibilitychange", opened, { once: true });
    pickerWatchdog.current = window.setTimeout(() => {
      pickerWatchdog.current = null;
      if (document.visibilityState !== "visible" || !document.hasFocus()) return;
      setPhotoNotice({
        slot,
        text: kind === "camera"
          ? "A câmera não abriu aqui. Se você abriu o MaiaFood dentro de outro aplicativo, abra maiafood.com.br no Chrome (Android/PC) ou no Safari (iPhone), entre na sua loja e tente de novo. Se já tiver foto salva, ela também está na Biblioteca de Fotos da Loja, logo acima."
          : "A galeria não abriu aqui. Toque em Foto da Galeria de novo: se aparecer Câmera / Meus Arquivos / Arquivos, toque em Meus Arquivos, depois em Imagens ou Galeria, e escolha a foto. Se você abriu o MaiaFood dentro de outro aplicativo, abra maiafood.com.br no Chrome (Android/PC) ou no Safari (iPhone) e entre na sua loja. Se já tiver foto salva, ela também está na Biblioteca de Fotos da Loja, logo acima.",
        isError: true,
      });
    }, 6000);
  };

  const cancelPhotoPicker = (slot: number) => {
    if (pickerWatchdog.current !== null) window.clearTimeout(pickerWatchdog.current);
    pickerWatchdog.current = null;
    setPhotoNotice({ slot, text: "Nenhuma foto foi escolhida. Para pegar da galeria: toque em Foto da Galeria; se aparecer Câmera / Meus Arquivos / Arquivos, toque em Meus Arquivos, depois em Imagens ou Galeria, e escolha a foto do lanche. Ou toque numa foto da Biblioteca de Fotos da Loja, logo acima.", isError: false });
  };

  const onFile = async (slot: number, file: File | undefined) => {
    if (pickerWatchdog.current !== null) window.clearTimeout(pickerWatchdog.current);
    pickerWatchdog.current = null;
    if (!file) return;
    setError("");
    setUploadingSlot(slot);
    // Mostra a foto escolhida na hora, enquanto envia — assim dá para ver que
    // a câmera/galeria pegou a foto, sem esperar o envio terminar.
    const previous = photos[slot] ?? { key: null, url: null };
    const previewUrl = URL.createObjectURL(file);
    setPhotos((prev) => prev.map((p, i) => (i === slot ? { key: p.key, url: previewUrl } : p)));
    setPhotoNotice({ slot, text: "Foto escolhida — enviando…", isError: false });
    try {
      // Converte/comprime no aparelho antes de enviar (foto de câmera em HEIC
      // ou gigante era recusada e a foto nunca aparecia no item).
      const { dataBase64, mimeType } = await preparePhotoUpload(file);
      const result = await api.uploadItemImage({ dataBase64, mimeType, storeId, label: name.trim() });
      setPhotos((prev) => prev.map((p, i) => (i === slot ? { key: result.imageKey, url: result.imageUrl } : p)));
      // A foto enviada já entrou na Biblioteca da Loja: atualiza a lista para
      // ela aparecer lá também, pronta para escolher de novo com um toque.
      void queryClient.invalidateQueries({ queryKey: ["store-photos", storeId] });
      setPhotoNotice({ slot, text: "Foto pronta no item e salva na Biblioteca de Fotos da Loja. É só terminar e tocar em Criar Item.", isError: false });
    } catch (e) {
      // Volta para a foto anterior e mostra o motivo de verdade bem embaixo
      // dos botões (antes o erro ia para o rodapé, fora da tela).
      setPhotos((prev) => prev.map((p, i) => (i === slot ? previous : p)));
      setPhotoNotice({ slot, text: e instanceof Error ? e.message : "Não foi possível enviar a foto. Tente de novo.", isError: true });
    } finally {
      URL.revokeObjectURL(previewUrl);
      setUploadingSlot(null);
    }
  };

  // Escolher várias fotos de uma vez na galeria: preenche este espaço e os
  // próximos espaços livres do item (até 5 fotos), enviando uma por uma.
  const onFiles = async (slot: number, files: File[]) => {
    const chosen = files.slice(0, 5);
    if (chosen.length === 0) return;
    if (chosen.length === 1) { await onFile(slot, chosen[0]); return; }
    const targets: number[] = [];
    for (let i = slot; i < 5 && targets.length < chosen.length; i++) targets.push(i);
    for (let i = 0; i < 5 && targets.length < chosen.length; i++) if (!targets.includes(i)) targets.push(i);
    let sent = 0;
    for (let i = 0; i < targets.length; i++) {
      await onFile(targets[i]!, chosen[i]);
      sent++;
    }
    setPhotoNotice({ slot, text: `${sent} fotos escolhidas da sua galeria e enviadas para este item. É só terminar e tocar em ${initial ? "Atualizar Item" : "Criar Item"}.`, isError: false });
  };

  const BANK: { key: string; label: string }[] = [
    { key: "demo:smash", label: "Hambúrguer smash" },
    { key: "demo:cheese", label: "Cheeseburger" },
    { key: "demo:bacon", label: "Burger com bacon" },
    { key: "demo:combo", label: "Combo burger + fritas" },
    { key: "demo:fritas", label: "Batata frita" },
    { key: "demo:onion", label: "Anéis de cebola" },
    { key: "demo:refri", label: "Refrigerante" },
    { key: "demo:shake", label: "Milkshake" },
  ];
  const WEEK = ["Domingo", "Segunda-Feira", "Terça-Feira", "Quarta-Feira", "Quinta-Feira", "Sexta-Feira", "Sábado"];
  const toggleRow = (label: string, checked: boolean, set: (v: boolean) => void, aria: string) => (
    <label key={aria} className="flex cursor-pointer items-center justify-between gap-3 border-b border-[var(--border)] py-2.5 last:border-0">
      <span className="text-sm font-medium">{label}</span>
      <input type="checkbox" aria-label={aria} checked={checked} onChange={(e) => set(e.target.checked)} className="h-6 w-6 shrink-0 accent-emerald-600" />
    </label>
  );

  type LibraryPhoto = ApiResponse<typeof api, "listStorePhotos">["photos"][number] & { displayUrl: string; displayLabel: string };
  const libraryPhotos: LibraryPhoto[] = (photoLibrary.data?.photos ?? [])
    .map((photo) => ({
      ...photo,
      displayUrl: photo.imageUrl ?? DEMO_IMAGES[photo.imageKey] ?? "",
      displayLabel: photo.usedIn[0] ? `Usada em ${photo.usedIn[0]}` : photo.label || "Foto da loja",
    }))
    .filter((photo) => photo.displayUrl && !brokenLibraryKeys.includes(photo.imageKey));

  const chooseLibraryPhoto = (slot: number, photo: LibraryPhoto) => {
    if (pickerWatchdog.current !== null) window.clearTimeout(pickerWatchdog.current);
    pickerWatchdog.current = null;
    setPhotos((prev) => prev.map((x, i) => (i === slot ? { key: photo.imageKey, url: photo.displayUrl } : x)));
    setPhotoNotice({
      slot,
      text: `Foto da biblioteca escolhida (${photo.displayLabel}). Ela já entrou neste item — é só terminar e tocar em ${initial ? "Atualizar Item" : "Criar Item"}.`,
      isError: false,
    });
  };

  const photoSlot = (slot: number, title: string) => {
    const p = photos[slot] ?? { key: null, url: null };
    return (
      <div className="rounded-2xl bg-[var(--surface-alt)] p-3">
        <p className="font-display font-black">{title}</p>
        {p.url ? (
          <div className="relative mt-2">
            <img src={p.url} alt={title} className="h-44 w-full rounded-xl object-cover" />
            <button type="button" aria-label={`Excluir ${title}`} onClick={() => setPhotos((prev) => prev.map((x, i) => (i === slot ? { key: null, url: null } : x)))} className="absolute right-2 top-2 flex h-9 w-9 items-center justify-center rounded-full bg-white/90 text-red-600 shadow"><Trash2 size={17} /></button>
          </div>
        ) : (
          <p className="mt-2 text-center text-sm text-[var(--dim)]">Atualmente sem foto</p>
        )}
        {/* Biblioteca de Fotos da Loja: caminho que NÃO depende da galeria do
            celular abrir dentro do aplicativo. As fotos já usadas nos itens
            e as enviadas para a loja ficam salvas aqui dentro do MaiaFood;
            tocar numa foto coloca ela neste item na hora. */}
        <section aria-label={`Biblioteca de Fotos da Loja — ${title}`} className="mt-3 rounded-2xl border-2 border-emerald-600 bg-white p-3">
          <h4 className="font-display text-base font-black text-emerald-800">Biblioteca de Fotos da Loja</h4>
          <p className="mt-1 text-sm font-semibold leading-snug text-emerald-900">
            Se a galeria não abrir aqui dentro do aplicativo, escolha por aqui: toque numa foto da sua loja e ela entra neste item na hora, sem abrir a galeria do celular.
          </p>
          {photoLibrary.isPending ? (
            <p role="status" className="mt-3 rounded-xl bg-emerald-50 px-3 py-2.5 text-sm font-semibold text-emerald-800">Carregando as fotos da sua loja…</p>
          ) : photoLibrary.isError ? (
            <div className="mt-3 rounded-xl bg-red-50 px-3 py-2.5">
              <p role="alert" className="text-sm font-semibold text-red-700">Não foi possível carregar a Biblioteca de Fotos da Loja agora.</p>
              <button type="button" aria-label={`Tentar de novo carregar a biblioteca — ${title}`} onClick={() => void photoLibrary.refetch()} className="mt-2 w-full rounded-xl bg-emerald-700 px-4 py-2.5 font-display font-bold text-white">Tentar de novo</button>
            </div>
          ) : libraryPhotos.length === 0 ? (
            <p className="mt-3 rounded-xl bg-emerald-50 px-3 py-2.5 text-sm font-semibold leading-snug text-emerald-800">
              Sua biblioteca ainda está vazia. Toque em Foto da Galeria aqui embaixo: se aparecer Câmera / Meus Arquivos / Arquivos, toque em Meus Arquivos, depois em Imagens ou Galeria, e escolha a foto do seu lanche — depois de enviar, ela fica salva aqui para usar de novo com um toque.
            </p>
          ) : (
            <>
              <p className="mt-2 text-xs font-bold text-emerald-700">{libraryPhotos.length} {libraryPhotos.length === 1 ? "foto da sua loja" : "fotos da sua loja"} — toque numa para usar neste item:</p>
              <div className="mt-2 grid max-h-80 grid-cols-3 gap-2 overflow-y-auto pr-1">
                {libraryPhotos.map((photo) => {
                  const selected = p.key === photo.imageKey;
                  return (
                    <button
                      key={photo.id}
                      type="button"
                      aria-label={`Usar foto da biblioteca: ${photo.displayLabel} — ${title}`}
                      aria-pressed={selected}
                      onClick={() => chooseLibraryPhoto(slot, photo)}
                      className={`relative overflow-hidden rounded-xl border-2 bg-white text-left ${selected ? "border-emerald-600 ring-2 ring-emerald-600" : "border-[var(--border)]"}`}
                    >
                      <img
                        src={photo.displayUrl}
                        alt={photo.displayLabel}
                        className="h-24 w-full object-cover"
                        onError={() => setBrokenLibraryKeys((prev) => (prev.includes(photo.imageKey) ? prev : [...prev, photo.imageKey]))}
                      />
                      {selected && (
                        <span className="absolute right-1 top-1 flex items-center gap-0.5 rounded-full bg-emerald-700 px-1.5 py-0.5 text-[10px] font-black text-white"><Check size={11} /> Escolhida</span>
                      )}
                      <span className="block px-1.5 py-1 text-[11px] font-semibold leading-tight text-[var(--text)]">{photo.displayLabel}</span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </section>
        {photoNotice?.slot === slot && (
          <p role={photoNotice.isError ? "alert" : "status"} className={`mt-2 rounded-xl px-3 py-2.5 text-sm font-semibold ${photoNotice.isError ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-800"}`}>{photoNotice.text}</p>
        )}
        {/* Passo a passo ANTES do toque: em alguns celulares (ex.: Samsung)
            o botão não abre o Google Fotos direto — aparece "Escolha uma
            ação" com Câmera / Meus Arquivos / Arquivos, e o lojista trava
            achando que não é a galeria. A orientação fica visível aqui para
            ele saber o caminho: Meus Arquivos → Imagens/Galeria → foto. */}
        <div className="mt-2 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2.5 text-sm font-semibold leading-snug text-blue-950">
          <p className="font-display font-black">Como pegar a foto da galeria:</p>
          <ol className="mt-1 list-decimal space-y-0.5 pl-5">
            <li>Toque em <strong>Foto da Galeria</strong> aqui embaixo.</li>
            <li>Se abrir direto nas suas fotos (Google Fotos/Fotos), é só escolher a foto do lanche.</li>
            <li>Se aparecer <strong>Câmera / Meus Arquivos / Arquivos</strong>, toque em <strong>Meus Arquivos</strong> (não é a Câmera).</li>
            <li>Depois toque em <strong>Imagens</strong> ou <strong>Galeria</strong> e escolha a foto do lanche.</li>
          </ol>
        </div>
        <div className="mt-2 grid gap-2">
          {/* O campo de foto do aparelho cobre o botão inteiro e fica POR
              CIMA do texto (z-10): o toque cai direto nele, sem camada no
              meio — era a camada de texto sobre o campo que fazia alguns
              celulares/PCs não abrirem a galeria. O label em volta também
              ativa o campo, como segundo caminho do mesmo toque. */}
          <label className="relative block overflow-hidden rounded-xl bg-blue-500">
            <span className="block px-4 py-4 text-center">
              <span className="block font-display text-lg font-bold text-white">{uploadingSlot === slot ? "Enviando a foto…" : "Foto da Galeria"}</span>
              <span className="mt-0.5 block text-xs font-semibold text-blue-100">Toque aqui e escolha a foto do seu lanche — pode escolher várias de uma vez. Se aparecer Câmera / Meus Arquivos / Arquivos, toque em Meus Arquivos → Imagens ou Galeria</span>
            </span>
            {/* accept só "image/*" (sem extensões .heic/.heif soltas): é o
                pedido mais limpo de "só fotos" para o celular, que assim
                tende a abrir o seletor de fotos/galeria em vez do seletor
                genérico de arquivos. Foto HEIC continua entrando, porque
                ela também é image/*. Quem decide o aplicativo que abre é o
                celular — por isso o passo a passo acima fica visível. */}
            <input type="file" accept="image/*" multiple className="photo-file-input absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0" aria-label={`Foto da galeria — ${title}`} onClick={() => startPhotoPicker(slot, "galeria")} ref={(el) => { if (el && !el.dataset.cancelWired) { el.dataset.cancelWired = "1"; el.addEventListener("cancel", () => cancelPhotoPicker(slot)); } }} onChange={(e) => { const files = e.target.files ? Array.from(e.target.files) : []; e.target.value = ""; void onFiles(slot, files); }} />
          </label>
          <label className="relative block overflow-hidden rounded-xl bg-blue-500">
            <span className="block px-4 py-4 text-center">
              <span className="block font-display text-lg font-bold text-white">{uploadingSlot === slot ? "Enviando a foto…" : "Tirar Foto"}</span>
              <span className="mt-0.5 block text-xs font-semibold text-blue-100">Toque aqui para abrir a câmera do celular</span>
            </span>
            <input type="file" accept="image/*" capture="environment" className="photo-file-input absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0" aria-label={`Tirar foto — ${title}`} onClick={() => startPhotoPicker(slot, "camera")} ref={(el) => { if (el && !el.dataset.cancelWired) { el.dataset.cancelWired = "1"; el.addEventListener("cancel", () => cancelPhotoPicker(slot)); } }} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void onFile(slot, f); }} />
          </label>
          <label className="block">
            <span className="sr-only">Foto do Banco de Imagens — {title}</span>
            <select aria-label={`Foto do Banco de Imagens — ${title}`} className="w-full rounded-xl bg-blue-500 px-4 py-2.5 text-center font-display font-bold text-white" value="" onChange={(e) => { const k = e.target.value; if (k) setPhotos((prev) => prev.map((x, i) => (i === slot ? { key: k, url: DEMO_IMAGES[k] ?? null } : x))); }}>
              <option value="">Foto do Banco de Imagens</option>
              {BANK.map((b) => (<option key={b.key} value={b.key} className="bg-white text-black">{b.label}</option>))}
            </select>
          </label>
        </div>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center" role="dialog" aria-label={initial ? "Editar item" : "Novo item"}>
      <form
        className="flex max-h-[94vh] w-full max-w-lg flex-col rounded-t-3xl bg-[var(--surface)] sm:rounded-3xl"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) { setError("Digite o nome do item."); return; }
          if (!catId) { setError("Escolha o grupo do item."); return; }
          setError("");
          save.mutate();
        }}
      >
        <div className="flex items-center justify-between p-5 pb-2">
          <h3 className="font-display text-xl font-black">{initial ? "Editar item" : "Criar item"}</h3>
          <button type="button" aria-label="Fechar editor de item" onClick={onClose} className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border)]">
            <X size={18} />
          </button>
        </div>
        <div className="flex-1 space-y-3 overflow-y-auto px-5 pb-4">
          <div className="rounded-2xl bg-[var(--surface-alt)] p-3">
            <label htmlFor="item-name" className={labelCls}>Nome *</label>
            <input id="item-name" {...FIELDS.saveItem.name} className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Smash Duplo" />
          </div>
          <div className="rounded-2xl bg-[var(--surface-alt)] p-3">
            <div className="mb-1 flex items-center justify-between gap-2">
              <label htmlFor="item-desc" className="text-sm font-semibold">Descrição (Opcional)</label>
              <button type="button" disabled={genDesc.isPending || !name.trim()} onClick={() => { if (!name.trim()) { setError("Digite o nome do item para gerar a descrição."); return; } genDesc.mutate(); }} className="text-sm font-bold text-blue-600 disabled:opacity-40">{genDesc.isPending ? "Gerando…" : "Gerar com IA"}</button>
            </div>
            <textarea id="item-desc" {...FIELDS.saveItem.description} className={inputCls} rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Ingredientes e detalhes do item" />
          </div>
          <div className="rounded-2xl bg-[var(--surface-alt)] p-3">
            <p className="font-display font-black">Controle de Estoque</p>
            {toggleRow("Item disponível de acordo com o estoque", stockControlled, setStockControlled, "Controlar estoque do item")}
            <label htmlFor="item-stock" className={labelCls}>Quantidade em estoque</label>
            <input id="item-stock" {...FIELDS.saveItem.stock} type="number" className={inputCls} value={stock} onChange={(e) => setStock(e.target.value)} placeholder="Vazio = sem controle" />
          </div>
          <div className="rounded-2xl bg-[var(--surface-alt)] p-3">
            <label htmlFor="item-cat" className={labelCls}>Grupo *</label>
            <p className="mb-2 rounded-xl bg-emerald-700 px-3 py-2.5 font-display font-bold text-white">{categories.find((c) => c.id === catId)?.name ?? "Selecione"}</p>
            <select id="item-cat" aria-label="Alterar grupo do item" className={inputCls} value={catId} onChange={(e) => setCatId(Number(e.target.value))}>
              {categories.map((c) => (<option key={c.id} value={c.id}>{c.name}</option>))}
            </select>
            <p className="mt-1 text-center text-sm font-semibold text-[var(--dim)]">Alterar</p>
          </div>
          {photoSlot(0, "Foto")}
          <div className="rounded-2xl bg-[var(--surface-alt)] p-3">
            <label htmlFor="item-price" className={labelCls}>Preço *</label>
            <input id="item-price" aria-label="Preço em reais" className={inputCls} value={price} onChange={(e) => setPrice(e.target.value)} placeholder="R$ 27,90" inputMode="decimal" />
          </div>
          <button type="button" aria-expanded={showAdvanced} onClick={() => setShowAdvanced(!showAdvanced)} className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 font-display font-bold">
            {showAdvanced ? "Esconder opções avançadas" : "Mais opções (estoque, promoção, dias, complementos…)"}
          </button>
          {showAdvanced && (<>
          <div className="rounded-2xl bg-[var(--surface-alt)] p-3">
            <label htmlFor="item-price-from" className={labelCls}>Preço “A partir de”</label>
            <p className="mb-1 text-sm text-[var(--dim)]">Use para itens com preço variável</p>
            <input id="item-price-from" aria-label="Preço a partir de em reais" className={inputCls} value={priceFrom} onChange={(e) => setPriceFrom(e.target.value)} placeholder="Valor em R$" inputMode="decimal" />
          </div>
          <div className="rounded-2xl bg-[var(--surface-alt)] p-3">
            <label htmlFor="item-position" className={labelCls}>Posição do item no grupo *</label>
            <input id="item-position" {...FIELDS.saveItem.sortOrder} type="number" className={inputCls} value={position} onChange={(e) => setPosition(e.target.value)} placeholder="1" />
          </div>
          <div className="rounded-2xl bg-[var(--surface-alt)] p-3">
            <label htmlFor="item-pdv" className={labelCls}>ID do Item no PDV (Opcional)</label>
            <p className="mb-1 text-sm text-[var(--dim)]">Use para facilitar a busca</p>
            <input id="item-pdv" {...FIELDS.saveItem.pdvId} className={inputCls} value={pdvId} onChange={(e) => setPdvId(e.target.value)} placeholder="ID do Item no PDV" />
          </div>
          <div className="rounded-2xl bg-[var(--surface-alt)] p-3">
            <label htmlFor="item-strike" className={labelCls}>Preço Riscado (Opcional)</label>
            <p className="mb-1 text-sm text-[var(--dim)]">Este preço aparece riscado ao lado do preço real do item. Pode ser usado para sinalizar uma promoção</p>
            <input id="item-strike" aria-label="Preço riscado em reais" className={inputCls} value={strikePrice} onChange={(e) => setStrikePrice(e.target.value)} placeholder="R$ 34,90" inputMode="decimal" />
          </div>
          <div className="rounded-2xl bg-[var(--surface-alt)] p-3">
            <label htmlFor="item-cost" className={labelCls}>Custo do item (Opcional)</label>
            <p className="mb-1 text-sm text-[var(--dim)]">Usado apenas no Relatório de Lucratividade</p>
            <input id="item-cost" aria-label="Custo do item em reais" className={inputCls} value={cost} onChange={(e) => setCost(e.target.value)} placeholder="Valor em R$" inputMode="decimal" />
          </div>
          <div className="rounded-2xl bg-[var(--surface-alt)] p-3">
            <p className="font-display font-black">Dias Ativos</p>
            <p className="text-sm text-[var(--dim)]">Selecione os dias da semana nos quais este item estará ativo no cardápio</p>
            {WEEK.map((label, idx) => toggleRow(label, activeDays.includes(idx), (v) => setActiveDays((prev) => (v ? [...new Set([...prev, idx])] : prev.filter((d) => d !== idx))), `Item ativo em ${label}`))}
          </div>
          <div className="rounded-2xl bg-[var(--surface-alt)] p-3">
            <p className="font-display font-black">Complementos</p>
            <div className="mt-2 space-y-2">
              {compLists.map((l, idx) => (
                <div key={`${l}-${idx}`} className="flex items-center gap-2 rounded-xl bg-emerald-700 px-3 py-2.5 font-display font-bold text-white">
                  {editListIdx === idx ? (
                    <input aria-label={`Editar lista ${l}`} className="min-w-0 flex-1 rounded-lg px-2 py-1 text-black" value={editListVal} onChange={(e) => setEditListVal(e.target.value)} onBlur={() => { if (editListVal.trim()) setCompLists((prev) => prev.map((x, i) => (i === idx ? editListVal.trim() : x))); setEditListIdx(null); }} autoFocus />
                  ) : (
                    <span className="min-w-0 flex-1 truncate">{l}</span>
                  )}
                  <button type="button" aria-label={`Editar lista ${l}`} onClick={() => { setEditListIdx(idx); setEditListVal(l); }} className="shrink-0"><Pencil size={16} /></button>
                  <button type="button" aria-label={`Excluir lista ${l}`} onClick={() => setCompLists((prev) => prev.filter((_, i) => i !== idx))} className="shrink-0"><Trash2 size={16} /></button>
                </div>
              ))}
              {compLists.length === 0 && <p className="text-sm text-[var(--dim)]">Nenhuma lista de complementos vinculada.</p>}
            </div>
            <div className="mt-2 flex gap-2">
              <input aria-label="Nome da nova lista de complementos" {...FIELDS.saveItem.complements} className={inputCls} value={newList} onChange={(e) => setNewList(e.target.value)} placeholder="Ex.: Adicionais, Molhos…" />
            </div>
            <button type="button" disabled={!newList.trim()} onClick={() => { setCompLists((prev) => [...prev, newList.trim()]); setNewList(""); }} className="mt-2 w-full rounded-xl bg-blue-500 px-4 py-2.5 font-display font-bold text-white disabled:opacity-40">Vincular / criar nova lista</button>
          </div>
          <div className="rounded-2xl bg-[var(--surface-alt)] p-3">
            <p className="font-display font-black">Tamanhos</p>
            <p className="text-sm text-[var(--dim)]">Ex.: P, M e G — o preço do tamanho escolhido substitui o preço base no pedido do cliente.</p>
            <div className="mt-2 space-y-2">
              {sizes.map((r, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <input aria-label={`Nome do tamanho ${idx + 1}`} className={inputCls} value={r.name} onChange={(e) => setSizes((prev) => prev.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))} placeholder="Ex.: G" />
                  <input aria-label={`Preço do tamanho ${idx + 1}`} className={inputCls + " max-w-32"} value={r.price} onChange={(e) => setSizes((prev) => prev.map((x, i) => (i === idx ? { ...x, price: e.target.value } : x)))} placeholder="R$ 39,90" inputMode="decimal" />
                  <button type="button" aria-label={`Excluir tamanho ${r.name || idx + 1}`} onClick={() => setSizes((prev) => prev.filter((_, i) => i !== idx))} className="shrink-0 text-red-600"><Trash2 size={17} /></button>
                </div>
              ))}
            </div>
            <button type="button" onClick={() => setSizes((prev) => [...prev, { name: "", price: "" }])} className="mt-2 w-full rounded-xl bg-blue-500 px-4 py-2.5 font-display font-bold text-white">Adicionar tamanho</button>
          </div>
          <div className="rounded-2xl bg-[var(--surface-alt)] p-3">
            <p className="font-display font-black">Sabores</p>
            <p className="text-sm text-[var(--dim)]">O cliente escolhe o sabor; preço extra entra no total quando houver.</p>
            <label className="mt-2 flex items-center gap-2 text-sm font-semibold">
              Escolha do cliente:
              <select aria-label="Tipo de escolha de sabores" className="rounded-lg border border-[var(--border)] bg-white px-2 py-1.5" value={flavorMode} onChange={(e) => setFlavorMode(e.target.value === "multi" ? "multi" : "single")}>
                <option value="single">Um sabor só</option>
                <option value="multi">Vários sabores</option>
              </select>
            </label>
            <div className="mt-2 space-y-2">
              {flavors.map((r, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <input aria-label={`Nome do sabor ${idx + 1}`} className={inputCls} value={r.name} onChange={(e) => setFlavors((prev) => prev.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))} placeholder="Ex.: Calabresa" />
                  <input aria-label={`Preço extra do sabor ${idx + 1}`} className={inputCls + " max-w-32"} value={r.price} onChange={(e) => setFlavors((prev) => prev.map((x, i) => (i === idx ? { ...x, price: e.target.value } : x)))} placeholder="Extra R$ 0,00" inputMode="decimal" />
                  <button type="button" aria-label={`Excluir sabor ${r.name || idx + 1}`} onClick={() => setFlavors((prev) => prev.filter((_, i) => i !== idx))} className="shrink-0 text-red-600"><Trash2 size={17} /></button>
                </div>
              ))}
            </div>
            <button type="button" onClick={() => setFlavors((prev) => [...prev, { name: "", price: "" }])} className="mt-2 w-full rounded-xl bg-blue-500 px-4 py-2.5 font-display font-bold text-white">Adicionar sabor</button>
          </div>
          <div className="rounded-2xl bg-[var(--surface-alt)] p-3">
            <p className="font-display font-black">Adicionais</p>
            <p className="text-sm text-[var(--dim)]">Extras que o cliente pode somar ao item, cada um com seu preço.</p>
            <div className="mt-2 space-y-2">
              {extras.map((r, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <input aria-label={`Nome do adicional ${idx + 1}`} className={inputCls} value={r.name} onChange={(e) => setExtras((prev) => prev.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))} placeholder="Ex.: Bacon extra" />
                  <input aria-label={`Preço do adicional ${idx + 1}`} className={inputCls + " max-w-32"} value={r.price} onChange={(e) => setExtras((prev) => prev.map((x, i) => (i === idx ? { ...x, price: e.target.value } : x)))} placeholder="R$ 6,00" inputMode="decimal" />
                  <button type="button" aria-label={`Excluir adicional ${r.name || idx + 1}`} onClick={() => setExtras((prev) => prev.filter((_, i) => i !== idx))} className="shrink-0 text-red-600"><Trash2 size={17} /></button>
                </div>
              ))}
            </div>
            <button type="button" onClick={() => setExtras((prev) => [...prev, { name: "", price: "" }])} className="mt-2 w-full rounded-xl bg-blue-500 px-4 py-2.5 font-display font-bold text-white">Adicionar adicional</button>
          </div>
          <div className="rounded-2xl bg-[var(--surface-alt)] p-3">
            <p className="font-display font-black">Grupos de complementos</p>
            <p className="text-sm text-[var(--dim)]">Grupos com mínimo, máximo e obrigatoriedade. Opções: uma por linha, no formato <strong>Nome; preço</strong> (ex.: Cheddar; 4,00).</p>
            <div className="mt-2 space-y-3">
              {compGroups.map((g, gi) => (
                <div key={gi} className="rounded-xl border border-[var(--border)] bg-white p-3">
                  <div className="flex items-center gap-2">
                    <input aria-label={`Nome do grupo de complementos ${gi + 1}`} className={inputCls} value={g.name} onChange={(e) => setCompGroups((prev) => prev.map((x, i) => (i === gi ? { ...x, name: e.target.value } : x)))} placeholder="Ex.: Molhos" />
                    <button type="button" aria-label={`Excluir grupo ${g.name || gi + 1}`} onClick={() => setCompGroups((prev) => prev.filter((_, i) => i !== gi))} className="shrink-0 text-red-600"><Trash2 size={17} /></button>
                  </div>
                  <div className="mt-2 grid grid-cols-3 items-end gap-2">
                    <div><label htmlFor={`cg-min-${gi}`} className={labelCls}>Mínimo</label><input id={`cg-min-${gi}`} type="number" min={0} className={inputCls} value={g.min} onChange={(e) => setCompGroups((prev) => prev.map((x, i) => (i === gi ? { ...x, min: e.target.value } : x)))} /></div>
                    <div><label htmlFor={`cg-max-${gi}`} className={labelCls}>Máximo</label><input id={`cg-max-${gi}`} type="number" min={0} className={inputCls} value={g.max} onChange={(e) => setCompGroups((prev) => prev.map((x, i) => (i === gi ? { ...x, max: e.target.value } : x)))} /></div>
                    <label className="flex items-center gap-2 pb-2 text-sm font-semibold"><input type="checkbox" checked={g.required} onChange={(e) => setCompGroups((prev) => prev.map((x, i) => (i === gi ? { ...x, required: e.target.checked } : x)))} className="h-5 w-5 accent-[var(--accent)]" /> Obrigatório</label>
                  </div>
                  <div className="mt-2"><label htmlFor={`cg-opts-${gi}`} className={labelCls}>Opções do grupo (uma por linha: Nome; preço)</label><textarea id={`cg-opts-${gi}`} className={inputCls} rows={3} value={g.optionsText} onChange={(e) => setCompGroups((prev) => prev.map((x, i) => (i === gi ? { ...x, optionsText: e.target.value } : x)))} placeholder={"Cheddar; 4,00\nBarbecue; 0,00"} /></div>
                </div>
              ))}
            </div>
            <button type="button" onClick={() => setCompGroups((prev) => [...prev, { name: "", min: "0", max: "1", required: false, optionsText: "" }])} className="mt-2 w-full rounded-xl bg-blue-500 px-4 py-2.5 font-display font-bold text-white">Adicionar grupo de complementos</button>
          </div>
          <div className="rounded-2xl bg-[var(--surface-alt)] p-3">
            <p className="font-display font-black">Opções</p>
            {toggleRow("Mostrar etiqueta \"Promoção\" em frente ao nome deste item", tagPromo, setTagPromo, "Etiqueta Promoção")}
            {toggleRow("Mostrar etiqueta \"Mais vendido\" em frente ao nome deste item", tagBestSeller, setTagBestSeller, "Etiqueta Mais vendido")}
            {toggleRow("Mostrar etiqueta \"Novidade!\" em frente ao nome deste item", tagNew, setTagNew, "Etiqueta Novidade")}
            {toggleRow("Este item deve aparecer no cardápio de Delivery/Retirada balcão", showDelivery, setShowDelivery, "Aparecer no cardápio Delivery")}
            {toggleRow("Este item deve aparecer no cardápio Mesa", showTable, setShowTable, "Aparecer no cardápio Mesa")}
            {toggleRow("Este item não dá pontos fidelidade/cashback", noLoyalty, setNoLoyalty, "Não dá pontos de fidelidade")}
            {toggleRow("Este item deve ser destaque no cardápio", highlight, setHighlight, "Destaque no cardápio")}
            {toggleRow("Este item é bebida alcoólica (será exibida a etiqueta +18)", alcoholic, setAlcoholic, "Bebida alcoólica +18")}
            {toggleRow("Este item deve ser precificado por quilo", priceByKg, setPriceByKg, "Precificado por quilo")}
            {toggleRow("Frete Grátis", freeShipping, setFreeShipping, "Frete grátis")}
            {toggleRow("Se este item for adicionado ao carrinho, será obrigatório agendar o pedido", requiresSchedule, setRequiresSchedule, "Obrigatório agendar pedido")}
          </div>
          {[1, 2, 3].map((n) => {
            const val = n === 1 ? customTag1 : n === 2 ? customTag2 : customTag3;
            const set = n === 1 ? setCustomTag1 : n === 2 ? setCustomTag2 : setCustomTag3;
            const field = n === 1 ? FIELDS.saveItem.customTag1 : n === 2 ? FIELDS.saveItem.customTag2 : FIELDS.saveItem.customTag3;
            return (
              <div key={n} className="rounded-2xl bg-[var(--surface-alt)] p-3">
                <label htmlFor={`item-ctag${n}`} className={labelCls}>Etiqueta Personalizada #{n}</label>
                <input id={`item-ctag${n}`} {...field} className={inputCls} value={val} onChange={(e) => set(e.target.value)} placeholder="Nome da Etiqueta Personalizada" />
              </div>
            );
          })}
          <div className="rounded-2xl bg-[var(--surface-alt)] p-3">
            <label htmlFor="item-note-label" className={labelCls}>Texto do campo de observações:</label>
            <input id="item-note-label" {...FIELDS.saveItem.noteLabel} className={inputCls} value={noteLabel} onChange={(e) => setNoteLabel(e.target.value)} placeholder="Ex.: Ponto da carne, observações…" />
          </div>
          <div className="rounded-2xl bg-[var(--surface-alt)] p-3">
            {toggleRow("Este item deve ser exibido apenas em um horário específico", specificHours, setSpecificHours, "Exibir apenas em horário específico")}
            {specificHours && (
              <div className="mt-2 grid grid-cols-2 gap-3">
                <div><label htmlFor="item-h-start" className={labelCls}>Início</label><input id="item-h-start" {...FIELDS.saveItem.specificStart} type="time" className={inputCls} value={specificStart} onChange={(e) => setSpecificStart(e.target.value)} /></div>
                <div><label htmlFor="item-h-end" className={labelCls}>Fim</label><input id="item-h-end" {...FIELDS.saveItem.specificEnd} type="time" className={inputCls} value={specificEnd} onChange={(e) => setSpecificEnd(e.target.value)} /></div>
              </div>
            )}
          </div>
          {photoSlot(1, "Foto 2")}
          {photoSlot(2, "Foto 3")}
          {photoSlot(3, "Foto 4")}
          {photoSlot(4, "Foto 5")}
          </>)}
          {error && <p role="alert" className="text-sm font-semibold text-red-600 dark:text-red-400">{error}</p>}
        </div>
        <div className="border-t border-[var(--border)] bg-[var(--surface)] p-4 pb-safe">
          <button type="submit" disabled={save.isPending || uploadingSlot !== null} className="w-full rounded-xl bg-blue-500 px-4 py-3.5 font-display text-lg font-black text-white disabled:opacity-50">
            {save.isPending ? "Salvando…" : initial ? "Atualizar Item" : "Criar Item"}
          </button>
        </div>
      </form>
    </div>
  );
}
function PauseTab({ storeId, menu, loading, onNavigate }: { storeId: number; menu: Menu | undefined; loading: boolean; onNavigate: (t: PanelScreen) => void }) {
  const [pauseFilter, setPauseFilter] = useState("");
  const [infoId, setInfoId] = useState<number | null>(null);
  const [compItemId, setCompItemId] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const platform = useQuery({ queryKey: ["platform"], queryFn: () => api.getPlatformSettings({}) });
  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ["menu", storeId] });
    queryClient.invalidateQueries({ queryKey: ["stores"] });
  };
  const toggleItem = useMutation({
    mutationFn: async (args: { id: number; available: boolean }) => api.setItemAvailable({ ...args, storeId }),
    onSuccess: invalidate,
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível atualizar o item."),
  });
  const toggleComp = useMutation({
    mutationFn: async (args: { id: number; kind: "complemento" | "adicional"; group: string; name: string; paused: boolean }) => api.setComplementPaused({ ...args, storeId }),
    onSuccess: invalidate,
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível atualizar o complemento."),
  });
  const toggleStore = useMutation({
    mutationFn: async (store: Store) =>
      api.updateStoreSettings({
        storeId: store.id,
        name: store.name,
        description: store.description,
        whatsapp: store.whatsapp,
        address: store.address,
        hours: store.hours,
        deliveryFeeCents: store.deliveryFeeCents,
        minOrderCents: store.minOrderCents,
        isOpen: !store.isOpen,
      }),
    onSuccess: invalidate,
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível atualizar a loja."),
  });

  if (loading) return <p className="mt-5 text-[var(--dim)]">Carregando itens…</p>;
  if (!menu) return <p className="mt-5 text-[var(--dim)]">Não foi possível carregar os itens.</p>;
  const store = menu.store;
  const settings = platform.data?.settings ?? {};
  const videosUrl = (settings.videos_montar_url ?? "").trim();
  const montamosUrl = (settings.montamos_url ?? "").trim();
  const q = pauseFilter.trim().toLowerCase();
  const matches = (item: MenuItem) => !item.deleted && (!q ||
    item.name.toLowerCase().includes(q) || item.code.toLowerCase().includes(q) || item.pdvId.toLowerCase().includes(q) ||
    item.tag.toLowerCase().includes(q) || item.customTag1.toLowerCase().includes(q) || item.customTag2.toLowerCase().includes(q) || item.customTag3.toLowerCase().includes(q) ||
    (item.tagPromo && "promoção promocao".includes(q)) || (item.tagBestSeller && "mais vendido".includes(q)) || (item.tagNew && "novidade".includes(q)));
  const totalItems = menu.categories.reduce((sum, c) => sum + c.items.filter((i) => !i.deleted).length, 0);
  const visibleCats = menu.categories
    .map((cat) => ({ cat, items: cat.items.filter(matches) }))
    .filter(({ items }) => items.length > 0 || !q);
  const compItem = compItemId !== null ? menu.categories.flatMap((c) => c.items).find((i) => i.id === compItemId) ?? null : null;
  const compOpts = compItem ? parseItemOptionsClient(compItem.optionsJson) : null;
  const refresh = async () => {
    setRefreshing(true);
    try { await queryClient.invalidateQueries({ queryKey: ["menu", storeId] }); await queryClient.invalidateQueries({ queryKey: ["stores"] }); }
    finally { setRefreshing(false); }
  };
  const switchBtn = (on: boolean, label: string, disabled: boolean, onClick: () => void) => (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={`relative h-8 w-14 shrink-0 rounded-full transition-colors disabled:opacity-50 ${on ? "bg-[#0d9488]" : "bg-[#cbd5e1]"}`}
    >
      <span className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all ${on ? "left-7" : "left-1"}`} />
    </button>
  );

  return (
    <section className="mt-5">
      {error && <p role="alert" className="mb-3 text-sm font-semibold text-red-600 dark:text-red-400">{error}</p>}
      <div className="rounded-3xl border border-[var(--border)] bg-white p-4 shadow-sm">
        <h2 className="flex items-center justify-center gap-2 text-center font-display text-2xl font-black">
          <button type="button" onClick={() => void refresh()} aria-label="Atualizar lista de itens" className="text-sky-600">
            <RefreshCw size={24} className={refreshing ? "animate-spin" : ""} />
          </button>
          Pausar Itens
        </h2>
        <div className="mt-3 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-[15px] font-semibold">
          {videosUrl ? (
            <a href={videosUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-sky-600 underline underline-offset-2"><Clapperboard size={18} /> Vídeos como montar</a>
          ) : (
            <button type="button" onClick={() => setNotice("Os vídeos de como montar ainda não foram publicados pelo dono do Maia Food — o link aparece aqui assim que ele configurar no Painel do Dono.")} className="inline-flex items-center gap-1.5 text-sky-600 underline underline-offset-2"><Clapperboard size={18} /> Vídeos como montar</button>
          )}
          {montamosUrl ? (
            <a href={montamosUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-sky-600 underline underline-offset-2"><Wrench size={18} /> Montamos p/ você</a>
          ) : (
            <button type="button" onClick={() => onNavigate("treinamento")} className="inline-flex items-center gap-1.5 text-sky-600 underline underline-offset-2"><Wrench size={18} /> Montamos p/ você</button>
          )}
        </div>
        {notice && <p role="status" className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-center text-sm font-semibold text-amber-800">{notice}</p>}
        <p className="mt-3 text-center italic text-[var(--dim)]">Total de {menu.categories.length} grupos, {totalItems} itens cadastrados</p>
        <div className="mt-3 rounded-2xl bg-[var(--surface-alt)] p-3">
          <label htmlFor="pause-filter" className="font-display text-base font-black">Filtrar</label>
          <input id="pause-filter" className={`${inputCls} mt-1.5 bg-white`} value={pauseFilter} onChange={(e) => setPauseFilter(e.target.value)} placeholder="Busca item por nome/código/etiqueta" />
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[var(--ink)] p-4 text-[var(--on-ink)]">
        <div>
          <h3 className="font-display text-base font-black">{store.isOpen ? "Loja recebendo pedidos" : "Loja pausada"}</h3>
          <p className="text-sm opacity-80">{store.isOpen ? "Clientes conseguem pedir pelo cardápio." : "O cardápio aparece como fechado para os clientes."}</p>
        </div>
        <button type="button" disabled={toggleStore.isPending} onClick={() => toggleStore.mutate(store)} className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 font-display font-bold ${store.isOpen ? "bg-red-500 text-white" : "bg-emerald-500 text-white"}`}>
          {store.isOpen ? <><PauseCircle size={18} /> Pausar loja</> : <><PlayCircle size={18} /> Reabrir loja</>}
        </button>
      </div>

      {visibleCats.map(({ cat, items }) => (
        <div key={cat.id} className="mt-4 rounded-3xl border border-[var(--border)] bg-white p-4 shadow-sm">
          <h3 className="border-b border-[var(--border)] pb-2 font-display text-lg font-black">{cat.name}{!cat.available && <span className="ml-2 rounded-full bg-red-100 px-2 py-0.5 align-middle text-xs font-black text-red-700">grupo desativado</span>}</h3>
          <ul className="mt-3 space-y-2.5">
            {items.map((item) => {
              const opts = parseItemOptionsClient(item.optionsJson);
              const pausedComps = opts.extras.filter((o) => o.paused).length + opts.compGroups.reduce((sum, g) => sum + g.options.filter((o) => o.paused).length, 0);
              return (
                <li key={item.id} className="rounded-2xl bg-[var(--surface-alt)] p-3">
                  <div className="flex items-start justify-between gap-3">
                    <p className={`min-w-0 font-display text-[17px] font-black leading-snug ${item.available ? "" : "text-[var(--dim)]"}`}>
                      {item.name}
                      <button type="button" aria-label={`Informações de ${item.name}`} aria-expanded={infoId === item.id} onClick={() => setInfoId(infoId === item.id ? null : item.id)} className="ml-1.5 inline-flex align-middle text-sky-600"><Info size={20} /></button>
                      {!item.available && <span className="ml-2 rounded-full bg-red-100 px-2 py-0.5 align-middle text-xs font-black text-red-700">pausado</span>}
                    </p>
                    {switchBtn(item.available, `${item.available ? "Pausar" : "Reativar"} ${item.name}`, toggleItem.isPending, () => toggleItem.mutate({ id: item.id, available: !item.available }))}
                  </div>
                  {infoId === item.id && (
                    <div className="mt-2 rounded-xl bg-white px-3 py-2 text-sm text-[var(--dim)]">
                      {item.description && <p>{item.description}</p>}
                      <p>{item.available ? "Vendendo no cardápio do cliente." : "Pausado: não vende até reativar no interruptor."}{item.code && ` Código: ${item.code}.`}{item.pdvId && ` ID no PDV: ${item.pdvId}.`}{(item.tag || item.customTag1) && ` Etiqueta: ${[item.tag, item.customTag1, item.customTag2, item.customTag3].filter(Boolean).join(", ")}.`}</p>
                      {item.complements && <p>Listas de complementos: {item.complements}</p>}
                      {pausedComps > 0 && <p>{pausedComps} complemento(s)/adicional(is) pausado(s) neste item — toque em Complementos para reativar.</p>}
                    </div>
                  )}
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[15px]"><strong>{fmt(item.priceCents)}</strong> <em className="text-[var(--dim)]">Estoque: {item.stock !== null ? item.stock : "Desativado"}</em></p>
                    <button type="button" onClick={() => setCompItemId(item.id)} className="inline-flex items-center gap-1.5 rounded-lg border border-[#94a3b8] bg-white px-3 py-1.5 font-display text-[15px] font-bold">
                      <ListChecks size={17} className="text-sky-600" /> Complementos{pausedComps > 0 ? ` (${pausedComps} pausado${pausedComps > 1 ? "s" : ""})` : ""}
                    </button>
                  </div>
                </li>
              );
            })}
            {items.length === 0 && <li className="py-2 text-sm text-[var(--dim)]">Sem itens neste grupo.</li>}
          </ul>
        </div>
      ))}
      {q && visibleCats.length === 0 && <p className="mt-4 rounded-2xl bg-white p-4 text-center text-sm font-semibold text-[var(--dim)]">Nenhum item encontrado para “{pauseFilter.trim()}”.</p>}

      {compItem && compOpts && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center" role="dialog" aria-label={`Complementos de ${compItem.name}`}>
          <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-white p-5 pb-safe sm:rounded-3xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-xl font-black">Complementos</h3>
                <p className="text-sm text-[var(--dim)]">{compItem.name} — desligue o que acabou: o complemento pausado some da escolha do cliente e não vende, sem apagar o cadastro.</p>
              </div>
              <button type="button" aria-label="Fechar complementos" onClick={() => setCompItemId(null)} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--border)]"><X size={18} /></button>
            </div>
            {compOpts.compGroups.length === 0 && compOpts.extras.length === 0 && (
              <p className="mt-4 rounded-2xl bg-[var(--surface-alt)] p-4 text-sm">Este item ainda não tem complementos nem adicionais cadastrados. Cadastre em <strong>Editar Cardápio → Editar item → Grupos de complementos</strong> e eles aparecem aqui para pausar e reativar.</p>
            )}
            {compOpts.compGroups.map((g) => (
              <div key={g.name} className="mt-4">
                <p className="font-display font-black">{g.name}</p>
                <ul className="mt-2 space-y-2">
                  {g.options.map((op) => (
                    <li key={`${g.name}-${op.name}`} className="flex items-center justify-between gap-3 rounded-2xl bg-[var(--surface-alt)] px-3 py-2.5">
                      <p className={`min-w-0 font-semibold ${op.paused ? "text-[var(--dim)]" : ""}`}>{op.name} <span className="text-sm font-bold text-[var(--dim)]">{op.priceCents > 0 ? `+ ${fmt(op.priceCents)}` : "Grátis"}</span>{op.paused && <span className="ml-2 rounded-full bg-red-100 px-2 py-0.5 text-xs font-black text-red-700">pausado</span>}</p>
                      {switchBtn(!op.paused, `${op.paused ? "Reativar" : "Pausar"} complemento ${op.name}`, toggleComp.isPending, () => toggleComp.mutate({ id: compItem.id, kind: "complemento", group: g.name, name: op.name, paused: !op.paused }))}
                    </li>
                  ))}
                  {g.options.length === 0 && <li className="text-sm text-[var(--dim)]">Sem opções neste grupo.</li>}
                </ul>
              </div>
            ))}
            {compOpts.extras.length > 0 && (
              <div className="mt-4">
                <p className="font-display font-black">Adicionais</p>
                <ul className="mt-2 space-y-2">
                  {compOpts.extras.map((op) => (
                    <li key={`extra-${op.name}`} className="flex items-center justify-between gap-3 rounded-2xl bg-[var(--surface-alt)] px-3 py-2.5">
                      <p className={`min-w-0 font-semibold ${op.paused ? "text-[var(--dim)]" : ""}`}>{op.name} <span className="text-sm font-bold text-[var(--dim)]">{op.priceCents > 0 ? `+ ${fmt(op.priceCents)}` : "Grátis"}</span>{op.paused && <span className="ml-2 rounded-full bg-red-100 px-2 py-0.5 text-xs font-black text-red-700">pausado</span>}</p>
                      {switchBtn(!op.paused, `${op.paused ? "Reativar" : "Pausar"} adicional ${op.name}`, toggleComp.isPending, () => toggleComp.mutate({ id: compItem.id, kind: "adicional", group: "", name: op.name, paused: !op.paused }))}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <button type="button" onClick={() => setCompItemId(null)} className="mt-5 w-full rounded-xl bg-[var(--accent)] px-4 py-3 font-display font-black text-[var(--on-accent)]">Pronto</button>
          </div>
        </div>
      )}
    </section>
  );
}

type ConfigSub = "gerais" | "tipos" | "opcionais" | "logo" | "redes" | "usuarios" | "motoboys" | "horarios" | "agendamento" | "descontos" | "taxa" | "pagamento" | "ifood" | "food99" | "entregas99" | "api" | "automacao" | "nota" | "bloquear" | "mapamesas";

function WhatsAppAutomationSettings({ store, onNavigate }: { store: Store; onNavigate?: (t: PanelScreen) => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["wa-automation", store.id], queryFn: () => api.getWhatsAppAutomation({ storeId: store.id }) });
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [phoneNumberId, setPhoneNumberId] = useState<string | null>(null);
  const [token, setToken] = useState("");
  const [outExtraText, setOutExtraText] = useState<string | null>(null);
  const [robotMode, setRobotMode] = useState<"maiafood" | "ia" | null>(null);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const d = q.data;
  const curEnabled = enabled ?? d?.enabled ?? false;
  const curPhoneId = phoneNumberId ?? d?.phoneNumberId ?? "";
  const curExtra = outExtraText ?? d?.outExtraText ?? "";
  const curRobot = robotMode ?? d?.robotMode ?? "maiafood";
  const inv = () => qc.invalidateQueries({ queryKey: ["wa-automation", store.id] });
  const save = useMutation({
    mutationFn: () => api.saveWhatsAppAutomation({ storeId: store.id, enabled: curEnabled, phoneNumberId: curPhoneId.trim(), accessToken: token.trim(), clearToken: false, outExtraText: curExtra.trim(), robotMode: curRobot }),
    onSuccess: (r) => { setToken(""); setErr(""); setMsg(r.connected ? "Salvo e conectado: os avisos de pedido aceito e saiu para entrega vão automáticos." : "Salvo. Ainda não conectado — confira o interruptor, o Phone Number ID e o token."); inv(); },
    onError: (e) => { setMsg(""); setErr(e instanceof Error ? e.message : "Não foi possível salvar a automação."); },
  });
  const test = useMutation({
    mutationFn: () => api.testWhatsAppAutomation({ storeId: store.id }),
    onSuccess: (r) => { setErr(""); setMsg(r.message); inv(); },
    onError: (e) => { setMsg(""); setErr(e instanceof Error ? e.message : "Não foi possível testar a conexão."); },
  });
  if (q.isLoading) return <p className="text-sm text-[var(--dim)]">Carregando automação…</p>;
  return (
    <div className="space-y-3">
      <div className="rounded-2xl border border-[var(--border)] bg-white p-4 text-sm leading-relaxed">
        <h4 className="font-display text-lg font-black">Automação via API oficial WhatsApp</h4>
        <p className="mt-1">Com a API oficial conectada, o MaiaFood envia sozinho o status do pedido para o cliente: <strong>pedido aceito</strong> (com link de acompanhamento, itens, total e pagamento) e <strong>saiu para entrega</strong> (com o código de confirmação). É o modo mais seguro e estável.</p>
        <p className="mt-2">É necessário ter uma <strong>conta Business verificada na Meta</strong> e o número da loja ligado nela.</p>
        <p className="mt-2"><strong>Custo:</strong> as mensagens são cobradas diretamente pela Meta, cerca de <strong>R$ 0,035 por mensagem</strong> de aviso (utilidade). Sem conexão, nada é enviado automaticamente — o botão manual de WhatsApp no pedido continua funcionando.</p>
        <p className={`mt-3 rounded-xl px-3 py-2 font-semibold ${d?.connected ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800"}`}>{d?.connected ? "✅ WhatsApp conectado. As atualizações dos pedidos serão enviadas automaticamente para seus clientes." : "⚠️ Não conectado ainda. Preencha os dados abaixo, salve e teste a conexão."}</p>
        <div className="mt-3 space-y-3">
          <div><label htmlFor="wa-phone-id" className={labelCls}>Phone Number ID (ID do número na Meta)</label><input id="wa-phone-id" {...FIELDS.saveWhatsAppAutomation.phoneNumberId} className={inputCls} value={curPhoneId} onChange={(e) => setPhoneNumberId(e.target.value)} placeholder="Ex.: 123456789012345" inputMode="numeric" /></div>
          <div><label htmlFor="wa-token" className={labelCls}>Token de acesso da API oficial</label><input id="wa-token" type="password" autoComplete="off" className={inputCls} value={token} onChange={(e) => setToken(e.target.value)} placeholder={d?.hasToken ? "Token já salvo — deixe vazio para manter" : "Cole o token gerado na Meta"} /><p className="mt-1 text-xs text-[var(--dim)]">O token fica guardado só no servidor e nunca aparece de volta na tela.</p></div>
          <div><label htmlFor="wa-extra" className={labelCls}>Texto extra na mensagem de “Pedido saiu p/ entrega”</label><input id="wa-extra" {...FIELDS.saveWhatsAppAutomation.outExtraText} className={inputCls} value={curExtra} onChange={(e) => setOutExtraText(e.target.value)} placeholder="Ex.: Pedido saiu p/ entrega" /></div>
          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-white px-4 py-3">
            <span className="font-semibold">Quero usar a automação WhatsApp</span>
            <input type="checkbox" checked={curEnabled} onChange={(e) => setEnabled(e.target.checked)} className="h-6 w-6 shrink-0 accent-emerald-600" aria-label="Quero usar a automação WhatsApp" />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={save.isPending} onClick={() => { setMsg(""); setErr(""); save.mutate(); }} className={`${btnPrimary} disabled:opacity-50`}>{save.isPending ? "Salvando…" : "Salvar"}</button>
            <button type="button" disabled={test.isPending} onClick={() => { setMsg(""); setErr(""); test.mutate(); }} className={`${btnGhost} disabled:opacity-50`}>{test.isPending ? "Testando…" : "Testar conexão"}</button>
          </div>
          {d?.lastEvent && <p className="text-xs text-[var(--dim)]">Último evento: {d.lastEvent}</p>}
        </div>
      </div>
      <div className="rounded-2xl border border-[var(--border)] bg-white p-4 text-sm leading-relaxed">
        <h4 className="font-display text-lg font-black">Robô de atendimento</h4>
        <p className="mt-1">Escolha quem responde o cliente no atendimento:</p>
        <div className="mt-3 space-y-2">
          <button type="button" onClick={() => setRobotMode("maiafood")} className={`w-full rounded-xl px-4 py-3 text-left font-display font-bold ${curRobot === "maiafood" ? "bg-emerald-600 text-white" : "border border-[var(--border)] bg-white"}`}>Robô MaiaFood (gratuito)<span className="block text-xs font-semibold opacity-80">Respostas básicas: horário, taxa, sugestão do cardápio e status do pedido.</span></button>
          <button type="button" onClick={() => setRobotMode("ia")} className={`w-full rounded-xl px-4 py-3 text-left font-display font-bold ${curRobot === "ia" ? "bg-[#7c3aed] text-white" : "border border-[var(--border)] bg-white"}`}>Robô IA (adicional R$ 49,90/mês)<span className="block text-xs font-semibold opacity-80">Atendimento inteligente completo, monta o pedido pela conversa. A escolha fica salva; a cobrança do adicional é combinada com o MaiaFood, nada é cobrado sem aviso.</span></button>
        </div>
        <button type="button" disabled={save.isPending} onClick={() => { setMsg(""); setErr(""); save.mutate(); }} className={`${btnPrimary} mt-3 disabled:opacity-50`}>{save.isPending ? "Salvando…" : "Salvar robô escolhido"}</button>
        {onNavigate && <button type="button" onClick={() => onNavigate("atendimento")} className={`${btnGhost} mt-3 ml-2`}>Abrir Atendimento IA</button>}
      </div>
      {err && <p role="alert" className="text-sm font-semibold text-red-600">{err}</p>}
      {msg && <p role="status" className="text-sm font-semibold text-emerald-600">{msg}</p>}
    </div>
  );
}

function MotoboysSettings({ store }: { store: Store }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["couriers", store.id], queryFn: () => api.listCouriers({ storeId: store.id }) });
  const [editingId, setEditingId] = useState<number | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [fee, setFee] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const [okMsg, setOkMsg] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [showName, setShowName] = useState(store.showCourierName);
  const inv = () => qc.invalidateQueries({ queryKey: ["couriers", store.id] });
  const resetForm = () => { setEditingId(null); setName(""); setPhone(""); setEmail(""); setFee(""); setPassword(""); };
  const save = useMutation({
    mutationFn: async () => {
      const current = editingId ? q.data?.couriers.find((c) => c.id === editingId) : undefined;
      return api.saveCourier({ id: editingId, storeId: store.id, name: name.trim(), phone: phone.trim(), email: email.trim(), feeCents: fee.trim() ? (parseBRL(fee) ?? 0) : 0, password: password.trim(), active: current?.active ?? true });
    },
    onSuccess: () => { setOkMsg(editingId ? "Motoboy atualizado!" : "Motoboy cadastrado! Ele já pode entrar na conta dele com o e-mail e a senha."); setErr(""); resetForm(); inv(); },
    onError: (e) => { setOkMsg(""); setErr(e instanceof Error ? e.message : "Não foi possível salvar o motoboy."); },
  });
  const toggle = useMutation({
    mutationFn: async (c: { id: number; name: string; phone: string; email: string; feeCents: number; active: boolean }) => api.saveCourier({ id: c.id, storeId: store.id, name: c.name, phone: c.phone, email: c.email, feeCents: c.feeCents, password: "", active: !c.active }),
    onSuccess: inv,
    onError: (e) => setErr(e instanceof Error ? e.message : "Não foi possível atualizar o motoboy."),
  });
  const del = useMutation({
    mutationFn: async (id: number) => api.deleteCourier({ id, storeId: store.id }),
    onSuccess: () => { setConfirmDeleteId(null); inv(); },
    onError: (e) => setErr(e instanceof Error ? e.message : "Não foi possível excluir o motoboy."),
  });
  const toggleShowName = useMutation({
    mutationFn: async (show: boolean) => api.setShowCourierName({ storeId: store.id, show }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["stores"] }),
    onError: (e) => setErr(e instanceof Error ? e.message : "Não foi possível salvar a opção."),
  });
  const couriers = q.data?.couriers ?? [];
  return (
    <div className="rounded-2xl border border-[var(--border)] bg-white p-4">
      <p className="text-sm leading-relaxed">Cadastre os motoboys da sua loja aqui, com nome, telefone, <strong>e-mail e senha dele</strong>. Cada um entra na <strong>conta dele</strong> pelo botão <strong>“Sou motoboy — entrar”</strong> na tela inicial do MaiaFood, com o e-mail e a senha dele — e cai direto no painel dele, onde só vê as entregas despachadas para ele, nada do painel da loja. O telefone fica para você ligar ou chamar ele no WhatsApp. Para despachar, abra <strong>Pedidos</strong>, escolha o motoboy no pedido e toque em Despachar.</p>
      {err && <p role="alert" className="mt-2 text-sm font-semibold text-red-600">{err}</p>}
      {okMsg && <p role="status" className="mt-2 text-sm font-semibold text-emerald-600">{okMsg}</p>}
      <ul className="mt-3 space-y-2">
        {couriers.map((c) => (
          <li key={c.id} className="rounded-xl bg-[var(--surface-alt)] px-3 py-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-display font-black">{c.name}</span>
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-black ${c.active ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"}`}>{c.active ? "Ativo" : "Desativado"}</span>
              <span className="text-sm text-[var(--dim)]">{c.phone}{c.email ? ` · ${c.email}` : " · sem e-mail (cadastro antigo)"} · taxa por entrega: {c.feeCents > 0 ? fmt(c.feeCents) : "não definida"}{c.hasAccess ? "" : " · sem senha definida"}</span>
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" onClick={() => { setEditingId(c.id); setName(c.name); setPhone(c.phone); setEmail(c.email); setFee(c.feeCents > 0 ? (c.feeCents / 100).toFixed(2).replace(".", ",") : ""); setPassword(""); setErr(""); setOkMsg(""); }} className="rounded-lg border border-[var(--border)] bg-white px-3 py-1.5 text-sm font-bold">Editar</button>
              <button type="button" disabled={toggle.isPending} onClick={() => toggle.mutate(c)} className="rounded-lg border border-[var(--border)] bg-white px-3 py-1.5 text-sm font-bold">{c.active ? "Desativar" : "Ativar"}</button>
              {confirmDeleteId === c.id
                ? <button type="button" disabled={del.isPending} onClick={() => del.mutate(c.id)} className="rounded-lg bg-red-600 px-3 py-1.5 text-sm font-bold text-white">Excluir de verdade?</button>
                : <button type="button" onClick={() => setConfirmDeleteId(c.id)} className="rounded-lg border border-red-200 px-3 py-1.5 text-sm font-bold text-red-700">Excluir</button>}
            </div>
          </li>
        ))}
        {couriers.length === 0 && !q.isPending && <li className="text-sm text-[var(--dim)]">Nenhum motoboy cadastrado ainda. Cadastre o primeiro no formulário abaixo.</li>}
        {q.isPending && <li className="text-sm text-[var(--dim)]">Carregando motoboys…</li>}
      </ul>
      <form className="mt-4 grid gap-3 border-t border-[var(--border)] pt-4" onSubmit={(e) => { e.preventDefault(); setErr(""); setOkMsg(""); if (!name.trim()) { setErr("Digite o nome do motoboy."); return; } if (phone.replace(/\D/g, "").length < 10) { setErr("Digite o telefone/WhatsApp do motoboy com DDD."); return; } if (!email.trim() || !email.includes("@")) { setErr("Digite o e-mail do motoboy — é com ele e a senha que ele entra na conta dele."); return; } if (!editingId && password.trim().length < 4) { setErr("Defina uma senha de pelo menos 4 caracteres para o motoboy entrar na conta dele."); return; } save.mutate(); }}>
        <p className="font-display font-black">{editingId ? "Editar motoboy" : "Cadastrar motoboy"}</p>
        <div><label htmlFor="courier-name" className={labelCls}>Nome do motoboy *</label><input id="courier-name" {...FIELDS.saveCourier.name} className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Carlos Entregas" /></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label htmlFor="courier-phone" className={labelCls}>Telefone / WhatsApp (com DDD) *</label><input id="courier-phone" {...FIELDS.saveCourier.phone} className={inputCls} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Ex.: 11999998888" inputMode="tel" /></div>
          <div><label htmlFor="courier-fee" className={labelCls}>Taxa por entrega (R$, o que você paga a ele)</label><input id="courier-fee" className={inputCls} value={fee} onChange={(e) => setFee(e.target.value)} placeholder="Ex.: 5,00" inputMode="decimal" /></div>
        </div>
        <div><label htmlFor="courier-email-field" className={labelCls}>E-mail dele *</label><input id="courier-email-field" {...FIELDS.saveCourier.email} type="email" className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Ex.: carlos@email.com.br" autoComplete="off" /><p className="mt-1 text-xs text-[var(--dim)]">É o e-mail da conta dele: com ele e a senha abaixo, ele entra no painel dele pelo botão “Sou motoboy — entrar”.</p></div>
        <div><label htmlFor="courier-password-field" className={labelCls}>Senha dele {editingId ? "(preencha só se quiser trocar)" : "*"}</label><input id="courier-password-field" {...FIELDS.saveCourier.password} type="password" className={inputCls} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Pelo menos 4 caracteres" autoComplete="new-password" /><p className="mt-1 text-xs text-[var(--dim)]">Fica guardada protegida (hash) — nem a loja vê depois de salva. Combine a senha com ele ao cadastrar.</p></div>
        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={save.isPending} className={btnPrimary}>{save.isPending ? "Salvando…" : editingId ? "Salvar alterações" : "Cadastrar motoboy"}</button>
          {editingId && <button type="button" onClick={resetForm} className={btnGhost}>Cancelar edição</button>}
        </div>
      </form>
      <label className="mt-4 flex cursor-pointer items-center justify-between gap-3 border-t border-[var(--border)] pt-4">
        <span className="text-sm"><strong>Mostrar o nome do motoboy para o cliente</strong><span className="block text-[var(--dim)]">Quando o pedido sai para entrega, o acompanhamento do cliente mostra “Seu pedido saiu para entrega” com o nome do motoboy.</span></span>
        <input type="checkbox" aria-label="Mostrar o nome do motoboy para o cliente" checked={showName} onChange={(e) => { setShowName(e.target.checked); toggleShowName.mutate(e.target.checked); }} className="h-6 w-6 shrink-0 accent-[var(--accent)]" />
      </label>
    </div>
  );
}

/**
 * Som de pedido novo nas configurações: liga/silencia neste aparelho e
 * testa na hora. Não entra no "Salvar todas" — é preferência do aparelho
 * que está com o painel aberto (cada aparelho da loja escolhe o seu).
 */
function OrderSoundSettings() {
  const [on, setOn] = useState(orderSoundOn);
  const [tested, setTested] = useState<null | boolean>(null);
  useEffect(() => {
    const sync = () => setOn(orderSoundOn());
    window.addEventListener(ORDER_SOUND_EVENT, sync);
    return () => window.removeEventListener(ORDER_SOUND_EVENT, sync);
  }, []);
  return (
    <div className="rounded-xl border-2 border-red-300 bg-red-50 px-4 py-3">
      <p className="flex items-center gap-2 font-display font-black text-red-800"><Bell size={19} /> Som de pedido novo — alto, repetindo</p>
      <p className="mt-1 text-sm text-red-900">
        Quando chega pedido, toca uma sirene bem alta e repete até você aceitar ou recusar — e, se o aceite automático estiver ligado, até você ver o pedido que já caiu aceito. Em qualquer tela do painel.
        Vale neste aparelho e usa o volume dele — deixe o volume no máximo. O navegador só libera som depois do primeiro toque na tela.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className="flex cursor-pointer items-center gap-2 font-semibold">
          <input type="checkbox" aria-label="Som alto de pedido novo neste aparelho" checked={on} onChange={(e) => setOrderSoundOn(e.target.checked)} className="h-6 w-6 accent-[var(--accent)]" />
          {on ? "Som ligado neste aparelho" : "Som silenciado neste aparelho"}
        </label>
        <button type="button" className={btnPrimary} onClick={() => void testOrderSound().then(setTested)}><Volume2 size={16} /> Testar som</button>
        {on && <button type="button" className={btnGhost} onClick={() => setOrderSoundOn(false)}><BellOff size={15} /> Silenciar</button>}
      </div>
      {tested === true && <p role="status" className="mt-2 text-sm font-semibold text-red-900">Ouviu a sirene? É esse som que repete quando chega pedido. Se não ouviu, aumente o volume do aparelho e toque em Testar som de novo.</p>}
      {tested === false && <p role="status" className="mt-2 text-sm font-semibold text-red-900">O navegador bloqueou o som neste aparelho. No Chrome do PC, clique no cadeado ao lado do endereço → Configurações do site → Som → Permitir, recarregue a página e toque em Testar som de novo.</p>}
    </div>
  );
}

function OptionalFeaturesSettings({ store }: { store: Store }) {
  const queryClient = useQueryClient();
  const f0 = store.optionalFeatures;
  const [f, setF] = useState({ ...f0 });
  const [acceptsPickup, setAcceptsPickup] = useState(store.acceptsPickup ?? true);
  const [autoAcceptIfood, setAutoAcceptIfood] = useState(store.ifoodAutoAccept);
  const [loyaltyEnabled, setLoyaltyEnabled] = useState(store.loyaltyEnabled);
  const [autoPrint, setAutoPrint] = useState(store.autoPrint);
  const [cancelPassword, setCancelPassword] = useState("");
  const [discountPassword, setDiscountPassword] = useState("");
  const [minDelivery, setMinDelivery] = useState((f0.deliveryMinOrderCents / 100).toFixed(2).replace(".", ","));
  const [nightValue, setNightValue] = useState((f0.nightSurchargeCents / 100).toFixed(2).replace(".", ","));
  const [msg, setMsg] = useState(""); const [err, setErr] = useState("");
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((prev) => ({ ...prev, [k]: v }));
  const save = useMutation({
    mutationFn: async () => {
      const r = await api.saveOptionalFeatures({ storeId: store.id, features: {
        showWhatsAppButton: f.showWhatsAppButton, requireCpf: f.requireCpf, hideAddress: f.hideAddress,
        cpfOnReceipt: f.cpfOnReceipt, showPhoneOnConfirm: f.showPhoneOnConfirm, freeDelivery: f.freeDelivery,
        deliveryMinOrderEnabled: f.deliveryMinOrderEnabled, deliveryMinOrderCents: parseBRL(minDelivery) ?? 0,
        printPhoneTaxId: f.printPhoneTaxId, showReviews4Plus: f.showReviews4Plus, orderPassword3: f.orderPassword3,
        disableServiceFee10: f.disableServiceFee10, cancelPasswordEnabled: f.cancelPasswordEnabled, cancelPassword,
        discountPasswordEnabled: f.discountPasswordEnabled, discountPassword,
        prepTimer: f.prepTimer, notifyPdvOrder: f.notifyPdvOrder, notifyOrderReady: f.notifyOrderReady,
        tableServiceFeePercent: Number(f.tableServiceFeePercent) || 0, autoAcceptOrders: f.autoAcceptOrders, lateOrderAlert: f.lateOrderAlert,
        cashAutoOpen: f.cashAutoOpen, showDeliveryFee: f.showDeliveryFee, hideCashbackTags: f.hideCashbackTags,
        cepMode: f.cepMode, courierLocationVisible: f.courierLocationVisible,
        emailNotifications: f.emailNotifications, nightSurchargeEnabled: f.nightSurchargeEnabled,
        nightSurchargeHour: Number(f.nightSurchargeHour) || 0, nightSurchargeCents: parseBRL(nightValue) ?? 0,
        observationsLabel: f.observationsLabel.trim() || "Observações do pedido",
        acceptsPickup, autoAcceptIfood,
      } });
      await api.updateStoreSettingsFull({
        storeId: store.id, name: store.name, description: store.description, whatsapp: store.whatsapp, email: store.email, taxId: store.taxId, address: store.address, hours: store.hours,
        deliveryFeeCents: store.deliveryFeeCents, minOrderCents: store.minOrderCents, isOpen: store.manualIsOpen, pixKey: store.pixKey, paymentMethods: store.paymentMethods,
        prepTimeMin: store.prepTimeMin, deliveryTimeMin: store.deliveryTimeMin, deliveryRadiusKm: store.deliveryRadiusKm, neighborhoodFees: store.neighborhoodFees,
        autoPrint, printerName: store.printerName, openingHoursJson: store.openingHoursJson, scheduledPause: store.scheduledPause,
        loyaltyEnabled, cashbackPercent: store.cashbackPercent, acceptsDelivery: store.acceptsDelivery ?? true, acceptsPickup,
      });
      return r;
    },
    onSuccess: () => { setMsg("Todas as funcionalidades foram salvas."); setCancelPassword(""); setDiscountPassword(""); queryClient.invalidateQueries({ queryKey: ["menu", store.id] }); queryClient.invalidateQueries({ queryKey: ["stores"] }); },
    onError: (e) => setErr(e instanceof Error ? e.message : "Não foi possível salvar."),
  });
  const row = (label: string, hint: string, checked: boolean, onChange: (v: boolean) => void) => (
    <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-white px-4 py-3">
      <span className="font-semibold">{label}<span className="block text-sm font-normal text-[var(--dim)]">{hint}</span></span>
      <input type="checkbox" aria-label={label} checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-6 w-6 shrink-0 accent-[var(--accent)]" />
    </label>
  );
  const group = (title: string) => <h4 className="pt-3 font-display text-base font-black">{title}</h4>;
  return (
    <div className="space-y-2">
      <p className="text-sm text-[var(--dim)]">Liga e desliga o que a sua loja usa. Toque em <strong>Salvar todas</strong> no fim — vale na hora para o cliente e para o painel.</p>
      {group("Cardápio do cliente")}
      {row("Chamar no WhatsApp", "Mostra o botão de WhatsApp da loja no cardápio.", f.showWhatsAppButton, (v) => set("showWhatsAppButton", v))}
      {row("Ocultar endereço no cardápio", "O endereço da loja não aparece para o cliente.", f.hideAddress, (v) => set("hideAddress", v))}
      {row("Retirada Balcão", "Cliente pode pedir para retirar na loja (mesmo ajuste de Tipos de Pedido).", acceptsPickup, (v) => { if (!v && !(store.acceptsDelivery ?? true)) { setErr("Deixe pelo menos um tipo de pedido ligado: Delivery ou Retirada."); return; } setErr(""); setAcceptsPickup(v); })}
      {row("Exibir taxa de entrega no cardápio", "Mostra o valor da entrega no topo do cardápio.", f.showDeliveryFee, (v) => set("showDeliveryFee", v))}
      {row("Entrega gratuita", "Taxa de entrega zerada para todos os pedidos.", f.freeDelivery, (v) => set("freeDelivery", v))}
      {row("Exibir avaliações (só 4+)", "Só avaliações de 4 e 5 estrelas aparecem.", f.showReviews4Plus, (v) => set("showReviews4Plus", v))}
      {row("Ocultar etiquetas cashback", "Esconde os avisos de pontos/cashback no cardápio.", f.hideCashbackTags, (v) => set("hideCashbackTags", v))}
      {row("Fidelidade / cashback ativo", "Pontos e cashback para os clientes da loja.", loyaltyEnabled, setLoyaltyEnabled)}
      {group("Fechamento do pedido")}
      {row("CPF obrigatório no cadastro", "Cliente precisa informar o CPF para fechar o pedido.", f.requireCpf, (v) => set("requireCpf", v))}
      {row("CPF na nota/observações", "Mostra o campo CPF no fechamento e na comanda.", f.cpfOnReceipt, (v) => set("cpfOnReceipt", v))}
      {row("Exibir telefone ao confirmar pedido", "Mostra o telefone da loja na tela de pedido confirmado.", f.showPhoneOnConfirm, (v) => set("showPhoneOnConfirm", v))}
      {row("Pedido mínimo delivery", "Valor mínimo só para pedidos de entrega.", f.deliveryMinOrderEnabled, (v) => set("deliveryMinOrderEnabled", v))}
      {f.deliveryMinOrderEnabled && <div><label htmlFor="opt-min-delivery" className={labelCls}>Valor mínimo do delivery (R$)</label><input id="opt-min-delivery" className={inputCls} value={minDelivery} onChange={(e) => setMinDelivery(e.target.value)} inputMode="decimal" placeholder="Ex.: 25,00" /></div>}
      <div><label htmlFor="opt-cep" className={labelCls}>Pedir CEP</label>
        <select id="opt-cep" className={inputCls} value={f.cepMode} onChange={(e) => set("cepMode", e.target.value as typeof f.cepMode)}>
          <option value="nao_exibir">Não exibir</option><option value="opcional">Opcional</option><option value="obrigatorio">Obrigatório</option>
        </select></div>
      <div><label htmlFor="opt-obs" className={labelCls}>Texto do campo observações</label><input id="opt-obs" className={inputCls} value={f.observationsLabel} onChange={(e) => set("observationsLabel", e.target.value)} maxLength={80} /></div>
      {row("Pedidos com senhas (3 dígitos)", "Cada pedido ganha uma senha de 3 dígitos para o cliente apresentar.", f.orderPassword3, (v) => set("orderPassword3", v))}
      {row("Adicional noturno", "Valor extra somado ao pedido a partir do horário escolhido.", f.nightSurchargeEnabled, (v) => set("nightSurchargeEnabled", v))}
      {f.nightSurchargeEnabled && <div className="grid grid-cols-2 gap-3">
        <div><label htmlFor="opt-night-hour" className={labelCls}>A partir das (hora)</label><input id="opt-night-hour" type="number" min={0} max={23} className={inputCls} value={f.nightSurchargeHour} onChange={(e) => set("nightSurchargeHour", Number(e.target.value))} /></div>
        <div><label htmlFor="opt-night-value" className={labelCls}>Valor adicional (R$)</label><input id="opt-night-value" className={inputCls} value={nightValue} onChange={(e) => setNightValue(e.target.value)} inputMode="decimal" placeholder="Ex.: 3,00" /></div>
      </div>}
      {group("Painel e operação")}
      <OrderSoundSettings />
      {row("Aceitar novos pedidos automaticamente", "Pedido novo já cai em preparação, sem precisar aceitar.", f.autoAcceptOrders, (v) => set("autoAcceptOrders", v))}
      {row("Aceitar automaticamente pedidos iFood", "Vale quando a integração iFood estiver conectada (preferência salva).", autoAcceptIfood, setAutoAcceptIfood)}
      {row("Tempo de preparo (cronômetro)", "Mostra o tempo correndo nos pedidos em preparação.", f.prepTimer, (v) => set("prepTimer", v))}
      {row("Alerta pedidos atrasados", "Destaca pedidos que passaram do tempo estimado.", f.lateOrderAlert, (v) => set("lateOrderAlert", v))}
      {row("Notificações ao criar pedido PDV", "Aviso sonoro/visual no painel quando entra pedido pelo PDV.", f.notifyPdvOrder, (v) => set("notifyPdvOrder", v))}
      {row("Notificações pedido pronto", "Avisa no painel e no acompanhamento do cliente quando fica pronto.", f.notifyOrderReady, (v) => set("notifyOrderReady", v))}
      {row("Telefone e CNPJ na impressão", "Comanda impressa mostra telefone e CNPJ da loja.", f.printPhoneTaxId, (v) => set("printPhoneTaxId", v))}
      {row("Imprimir comanda automaticamente", "Detalhes em Impressoras.", autoPrint, setAutoPrint)}
      <div><label htmlFor="opt-cash" className={labelCls}>Abertura automática do caixa</label>
        <select id="opt-cash" className={inputCls} value={f.cashAutoOpen} onChange={(e) => set("cashAutoOpen", e.target.value as typeof f.cashAutoOpen)}>
          <option value="manual">Manual (eu abro todo dia)</option><option value="automatica">Automática às 06:00</option>
        </select></div>
      {group("Mesas")}
      <div><label htmlFor="opt-service" className={labelCls}>Taxa de serviço mesa (%)</label><input id="opt-service" type="number" min={0} max={50} className={inputCls} value={f.tableServiceFeePercent} onChange={(e) => set("tableServiceFeePercent", Number(e.target.value))} /></div>
      {row("Desabilitar 10% ao fechar mesa", "Não cobra taxa de serviço nos pedidos de mesa.", f.disableServiceFee10, (v) => set("disableServiceFee10", v))}
      {group("Senhas do responsável")}
      {row("Senha para cancelamento", "Cancelar/recusar pedido pede a senha do responsável.", f.cancelPasswordEnabled, (v) => set("cancelPasswordEnabled", v))}
      {f.cancelPasswordEnabled && <div><label htmlFor="opt-cancel-pw" className={labelCls}>Senha de cancelamento {f.hasCancelPassword ? "(preencha só para trocar)" : ""}</label><input id="opt-cancel-pw" type="password" className={inputCls} value={cancelPassword} onChange={(e) => setCancelPassword(e.target.value)} autoComplete="new-password" /></div>}
      {row("Senha para descontos", "Desconto manual no PDV pede a senha do responsável.", f.discountPasswordEnabled, (v) => set("discountPasswordEnabled", v))}
      {f.discountPasswordEnabled && <div><label htmlFor="opt-disc-pw" className={labelCls}>Senha para descontos {f.hasDiscountPassword ? "(preencha só para trocar)" : ""}</label><input id="opt-disc-pw" type="password" className={inputCls} value={discountPassword} onChange={(e) => setDiscountPassword(e.target.value)} autoComplete="new-password" /></div>}
      {group("Em breve (preferência salva)")}
      {row("Cliente ver localização do motoboy", "Depende do aplicativo do motoboy com GPS — preferência salva, ainda não mostra no mapa.", f.courierLocationVisible, (v) => set("courierLocationVisible", v))}
      {row("Notificações por email", "Depende do envio de e-mail conectado — preferência salva, ainda não envia.", f.emailNotifications, (v) => set("emailNotifications", v))}
      {err && <p role="alert" className="text-sm font-semibold text-red-600">{err}</p>}
      {msg && <p role="status" className="text-sm font-semibold text-emerald-600">{msg}</p>}
      <button type="button" disabled={save.isPending} onClick={() => { setErr(""); setMsg(""); save.mutate(); }} className={`${btnPrimary} w-full py-3`}>{save.isPending ? "Salvando…" : "Salvar todas"}</button>
    </div>
  );
}

/** Editor de horários estilo iFood: interruptor por dia, vários intervalos
 * por dia (ex.: 00:00–03:00 e 19:00–23:00) e ajustes rápidos. Intervalo
 * com fim menor que o início (18:00–03:00) vira a madrugada no servidor.
 * Serializa para o mesmo formato de sempre: { Segunda: "18:00–03:00", ... }. */
const HOURS_DAYS = ["Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado", "Domingo"];
type HourRange = { start: string; end: string };
type DayHours = { enabled: boolean; ranges: HourRange[] };
function parseDayHours(value: string | undefined): DayHours {
  const v = (value ?? "").trim();
  if (!v || /^fechad[oa]$/i.test(v)) return { enabled: false, ranges: [{ start: "18:00", end: "23:00" }] };
  const ranges: HourRange[] = [];
  for (const part of v.split(/[;,]/)) {
    const m = part.trim().match(/(\d{1,2}):(\d{2})\s*(?:–|—|-|às|as|a)\s*(\d{1,2}):(\d{2})/i);
    if (m) ranges.push({ start: `${m[1]!.padStart(2, "0")}:${m[2]}`, end: `${m[3]!.padStart(2, "0")}:${m[4]}` });
  }
  return { enabled: ranges.length > 0, ranges: ranges.length ? ranges : [{ start: "18:00", end: "23:00" }] };
}
function OpeningHoursEditor({ value, onChange }: { value: Record<string, string>; onChange: (v: Record<string, string>) => void }) {
  const [days, setDays] = useState<Record<string, DayHours>>(() => Object.fromEntries(HOURS_DAYS.map((d) => [d, parseDayHours(value[d])])));
  const emit = (next: Record<string, DayHours>) => {
    setDays(next);
    const out: Record<string, string> = {};
    for (const d of HOURS_DAYS) {
      const day = next[d]!;
      out[d] = day.enabled && day.ranges.length ? day.ranges.map((r) => `${r.start}–${r.end}`).join(", ") : "Fechado";
    }
    onChange(out);
  };
  const setDay = (d: string, day: DayHours) => emit({ ...days, [d]: day });
  const quick = (ranges: HourRange[]) => emit(Object.fromEntries(HOURS_DAYS.map((d) => [d, { enabled: true, ranges: ranges.map((r) => ({ ...r })) }])));
  const quickBtn = "rounded-full border border-[var(--border)] bg-white px-3 py-1.5 text-sm font-bold";
  const overnight = (r: HourRange) => r.end !== "00:00" && r.end <= r.start && !(r.start === "00:00" && r.end === "00:00");
  return (
    <div className="space-y-3">
      <div className="rounded-2xl border border-[var(--border)] bg-white p-3">
        <p className="text-sm font-bold">Ajustes rápidos <span className="font-normal text-[var(--dim)]">(aplicam em todos os dias — depois ajuste dia a dia)</span></p>
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" className={quickBtn} onClick={() => quick([{ start: "00:00", end: "00:00" }])}>24 horas</button>
          <button type="button" className={quickBtn} onClick={() => quick([{ start: "11:00", end: "14:00" }])}>Almoço 11:00–14:00</button>
          <button type="button" className={quickBtn} onClick={() => quick([{ start: "18:00", end: "23:00" }])}>Janta 18:00–23:00</button>
          <button type="button" className={quickBtn} onClick={() => quick([{ start: "18:00", end: "03:00" }])}>Até 3h da manhã 18:00–03:00</button>
          <button type="button" className={quickBtn} onClick={() => { setDays(Object.fromEntries(HOURS_DAYS.map((d) => [d, { enabled: false, ranges: [{ start: "18:00", end: "23:00" }] }]))); onChange({}); }}>Limpar (abrir/fechar manual)</button>
        </div>
        <p className="mt-2 text-xs text-[var(--dim)]">Pode virar a madrugada num intervalo só (18:00–03:00 fecha às 3h do dia seguinte) ou quebrar em dois (00:00–03:00 e 19:00–23:00). Fora do horário, o cliente não consegue pedir pelo cardápio; o PDV manual continua.</p>
      </div>
      {HOURS_DAYS.map((d) => {
        const day = days[d]!;
        return (
          <div key={d} className="rounded-2xl border border-[var(--border)] bg-white p-3">
            <div className="flex items-center justify-between gap-3">
              <span className="font-display font-black">{d}</span>
              <label className="flex cursor-pointer items-center gap-2 text-sm font-bold">
                {day.enabled ? "Aberto" : "Fechado"}
                <input type="checkbox" aria-label={`${d} aberto`} checked={day.enabled} onChange={(e) => setDay(d, { ...day, enabled: e.target.checked })} className="h-6 w-6 accent-emerald-600" />
              </label>
            </div>
            {day.enabled && (
              <div className="mt-2 space-y-2">
                {day.ranges.map((r, i) => (
                  <div key={i}>
                    <div className="flex items-center gap-2">
                      <input type="time" aria-label={`${d} intervalo ${i + 1} abre`} className={`${inputCls} flex-1`} value={r.start} onChange={(e) => setDay(d, { ...day, ranges: day.ranges.map((x, j) => j === i ? { ...x, start: e.target.value || "00:00" } : x) })} />
                      <span className="font-bold text-[var(--dim)]">até</span>
                      <input type="time" aria-label={`${d} intervalo ${i + 1} fecha`} className={`${inputCls} flex-1`} value={r.end} onChange={(e) => setDay(d, { ...day, ranges: day.ranges.map((x, j) => j === i ? { ...x, end: e.target.value || "00:00" } : x) })} />
                      <button type="button" aria-label={`Excluir intervalo ${i + 1} de ${d}`} disabled={day.ranges.length <= 1} onClick={() => setDay(d, { ...day, ranges: day.ranges.filter((_, j) => j !== i) })} className="shrink-0 rounded-xl border border-[var(--border)] p-2.5 text-red-600 disabled:opacity-30"><Trash2 size={18} /></button>
                    </div>
                    {r.start === "00:00" && r.end === "00:00" && <p className="mt-1 text-xs font-semibold text-emerald-700">24 horas neste dia.</p>}
                    {overnight(r) && <p className="mt-1 text-xs font-semibold text-amber-700">Vira a madrugada: fecha às {r.end} do dia seguinte.</p>}
                    {r.start === r.end && r.start !== "00:00" && <p className="mt-1 text-xs font-semibold text-red-600">Abre e fecha na mesma hora — ajuste o intervalo (24 horas é 00:00–00:00).</p>}
                  </div>
                ))}
                <button type="button" onClick={() => setDay(d, { ...day, ranges: [...day.ranges, { start: "19:00", end: "23:00" }] })} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-white px-3 py-1.5 text-sm font-bold"><Plus size={16} /> Adicionar intervalo</button>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function PixPaymentPanel({ orderId, phone, pixCode, pixQrCode, expiresAt, totalCents }: {
  orderId: number; phone: string; pixCode: string; pixQrCode: string; expiresAt: string | null; totalCents: number;
}) {
  const qc = useQueryClient();
  const [qrUrl, setQrUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [msg, setMsg] = useState("");
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  useEffect(() => {
    if (pixQrCode.startsWith("data:image")) { setQrUrl(pixQrCode); return; }
    if (!pixCode) { setQrUrl(""); return; }
    let alive = true;
    QRCode.toDataURL(pixCode, { width: 320, margin: 2 }).then((u) => { if (alive) setQrUrl(u); }).catch(() => { if (alive) setQrUrl(""); });
    return () => { alive = false; };
  }, [pixCode, pixQrCode]);
  const cancel = useMutation({
    mutationFn: async () => api.cancelPixOrder({ orderId, phone }),
    onSuccess: () => { setMsg("Pedido cancelado — você não pagou nada."); qc.invalidateQueries({ queryKey: ["order-status", orderId, phone] }); },
    onError: (e) => setMsg(e instanceof Error ? e.message : "Não foi possível cancelar agora."),
  });
  const leftMs = expiresAt ? new Date(expiresAt).getTime() - nowMs : 0;
  const leftLabel = leftMs > 0
    ? `${Math.floor(leftMs / 60000)}:${String(Math.floor((leftMs % 60000) / 1000)).padStart(2, "0")}`
    : "0:00";
  return (
    <div className="mt-3 rounded-2xl border-2 border-emerald-300 bg-emerald-50 p-4 text-left dark:border-emerald-800 dark:bg-emerald-950">
      <p className="font-display text-base font-black text-emerald-900 dark:text-emerald-100">Pague com Pix para a loja receber seu pedido</p>
      <p className="mt-1 text-sm text-emerald-900 dark:text-emerald-100">
        Total <strong>{fmt(totalCents)}</strong> — o pedido só vai para a loja <strong>depois que o Pix cair</strong>.
        {expiresAt && <> Você tem <strong>{leftLabel}</strong> para pagar; se passar do prazo, o pedido cancela sozinho e você não paga nada.</>}
      </p>
      {qrUrl && <img src={qrUrl} alt="QR Code do Pix para pagar o pedido" className="mx-auto mt-3 h-56 w-56 rounded-xl bg-white p-2" />}
      <p className="mt-2 text-center text-sm font-semibold">Aponte a câmera do aplicativo do seu banco para o QR Code, ou copie o código:</p>
      <textarea readOnly aria-label="Código Pix copia e cola" value={pixCode} rows={3} onFocus={(e) => e.target.select()}
        className="mt-2 w-full rounded-xl border border-[var(--border)] bg-white p-3 text-left text-xs text-black" />
      <button type="button" className={`${btnPrimary} mt-2 w-full`}
        onClick={() => { if (copyTextSync(pixCode)) { setCopied(true); setMsg("Código Pix copiado! Cole no aplicativo do seu banco para pagar."); } else { void copyTextToClipboard(pixCode).then((ok) => { setCopied(ok); setMsg(ok ? "Código Pix copiado! Cole no aplicativo do seu banco para pagar." : "A cópia automática foi bloqueada — selecione o código aqui em cima e copie."); }); } }}>
        {copied ? "Código Pix copiado!" : "Copiar código Pix"}
      </button>
      <p role="status" className="mt-2 text-sm font-semibold">{msg || "Pagou? Esta tela confirma sozinha em poucos segundos — não precisa avisar a loja."}</p>
      <button type="button" disabled={cancel.isPending} className={`${btnGhost} mt-2 w-full`} onClick={() => cancel.mutate()}>
        {cancel.isPending ? "Cancelando…" : "Desistir e cancelar o pedido"}
      </button>
    </div>
  );
}

/* Configurações > Formas de Pagamento: conectar o Mercado Pago da loja.
   O lojista autoriza sozinho na conta dele (OAuth) — sem colar chave e
   sem o dono da plataforma confirmar. Dinheiro do Pix cai direto nele. */
export function MercadoPagoPixSettings({ store }: { store: Store }) {
  const qc = useQueryClient();
  const status = useQuery({ queryKey: ["mercadopago-status", store.id], queryFn: () => api.getMercadoPagoStatus({ storeId: store.id }) });
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["mercadopago-status", store.id] });
    qc.invalidateQueries({ queryKey: ["stores"] });
    qc.invalidateQueries({ queryKey: ["menu", store.id] });
  };
  const connect = useMutation({
    mutationFn: async () => api.startMercadoPagoConnect({ storeId: store.id }),
    onSuccess: (r) => {
      if (r.url) { window.location.href = r.url; return; }
      setErr(""); setMsg("Mercado Pago conectado! O Pix automático já está ligado no seu cardápio.");
      refresh();
    },
    onError: (e) => { setMsg(""); setErr(e instanceof Error ? e.message : "Não foi possível conectar agora."); },
  });
  const toggle = useMutation({
    mutationFn: async (enabled: boolean) => api.setMercadoPagoPixEnabled({ storeId: store.id, enabled }),
    onSuccess: (r) => { setErr(""); setMsg(r.enabled ? "Pix automático ligado no cardápio." : "Pix automático desligado — o cliente volta ao Pix manual/cartão/dinheiro na entrega."); refresh(); },
    onError: (e) => { setMsg(""); setErr(e instanceof Error ? e.message : "Não foi possível salvar."); },
  });
  const disconnect = useMutation({
    mutationFn: async () => api.disconnectMercadoPago({ storeId: store.id }),
    onSuccess: () => { setErr(""); setMsg("Mercado Pago desconectado e Pix automático desligado."); refresh(); },
    onError: (e) => { setMsg(""); setErr(e instanceof Error ? e.message : "Não foi possível desconectar."); },
  });
  const st = status.data;
  return (
    <div className="rounded-2xl border border-[var(--border)] bg-white p-4 text-sm leading-relaxed">
      <p className="font-display text-base font-black">Pix automático (Mercado Pago)</p>
      <p className="mt-1">
        É o Pix pago <strong>na hora do pedido</strong>, sem você conferir comprovante e sem cliente dizendo “já paguei” sem ter pago.
        O dinheiro cai <strong>direto na sua conta do Mercado Pago</strong> — o MaiaFood não segura o seu dinheiro.
        Cartão continua do seu jeito, na sua maquininha na entrega/retirada.
      </p>

      <p className="mt-4 font-display font-black">Como funciona para o seu cliente</p>
      <ol className="mt-1 list-decimal space-y-1 pl-5">
        <li>O cliente monta o pedido no seu cardápio e escolhe <strong>Pix automático</strong>.</li>
        <li>Aparece um <strong>QR Code e o código copia e cola</strong> para ele pagar no banco dele.</li>
        <li>Ele tem <strong>15 minutos</strong> para pagar. Enquanto não paga, o pedido <strong>não aparece no seu painel</strong> e você não prepara nada.</li>
        <li>Pagou? O sistema confirma sozinho e o pedido <strong>chega no painel já marcado como pago</strong>. Aí sim você aceita e prepara.</li>
        <li>Não pagou em 15 minutos? O pedido é <strong>cancelado sozinho</strong>, sem você precisar fazer nada.</li>
      </ol>

      <p className="mt-4 font-display font-black">Passo a passo para você ligar (parceria com o Mercado Pago)</p>
      <p role="status" className="mt-2 rounded-xl bg-amber-50 px-3 py-2 font-semibold text-amber-900">
        ⚠️ Atenção — CPF ou CNPJ? <strong>Os dois funcionam.</strong> O dinheiro cai na conta que estiver
        <strong> aberta no Mercado Pago na hora de autorizar</strong>: conta pessoal aberta = Pix cai no <strong>CPF</strong>
        (pra quem está começando como pessoa física); <strong>Conta Negócio</strong> aberta = Pix cai no <strong>CNPJ</strong> da loja.
        Antes de tocar em Conectar, abra o app/site do Mercado Pago e confira no perfil do topo qual conta está aberta —
        o MaiaFood não consegue escolher isso por você, quem escolhe é a conta logada no Mercado Pago.
      </p>
      <ol className="mt-2 list-decimal space-y-1 pl-5">
        <li>
          <strong>Tenha uma conta no Mercado Pago</strong> no CNPJ da sua loja (Conta Negócio) ou, se você vende como pessoa física, no seu CPF.
          Se ainda não tem, crie grátis em <a className="font-semibold text-emerald-700 underline" href="https://www.mercadopago.com.br/" target="_blank" rel="noreferrer">mercadopago.com.br</a> —
          é a conta onde o dinheiro dos Pix vai cair.
        </li>
        <li><strong>Confira qual conta está aberta</strong> no Mercado Pago: quer receber no <strong>CNPJ</strong>? No topo do app tem que aparecer o nome da empresa (Conta Negócio). Vai começar no <strong>CPF</strong>? Deixe a sua conta pessoal aberta. Se estiver a conta errada, toque no perfil do topo e troque antes de continuar.</li>
        <li>Volte aqui e toque no botão <strong>Conectar Mercado Pago</strong> aqui embaixo.</li>
        <li>Vai abrir a página do Mercado Pago: confira se está na conta certa (CPF ou CNPJ, a que você escolheu), <strong>entre nela</strong> se pedir login e toque em <strong>autorizar</strong>. É só isso — não precisa colar chave, código nem senha aqui no MaiaFood, e ninguém precisa confirmar por você.</li>
        <li>Você volta sozinho para esta tela já conectado. Deixe <strong>ligado</strong> o botão “Receber Pix automático”.</li>
        <li>Pronto! Faça um <strong>pedido de teste</strong> no seu próprio cardápio, pague o Pix e confira: o pedido só aparece no painel depois de pago, e o valor cai na conta que você autorizou.</li>
      </ol>

      <p className="mt-4 font-display font-black">Quanto custa?</p>
      <p className="mt-1">
        O MaiaFood não cobra nada por esse Pix. Quem cobra é o Mercado Pago, na sua conta: hoje em torno de <strong>0,99% por Pix recebido</strong> —
        por exemplo, num pedido de R$ 50,00, a taxa fica em torno de R$ 0,50 e você recebe cerca de R$ 49,50.
        Confira a taxa atual na sua conta do Mercado Pago, porque ela pode mudar.
      </p>

      <details className="mt-3 rounded-xl border border-[var(--border)] px-3 py-2">
        <summary className="cursor-pointer font-semibold">Dúvidas rápidas</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li><strong>Preciso conferir comprovante?</strong> Não. Se o pedido apareceu no painel, é porque o Pix já foi pago.</li>
          <li><strong>E se o cliente não pagar?</strong> Em 15 minutos o pedido cancela sozinho e nada entra na sua cozinha.</li>
          <li><strong>Onde cai o dinheiro?</strong> Direto na sua conta do Mercado Pago, a que você autorizou no botão.</li>
          <li><strong>Caiu no meu CPF e eu queria no CNPJ?</strong> Toque em <strong>Desconectar Mercado Pago</strong> aqui embaixo, abra o app do Mercado Pago, troque o perfil no topo para a <strong>Conta Negócio (CNPJ)</strong> e conecte de novo aqui. A partir daí os Pix novos caem na empresa.</li>
          <li><strong>Posso desligar?</strong> Pode, a qualquer hora, aqui nesta tela. Desligado, o cliente volta ao Pix manual, cartão na maquininha e dinheiro.</li>
          <li><strong>Minha senha do Mercado Pago fica no MaiaFood?</strong> Não. Você entra e autoriza na página do próprio Mercado Pago; aqui fica só a autorização de gerar os Pix da sua loja.</li>
        </ul>
      </details>
      {status.isPending && <p className="mt-3 font-semibold">Conferindo a conexão…</p>}
      {st && !st.platformConfigured && (
        <p role="status" className="mt-3 rounded-xl bg-amber-50 px-3 py-2 font-semibold text-amber-900">
          O Pix automático ainda não foi liberado na plataforma: falta o dono do MaiaFood configurar a aplicação do Mercado Pago no servidor
          (MERCADOPAGO_CLIENT_ID e MERCADOPAGO_CLIENT_SECRET, com a Redirect URL {st.redirectUri} cadastrada na aplicação).
          Assim que liberar, o botão abaixo conecta sua conta em menos de um minuto.
        </p>
      )}
      {st?.connected ? (
        <>
          <p role="status" className="mt-3 rounded-xl bg-emerald-50 px-3 py-2 font-semibold text-emerald-900">
            Mercado Pago conectado{st.connectedAt ? ` em ${new Date(st.connectedAt).toLocaleDateString("pt-BR")}` : ""} — {st.enabled ? "Pix automático LIGADO no cardápio." : "Pix automático desligado no momento."}
          </p>
          {st.lastEvent && <p className="mt-1 text-xs text-[var(--dim)]">{st.lastEvent}</p>}
          <label className="mt-3 flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--border)] px-4 py-3">
            <span className="font-semibold">Receber Pix automático no checkout<span className="block text-sm font-normal text-[var(--dim)]">Cliente escolhe Pix, paga na hora e o pedido libera sozinho.</span></span>
            <input type="checkbox" aria-label="Ligar Pix automático" checked={st.enabled} disabled={toggle.isPending}
              onChange={(e) => toggle.mutate(e.target.checked)} className="h-6 w-6 shrink-0 accent-emerald-600" />
          </label>
          <p className="mt-2 text-sm text-[var(--dim)]">
            O Pix está caindo na conta errada (ex.: no seu CPF em vez do CNPJ da loja)? Desconecte abaixo,
            troque para a <strong>Conta Negócio (CNPJ)</strong> no app do Mercado Pago (perfil no topo da tela inicial)
            e toque em Conectar de novo — os Pix novos passam a cair na empresa.
          </p>
          <button type="button" disabled={disconnect.isPending} className={`${btnGhost} mt-3 w-full`} onClick={() => disconnect.mutate()}>
            {disconnect.isPending ? "Desconectando…" : "Desconectar Mercado Pago"}
          </button>
        </>
      ) : st ? (
        <button type="button" disabled={connect.isPending || !st.platformConfigured} className={`${btnPrimary} mt-3 w-full py-3`} onClick={() => connect.mutate()}>
          {connect.isPending ? "Abrindo o Mercado Pago…" : "Conectar Mercado Pago"}
        </button>
      ) : null}
      {msg && <p role="status" className="mt-2 font-semibold text-emerald-700">{msg}</p>}
      {err && <p role="alert" className="mt-2 font-semibold text-red-600">{err}</p>}
    </div>
  );
}

function SettingsTab({ store, onNavigate, sub, setSub, access = OWNER_ACCESS }: { store: Store; onNavigate?: (s: PanelScreen) => void; sub: ConfigSub | null; setSub: (s: ConfigSub | null) => void; access?: PanelAccess }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(store.name);
  const [description, setDescription] = useState(store.description);
  const [segment, setSegment] = useState<StoreSegment>(store.segment);
  const [city, setCity] = useState(store.city);
  const [state, setState] = useState(store.state);
  const [whatsapp, setWhatsapp] = useState(store.whatsapp);
  const [email, setEmail] = useState(store.email);
  const [taxId, setTaxId] = useState(store.taxId);
  const [address, setAddress] = useState(store.address);
  const [hours, setHours] = useState(store.hours);
  const [fee, setFee] = useState((store.deliveryFeeCents / 100).toFixed(2).replace(".", ","));
  const [minOrder, setMinOrder] = useState((store.minOrderCents / 100).toFixed(2).replace(".", ","));
  const [isOpen, setIsOpen] = useState(store.manualIsOpen);
  const [pixKey, setPixKey] = useState(store.pixKey);
  const [paymentMethods, setPaymentMethods] = useState(store.paymentMethods);
  const [prepTime, setPrepTime] = useState(String(store.prepTimeMin));
  const [deliveryTime, setDeliveryTime] = useState(String(store.deliveryTimeMin));
  const [radius, setRadius] = useState(String(store.deliveryRadiusKm));
  const [neighborhoodFees, setNeighborhoodFees] = useState(store.neighborhoodFees);
  const [autoPrint] = useState(store.autoPrint);
  const [printerName] = useState(store.printerName);
  const [scheduledPause, setScheduledPause] = useState(store.scheduledPause);
  const [loyaltyEnabled] = useState(store.loyaltyEnabled);
  const [acceptsDelivery, setAcceptsDelivery] = useState(store.acceptsDelivery ?? true);
  const [acceptsPickup, setAcceptsPickup] = useState(store.acceptsPickup ?? true);
  const [cashbackPercent, setCashbackPercent] = useState(String(store.cashbackPercent));
  const initHours: Record<string, string> = (() => { try { return store.openingHoursJson ? JSON.parse(store.openingHoursJson) : {}; } catch { return {}; } })();
  const [weekHours, setWeekHours] = useState<Record<string, string>>(initHours);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  const save = useMutation({
    mutationFn: async () => {
      const feeCents = parseBRL(fee); const minCents = parseBRL(minOrder);
      if (feeCents === null || minCents === null) throw new Error("Confira os valores de taxa de entrega e pedido mínimo.");
      return api.updateStoreSettingsFull({
        storeId: store.id, name: name.trim(), description: description.trim(), segment, city: city.trim(), state, whatsapp: whatsapp.trim(), email: email.trim(), taxId: taxId.trim(), address: address.trim(), hours: hours.trim(),
        deliveryFeeCents: feeCents, minOrderCents: minCents, isOpen, pixKey: pixKey.trim(), paymentMethods: paymentMethods.trim(),
        prepTimeMin: Number(prepTime) || 0, deliveryTimeMin: Number(deliveryTime) || 0, deliveryRadiusKm: Number(radius) || 0,
        neighborhoodFees: neighborhoodFees.trim(), autoPrint, printerName: printerName.trim(), openingHoursJson: JSON.stringify(weekHours),
        scheduledPause: scheduledPause.trim(), loyaltyEnabled, cashbackPercent: Number(cashbackPercent) || 0,
        acceptsDelivery, acceptsPickup,
      });
    },
    onSuccess: () => { setSaved(true); queryClient.invalidateQueries({ queryKey: ["menu", store.id] }); queryClient.invalidateQueries({ queryKey: ["stores"] }); },
    onError: (e) => setError(e instanceof Error ? e.message : "Não foi possível salvar as configurações."),
  });

  const items: { key: ConfigSub; label: string; icon: ReactNode }[] = ([
    { key: "gerais", label: "Gerais", icon: <Settings size={19} /> },
    { key: "tipos", label: "Tipos de Pedido", icon: <Bike size={19} /> },
    { key: "opcionais", label: "Funcionalidades Opcionais", icon: <LayoutDashboard size={19} /> },
    { key: "logo", label: "Logo e Design", icon: <Pencil size={19} /> },
    { key: "redes", label: "Redes Sociais e Rastreamento", icon: <Link2 size={19} /> },
    { key: "usuarios", label: "Usuários", icon: <Users size={19} /> },
    { key: "motoboys", label: "Motoboys", icon: <Bike size={19} /> },
    { key: "horarios", label: "Horários de Funcionamento", icon: <Clock size={19} /> },
    { key: "agendamento", label: "Agendamento e Estimativas", icon: <Clock size={19} /> },
    { key: "descontos", label: "Descontos e Acréscimos", icon: <Calculator size={19} /> },
    { key: "taxa", label: "Taxa de Entrega", icon: <MapPin size={19} /> },
    { key: "pagamento", label: "Formas de Pagamento", icon: <Wallet size={19} /> },
    { key: "ifood", label: "Integração iFood", icon: <Link2 size={19} /> },
    { key: "food99", label: "Integração 99Food", icon: <Link2 size={19} /> },
    { key: "entregas99", label: "Integração 99Entregas", icon: <Link2 size={19} /> },
    { key: "api", label: "Integrações/API aberta", icon: <Link2 size={19} /> },
    { key: "automacao", label: "Automação WhatsApp", icon: <Megaphone size={19} /> },
    { key: "nota", label: "Emissão de Nota Fiscal", icon: <Calculator size={19} /> },
    { key: "bloquear", label: "Bloquear Cliente", icon: <Users size={19} /> },
    { key: "mapamesas", label: "Mapa de Mesas", icon: <LayoutDashboard size={19} /> },
  ] as { key: ConfigSub; label: string; icon: ReactNode }[])
    .filter((i) => i.key !== "usuarios" || hasStaffPermission(access, "equipe"))
    .map((i) => ({ ...i, label: CONFIG_SUB_TITLES[i.key] }));
  const current = items.find((i) => i.key === sub);
  const hasFields = sub !== null && ["gerais", "tipos", "horarios", "agendamento", "descontos", "taxa", "pagamento"].includes(sub);
  const navBtn = (target: PanelScreen, label: string) => onNavigate ? (
    <button type="button" onClick={() => onNavigate(target)} className={`${btnPrimary} mt-3`}>{label}</button>
  ) : null;

  if (sub === null) {
    return (
      <section className="mt-5 max-w-2xl">
        <p className="text-sm text-[var(--dim)]">Cada coisa no seu lugar: toque em um item e só ele abre. Link do seu cardápio no MaiaFood: <strong className="text-[var(--accent)]">{storeFullLink(store.slug)}</strong> — para copiar, compartilhar ou trocar o final, abra a tela Meu Link no Início do painel.</p>
        <div className="mt-4 divide-y divide-[#eeeeea] overflow-hidden rounded-2xl border border-[var(--border)] bg-white">
          {items.map((it) => (
            <ListRow key={it.key} label={it.label} icon={it.icon} onClick={() => { setSub(it.key); setSaved(false); setError(""); }} />
          ))}
        </div>
      </section>
    );
  }

  return (
    <section className="mt-5 max-w-2xl">
      <form className="mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); setSaved(false); setError(""); if (!name.trim()) { setError("Digite o nome da loja."); return; } save.mutate(); }}>
        {sub === "gerais" && (<>
          <div><label htmlFor="set-name" className={labelCls}>Nome da loja *</label><input id="set-name" {...FIELDS.updateStoreSettingsFull.name} className={inputCls} value={name} onChange={(e) => setName(e.target.value)} /></div>
          <div><label htmlFor="set-email" className={labelCls}>E-mail da loja</label><input id="set-email" {...FIELDS.updateStoreSettingsFull.email} type="email" className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="voce@sualoja.com.br" /><p className="mt-1 text-xs text-[var(--dim)]">É com este e-mail que você entra de novo no painel, sem recadastrar a loja.</p></div>
          <div><label htmlFor="set-tax" className={labelCls}>CPF ou CNPJ</label><input id="set-tax" {...FIELDS.updateStoreSettingsFull.taxId} className={inputCls} value={taxId} onChange={(e) => setTaxId(e.target.value)} placeholder="Só números" inputMode="numeric" /></div>
          <div><label htmlFor="set-desc" className={labelCls}>Descrição</label><input id="set-desc" {...FIELDS.updateStoreSettingsFull.description} className={inputCls} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="O que sua loja vende" /></div>
          <SegmentPicker value={segment} onChange={setSegment} label="Segmento da loja (tipo de comida)" />
          <CityFields idPrefix="set" city={city} state={state} onCity={setCity} onState={setState} />
          <p className="-mt-1 text-xs text-[var(--dim)]">Cidade onde a loja fica (informada na abertura): já é a cidade de entrega padrão automática, sem cadastrar de novo. Tem outra loja? Cadastre em Minhas lojas, no topo do painel.</p>
          <div><label htmlFor="set-wa" className={labelCls}>WhatsApp da loja (com DDD)</label><input id="set-wa" {...FIELDS.updateStoreSettingsFull.whatsapp} className={inputCls} value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} placeholder="Ex.: 11999998888" inputMode="tel" /><p className="mt-1 text-xs text-[var(--dim)]">É para este número que o cliente envia o pedido ao finalizar a sacola.</p></div>
          <div><label htmlFor="set-address" className={labelCls}>Endereço</label><input id="set-address" {...FIELDS.updateStoreSettingsFull.address} className={inputCls} value={address} onChange={(e) => setAddress(e.target.value)} /></div>
          <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-[var(--border)] bg-white px-4 py-3"><input type="checkbox" checked={isOpen} onChange={(e) => setIsOpen(e.target.checked)} className="h-5 w-5 accent-[var(--accent)]" /><span className="font-semibold">Loja aberta para pedidos</span></label>
        </>)}
        {sub === "tipos" && (<>
          <p className="text-sm text-[var(--dim)]">Escolha como a sua loja vende. O cliente só vê os tipos ligados — loja só de delivery não mostra retirada. Deixe pelo menos um ligado.</p>
          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-white px-4 py-3">
            <span className="font-semibold">Delivery (entrega)<span className="block text-sm font-normal text-[var(--dim)]">O cliente pede e a loja entrega no endereço dele.</span></span>
            <input type="checkbox" aria-label="Aceitar pedidos de delivery" checked={acceptsDelivery} onChange={(e) => { if (!e.target.checked && !acceptsPickup) { setError("Deixe pelo menos um tipo de pedido ligado: Delivery ou Retirada."); return; } setError(""); setAcceptsDelivery(e.target.checked); }} className="h-6 w-6 shrink-0 accent-[var(--accent)]" />
          </label>
          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-white px-4 py-3">
            <span className="font-semibold">Retirada na loja<span className="block text-sm font-normal text-[var(--dim)]">O cliente pede e busca o pedido no balcão, sem taxa de entrega.</span></span>
            <input type="checkbox" aria-label="Aceitar pedidos de retirada" checked={acceptsPickup} onChange={(e) => { if (!e.target.checked && !acceptsDelivery) { setError("Deixe pelo menos um tipo de pedido ligado: Delivery ou Retirada."); return; } setError(""); setAcceptsPickup(e.target.checked); }} className="h-6 w-6 shrink-0 accent-[var(--accent)]" />
          </label>
          <p className="text-sm font-semibold">{acceptsDelivery && acceptsPickup ? "Sua loja aceita delivery e retirada." : acceptsDelivery ? "Sua loja aceita só delivery — o cliente não vê opção de retirada." : "Sua loja aceita só retirada — o cliente não vê opção de entrega."}</p>
        </>)}
        {sub === "opcionais" && <OptionalFeaturesSettings store={store} />}
        {sub === "logo" && (<div className="rounded-2xl border border-[var(--border)] bg-white p-4 text-sm leading-relaxed">
          <p><strong>Logo e design são opcionais.</strong> Sua loja funciona só com o nome — nenhuma foto ou logo é exigida no cadastro nem para vender.</p>
          <p className="mt-2 text-[var(--dim)]">Quando quiser, as fotos que aparecem para o cliente são as fotos de cada item do cardápio, em Editar Cardápio. Este espaço fica reservado para logo e cores da loja.</p>
        </div>)}
        {sub === "redes" && (<div className="rounded-2xl border border-[var(--border)] bg-white p-4 text-sm leading-relaxed">
          <p>Divulgue o link do seu cardápio nas suas redes sociais: <strong className="text-[var(--accent)]">{storeFullLink(store.slug)}</strong> (o link da sua loja dentro do MaiaFood).</p>
          <p className="mt-2 text-[var(--dim)]">Cole esse link na bio do Instagram e do Facebook da loja e nos stories. Códigos de rastreamento (pixel) entram numa próxima etapa, junto da API aberta.</p>
        </div>)}
        {sub === "usuarios" && (
          <div className="rounded-2xl border border-[var(--border)] bg-white p-4 text-sm leading-relaxed">
            <p><strong>Equipe e permissões</strong> têm tela própria: dono com acesso principal em todas as lojas; gerente/funcionário com login próprio só nesta loja.</p>
            {navBtn("equipe", "Abrir Equipe e permissões")}
          </div>
        )}
        {sub === "motoboys" && <MotoboysSettings store={store} />}
        {sub === "horarios" && (<>
          <div><label htmlFor="set-hours" className={labelCls}>Horário resumido (texto do cardápio)</label><input id="set-hours" {...FIELDS.updateStoreSettingsFull.hours} className={inputCls} value={hours} onChange={(e) => setHours(e.target.value)} placeholder="Ex.: Ter a Dom, das 18h às 3h da manhã (vazio = usa os horários abaixo)" /></div>
          <OpeningHoursEditor value={weekHours} onChange={setWeekHours} />
          <div><label htmlFor="set-pause" className={labelCls}>Pausa programada</label><input id="set-pause" {...FIELDS.updateStoreSettingsFull.scheduledPause} className={inputCls} value={scheduledPause} onChange={(e) => setScheduledPause(e.target.value)} placeholder="Ex.: Pausar dia 25/12 o dia todo; ou 14h–15h almoço da equipe" /></div>
        </>)}
        {sub === "agendamento" && (<>
          <div className="grid grid-cols-2 gap-3">
            <div><label htmlFor="set-prep" className={labelCls}>Tempo de preparo (min)</label><input id="set-prep" type="number" {...FIELDS.updateStoreSettingsFull.prepTimeMin} className={inputCls} value={prepTime} onChange={(e) => setPrepTime(e.target.value)} /></div>
            <div><label htmlFor="set-deltime" className={labelCls}>Tempo de entrega (min)</label><input id="set-deltime" type="number" {...FIELDS.updateStoreSettingsFull.deliveryTimeMin} className={inputCls} value={deliveryTime} onChange={(e) => setDeliveryTime(e.target.value)} /></div>
          </div>
          <p className="text-sm text-[var(--dim)]">Esses tempos são a estimativa mostrada para a loja operar os pedidos. Pedidos agendados pelo cliente ou pelo PDV aparecem em Pedidos → Agendados.</p>
        </>)}
        {sub === "descontos" && (<>
          <div><label htmlFor="set-cashback" className={labelCls}>Cashback por compra (%)</label><input id="set-cashback" type="number" {...FIELDS.updateStoreSettingsFull.cashbackPercent} className={inputCls} value={cashbackPercent} onChange={(e) => setCashbackPercent(e.target.value)} /><p className="mt-1 text-xs text-[var(--dim)]">Aplicado em pedidos manuais de clientes cadastrados em Fidelidade / Cashback.</p></div>
          <p className="text-sm text-[var(--dim)]">Cupons de desconto têm tela própria — nada de desconto misturado aqui.</p>
          {navBtn("cupons", "Abrir Cupons")}
        </>)}
        {sub === "taxa" && (<>
          <div className="grid grid-cols-2 gap-3">
            <div><label htmlFor="set-fee" className={labelCls}>Taxa de entrega (R$)</label><input id="set-fee" aria-label="Taxa de entrega em reais" className={inputCls} value={fee} onChange={(e) => setFee(e.target.value)} inputMode="decimal" /></div>
            <div><label htmlFor="set-min" className={labelCls}>Pedido mínimo (R$)</label><input id="set-min" aria-label="Pedido mínimo em reais" className={inputCls} value={minOrder} onChange={(e) => setMinOrder(e.target.value)} inputMode="decimal" /></div>
            <div><label htmlFor="set-radius" className={labelCls}>Raio de entrega (km)</label><input id="set-radius" type="number" {...FIELDS.updateStoreSettingsFull.deliveryRadiusKm} className={inputCls} value={radius} onChange={(e) => setRadius(e.target.value)} /></div>
          </div>
          <div><label htmlFor="set-neigh" className={labelCls}>Taxa por bairro</label><textarea id="set-neigh" {...FIELDS.updateStoreSettingsFull.neighborhoodFees} className={inputCls} rows={3} value={neighborhoodFees} onChange={(e) => setNeighborhoodFees(e.target.value)} placeholder={"Uma linha por bairro — Ex.:\nCentro — R$ 5,00\nJardim América — R$ 7,00"} /></div>
        </>)}
        {sub === "pagamento" && (<>
          <div><label htmlFor="set-pix" className={labelCls}>Chave Pix da loja</label><input id="set-pix" {...FIELDS.updateStoreSettingsFull.pixKey} className={inputCls} value={pixKey} onChange={(e) => setPixKey(e.target.value)} placeholder="E-mail, telefone, CPF/CNPJ ou chave aleatória" /></div>
          <div><label htmlFor="set-paymethods" className={labelCls}>Formas de pagamento aceitas</label><input id="set-paymethods" {...FIELDS.updateStoreSettingsFull.paymentMethods} className={inputCls} value={paymentMethods} onChange={(e) => setPaymentMethods(e.target.value)} placeholder="Pix,Cartão,Dinheiro" /><p className="mt-1 text-xs text-[var(--dim)]">Separe por vírgula. Essas opções aparecem no PDV e nos pedidos manuais. Cartão é na maquininha, na entrega/retirada.</p></div>
          <MercadoPagoPixSettings store={store} />
        </>)}
        {sub === "ifood" && (<div className="rounded-2xl border border-[var(--border)] bg-white p-4 text-sm leading-relaxed">
          <p>A integração com o iFood tem tela própria, com Merchant ID, aceite automático e sincronização de cardápio.</p>
          {navBtn("integracoes", "Abrir Integração iFood")}
        </div>)}
        {sub === "food99" && (<div className="rounded-2xl border border-[var(--border)] bg-white p-4 text-sm leading-relaxed">
          <p><strong>Ainda não conectado.</strong> A conexão real com a 99Food depende da conta de parceiro e das credenciais oficiais da 99 para a sua loja — sem elas, nenhuma integração fica ativa de verdade.</p>
          <p className="mt-2 text-[var(--dim)]">Enquanto isso, pedidos que chegarem pela 99Food podem ser lançados pelo PDV do Maia Food para entrarem em Pedidos, Caixa e Relatórios.</p>
          {navBtn("pdv", "Abrir o PDV")}
        </div>)}
        {sub === "entregas99" && (<div className="rounded-2xl border border-[var(--border)] bg-white p-4 text-sm leading-relaxed">
          <p><strong>Ainda não conectado.</strong> A 99Entregas depende das credenciais oficiais da 99 para a sua loja. Sem elas, o Maia Food não marca a integração como ativa.</p>
          <p className="mt-2 text-[var(--dim)]">As entregas seguem com os motoboys atribuídos em cada pedido, em Pedidos.</p>
          {navBtn("pedidos", "Abrir Pedidos")}
        </div>)}
        {sub === "api" && (<div className="rounded-2xl border border-[var(--border)] bg-white p-4 text-sm leading-relaxed">
          <p><strong>API aberta em preparação.</strong> A chave de API e os webhooks entram quando a integração oficial estiver liberada para a plataforma.</p>
          <p className="mt-2 text-[var(--dim)]">O ID da loja no Maia Food é <strong>{store.slug}</strong> — é ele que identifica sua loja no link do cardápio e nas integrações.</p>
        </div>)}
        {sub === "automacao" && <WhatsAppAutomationSettings store={store} onNavigate={onNavigate} />}
        {sub === "nota" && (<div className="rounded-2xl border border-[var(--border)] bg-white p-4 text-sm leading-relaxed">
          <p><strong>Emissão de nota fiscal ainda não configurada.</strong> Ela depende de um emissor fiscal contratado pela loja (certificado digital e credenciais do emissor).</p>
          <p className="mt-2 text-[var(--dim)]">Quando o emissor estiver contratado, esta tela guarda as credenciais dele. Nenhuma nota é emitida automaticamente por enquanto.</p>
        </div>)}
        {sub === "bloquear" && (<div className="rounded-2xl border border-[var(--border)] bg-white p-4 text-sm leading-relaxed">
          <p>Os clientes da loja ficam cadastrados em <strong>Fidelidade / Cashback</strong>, com nome e telefone.</p>
          <p className="mt-2 text-[var(--dim)]">O bloqueio de cliente específico (impedir novos pedidos de um número) entra numa próxima etapa — esta tela fica separada para ele, sem misturar com o cadastro.</p>
          {navBtn("fidelidade", "Abrir clientes (Fidelidade)")}
        </div>)}
        {sub === "mapamesas" && (<div className="rounded-2xl border border-[var(--border)] bg-white p-4 text-sm leading-relaxed">
          <p>O mapa de mesas, as comandas abertas e o histórico ficam em <strong>Mesas / Comandas</strong>.</p>
          {navBtn("mesas", "Abrir Mesas / Comandas")}
        </div>)}
        {error && <p role="alert" className="text-sm font-semibold text-red-600">{error}</p>}
        {saved && <p role="status" className="text-sm font-semibold text-emerald-600">Salvo.</p>}
        {hasFields && <button type="submit" disabled={save.isPending} className={`${btnPrimary} w-full py-3`}>{save.isPending ? "Salvando…" : `Salvar ${current?.label ?? "configurações"}`}</button>}
      </form>
    </section>
  );
}

function NovoPedidoTab({ storeId, menu, loading, onVerPedidos }: { storeId: number; menu: Menu | undefined; loading: boolean; onVerPedidos?: () => void }) {
  const queryClient = useQueryClient();
  const tables = useQuery({ queryKey: ["tables", storeId], queryFn: () => api.listTables({ storeId }) });
  const [cart, setCart] = useState<Record<string, CartLine>>({});
  const [optItem, setOptItem] = useState<MenuItem | null>(null);
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [notes, setNotes] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("Pix");
  const [source, setSource] = useState<"balcao" | "mesa" | "telefone" | "ifood">("balcao");
  const [orderType, setOrderType] = useState<"delivery" | "retirada" | "express" | "mesa">("delivery");
  const [neighborhood, setNeighborhood] = useState("");
  const [street, setStreet] = useState("");
  const [streetNumber, setStreetNumber] = useState("");
  const [complement, setComplement] = useState("");
  const [email, setEmail] = useState("");
  const [birthday, setBirthday] = useState("");
  const [scheduledAt, setScheduledAt] = useState("");
  const [setDefaultAddress, setSetDefaultAddress] = useState(false);
  const [custSearch, setCustSearch] = useState("");
  const [showCustOrders, setShowCustOrders] = useState(false);
  const [showAddresses, setShowAddresses] = useState(false);
  const [savedAddresses, setSavedAddresses] = useState<{ id: number; neighborhood: string; street: string; number: string; complement: string; isDefault: boolean }[]>([]);
  const [showSchedule, setShowSchedule] = useState(false);
  const [clientsUpdatedAt, setClientsUpdatedAt] = useState<Date | null>(null);
  const itemsRef = useRef<HTMLDivElement | null>(null);
  const searchCust = useQuery({ queryKey: ["cust-search", storeId, custSearch], queryFn: () => api.searchCustomers({ storeId, query: custSearch }), enabled: custSearch.trim().length >= 3 });
  const clientsList = useQuery({ queryKey: ["customers", storeId], queryFn: () => api.listCustomers({ storeId }) });
  const pickCustomer = (c: { name: string; phone: string; neighborhood: string; street: string; number: string; complement: string; email: string; birthday: string; addresses?: typeof savedAddresses }) => {
    setCustomerName(c.name); setCustomerPhone(c.phone);
    const def = (c.addresses ?? []).find((a) => a.isDefault) ?? (c.addresses ?? [])[0];
    setNeighborhood(def?.neighborhood ?? c.neighborhood); setStreet(def?.street ?? c.street); setStreetNumber(def?.number ?? c.number); setComplement(def?.complement ?? c.complement);
    setEmail(c.email); setBirthday(c.birthday); setSavedAddresses(c.addresses ?? []); setCustSearch("");
  };
  const custOrders = useQuery({ queryKey: ["cust-orders", storeId, customerPhone], queryFn: () => api.getCustomerOrders({ storeId, phone: customerPhone }), enabled: showCustOrders && customerPhone.trim().length >= 8 });
  const [tableId, setTableId] = useState<string>("");
  const [couponCode, setCouponCode] = useState("");
  const [discount, setDiscount] = useState("");
  const [discountPassword, setDiscountPassword] = useState("");
  const [includeFee, setIncludeFee] = useState(false);
  const [msg, setMsg] = useState(""); const [err, setErr] = useState("");
  const lines = useMemo(() => Object.values(cart), [cart]);
  const subtotal = lines.reduce((s, l) => s + l.qty * l.unitPriceCents, 0);
  const qtyOf = (itemId: number) => lines.filter((l) => l.item.id === itemId).reduce((s, l) => s + l.qty, 0);
  const simpleKey = (item: MenuItem) => `${item.id}:`;
  const addSimple = (item: MenuItem, delta: number) => {
    setCart((prev) => {
      const k = simpleKey(item);
      const cur = prev[k];
      const qty = (cur?.qty ?? 0) + delta;
      const next = { ...prev };
      if (qty <= 0) delete next[k];
      else next[k] = { key: k, item, qty, note: cur?.note ?? "", unitPriceCents: item.priceCents, optionsText: "", selections: EMPTY_SEL };
      return next;
    });
  };
  const addWithOptions = (item: MenuItem, sel: ItemSelections, qty: number, note: string) => {
    const text = selectionsText(sel);
    const k = `${item.id}:${text}`;
    setCart((prev) => {
      const cur = prev[k];
      return { ...prev, [k]: { key: k, item, qty: (cur?.qty ?? 0) + qty, note: note || (cur?.note ?? ""), unitPriceCents: selectionsUnitPrice(item, sel), optionsText: text, selections: sel } };
    });
    setOptItem(null);
  };
  const setLineQty = (line: CartLine, qty: number) => {
    setCart((prev) => {
      const next = { ...prev };
      if (qty <= 0) delete next[line.key];
      else next[line.key] = { ...line, qty };
      return next;
    });
  };
  const payOptions = (menu?.store.paymentMethods ?? "Pix,Cartão,Dinheiro").split(",").map((s) => s.trim()).filter(Boolean);
  const pdvAcceptsDelivery = menu?.store.acceptsDelivery ?? true;
  const pdvAcceptsPickup = menu?.store.acceptsPickup ?? true;
  const pdvTypes = (["delivery", "retirada", "express", "mesa"] as const).filter((tp) => tp === "mesa" || (tp === "retirada" ? pdvAcceptsPickup : pdvAcceptsDelivery));
  const effectiveOrderType = pdvTypes.includes(orderType) ? orderType : (pdvTypes[0] ?? "mesa");
  const create = useMutation({
    mutationFn: async () => api.createManualOrder({ storeId, customerName: customerName.trim() || "Cliente balcão", customerPhone: customerPhone.trim(), address: [street, streetNumber].filter(Boolean).join(", "), notes: notes.trim(), paymentMethod, source, orderType: effectiveOrderType, scheduledAt: scheduledAt.trim(), neighborhood: neighborhood.trim(), street: street.trim(), streetNumber: streetNumber.trim(), complement: complement.trim(), email: email.trim(), birthday: birthday.trim(), setDefaultAddress, tableId: tableId ? Number(tableId) : null, couponCode: couponCode.trim(), manualDiscountCents: parseBRL(discount) ?? 0, discountPassword, includeDeliveryFee: includeFee, lines: lines.map((l) => ({ itemId: l.item.id, qty: l.qty, note: l.note, sizeName: l.selections.sizeName, flavorNames: l.selections.flavorNames, extraNames: l.selections.extraNames, compSelections: l.selections.compSelections })) }),
    onSuccess: (r) => { if (menu?.store.optionalFeatures.notifyPdvOrder) { try { if ("Notification" in window && Notification.permission === "granted") new Notification(`Novo pedido PDV #${r.orderId}`); } catch { /* notificação opcional */ } } setMsg(`Pedido #${r.orderId} criado — total ${fmt(r.totalCents)}${r.discountCents > 0 ? ` (desconto ${fmt(r.discountCents)})` : ""}. Ele já aparece em Pedidos.`); setCart({}); queryClient.invalidateQueries({ queryKey: ["orders", storeId] }); queryClient.invalidateQueries({ queryKey: ["stores"] }); },
    onError: (e) => setErr(e instanceof Error ? e.message : "Não foi possível criar o pedido."),
  });
  if (loading) return <p className="mt-5 text-[var(--dim)]">Carregando cardápio…</p>;
  if (!menu) return <p className="mt-5 text-[var(--dim)]">Não foi possível carregar o cardápio.</p>;
  const cardCls = "rounded-2xl bg-[var(--surface-alt)] p-4";
  const typeMeta = { delivery: { label: "Delivery", icon: <Bike size={22} /> }, retirada: { label: "Retirada", icon: <Store size={22} /> }, express: { label: "Express", icon: <Timer size={22} /> }, mesa: { label: "Mesa", icon: <UtensilsCrossed size={22} /> } } as const;
  const searchResults = custSearch.trim().length >= 3 ? (searchCust.data?.customers ?? []) : [];
  const resultsList = searchResults.length > 0 && (
    <ul className="mt-2 space-y-1">{searchResults.map((c) => (<li key={c.id}><button type="button" className="w-full rounded-lg bg-white px-3 py-2 text-left text-sm font-semibold shadow-sm" onClick={() => pickCustomer(c)}>{c.name} — {c.phone} ({c.totalOrders} pedidos){c.addresses.length > 0 ? ` · ${c.addresses.length} endereço(s)` : ""}</button></li>))}</ul>
  );
  return (
    <section className="mt-5">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="font-display text-2xl font-black">PDV – Lançar Pedido</h3>
        <button type="button" onClick={onVerPedidos} className="ml-auto rounded-xl bg-teal-500 px-4 py-2.5 font-display font-bold text-white">Ver Pedidos</button>
      </div>

      <div className="mt-4 grid grid-cols-4 gap-2 rounded-2xl bg-[var(--surface-alt)] p-2" role="group" aria-label="Tipo de pedido">
        {pdvTypes.map((tp) => (
          <button key={tp} type="button" aria-pressed={effectiveOrderType === tp} onClick={() => { setOrderType(tp); if (tp === "mesa") setSource("mesa"); }} className={`flex flex-col items-center gap-1 rounded-xl px-2 py-3 font-display font-bold ${effectiveOrderType === tp ? "bg-[#1d3557] text-white" : "bg-white text-[#1d3557] shadow-sm"}`}>{typeMeta[tp].icon}{typeMeta[tp].label}</button>
        ))}
      </div>
      {pdvTypes.length < 4 && <p className="mt-2 text-xs text-[var(--dim)]">Tipos desligados em Configurações &gt; Tipos de Pedido não aparecem aqui.</p>}

      <div className="mt-3 text-right">
        <button type="button" className="inline-flex items-center gap-1.5 font-semibold text-sky-600 underline" onClick={async () => { await clientsList.refetch(); setClientsUpdatedAt(new Date()); }}>Atualizar lista de clientes <RefreshCw size={16} className={clientsList.isFetching ? "animate-spin" : ""} /></button>
        <p className="text-sm italic text-[var(--dim)]">{clientsUpdatedAt ? `Última atualização ${clientsUpdatedAt.toLocaleTimeString("pt-BR")}` : "Última atualização há poucos segundos"}</p>
        <p className="text-sm italic text-[var(--dim)] underline">{clientsList.data ? `${clientsList.data.customers.length} clientes cadastrados` : "Carregando clientes…"}</p>
      </div>

      <form className="mt-3 space-y-3" onSubmit={(e) => e.preventDefault()}>
        <div className={cardCls}>
          <div className="flex items-baseline justify-between gap-2">
            <label htmlFor="pdv-phone" className="font-display text-lg font-black">Número de telefone com DDD <span className="text-red-600">*</span></label>
            <button type="button" className="shrink-0 font-semibold text-sky-600 underline" onClick={() => setShowCustOrders(!showCustOrders)}>Ver pedidos</button>
          </div>
          <div className="mt-2 flex gap-2">
            <input id="pdv-phone" {...FIELDS.createManualOrder.customerPhone} className={inputCls} value={customerPhone} onChange={(e) => { setCustomerPhone(e.target.value); setCustSearch(e.target.value); }} placeholder="Número de telefone com DDD" inputMode="tel" />
            <button type="button" aria-label="Buscar cliente pelo telefone" className="flex w-14 shrink-0 items-center justify-center rounded-xl bg-[#1d3557] text-white" onClick={() => setCustSearch(customerPhone)}><Search size={20} /></button>
          </div>
          {resultsList}
          {showCustOrders && (<ul className="mt-2 space-y-0.5 text-sm text-[var(--dim)]">{(custOrders.data?.orders ?? []).map((o) => (<li key={o.id}>Pedido #{o.id} — {fmt(o.totalCents)} — {o.status} — {new Date(o.createdAt).toLocaleDateString("pt-BR")}</li>))}{(custOrders.data?.orders ?? []).length === 0 && <li>Digite o telefone e toque em Ver pedidos — nenhum pedido encontrado para este número.</li>}</ul>)}
        </div>

        <div className={cardCls}>
          <label htmlFor="pdv-name" className="font-display text-lg font-black">Nome do Cliente <span className="text-red-600">*</span></label>
          <div className="mt-2 flex gap-2">
            <input id="pdv-name" {...FIELDS.createManualOrder.customerName} className={inputCls} value={customerName} onChange={(e) => { setCustomerName(e.target.value); setCustSearch(e.target.value); }} placeholder="Nome do Cliente" />
            <button type="button" aria-label="Buscar cliente pelo nome" className="flex w-14 shrink-0 items-center justify-center rounded-xl bg-[#1d3557] text-white" onClick={() => setCustSearch(customerName)}><Search size={20} /></button>
          </div>
          <p className="mt-1.5 text-xs text-[var(--dim)]">Busque pelo telefone ou nome — cliente encontrado preenche cadastro e endereços salvos.</p>
        </div>

        <div className={cardCls}>
          <label htmlFor="pdv-neigh" className="font-display text-lg font-black">Bairro/Condomínio {effectiveOrderType === "delivery" && <span className="text-red-600">*</span>}</label>
          <input id="pdv-neigh" {...FIELDS.createManualOrder.neighborhood} className={`${inputCls} mt-2`} value={neighborhood} onChange={(e) => setNeighborhood(e.target.value)} placeholder="Bairro/Condomínio" />
        </div>

        <div className={cardCls}>
          <div className="flex items-baseline justify-between gap-2">
            <label htmlFor="pdv-street" className="font-display text-lg font-black">Nome da Rua {effectiveOrderType === "delivery" && <span className="text-red-600">*</span>}</label>
            <button type="button" className="shrink-0 font-semibold text-sky-600 underline" onClick={() => setShowAddresses(!showAddresses)}>Endereços do Cliente</button>
          </div>
          <input id="pdv-street" {...FIELDS.createManualOrder.street} className={`${inputCls} mt-2`} value={street} onChange={(e) => setStreet(e.target.value)} placeholder="Nome da Rua" />
          <label className="mt-2.5 flex items-center gap-2 font-semibold"><input type="checkbox" checked={setDefaultAddress} onChange={(e) => setSetDefaultAddress(e.target.checked)} className="h-5 w-5 accent-[#1d3557]" /> Definir como endereço padrão</label>
          {showAddresses && (
            <ul className="mt-2 space-y-1">
              {savedAddresses.map((a) => (
                <li key={a.id}><button type="button" className="w-full rounded-lg bg-white px-3 py-2 text-left text-sm font-semibold shadow-sm" onClick={() => { setNeighborhood(a.neighborhood); setStreet(a.street); setStreetNumber(a.number); setComplement(a.complement); setShowAddresses(false); }}>{a.street}{a.number ? `, ${a.number}` : ""}{a.neighborhood ? ` — ${a.neighborhood}` : ""}{a.complement ? ` (${a.complement})` : ""}{a.isDefault ? " · padrão" : ""}</button></li>
              ))}
              {savedAddresses.length === 0 && <li className="text-sm text-[var(--dim)]">Nenhum endereço salvo — busque o cliente pelo telefone/nome primeiro. O endereço usado no pedido fica salvo aqui.</li>}
            </ul>
          )}
        </div>

        <div className={cardCls}>
          <label htmlFor="pdv-num" className="font-display text-lg font-black">Número {effectiveOrderType === "delivery" && <span className="text-red-600">*</span>}</label>
          <input id="pdv-num" {...FIELDS.createManualOrder.streetNumber} className={`${inputCls} mt-2`} value={streetNumber} onChange={(e) => setStreetNumber(e.target.value)} placeholder="Número" />
        </div>

        <div className={cardCls}>
          <label htmlFor="pdv-comp" className="font-display text-lg font-black">Apto/Referência/Complemento <span className="text-base font-semibold text-[var(--dim)]">(Opcional)</span></label>
          <input id="pdv-comp" {...FIELDS.createManualOrder.complement} className={`${inputCls} mt-2`} value={complement} onChange={(e) => setComplement(e.target.value)} placeholder="Apto/Referência/Complemento" />
        </div>

        <div className={cardCls}>
          <label htmlFor="pdv-birth" className="font-display text-lg font-black">Data de Aniversário <span className="text-base font-semibold text-[var(--dim)]">(Opcional)</span></label>
          <input id="pdv-birth" type="date" className={`${inputCls} mt-2`} value={birthday} onChange={(e) => setBirthday(e.target.value)} />
        </div>

        <div className={cardCls}>
          <label htmlFor="pdv-email" className="font-display text-lg font-black">Endereço de E-mail <span className="text-base font-semibold text-[var(--dim)]">(Opcional)</span></label>
          <input id="pdv-email" {...FIELDS.createManualOrder.email} className={`${inputCls} mt-2`} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Endereço de E-mail" inputMode="email" />
        </div>

        <div className={cardCls}>
          <p className="font-display text-lg font-black">Agendar pedido <span className="text-base font-semibold text-[var(--dim)]">(Opcional)</span></p>
          {showSchedule || scheduledAt ? (
            <div className="mt-2 flex gap-2">
              <input id="pdv-sched" aria-label="Data e hora do agendamento" type="datetime-local" className={inputCls} value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} />
              <button type="button" className="shrink-0 rounded-xl border border-[var(--border)] bg-white px-3 font-bold" onClick={() => { setScheduledAt(""); setShowSchedule(false); }}>Limpar</button>
            </div>
          ) : (
            <button type="button" className="mt-2 w-full rounded-xl border-2 border-teal-600 bg-white px-4 py-3 font-display font-bold text-teal-700" onClick={() => setShowSchedule(true)}>Agendar pedido</button>
          )}
        </div>

        <button type="button" className="w-full rounded-2xl bg-amber-500 px-4 py-4 font-display text-xl font-black text-white" onClick={() => itemsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })}>Adicionar Itens &gt;</button>
      </form>

      <div ref={itemsRef} className="mt-6 scroll-mt-4 grid gap-5 lg:grid-cols-[1fr_360px]">
        <div>
          <h4 className="font-display text-xl font-black">Itens do cardápio</h4>
          <p className="mt-1 text-sm text-[var(--dim)]">Toque nos itens para adicionar. Item com tamanho, sabores, adicionais ou complementos abre a tela de opções.</p>
          <div className="mt-3">{menu.categories.map((cat) => (<div key={cat.id} className="mb-5"><h5 className="font-display font-black text-[var(--dim)]">{cat.name}</h5><div className="mt-2 grid gap-2 sm:grid-cols-2">{cat.items.filter((item) => !item.deleted && (effectiveOrderType !== "mesa" || item.showTable)).map((item) => (<button key={item.id} type="button" aria-label={itemHasOptions(item) ? `Escolher opções de ${item.name}` : `Adicionar ${item.name} ao pedido`} onClick={() => { if (itemHasOptions(item)) setOptItem(item); else addSimple(item, 1); }} className="flex items-center justify-between gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-left"><span className="min-w-0"><span className="block truncate font-semibold">{item.name}</span><span className="text-sm text-[var(--dim)]">{fmt(item.priceCents)}{item.pdvId ? ` · PDV ${item.pdvId}` : ""}{itemHasOptions(item) ? " · tem opções" : ""}{!item.available ? " · pausado" : ""}{item.stockControlled && item.stock !== null ? ` · estoque ${item.stock}` : ""}</span></span><span className="flex items-center gap-1"><Plus size={16} />{qtyOf(item.id) ? <strong>{qtyOf(item.id)}</strong> : null}</span></button>))}</div></div>))}</div>
        </div>
        <form className="h-fit rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4" onSubmit={(e) => { e.preventDefault(); setErr(""); setMsg(""); if (lines.length === 0) { setErr("Adicione pelo menos um item — toque em Adicionar Itens e escolha no cardápio."); itemsRef.current?.scrollIntoView({ behavior: "smooth" }); return; }
          if (!customerPhone.trim() || !customerName.trim()) { setErr("Telefone com DDD e nome do cliente são obrigatórios."); window.scrollTo({ top: 0, behavior: "smooth" }); return; }
          if (effectiveOrderType === "delivery" && (!neighborhood.trim() || !street.trim() || !streetNumber.trim())) { setErr("No Delivery, bairro/condomínio, rua e número são obrigatórios."); window.scrollTo({ top: 0, behavior: "smooth" }); return; }
          create.mutate(); }}>
          <h4 className="font-display font-black">Resumo do pedido</h4>
          <ul className="mt-2 space-y-1 text-sm">{lines.map((l) => (<li key={l.key} className="flex items-center justify-between gap-2"><span className="min-w-0"><span className="block font-semibold">{l.item.name}</span>{l.optionsText && <span className="block text-xs text-[var(--dim)]">{l.optionsText}</span>}</span><span className="flex items-center gap-1"><button type="button" aria-label={`Diminuir ${l.item.name}`} onClick={() => setLineQty(l, l.qty - 1)} className="flex h-7 w-7 items-center justify-center rounded-full border border-[var(--border)]"><Minus size={14} /></button><strong>{l.qty}</strong><button type="button" aria-label={`Aumentar ${l.item.name}`} onClick={() => setLineQty(l, l.qty + 1)} className="flex h-7 w-7 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--on-accent)]"><Plus size={14} /></button></span><span className="font-semibold">{fmt(l.unitPriceCents * l.qty)}</span></li>))}{lines.length === 0 && <li className="text-[var(--dim)]">Nenhum item ainda.</li>}</ul>
          <div className="mt-3 space-y-2">
            <div className="grid grid-cols-2 gap-2"><div><label htmlFor="pdv-source" className={labelCls}>Origem</label><select id="pdv-source" className={inputCls} value={source} onChange={(e) => setSource(e.target.value as typeof source)}><option value="balcao">Balcão</option><option value="mesa">Mesa</option><option value="telefone">Telefone</option><option value="ifood">iFood</option></select></div><div><label htmlFor="pdv-pay" className={labelCls}>Pagamento</label><select id="pdv-pay" className={inputCls} value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)}>{payOptions.map((o) => <option key={o}>{o}</option>)}</select></div></div>
            {(source === "mesa" || effectiveOrderType === "mesa") && (<div><label htmlFor="pdv-table" className={labelCls}>Mesa</label><select id="pdv-table" className={inputCls} value={tableId} onChange={(e) => setTableId(e.target.value)}><option value="">Selecione…</option>{(tables.data?.tables ?? []).map((tb) => <option key={tb.id} value={tb.id}>{tb.name}</option>)}</select></div>)}
            <div className="grid grid-cols-2 gap-2">{menu.store.couponsTextEnabled && (<div><label htmlFor="pdv-coupon" className={labelCls}>Cupom</label><input id="pdv-coupon" {...FIELDS.createManualOrder.couponCode} className={inputCls} value={couponCode} onChange={(e) => setCouponCode(e.target.value)} placeholder="Ex.: BEMVINDO10" /></div>)}{!menu.store.couponsTextEnabled && <p className="self-end pb-2 text-sm text-[var(--dim)]">Cupons de texto desligados em Cupons de Desconto.</p>}<div><label htmlFor="pdv-disc" className={labelCls}>Desconto manual (R$)</label><input id="pdv-disc" className={inputCls} value={discount} onChange={(e) => setDiscount(e.target.value)} placeholder="0,00" inputMode="decimal" /></div></div>
            {(parseBRL(discount) ?? 0) > 0 && menu.store.optionalFeatures.discountPasswordEnabled && (
              <div><label htmlFor="pdv-disc-pw" className={labelCls}>Senha para descontos (responsável)</label><input id="pdv-disc-pw" type="password" className={inputCls} value={discountPassword} onChange={(e) => setDiscountPassword(e.target.value)} autoComplete="off" /></div>
            )}
            <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" checked={includeFee} onChange={(e) => setIncludeFee(e.target.checked)} className="h-5 w-5 accent-[var(--accent)]" /> Cobrar taxa de entrega ({fmt(menu.store.deliveryFeeCents)})</label>
            <div><label htmlFor="pdv-notes" className={labelCls}>Observações</label><input id="pdv-notes" {...FIELDS.createManualOrder.notes} className={inputCls} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
          </div>
          <p className="mt-3 flex justify-between font-display text-lg font-black"><span>Subtotal</span><span>{fmt(subtotal)}</span></p>
          {err && <p role="alert" className="mt-2 text-sm font-semibold text-red-600">{err}</p>}{msg && <p role="status" className="mt-2 text-sm font-semibold text-emerald-600">{msg}</p>}
          <button type="submit" disabled={create.isPending} className={`${btnPrimary} mt-3 w-full py-3`}>{create.isPending ? "Criando…" : "Criar Pedido"}</button>
        </form>
      </div>
      {optItem && <OptionsSheet item={optItem} onClose={() => setOptItem(null)} onAdd={(sel, qty, note) => addWithOptions(optItem, sel, qty, note)} />}
    </section>
  );
}

function MesasTab({ storeId, onVerPedidos, onNovo }: { storeId: number; onVerPedidos?: () => void; onNovo?: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["tables", storeId], queryFn: () => api.listTables({ storeId }) });
  const comandas = useQuery({ queryKey: ["comandas", storeId], queryFn: () => api.getComandas({ storeId }) });
  const [name, setName] = useState(""); const [seats, setSeats] = useState("4"); const [err, setErr] = useState("");
  const [view, setView] = useState<"comandas" | "mapa" | "historico">("comandas");
  const [detailId, setDetailId] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30000); return () => clearInterval(t); }, []);
  const inv = () => { qc.invalidateQueries({ queryKey: ["tables", storeId] }); qc.invalidateQueries({ queryKey: ["comandas", storeId] }); qc.invalidateQueries({ queryKey: ["orders", storeId] }); };
  const save = useMutation({ mutationFn: async () => api.saveTable({ id: null, storeId, name: name.trim(), seats: Number(seats) || 4 }), onSuccess: () => { setName(""); inv(); }, onError: (e) => setErr(e instanceof Error ? e.message : "Erro ao salvar mesa.") });
  const setStatus = useMutation({ mutationFn: async (a: { id: number; status: "livre" | "ocupada" | "atendimento" }) => api.setTableStatus(a), onSuccess: inv });
  const closeComanda = useMutation({ mutationFn: async (tableId: number) => api.closeComanda({ tableId }), onSuccess: inv, onError: (e) => setErr(e instanceof Error ? e.message : "Erro ao fechar comanda.") });
  const del = useMutation({ mutationFn: async (id: number) => api.deleteTable({ id }), onSuccess: inv });
  const elapsed = (openedAt: string | null): string => {
    if (!openedAt) return "—";
    const mins = Math.max(0, Math.floor((now - new Date(openedAt).getTime()) / 60000));
    if (mins < 60) return `${mins}min`;
    const h = Math.floor(mins / 60); const m = mins % 60;
    return `${h}h${String(m).padStart(2, "0")}min`;
  };
  const openTables = (comandas.data?.tables ?? []).filter((t) => t.status !== "livre" || t.openOrders > 0);
  return (<section className="mt-5">
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" onClick={onVerPedidos} className="rounded-xl bg-teal-500 px-4 py-2 font-display font-bold text-white">Ver pedidos</button>
    </div>
    <div className="mt-3 grid gap-2">
      <button type="button" onClick={onNovo} className="rounded-xl bg-emerald-500 px-4 py-3 font-display text-lg font-black text-white">PDV / Abrir Mesa - Comanda</button>
      <button type="button" aria-pressed={view === "mapa"} onClick={() => setView(view === "mapa" ? "comandas" : "mapa")} className="rounded-xl bg-amber-500 px-4 py-3 font-display text-lg font-black text-white">Mapa de Mesas</button>
      <button type="button" aria-pressed={view === "historico"} onClick={() => setView(view === "historico" ? "comandas" : "historico")} className="rounded-xl bg-zinc-500 px-4 py-3 font-display text-lg font-black text-white">Histórico de mesas fechadas</button>
    </div>

    {view === "historico" && (
      <div className="mt-4">
        <h4 className="font-display text-lg font-black">Histórico de mesas fechadas</h4>
        <ul className="mt-2 space-y-1.5 text-sm">{(comandas.data?.history ?? []).map((h) => (<li key={h.id} className="flex flex-wrap justify-between gap-2 rounded-xl bg-[var(--surface)] px-3 py-2"><span><strong>{h.tableName}</strong> — {h.customerName} · pedido #{h.id}</span><span>{fmt(h.totalCents)} · {new Date(h.closedAt).toLocaleString("pt-BR")}</span></li>))}{(comandas.data?.history ?? []).length === 0 && <li className="text-[var(--dim)]">Nenhuma mesa fechada ainda. Ao fechar uma comanda, ela aparece aqui.</li>}</ul>
      </div>
    )}

    {view === "mapa" && (
      <div className="mt-4">
        <h4 className="font-display text-lg font-black">Mapa de Mesas</h4>
        <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4">{(comandas.data?.tables ?? []).map((t) => (<div key={t.id} className={`rounded-xl p-3 text-center font-display font-bold ${t.status === "livre" && t.openOrders === 0 ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-900 dark:text-emerald-100" : "bg-sky-700 text-white"}`}><p className="text-lg font-black">{t.name}</p><p className="text-xs">{t.status === "livre" && t.openOrders === 0 ? "Livre" : t.customerName || "Aberta"} · {t.seats} lug.</p>{(t.openOrders > 0) && <p className="text-xs">{fmt(t.totalCents)}</p>}</div>))}{(comandas.data?.tables ?? []).length === 0 && <p className="text-sm text-[var(--dim)]">Nenhuma mesa cadastrada.</p>}</div>
      </div>
    )}

    {view === "comandas" && (
      <div className="mt-4">
        {comandas.isPending && <p className="text-[var(--dim)]">Carregando comandas…</p>}
        <div className="grid gap-3 sm:grid-cols-2">
          {openTables.map((t) => (
            <article key={t.id} className="rounded-2xl bg-sky-700 p-4 text-white">
              <div className="flex items-start justify-between gap-2">
                <p className="font-display text-2xl font-black">{t.name}</p>
                <button type="button" aria-label={`Buscar detalhes da ${t.name}`} aria-expanded={detailId === t.id} onClick={() => setDetailId(detailId === t.id ? null : t.id)} className="flex h-9 w-9 items-center justify-center rounded-full bg-white/15"><Search size={17} /></button>
              </div>
              <p className="mt-0.5 font-semibold">{t.customerName || "—"}</p>
              <p className="mt-1">Tempo: {elapsed(t.openedAt)}</p>
              <p>Total: <strong>{fmt(t.totalCents)}</strong></p>
              {detailId === t.id && <p className="mt-1 text-sm opacity-90">{t.openOrders} pedido(s) em aberto nesta comanda · {t.seats} lugares · status: {t.status === "ocupada" ? "Ocupada" : "Em atendimento"}</p>}
              <button type="button" onClick={onNovo} className="mt-3 w-full rounded-xl bg-emerald-400 px-4 py-2.5 font-display text-lg font-black text-emerald-950">+ pedido</button>
              {t.openOrders > 0 && <button type="button" disabled={closeComanda.isPending} onClick={() => closeComanda.mutate(t.id)} className="mt-2 w-full rounded-xl bg-white/15 px-4 py-2 font-display font-bold text-white">Fechar comanda</button>}
            </article>
          ))}
        </div>
        {openTables.length === 0 && !comandas.isPending && <p className="text-[var(--dim)]">Nenhuma mesa/comanda aberta agora. Toque em “PDV / Abrir Mesa - Comanda” para abrir a primeira.</p>}
      </div>
    )}

    <h4 className="mt-8 font-display text-lg font-black">Cadastrar e gerenciar mesas</h4>
    <form className="mt-2 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (!name.trim()) { setErr("Digite o nome/número da mesa."); return; } setErr(""); save.mutate(); }}><input aria-label="Nome da nova mesa" {...FIELDS.saveTable.name} className={inputCls + " max-w-48"} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Mesa 1" /><input aria-label="Lugares da mesa" type="number" {...FIELDS.saveTable.seats} className={inputCls + " max-w-28"} value={seats} onChange={(e) => setSeats(e.target.value)} /><button type="submit" disabled={save.isPending} className={btnPrimary}><Plus size={16} /> Mesa</button></form>
    {err && <p role="alert" className="mt-2 text-sm font-semibold text-red-600">{err}</p>}
    {q.isPending && <p className="mt-4 text-[var(--dim)]">Carregando mesas…</p>}
    <div className="mt-4 grid gap-3 sm:grid-cols-3">{(q.data?.tables ?? []).map((tb) => (<article key={tb.id} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4"><div className="flex items-start justify-between"><h3 className="font-display text-lg font-black">{tb.name}</h3><button type="button" aria-label={`Excluir ${tb.name}`} onClick={() => del.mutate(tb.id)} className="text-[var(--dim)]"><Trash2 size={16} /></button></div><p className="text-sm text-[var(--dim)]">{tb.seats} lugares</p><p className={`mt-2 inline-block rounded-full px-2.5 py-1 text-xs font-bold ${tb.status === "livre" ? "bg-emerald-100 text-emerald-800" : tb.status === "ocupada" ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-800"}`}>{tb.status === "livre" ? "Livre" : tb.status === "ocupada" ? "Ocupada" : "Em atendimento"}</p><div className="mt-3 flex flex-wrap gap-1.5">{(["livre", "ocupada", "atendimento"] as const).map((s) => (<button key={s} type="button" onClick={() => setStatus.mutate({ id: tb.id, status: s })} className="rounded-full border border-[var(--border)] px-2.5 py-1 text-xs font-bold">{s === "livre" ? "Liberar" : s === "ocupada" ? "Ocupar" : "Atender"}</button>))}</div></article>))}{(q.data?.tables ?? []).length === 0 && !q.isPending && <p className="text-[var(--dim)]">Nenhuma mesa cadastrada. Crie a primeira acima — depois use o PDV com origem “Mesa”.</p>}</div>
  </section>);
}
function CaixaTab({ store }: { store: Store }) {
  const storeId = store.id;
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["cash", storeId], queryFn: () => api.getCash({ storeId }) });
  const [typeFilter, setTypeFilter] = useState<"todos" | "delivery" | "retirada" | "express" | "mesa">("todos");
  const detail = useQuery({ queryKey: ["cash-detail", storeId, typeFilter], queryFn: () => api.getCashDetail({ storeId, orderType: typeFilter }) });
  const [showAuto, setShowAuto] = useState(false);
  const [showOp, setShowOp] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [opening, setOpening] = useState("100,00");
  const [closing, setClosing] = useState("");
  const [amount, setAmount] = useState("");
  const [desc, setDesc] = useState("");
  const [mtype, setMtype] = useState<"entrada" | "saida" | "sangria" | "suprimento">("sangria");
  const [err, setErr] = useState("");
  const [ok, setOk] = useState("");
  const inv = () => { qc.invalidateQueries({ queryKey: ["cash", storeId] }); qc.invalidateQueries({ queryKey: ["cash-detail", storeId] }); };
  const onErr = (fallback: string) => (e: unknown) => { setOk(""); setErr(e instanceof Error ? e.message : fallback); };
  const open = useMutation({ mutationFn: async () => api.openCash({ storeId, openingCents: parseBRL(opening) ?? 0 }), onSuccess: () => { setErr(""); setOk("Caixa aberto."); inv(); }, onError: onErr("Erro ao abrir caixa.") });
  const close = useMutation({ mutationFn: async () => api.closeCash({ storeId, closingCents: parseBRL(closing) ?? 0, notes: "" }), onSuccess: () => { setErr(""); setOk("Caixa fechado."); setClosing(""); inv(); }, onError: onErr("Erro ao fechar caixa.") });
  const add = useMutation({ mutationFn: async () => api.addCashMovement({ storeId, type: mtype, amountCents: parseBRL(amount) ?? 0, description: desc.trim(), paymentMethod: "" }), onSuccess: () => { setErr(""); setOk("Operação lançada no caixa."); setAmount(""); setDesc(""); inv(); }, onError: onErr("Erro ao registrar.") });
  const autoOpen = useMutation({ mutationFn: async (mode: "manual" | "automatica") => api.setCashAutoOpen({ storeId, mode }), onSuccess: (r) => { setErr(""); setOk(r.mode === "automatica" ? "Abertura automática ligada: o caixa abre às 06:00 ao consultar esta tela." : "Abertura automática desligada: você abre o caixa na mão."); inv(); qc.invalidateQueries({ queryKey: ["stores"] }); }, onError: onErr("Erro ao salvar a abertura automática.") });
  const isOpen = Boolean(q.data?.openSession);
  const autoMode = detail.data?.cashAutoOpen ?? store.optionalFeatures.cashAutoOpen;
  const s = detail.data?.summary;
  const drawer = detail.data?.cashInDrawerCents ?? 0;
  const todayLabel = new Date().toLocaleDateString("pt-BR");
  const openedLabel = s?.openedAt ? new Date(s.openedAt).toLocaleString("pt-BR") : "";
  const rows: { label: string; cents: number; strong?: boolean }[] = s ? [
    { label: "Valor de abertura", cents: s.openingCents },
    { label: "Vendas em dinheiro", cents: s.cashCents },
    { label: "Dinheiro em caixa no fechamento", cents: drawer, strong: true },
    { label: "Vendas em Cartão Crédito", cents: s.creditCents },
    { label: "Vendas em Cartão Débito", cents: s.debitCents },
    { label: "Vendas em Vale Refeição/Alimentação", cents: s.voucherCents },
    { label: "Vendas por PIX", cents: s.pixCents },
    { label: "Vendas por Pagamento Online", cents: s.onlineCents },
    { label: "Vendas iFood Online", cents: s.ifoodCents },
    { label: "99Food - Pago", cents: s.ninetyNineCents },
    { label: "Vendas Fiado", cents: s.fiadoCents },
    ...(s.otherCents > 0 ? [{ label: "Vendas em outras formas", cents: s.otherCents }] : []),
    { label: "Total de Vendas", cents: s.totalSalesCents, strong: true },
    { label: "Total de Vendas Delivery", cents: s.deliverySalesCents, strong: true },
    { label: "Total de Vendas Retirada", cents: s.pickupSalesCents, strong: true },
    { label: "Total de Vendas Mesa", cents: s.tableSalesCents, strong: true },
    { label: `Agendados${s.scheduledCount ? ` (${s.scheduledCount})` : ""}`, cents: s.scheduledCents },
    { label: `Total de Cancelados${s.cancelledCount ? ` (${s.cancelledCount})` : ""}`, cents: s.cancelledCents },
    { label: "Incentivos iFood", cents: s.ifoodIncentivesCents },
    { label: "Descontos", cents: s.discountsCents },
    { label: "Repasses Motoboys", cents: s.courierPayoutsCents },
  ] : [];
  const exportCsv = () => {
    if (!s) return;
    const brl = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");
    const lines = [
      `Controle de Caixa — ${store.name} — Vendas do Dia ${todayLabel}${openedLabel ? ` — abertura em ${openedLabel}` : ""}`,
      "Item;Valor (R$)",
      ...rows.map((r) => `${r.label};${brl(r.cents)}`),
    ];
    const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `caixa-${todayLabel.replace(/\//g, "-")}.csv`; a.click();
    URL.revokeObjectURL(url);
  };
  const emailHref = s ? `mailto:${encodeURIComponent(store.email)}?subject=${encodeURIComponent(`Caixa do dia ${todayLabel} — ${store.name}`)}&body=${encodeURIComponent([`Vendas do Dia ${todayLabel} — ${store.name}`, ...rows.map((r) => `${r.label}: ${fmt(r.cents)}`)].join("\n"))}` : "#";
  const cardCls = "rounded-3xl border border-[#e7e7e0] bg-white p-4 shadow-sm";
  const expandBtn = (openState: boolean, toggle: () => void, label: string) => (
    <button type="button" aria-expanded={openState} onClick={toggle} className="mx-auto block text-base font-semibold text-[#1d9bf0] underline underline-offset-2">
      {openState ? "recolher" : "expandir"}<span className="sr-only"> {label}</span>
    </button>
  );
  return (
    <section className="mt-5 space-y-4">
      {err && <p role="alert" className="rounded-xl bg-red-50 px-3 py-2.5 text-sm font-semibold text-red-700">{err}</p>}
      {ok && <p role="status" className="rounded-xl bg-emerald-50 px-3 py-2.5 text-sm font-semibold text-emerald-800">{ok}</p>}

      {/* Abertura automática + Histórico de Caixa */}
      <div className={cardCls}>
        <h3 className="text-center font-display text-2xl font-black">Abertura automática</h3>
        {expandBtn(showAuto, () => setShowAuto((v) => !v), "Abertura automática")}
        {showAuto && (
          <div className="mt-3 space-y-3">
            <p className="text-sm text-[#5c6b62]">Ligada, o caixa abre sozinho às <strong>06:00</strong> (valor de abertura R$ 0,00) na primeira vez que você consultar o caixa no dia — se já houve caixa hoje, não reabre. Desligada, você abre na mão com o valor que quiser. O fechamento é sempre manual, contando o dinheiro.</p>
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="Abertura automática do caixa">
              <button type="button" disabled={autoOpen.isPending} onClick={() => autoOpen.mutate("automatica")} className={`rounded-xl px-3 py-3 font-display font-black ${autoMode === "automatica" ? "bg-emerald-600 text-white" : "border border-[#d8d8d2] bg-white"}`}>Automática às 06:00</button>
              <button type="button" disabled={autoOpen.isPending} onClick={() => autoOpen.mutate("manual")} className={`rounded-xl px-3 py-3 font-display font-black ${autoMode === "manual" ? "bg-[#2c3e50] text-white" : "border border-[#d8d8d2] bg-white"}`}>Manual (eu abro)</button>
            </div>
            <p className="text-sm font-semibold">Agora: {autoMode === "automatica" ? "automática às 06:00" : "manual"}</p>
          </div>
        )}
        <button type="button" onClick={() => { setShowHistory((v) => !v); }} aria-expanded={showHistory} className="mt-3 w-full rounded-xl bg-[#24425c] px-4 py-3.5 font-display text-lg font-bold text-white">Histórico de Caixa</button>
        {showHistory && (
          <ul className="mt-3 space-y-1.5 text-sm">
            {(detail.data?.sessions ?? []).map((sess) => (
              <li key={sess.id} className="flex flex-wrap justify-between gap-2 rounded-xl bg-[#f6f6f3] px-3 py-2.5">
                <span>Caixa #{sess.id} — aberto em {new Date(sess.openedAt).toLocaleString("pt-BR")}{sess.closedAt ? ` · fechado em ${new Date(sess.closedAt).toLocaleString("pt-BR")}` : " · ABERTO"}{sess.notes ? ` · ${sess.notes}` : ""}</span>
                <span className="font-semibold">Abertura {fmt(sess.openingCents)}{sess.closingCents != null ? ` · Contado ${fmt(sess.closingCents)}` : ""}</span>
              </li>
            ))}
            {(detail.data?.sessions ?? []).length === 0 && <li className="text-[#5c6b62]">Nenhuma sessão de caixa ainda.</li>}
          </ul>
        )}
      </div>

      {/* O Caixa está Aberto/Fechado */}
      <div className={cardCls}>
        <h3 className="text-center font-display text-2xl font-black">O Caixa está <span className={isOpen ? "text-teal-500" : "text-red-600"}>{isOpen ? "Aberto" : "Fechado"}</span></h3>
        {q.isPending ? <p className="mt-2 text-center text-sm text-[#5c6b62]">Consultando o caixa…</p> : isOpen ? (
          <form className="mt-3 space-y-3" onSubmit={(e) => { e.preventDefault(); setErr(""); if (parseBRL(closing) === null) { setErr("Digite o valor contado para fechar o caixa."); return; } close.mutate(); }}>
            <p className="text-center text-sm text-[#5c6b62]">Aberto desde {q.data?.openSession ? new Date(q.data.openSession.openedAt).toLocaleString("pt-BR") : ""} · abertura {fmt(q.data?.openSession?.openingCents ?? 0)} · esperado em dinheiro na gaveta <strong className="text-[#14201b]">{fmt(drawer)}</strong></p>
            <div>
              <label htmlFor="cash-closing" className={labelCls}>Valor contado na gaveta (R$)</label>
              <input id="cash-closing" className={inputCls} value={closing} onChange={(e) => setClosing(e.target.value)} placeholder="Ex.: 250,00" inputMode="decimal" />
              {closing && parseBRL(closing) !== null && <p className="mt-1 text-sm font-semibold">Diferença para o esperado: {fmt((parseBRL(closing) ?? 0) - drawer)}</p>}
            </div>
            <button type="submit" disabled={close.isPending} className="w-full rounded-xl bg-[#e5483f] px-4 py-3.5 font-display text-lg font-bold text-white disabled:opacity-50">{close.isPending ? "Fechando…" : "Fechar Caixa"}</button>
          </form>
        ) : (
          <form className="mt-3 space-y-3" onSubmit={(e) => { e.preventDefault(); setErr(""); if (parseBRL(opening) === null) { setErr("Digite o valor de abertura do caixa."); return; } open.mutate(); }}>
            <div>
              <label htmlFor="cash-opening" className={labelCls}>Valor de abertura (R$)</label>
              <input id="cash-opening" className={inputCls} value={opening} onChange={(e) => setOpening(e.target.value)} placeholder="Ex.: 100,00" inputMode="decimal" />
            </div>
            <button type="submit" disabled={open.isPending} className="w-full rounded-xl bg-emerald-600 px-4 py-3.5 font-display text-lg font-bold text-white disabled:opacity-50">{open.isPending ? "Abrindo…" : "Abrir Caixa"}</button>
          </form>
        )}
      </div>

      {/* Lançar Operação */}
      <div className={cardCls}>
        <h3 className="text-center font-display text-2xl font-black">Lançar Operação</h3>
        {expandBtn(showOp, () => setShowOp((v) => !v), "Lançar Operação")}
        {showOp && (
          isOpen ? (
            <form className="mt-3 space-y-3" onSubmit={(e) => { e.preventDefault(); setErr(""); if ((parseBRL(amount) ?? 0) <= 0) { setErr("Digite um valor válido para a operação."); return; } add.mutate(); }}>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="group" aria-label="Tipo de operação">
                {([["sangria", "Sangria"], ["suprimento", "Suprimento"], ["entrada", "Entrada"], ["saida", "Saída"]] as const).map(([v, label]) => (
                  <button key={v} type="button" aria-pressed={mtype === v} onClick={() => setMtype(v)} className={`rounded-xl px-3 py-3 font-display font-black ${mtype === v ? "bg-[#24425c] text-white" : "border border-[#d8d8d2] bg-white"}`}>{label}</button>
                ))}
              </div>
              <p className="text-sm text-[#5c6b62]">Sangria/saída tira dinheiro da gaveta; suprimento/entrada coloca. Entra na conta do fechamento na hora.</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div><label htmlFor="cash-op-amount" className={labelCls}>Valor (R$)</label><input id="cash-op-amount" className={inputCls} value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Ex.: 50,00" inputMode="decimal" /></div>
                <div><label htmlFor="cash-op-desc" className={labelCls}>Descrição</label><input id="cash-op-desc" {...FIELDS.addCashMovement.description} className={inputCls} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Ex.: troco, depósito…" /></div>
              </div>
              <button type="submit" disabled={add.isPending} className={`${btnPrimary} w-full py-3`}>{add.isPending ? "Lançando…" : "Lançar operação"}</button>
            </form>
          ) : <p className="mt-3 text-center text-sm font-semibold text-[#5c6b62]">Abra o caixa primeiro para lançar sangria ou suprimento.</p>
        )}
        {(q.data?.movements ?? []).length > 0 && (
          <ul className="mt-4 divide-y divide-[#eeeeea] rounded-2xl border border-[#e7e7e0] px-4">
            {(q.data?.movements ?? []).slice(0, 10).map((m) => (
              <li key={m.id} className="flex justify-between gap-2 py-2.5 text-sm">
                <span><strong className="capitalize">{m.type}</strong>{m.description ? ` — ${m.description}` : ""} <span className="text-[#5c6b62]">· {new Date(m.createdAt).toLocaleString("pt-BR")}</span></span>
                <strong className={m.type === "entrada" || m.type === "suprimento" ? "text-emerald-600" : "text-red-600"}>{m.type === "entrada" || m.type === "suprimento" ? "+" : "-"}{fmt(m.amountCents)}</strong>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Histórico de Hoje */}
      <div className={cardCls}>
        <h3 className="text-center font-display text-2xl font-black">Histórico de Hoje</h3>
        <div className="mt-3 rounded-2xl bg-[#f6f6f3] p-3">
          <label htmlFor="cash-type-filter" className="font-display font-bold">Filtrar por Tipo de Pedido</label>
          <select id="cash-type-filter" className="mt-1.5 w-full rounded-xl border border-[#d8d8d2] bg-white px-3 py-3 text-base font-semibold" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as typeof typeFilter)}>
            <option value="todos">Todos os Pedidos</option>
            <option value="delivery">Delivery</option>
            <option value="retirada">Retirada</option>
            <option value="express">Express</option>
            <option value="mesa">Mesa</option>
          </select>
        </div>

        <div id="caixa-print" className="mt-3 rounded-2xl bg-[#f6f6f3] p-3">
          <h4 className="text-center font-display text-xl font-black leading-tight">Vendas do Dia {todayLabel}{openedLabel ? <><br />{openedLabel.slice(11)}</> : null}</h4>
          <div className="mt-3 rounded-xl bg-white p-3">
            {openedLabel
              ? <p className="font-semibold">Abertura do caixa em: {openedLabel}</p>
              : <p className="font-semibold">Caixa ainda não aberto hoje.</p>}
            <div className="mt-2 flex justify-between border-b border-[#e7e7e0] pb-1 font-display font-black"><span>#</span><span>Valor</span></div>
            {detail.isPending && <p className="py-3 text-sm text-[#5c6b62]">Somando as vendas de hoje…</p>}
            <table className="w-full text-[15px]"><tbody>
              {rows.map((r) => (
                <tr key={r.label} className={`border-b border-[#eeeeea] last:border-0 ${r.strong ? "bg-[#f1f1ee]" : ""}`}>
                  <td className={`py-2 pr-2 ${r.strong ? "font-bold" : ""}`}>{r.label}</td>
                  <td className={`py-2 text-right ${r.strong ? "font-black" : "font-semibold"}`}>{fmt(r.cents)}</td>
                </tr>
              ))}
            </tbody></table>
            <p className="mt-2 text-xs text-[#5c6b62]">Dinheiro em caixa = abertura + vendas em dinheiro + entradas/suprimentos − saídas/sangrias. Express entra no total Delivery. Incentivos iFood só aparecem quando a integração iFood informar o subsídio — hoje R$ 0,00. Repasses somam a taxa cadastrada de cada motoboy nos pedidos despachados/entregues de hoje.</p>
            <div className="mt-4 flex flex-col items-center gap-2">
              <button type="button" onClick={() => { try { window.print(); } catch { /* aparelho sem janela de impressão */ } }} disabled={!s} className="w-40 rounded-lg bg-[#24425c] px-4 py-2.5 font-display font-bold text-white disabled:opacity-50">Imprimir</button>
              <button type="button" onClick={exportCsv} disabled={!s} className="w-40 rounded-lg bg-[#6ea8e1] px-4 py-2.5 font-display font-bold text-white disabled:opacity-50">Exportar</button>
              <a href={emailHref} aria-disabled={!s} className={`w-40 rounded-lg bg-[#24425c] px-4 py-2.5 text-center font-display font-bold text-white ${!s ? "pointer-events-none opacity-50" : ""}`}>Email</a>
              <p className="text-center text-xs text-[#5c6b62]">Email abre o aplicativo de e-mail do aparelho com o resumo pronto — envio automático ainda não está conectado.</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function RelatorioAnual({ storeId }: { storeId: number }) {
  const [year, setYear] = useState(() => new Date().getFullYear());
  const q = useQuery({ queryKey: ["annual-report", storeId, year], queryFn: () => api.getAnnualReport({ storeId, year }) });
  const d = q.data;
  const exportCsv = () => {
    if (!d) return;
    const brl = (cents: number) => (cents / 100).toFixed(2).replace(".", ",");
    const lines = [
      `Relatório Anual ${d.year} — ${d.storeName}`,
      "Mês;Faturamento (R$);Pedidos;Ticket médio (R$);Mensalidade paga (R$)",
      ...d.months.map((m) => `${m.label};${brl(m.totalCents)};${m.orders};${brl(m.avgTicketCents)};${brl(m.mensalidadePagaCents)}`),
      `Total do ano;${brl(d.totalCents)};${d.totalOrders};${brl(d.avgTicketCents)};${brl(d.totalMensalidadePagaCents)}`,
    ];
    const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `relatorio-anual-${d.year}.csv`; a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div className="mt-6">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-display text-lg font-black">Relatório Anual</h3>
        <span className="text-sm text-[var(--dim)]">para a declaração anual do lojista</span>
        <span className="ml-auto flex flex-wrap gap-2">
          <label className="sr-only" htmlFor="relatorio-ano">Ano do relatório</label>
          <select id="relatorio-ano" className={inputCls + " w-auto"} value={year} onChange={(e) => setYear(Number(e.target.value))}>
            {(d?.availableYears ?? [year]).map((y) => (<option key={y} value={y}>{y}</option>))}
          </select>
          <button type="button" onClick={() => { try { window.print(); } catch { /* aparelho sem janela de impressão */ } }} disabled={!d} className={btnGhost}><Printer size={16} /> Imprimir</button>
          <button type="button" onClick={exportCsv} disabled={!d} className={btnGhost}>Exportar CSV</button>
        </span>
      </div>
      {q.isPending && <p className="mt-2 text-sm text-[var(--dim)]">Calculando o ano…</p>}
      {q.isError && <p role="alert" className="mt-2 text-sm font-semibold text-red-600">Não foi possível carregar o relatório anual. Toque em outro ano ou recarregue a tela.</p>}
      {d && (
        <div id="relatorio-anual-print" className="mt-2 overflow-x-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
          <p className="px-4 pt-4 font-display text-base font-black">Relatório Anual {d.year} — {d.storeName}</p>
          <p className="px-4 pb-2 text-sm text-[var(--dim)]">Faturamento dos pedidos da loja, mês a mês (cancelados e recusados fora). Mensalidade MaiaFood paga por mês de referência.</p>
          <table className="w-full min-w-[560px] text-sm">
            <thead><tr className="bg-[var(--surface-alt)] text-left">
              <th className="px-4 py-2.5">Mês</th><th className="px-4 py-2.5 text-right">Faturamento</th><th className="px-4 py-2.5 text-right">Pedidos</th><th className="px-4 py-2.5 text-right">Ticket médio</th><th className="px-4 py-2.5 text-right">Mensalidade paga</th>
            </tr></thead>
            <tbody>
              {d.months.map((m) => (
                <tr key={m.month} className="border-t border-[var(--border)]">
                  <td className="px-4 py-2.5 font-semibold">{m.label}</td>
                  <td className="px-4 py-2.5 text-right font-bold">{fmt(m.totalCents)}</td>
                  <td className="px-4 py-2.5 text-right">{m.orders}</td>
                  <td className="px-4 py-2.5 text-right">{m.orders ? fmt(m.avgTicketCents) : "—"}</td>
                  <td className="px-4 py-2.5 text-right">{m.mensalidadePagaCents ? fmt(m.mensalidadePagaCents) : "—"}</td>
                </tr>
              ))}
              <tr className="border-t-2 border-[var(--border)] bg-[var(--surface-alt)]">
                <td className="px-4 py-3 font-black">Total do ano</td>
                <td className="px-4 py-3 text-right font-black">{fmt(d.totalCents)}</td>
                <td className="px-4 py-3 text-right font-black">{d.totalOrders}</td>
                <td className="px-4 py-3 text-right font-black">{d.totalOrders ? fmt(d.avgTicketCents) : "—"}</td>
                <td className="px-4 py-3 text-right font-black">{fmt(d.totalMensalidadePagaCents)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function RelatoriosTab({ storeId, view, setView }: { storeId: number; view: string; setView: (v: string) => void }) {
  // TODAS as consultas ficam ANTES de qualquer retorno condicional: com os
  // hooks depois do `if (q.isPending) return`, o React chamava mais hooks na
  // renderização seguinte à chegada dos dados e derrubava o app inteiro
  // (tela branca ao abrir Relatórios — achado na revisão botão por botão).
  const [search, setSearch] = useState("");
  const q = useQuery({ queryKey: ["reports", storeId], queryFn: () => api.getReports({ storeId }) });
  const detailQ = useQuery({ queryKey: ["reports-detail", storeId], queryFn: () => api.getReportsDetail({ storeId }) });
  const courierQ = useQuery({ queryKey: ["courier-report", storeId], queryFn: () => api.getCourierReport({ storeId }) });
  const reviewsQ = useQuery({ queryKey: ["store-reviews", storeId], queryFn: () => api.listStoreReviews({ storeId }) });
  if (q.isPending) return <p className="mt-5 text-[var(--dim)]">Calculando relatórios…</p>;
  if (!q.data) return <p className="mt-5 text-[var(--dim)]">Sem dados para relatórios ainda.</p>;
  const d = q.data; const maxDay = Math.max(1, ...d.last7.map((x) => x.totalCents));
  const det = detailQ.data;
  const menuItems: { key: string; label: string; icon: ReactNode }[] = [
    { key: "consultor", label: "Consultor IA", icon: <Bot size={22} /> },
    { key: "vendas", label: "Vendas", icon: <TrendingUp size={22} /> },
    { key: "dre", label: "Receitas e Despesas (DRE)", icon: <FileText size={22} /> },
    { key: "clientes", label: "Meus Clientes", icon: <Users size={22} /> },
    { key: "inativos", label: "Clientes sem pedir há 30 dias", icon: <Clock size={22} /> },
    { key: "fidelidade", label: "Adição pontos fidelidade", icon: <Gift size={22} /> },
    { key: "bairros", label: "Bairros/cidades", icon: <MapPin size={22} /> },
    { key: "avaliacoes", label: "Avaliações", icon: <Star size={22} /> },
    { key: "agendados", label: "Pedidos agendados", icon: <CalendarDays size={22} /> },
    { key: "motoboys", label: "Taxas de Motoboys", icon: <Bike size={22} /> },
    { key: "cupons", label: "Cupons e Links de Desconto", icon: <Ticket size={22} /> },
    { key: "inteligencia", label: "Inteligência de Dados", icon: <Sparkles size={22} /> },
    { key: "visitantes", label: "Número de Visitantes", icon: <Eye size={22} /> },
    { key: "fiado", label: "Fiado / À Receber", icon: <Wallet size={22} /> },
    { key: "itens-audit", label: "Itens editados ou removidos", icon: <Pencil size={22} /> },
    { key: "pagamento-audit", label: "Alterações de Formas de Pagamento", icon: <Calculator size={22} /> },
    { key: "materia-prima", label: "Custo matéria prima", icon: <ListChecks size={22} /> },
    { key: "anual", label: "Relatório Anual", icon: <BarChart3 size={22} /> },
    { key: "lucratividade", label: "Relatório de Lucratividade", icon: <Calculator size={22} /> },
  ];
  const norm = (v: string) => v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const filtered = menuItems.filter((i) => norm(i.label).includes(norm(search.trim())));
  const card = "rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4";
  const row = "flex flex-wrap justify-between gap-2 border-b border-[var(--border)] py-2 text-sm last:border-0";
  const empty = (text: string) => <p className="text-sm text-[var(--dim)]">{text}</p>;
  const stat = (value: string, label: string) => (
    <div className={card}><p className="font-display text-2xl font-black">{value}</p><p className="text-sm text-[var(--dim)]">{label}</p></div>
  );
  const detailLoading = detailQ.isPending ? <p className="text-sm text-[var(--dim)]">Calculando…</p> : detailQ.isError ? <p role="alert" className="text-sm font-semibold text-red-600">Não foi possível carregar este relatório. Volte e tente de novo.</p> : null;

  if (view === "menu") {
    return (
      <section className="mt-5">
        <div className="flex gap-2">
          <label className="sr-only" htmlFor="rel-busca">Buscar Funcionalidade</label>
          <input id="rel-busca" className={inputCls + " flex-1"} placeholder="Buscar Funcionalidade" value={search} onChange={(e) => setSearch(e.target.value)} />
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#17365d] text-white" aria-hidden="true"><Search size={20} /></span>
        </div>
        <div className="mt-4 space-y-2.5">
          {filtered.map((i) => (
            <button key={i.key} type="button" onClick={() => setView(i.key)} className="flex w-full items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-4 text-left shadow-sm">
              <span className="shrink-0">{i.icon}</span>
              <span className="flex-1 text-center font-display text-base font-bold sm:text-lg">{i.label}</span>
              <ChevronRight size={20} className="shrink-0 text-[var(--dim)]" />
            </button>
          ))}
          {filtered.length === 0 && empty("Nenhum relatório com esse nome. Limpe a busca para ver todos.")}
        </div>
      </section>
    );
  }

  return (
    <section className="mt-5">
      <div>
        {view === "consultor" && (det ? (
          <div className="space-y-3">
            <div className={card}>
              <p className="flex items-center gap-2 font-display font-black"><Bot size={20} /> Dicas para a sua loja</p>
              <p className="mt-1 text-sm text-[var(--dim)]">Geradas dos números reais da loja (pedidos, clientes, bairros e visitas). A conversa com o Consultor IA fica na tela Consultor IA do painel.</p>
              <ul className="mt-3 space-y-2 text-sm">{det.intelligence.insights.map((t) => <li key={t} className="rounded-xl bg-[var(--surface-alt)] px-3 py-2">{t}</li>)}</ul>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              {stat(fmt(d.weekCents), `Vendas nos últimos 7 dias · ${d.weekCount} pedidos`)}
              {stat(String(det.inactiveCustomers.length), "Clientes sem pedir há 30 dias")}
              {stat(String(det.visitors.last30), "Visitas ao cardápio em 30 dias")}
            </div>
          </div>
        ) : detailLoading)}

        {view === "vendas" && (
          <div>
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="rounded-2xl bg-[var(--ink)] p-4 text-[var(--on-ink)]"><p className="font-display text-2xl font-black">{fmt(d.todayCents)}</p><p className="text-sm opacity-80">Hoje · {d.todayCount} pedidos</p></div>
              {stat(fmt(d.weekCents), `Últimos 7 dias · ${d.weekCount} pedidos`)}
              {stat(fmt(d.avgTicketCents), "Ticket médio (7 dias)")}
              <div className={card}><p className="font-display text-2xl font-black flex items-center gap-2"><BarChart3 size={20} /> Vendas</p><p className="text-sm text-[var(--dim)]">Calculado dos pedidos reais da loja</p></div>
            </div>
            <h4 className="mt-6 font-display text-lg font-black">Últimos 7 dias</h4>
            <div className="mt-2 space-y-2">{d.last7.map((day) => (<div key={day.label} className="flex items-center gap-3 text-sm"><span className="w-24 shrink-0 font-semibold capitalize">{day.label}</span><span className="h-5 flex-1 overflow-hidden rounded-full bg-[var(--surface-alt)]"><span className="block h-full rounded-full bg-[var(--accent)]" style={{ width: `${Math.round((day.totalCents / maxDay) * 100)}%` }} /></span><span className="w-28 text-right font-bold">{fmt(day.totalCents)} · {day.count}</span></div>))}</div>
            <div className="mt-6 grid gap-4 md:grid-cols-3">
              <div className={card}><h4 className="font-display font-black">Por pagamento</h4><ul className="mt-2 space-y-1 text-sm">{d.byPayment.map((r) => (<li key={r.method} className="flex justify-between"><span>{r.method} ({r.count})</span><strong>{fmt(r.totalCents)}</strong></li>))}{d.byPayment.length === 0 && <li className="text-[var(--dim)]">Sem vendas no período.</li>}</ul></div>
              <div className={card}><h4 className="font-display font-black">Por origem</h4><ul className="mt-2 space-y-1 text-sm">{d.bySource.map((r) => (<li key={r.source} className="flex justify-between"><span className="capitalize">{r.source} ({r.count})</span><strong>{fmt(r.totalCents)}</strong></li>))}{d.bySource.length === 0 && <li className="text-[var(--dim)]">Sem vendas no período.</li>}</ul></div>
              <div className={card}><h4 className="font-display font-black">Itens mais vendidos</h4><ul className="mt-2 space-y-1 text-sm">{d.topItems.map((r) => (<li key={r.name} className="flex justify-between gap-2"><span className="truncate">{r.qty}x {r.name}</span><strong>{fmt(r.totalCents)}</strong></li>))}{d.topItems.length === 0 && <li className="text-[var(--dim)]">Sem itens vendidos ainda.</li>}</ul></div>
            </div>
          </div>
        )}

        {view === "dre" && (det ? (
          <div className={card}>
            <p className="text-sm text-[var(--dim)]">Mês atual: <strong className="capitalize">{det.dre.monthLabel}</strong> · pedidos cancelados/recusados fora. Despesas vêm das Contas a Pagar com vencimento no mês.</p>
            <div className="mt-2">
              <p className={row}><span>Receita de vendas ({det.dre.orders} pedidos)</span><strong>{fmt(det.dre.revenueCents)}</strong></p>
              <p className={row}><span className="text-[var(--dim)]">Mês anterior ({det.dre.prevOrders} pedidos)</span><span>{fmt(det.dre.prevRevenueCents)}</span></p>
              <p className={row}><span>Descontos dados</span><span>{fmt(det.dre.discountsCents)}</span></p>
              <p className={row}><span>Taxas de entrega recebidas</span><span>{fmt(det.dre.deliveryFeesCents)}</span></p>
              <p className={row}><span>Despesas pagas no mês</span><strong className="text-red-600">− {fmt(det.dre.expensesPaidCents)}</strong></p>
              <p className={row}><span>Mensalidade MaiaFood paga no mês</span><strong className="text-red-600">− {fmt(det.dre.mensalidadePaidCents)}</strong></p>
              <p className={row}><span className="font-display font-black">Resultado do mês</span><strong className={`font-display text-lg ${det.dre.resultCents >= 0 ? "text-emerald-700" : "text-red-600"}`}>{fmt(det.dre.resultCents)}</strong></p>
              <p className={row}><span>Despesas ainda em aberto no mês</span><span>{fmt(det.dre.expensesOpenCents)}</span></p>
              <p className={row}><span>À receber em aberto</span><span>{fmt(det.dre.receivablesOpenCents)}</span></p>
            </div>
            <h4 className="mt-4 font-display font-black">Despesas do mês por categoria</h4>
            {det.dre.expenseCategories.length ? det.dre.expenseCategories.map((c) => <p key={c.category} className={row}><span>{c.category} ({c.count})</span><strong>{fmt(c.totalCents)}</strong></p>) : empty("Nenhuma despesa lançada com vencimento neste mês. Lance em Contas a Pagar e Receber.")}
          </div>
        ) : detailLoading)}

        {view === "clientes" && (det ? (
          <div className={card}>
            <p className="text-sm text-[var(--dim)]">{det.customers.length} cliente(s) cadastrado(s), ordenados por quanto já gastaram.</p>
            <div className="mt-2">{det.customers.length ? det.customers.map((c) => (
              <p key={c.id} className={row}><span><strong>{c.name}</strong>{c.phone ? ` · ${c.phone}` : ""}{c.neighborhood ? ` · ${c.neighborhood}` : ""}<span className="block text-[var(--dim)]">{c.totalOrders} pedido(s) · {c.points} pontos · cashback {fmt(c.cashbackCents)}{c.daysSinceLastOrder !== null ? ` · último pedido há ${c.daysSinceLastOrder} dia(s)` : " · ainda não pediu"}</span></span><strong>{fmt(c.totalSpentCents)}</strong></p>
            )) : empty("Nenhum cliente cadastrado ainda. Clientes entram pelo PDV, pelo pedido online e pela tela Fidelidade / Cashback.")}</div>
          </div>
        ) : detailLoading)}

        {view === "inativos" && (det ? (
          <div className={card}>
            <p className="text-sm text-[var(--dim)]">Clientes cujo último pedido foi há 30 dias ou mais (ou que nunca pediram). Use Disparos WhatsApp com um cupom para reativar.</p>
            <div className="mt-2">{det.inactiveCustomers.length ? det.inactiveCustomers.map((c) => (
              <p key={c.id} className={row}><span><strong>{c.name}</strong>{c.phone ? ` · ${c.phone}` : ""}<span className="block text-[var(--dim)]">{c.totalOrders} pedido(s) · já gastou {fmt(c.totalSpentCents)}</span></span><strong>{c.daysSinceLastOrder === null ? "nunca pediu" : `${c.daysSinceLastOrder} dias`}</strong></p>
            )) : empty("Nenhum cliente parado há 30 dias. Todo mundo pediu recentemente.")}</div>
          </div>
        ) : detailLoading)}

        {view === "fidelidade" && (det ? (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-3">
              {stat(String(det.loyalty.totalPointsBalance), "Pontos em saldo dos clientes")}
              {stat(fmt(det.loyalty.totalCashbackCents), "Cashback em saldo")}
              {stat(String(det.loyalty.addedPoints), `Pontos ganhos em pedidos · ${det.loyalty.redeemedPoints} trocados · ${det.loyalty.adjustedPoints} de ajuste manual`)}
            </div>
            <div className={card}>
              <h4 className="font-display font-black">Últimas adições de pontos</h4>
              <div className="mt-2">{det.loyalty.additions.length ? det.loyalty.additions.map((a) => (
                <p key={a.id} className={row}><span><strong>{a.customerName}</strong>{a.phone ? ` · ${a.phone}` : ""}<span className="block text-[var(--dim)]">{a.reason || a.kind} · {new Date(a.createdAt).toLocaleDateString("pt-BR")}</span></span><strong className="text-emerald-700">+{a.pointsDelta} pontos</strong></p>
              )) : empty("Nenhum ponto adicionado ainda. Pontos entram quando um pedido de cliente cadastrado é entregue, ou por ajuste manual em Fidelidade / Cashback.")}</div>
            </div>
          </div>
        ) : detailLoading)}

        {view === "bairros" && (det ? (
          <div className={card}>
            <p className="text-sm text-[var(--dim)]">Pedidos de entrega por bairro (do endereço do pedido ou do cadastro do cliente).</p>
            <div className="mt-2">{det.neighborhoods.length ? det.neighborhoods.map((n) => (
              <p key={n.name} className={row}><span><strong>{n.name}</strong> · {n.orders} pedido(s)</span><strong>{fmt(n.totalCents)}</strong></p>
            )) : empty("Nenhum pedido de entrega ainda para montar o mapa de bairros.")}</div>
          </div>
        ) : detailLoading)}

        {view === "avaliacoes" && (
          <div className={card}>
            {reviewsQ.data && reviewsQ.data.ratingCount > 0 ? (
              <>
                <p className="flex items-center gap-2 font-display text-2xl font-black"><Star size={24} className="text-amber-500" fill="currentColor" /> {reviewsQ.data.ratingAvg?.toLocaleString("pt-BR", { minimumFractionDigits: 1 })} <span className="text-sm font-bold text-[var(--dim)]">· {reviewsQ.data.ratingCount} {reviewsQ.data.ratingCount === 1 ? "avaliação" : "avaliações"}</span></p>
                <ul className="mt-3 space-y-2">
                  {reviewsQ.data.reviews.map((r) => (
                    <li key={r.id} className="rounded-xl bg-[var(--surface-alt)] px-3 py-2 text-sm">
                      <span className="font-bold">{"★".repeat(r.stars)}{"☆".repeat(5 - r.stars)}</span> <strong>{r.customerName}</strong> · pedido #{r.orderId} · {new Date(r.createdAt).toLocaleDateString("pt-BR")}
                      {r.comment && <span className="block text-[var(--dim)]">“{r.comment}”</span>}
                    </li>
                  ))}
                </ul>
              </>
            ) : empty("Nenhuma avaliação ainda. Quando um pedido é entregue, o cliente avalia com estrelas na tela de acompanhamento — a nota média e os comentários aparecem aqui e no seu cardápio.")}
          </div>
        )}

        {view === "agendados" && (det ? (
          <div className={card}>
            <p className="text-sm text-[var(--dim)]">Pedidos com agendamento ainda em aberto. Eles também aparecem em Pedidos → Agendados.</p>
            <div className="mt-2">{det.scheduledOrders.length ? det.scheduledOrders.map((o) => (
              <p key={o.id} className={row}><span><strong>#{o.id} {o.customerName}</strong>{o.customerPhone ? ` · ${o.customerPhone}` : ""}<span className="block text-[var(--dim)]">Agendado: {o.scheduledAt} · {o.orderType} · {o.status}</span></span><strong>{fmt(o.totalCents)}</strong></p>
            )) : empty("Nenhum pedido agendado em aberto no momento.")}</div>
          </div>
        ) : detailLoading)}

        {view === "motoboys" && (
          <div className="grid gap-3 sm:grid-cols-2">
            {(courierQ.data?.couriers ?? []).map((c) => (
              <div key={c.id} className={card}>
                <p className="flex flex-wrap items-center gap-2 font-display font-black">{c.name}<span className={`rounded-full px-2.5 py-0.5 text-xs font-black ${c.active ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"}`}>{c.active ? "Ativo" : "Desativado"}</span>{c.pendingCount > 0 && <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-black text-amber-800">{c.pendingCount} em entrega agora</span>}</p>
                <ul className="mt-2 space-y-1 text-sm">
                  <li className="flex justify-between"><span>Entregas hoje</span><strong>{c.todayDeliveries}</strong></li>
                  <li className="flex justify-between"><span>Entregas no mês</span><strong>{c.monthDeliveries}</strong></li>
                  <li className="flex justify-between"><span>Valor entregue no mês</span><strong>{fmt(c.monthTotalCents)}</strong></li>
                  <li className="flex justify-between"><span>Taxa por entrega (cadastro)</span><strong>{c.feeCents > 0 ? fmt(c.feeCents) : "—"}</strong></li>
                  <li className="flex justify-between"><span>Taxas a pagar no mês</span><strong>{fmt(c.monthFeesCents)}</strong></li>
                </ul>
              </div>
            ))}
            {(courierQ.data?.couriers ?? []).length === 0 && empty("Nenhum motoboy cadastrado ainda. Cadastre em Configurações > Motoboys — as entregas despachadas para cada motoboy aparecem aqui.")}
          </div>
        )}

        {view === "cupons" && (det ? (
          <div className={card}>
            <p className="text-sm text-[var(--dim)]">Uso real de cada cupom nos pedidos da loja. Criar e editar cupons fica em Cupons de Desconto.</p>
            <div className="mt-2">{det.couponsReport.length ? det.couponsReport.map((c) => (
              <p key={c.id} className={row}><span><strong>{c.code}</strong> <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${c.active ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"}`}>{c.active ? "Ativo" : "Inativo"}</span><span className="block text-[var(--dim)]">{c.ordersWithCoupon} pedido(s) com o cupom · desconto dado {fmt(c.discountCents)}</span></span><strong>{fmt(c.revenueCents)}</strong></p>
            )) : empty("Nenhum cupom cadastrado ainda.")}</div>
          </div>
        ) : detailLoading)}

        {view === "inteligencia" && (det ? (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-3">
              {stat(det.intelligence.peakHour !== null ? `${det.intelligence.peakHour}h` : "—", `Horário de pico · ${det.intelligence.peakHourOrders} pedidos`)}
              {stat(det.intelligence.bestWeekday, `Dia mais forte · ${det.intelligence.bestWeekdayOrders} pedidos`)}
              {stat(`${det.intelligence.repeatRatePercent}%`, `Clientes que voltam (${det.intelligence.repeatCustomers} de ${det.intelligence.totalCustomersWithOrders})`)}
              {stat(`${det.intelligence.cancelRatePercent}%`, `Pedidos cancelados/recusados (${det.intelligence.cancelledOrders} de ${det.intelligence.totalOrdersAll})`)}
              {stat(det.intelligence.avgPrepMinutes !== null ? `${det.intelligence.avgPrepMinutes} min` : "—", "Tempo médio de preparo")}
              {stat(det.intelligence.avgDeliveryMinutes !== null ? `${det.intelligence.avgDeliveryMinutes} min` : "—", "Tempo médio de entrega (saiu → entregue)")}
              {stat(det.intelligence.conversionPercent !== null ? `${det.intelligence.conversionPercent}%` : "—", `Visitas que viram pedido online (30 dias) · ${det.intelligence.onlineOrders30d} pedidos`)}
            </div>
            <div className={card}>
              <h4 className="font-display font-black">Leitura dos dados</h4>
              <ul className="mt-2 space-y-2 text-sm">{det.intelligence.insights.map((t) => <li key={t} className="rounded-xl bg-[var(--surface-alt)] px-3 py-2">{t}</li>)}</ul>
            </div>
          </div>
        ) : detailLoading)}

        {view === "visitantes" && (det ? (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-4">
              {stat(String(det.visitors.today), `Visitas hoje · ${det.visitors.uniqueToday} aparelho(s)`)}
              {stat(String(det.visitors.last7), "Visitas nos últimos 7 dias")}
              {stat(String(det.visitors.last30), `Visitas em 30 dias · ${det.visitors.unique30} aparelho(s)`)}
              {stat(String(det.visitors.total), "Visitas desde o começo da contagem")}
            </div>
            <div className={card}>
              <h4 className="font-display font-black">Últimos 7 dias</h4>
              <div className="mt-2 space-y-2">{det.visitors.last7Days.map((day) => (
                <div key={day.label} className="flex items-center gap-3 text-sm"><span className="w-24 shrink-0 font-semibold capitalize">{day.label}</span><span className="h-5 flex-1 overflow-hidden rounded-full bg-[var(--surface-alt)]"><span className="block h-full rounded-full bg-[var(--accent)]" style={{ width: `${Math.round((day.visits / Math.max(1, ...det.visitors.last7Days.map((x) => x.visits))) * 100)}%` }} /></span><span className="w-16 text-right font-bold">{day.visits}</span></div>
              ))}</div>
              <p className="mt-3 text-sm text-[var(--dim)]">Conta cada abertura do link do cardápio pelo cliente (o mesmo aparelho conta de novo só depois de 30 minutos). A contagem começou quando este relatório entrou no ar.</p>
            </div>
          </div>
        ) : detailLoading)}

        {view === "fiado" && (det ? (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              {stat(fmt(det.fiado.ordersTotalCents), `Pedidos fiado/à receber em aberto (${det.fiado.orders.length})`)}
              {stat(fmt(det.fiado.receivablesOpenCents), "Contas à receber em aberto")}
            </div>
            <div className={card}>
              <h4 className="font-display font-black">Pedidos fiado em aberto</h4>
              <div className="mt-2">{det.fiado.orders.length ? det.fiado.orders.map((o) => (
                <p key={o.id} className={row}><span><strong>#{o.id} {o.customerName}</strong>{o.customerPhone ? ` · ${o.customerPhone}` : ""}<span className="block text-[var(--dim)]">{o.paymentMethod} · {o.status} · {new Date(o.createdAt).toLocaleDateString("pt-BR")}</span></span><strong>{fmt(o.totalCents)}</strong></p>
              )) : empty("Nenhum pedido fiado em aberto.")}</div>
              <h4 className="mt-4 font-display font-black">Contas à receber</h4>
              <div className="mt-2">{det.fiado.receivables.length ? det.fiado.receivables.map((b) => (
                <p key={b.id} className={row}><span>{b.description}{b.dueDate ? ` · vence ${b.dueDate}` : ""}</span><strong className={b.paid ? "text-emerald-700" : ""}>{fmt(b.amountCents)}{b.paid ? " · recebido" : ""}</strong></p>
              )) : empty("Nenhuma conta à receber lançada. Lance em Contas a Pagar e Receber.")}</div>
            </div>
          </div>
        ) : detailLoading)}

        {view === "itens-audit" && (det ? (
          <div className={card}>
            <p className="text-sm text-[var(--dim)]">Histórico de itens criados, editados, pausados, excluídos e restaurados no cardápio (a partir da entrada deste relatório).</p>
            <div className="mt-2">{det.itemAudit.length ? det.itemAudit.map((a) => (
              <p key={a.id} className={row}><span><strong className="capitalize">{a.action}</strong> — {a.detail}</span><span className="text-[var(--dim)]">{new Date(a.createdAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</span></p>
            )) : empty("Nenhuma alteração de item registrada ainda. Edite um item em Editar Cardápio e ela aparece aqui.")}</div>
          </div>
        ) : detailLoading)}

        {view === "pagamento-audit" && (det ? (
          <div className={card}>
            <p className="text-sm text-[var(--dim)]">Histórico de alterações nas formas de pagamento aceitas e na chave PIX da loja (o valor da chave nunca é registrado).</p>
            <div className="mt-2">{det.paymentAudit.length ? det.paymentAudit.map((a) => (
              <p key={a.id} className={row}><span><strong className="capitalize">{a.action}</strong> — {a.detail}</span><span className="text-[var(--dim)]">{new Date(a.createdAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</span></p>
            )) : empty("Nenhuma alteração de forma de pagamento registrada ainda. Mude em Configurações e ela aparece aqui.")}</div>
          </div>
        ) : detailLoading)}

        {view === "materia-prima" && (det ? (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              {stat(fmt(det.rawMaterialsReport.stockValueCents), "Valor parado em estoque de insumos")}
              {stat(fmt(det.rawMaterialsReport.consumedCostCents), "Custo consumido nas vendas (ficha técnica)")}
            </div>
            <div className={card}>
              <div>{det.rawMaterialsReport.materials.length ? det.rawMaterialsReport.materials.map((m) => (
                <p key={m.id} className={row}><span><strong>{m.name}</strong> · {fmt(m.costCents)}/{m.unit}{m.lowStock ? <span className="ml-2 rounded-full bg-red-100 px-2 py-0.5 text-xs font-black text-red-800">estoque baixo</span> : null}<span className="block text-[var(--dim)]">Estoque: {m.stockMilli === null ? "sem controle" : `${(m.stockMilli / 1000).toLocaleString("pt-BR")} ${m.unit}`} · entra em {m.usedInItems} item(ns) · consumido {(m.consumedMilli / 1000).toLocaleString("pt-BR")} {m.unit}</span></span><strong>{fmt(m.consumedCostCents)}</strong></p>
              )) : empty("Nenhum insumo cadastrado. Cadastre em Estoque → Meus Insumos e monte a ficha técnica dos itens.")}</div>
            </div>
          </div>
        ) : detailLoading)}

        {view === "anual" && <RelatorioAnual storeId={storeId} />}

        {view === "lucratividade" && (
          <div className={card}>
            <p className="text-sm text-[var(--dim)]">Usa o <strong>Custo do item</strong> cadastrado no formulário de cada item. Receita {fmt(d.profitabilityTotals.revenueCents)} · Custo {fmt(d.profitabilityTotals.costCents)} · <strong>Lucro {fmt(d.profitabilityTotals.profitCents)}</strong>{d.profitabilityTotals.itemsWithoutCost > 0 ? ` · ${d.profitabilityTotals.itemsWithoutCost} item(ns) vendidos sem custo cadastrado (lucro pode estar maior que o real)` : ""}</p>
            <ul className="mt-3 space-y-1.5 text-sm">{d.profitability.map((r) => (<li key={r.name} className="flex flex-wrap justify-between gap-2 border-b border-[var(--border)] pb-1.5 last:border-0"><span className="font-semibold">{r.qty}x {r.name}</span><span>Receita {fmt(r.revenueCents)} · Custo {fmt(r.costCents)} · <strong className={r.profitCents >= 0 ? "text-emerald-700" : "text-red-600"}>Lucro {fmt(r.profitCents)} ({r.marginPercent}%)</strong></span></li>))}{d.profitability.length === 0 && <li className="text-[var(--dim)]">Sem vendas ainda — cadastre o custo em Cardápio → Editar item e o lucro aparece aqui.</li>}</ul>
          </div>
        )}
      </div>
    </section>
  );
}

function CuponsTab({ storeId, store }: { storeId: number; store?: Store }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["coupons", storeId], queryFn: () => api.listCoupons({ storeId }) });
  const [code, setCode] = useState(""); const [dtype, setDtype] = useState<"percent" | "fixo" | "entrega_gratis">("percent"); const [dvalue, setDvalue] = useState("10"); const [minOrder, setMinOrder] = useState(""); const [expires, setExpires] = useState(""); const [maxUses, setMaxUses] = useState(""); const [err, setErr] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [copied, setCopied] = useState("");
  const inv = () => qc.invalidateQueries({ queryKey: ["coupons", storeId] });
  const save = useMutation({ mutationFn: async () => { let val = 0; if (dtype === "percent") val = Math.round((Number(dvalue.replace(",", ".")) || 0) * 100); else if (dtype === "fixo") val = parseBRL(dvalue) ?? 0; return api.saveCoupon({ id: null, storeId, code: code.trim(), discountType: dtype, discountValue: val, minOrderCents: parseBRL(minOrder) ?? 0, expiresAt: expires, maxUses: maxUses ? Number(maxUses) : null, active: true }); }, onSuccess: () => { setCode(""); setShowForm(false); inv(); }, onError: (e) => setErr(e instanceof Error ? e.message : "Erro ao salvar cupom.") });
  const del = useMutation({ mutationFn: async (id: number) => api.deleteCoupon({ id }), onSuccess: inv });
  const toggle = useMutation({ mutationFn: async (c: { id: number; code: string; discountType: "percent" | "fixo" | "entrega_gratis"; discountValue: number; minOrderCents: number; expiresAt: string; maxUses: number | null; active: boolean }) => api.saveCoupon({ id: c.id, storeId, code: c.code, discountType: c.discountType, discountValue: c.discountValue, minOrderCents: c.minOrderCents, expiresAt: c.expiresAt, maxUses: c.maxUses, active: !c.active }), onSuccess: inv });
  const [textEnabled, setTextEnabled] = useState(store?.couponsTextEnabled ?? true);
  const [showInactive, setShowInactive] = useState(store?.showInactiveCoupons ?? true);
  const saveOpts = useMutation({ mutationFn: async (a: { textEnabled: boolean; showInactive: boolean }) => api.saveStoreFlags({ storeId, loyaltyMode: store?.loyaltyMode ?? "desativado", couponsTextEnabled: a.textEnabled, showInactiveCoupons: a.showInactive }), onSuccess: () => qc.invalidateQueries({ queryKey: ["stores"] }) });
  const visible = (q.data?.coupons ?? []).filter((c) => showInactive || c.active);
  const switchRow = (title: string, desc: string, checked: boolean, onChange: (v: boolean) => void) => (
    <div className="flex items-center justify-between gap-3 py-3">
      <span><strong className="block">{title}</strong><span className="block text-sm text-[var(--dim)]">{desc}</span></span>
      <button type="button" role="switch" aria-checked={checked} aria-label={title} onClick={() => onChange(!checked)} className={`relative h-8 w-14 shrink-0 rounded-full transition-colors ${checked ? "bg-teal-600" : "bg-gray-300"}`}>
        <span className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all ${checked ? "left-7" : "left-1"}`} />
      </button>
    </div>
  );
  return (<section className="mt-5">
  <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
    <h3 className="font-display text-lg font-black">Opções</h3>
    <div className="divide-y divide-[var(--border)]">
      {switchRow("Permitir a utilização de cupons de texto", "Será exibido um campo para inserir o cupom no resumo do pedido", textEnabled, (v) => { setTextEnabled(v); saveOpts.mutate({ textEnabled: v, showInactive }); })}
      {switchRow("Exibir cupons de desconto inativos", "Exibe Cupons inativos na lista abaixo", showInactive, (v) => { setShowInactive(v); saveOpts.mutate({ textEnabled, showInactive: v }); })}
    </div>
    {!textEnabled && <p className="text-sm font-semibold text-amber-700">Cupom de texto desligado: o campo some da sacola do cliente e do PDV, e código digitado não vale. O link de desconto também para de aplicar.</p>}
  </div>
  <button type="button" onClick={() => setShowForm((v) => !v)} className="mt-4 w-full rounded-xl bg-green-600 px-4 py-3.5 font-display text-lg font-black text-white">Criar Novo Link / Cupom de Desconto</button>
  {showForm && (
  <form className="mt-3 grid gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); setErr(""); if (code.trim().length < 2) { setErr("Digite um código com pelo menos 2 letras."); return; } save.mutate(); }}>
  <div><label htmlFor="cp-code" className={labelCls}>Código do cupom</label><input id="cp-code" {...FIELDS.saveCoupon.code} className={inputCls} value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="BEMVINDO10" /></div>
  <div><label htmlFor="cp-type" className={labelCls}>Tipo</label><select id="cp-type" className={inputCls} value={dtype} onChange={(e) => setDtype(e.target.value as typeof dtype)}><option value="percent">Percentual %</option><option value="fixo">Valor fixo R$</option><option value="entrega_gratis">Entrega grátis</option></select></div>
  <div><label htmlFor="cp-value" className={labelCls}>{dtype === "percent" ? "Desconto (%)" : dtype === "fixo" ? "Desconto (R$)" : "Valor"}</label><input id="cp-value" className={inputCls} value={dtype === "entrega_gratis" ? "—" : dvalue} disabled={dtype === "entrega_gratis"} onChange={(e) => setDvalue(e.target.value)} inputMode="decimal" /></div>
  <div><label htmlFor="cp-min" className={labelCls}>Pedido mínimo (R$)</label><input id="cp-min" className={inputCls} value={minOrder} onChange={(e) => setMinOrder(e.target.value)} placeholder="0,00" inputMode="decimal" /></div>
  <div><label htmlFor="cp-exp" className={labelCls}>Validade</label><input id="cp-exp" type="date" className={inputCls} value={expires} onChange={(e) => setExpires(e.target.value)} /></div>
  <div><label htmlFor="cp-max" className={labelCls}>Limite de usos</label><input id="cp-max" type="number" {...FIELDS.saveCoupon.maxUses} className={inputCls} value={maxUses} onChange={(e) => setMaxUses(e.target.value)} placeholder="Sem limite" /></div>
  <button type="submit" disabled={save.isPending} className={`${btnPrimary} sm:col-span-3`}><Ticket size={16} /> Salvar cupom e gerar link</button>{err && <p role="alert" className="text-sm font-semibold text-red-600 sm:col-span-3">{err}</p>}</form>)}
  <div className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
    <h3 className="text-center font-display text-xl font-black">Cupons Cadastrados</h3>
    {visible.length === 0 ? (
      <div className="py-6 text-center text-[var(--dim)]"><ListChecks size={28} className="mx-auto" /><p className="mt-1 font-semibold">Lista vazia</p></div>
    ) : (
    <div className="mt-3 space-y-2">{visible.map((c) => { const link = store ? couponFullLink(store.slug, c.code) : ""; const expired = c.expiresAt && c.expiresAt.slice(0, 10) < new Date().toISOString().slice(0, 10); return (<article key={c.id} className="rounded-2xl border border-[var(--border)] bg-[var(--surface-alt)] px-4 py-3">
      <div className="flex flex-wrap items-center gap-3"><strong className="font-display text-lg">{c.code}</strong><span className="text-sm text-[var(--dim)]">{c.discountType === "percent" ? `${(c.discountValue / 100).toLocaleString("pt-BR")}% de desconto` : c.discountType === "fixo" ? `${fmt(c.discountValue)} de desconto` : "Entrega grátis"} · mínimo {fmt(c.minOrderCents)} · usados {c.usedCount}{c.maxUses ? `/${c.maxUses}` : ""}{c.expiresAt ? ` · até ${c.expiresAt.split("-").reverse().join("/")}` : ""}</span><span className={`rounded-full px-2.5 py-1 text-xs font-bold ${expired ? "bg-red-100 text-red-800" : c.active ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"}`}>{expired ? "Vencido" : c.active ? "Ativo" : "Inativo"}</span>
      <span className="ml-auto flex gap-2"><button type="button" onClick={() => toggle.mutate(c)} className={btnGhost}>{c.active ? "Desativar" : "Ativar"}</button><button type="button" aria-label={`Excluir cupom ${c.code}`} onClick={() => del.mutate(c.id)} className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border)] text-[var(--dim)]"><Trash2 size={16} /></button></span></div>
      {link && <div className="mt-2 flex flex-wrap items-center gap-2 text-sm"><span className="min-w-0 flex-1 truncate font-semibold text-teal-700">{link}</span>
        <button type="button" className="rounded-lg border border-[var(--border)] bg-white px-3 py-1.5 font-bold" onClick={() => { void copyTextToClipboard(link).then((ok) => setCopied(ok ? c.code : "")); }}>{copied === c.code ? "Link copiado!" : "Copiar link"}</button>
        <a className="rounded-lg bg-green-600 px-3 py-1.5 font-bold text-white" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(`Use o cupom ${c.code} e peça pelo link: ${link}`)}`}>Enviar no WhatsApp</a></div>}
    </article>); })}</div>)}
  </div></section>);
}

function FidelidadeTab({ storeId, store }: { storeId: number; store: Store }) {
  const [mode, setMode] = useState<"desativado" | "fidelidade" | "cashback">(store.loyaltyMode);
  const [cashbackPercent, setCashbackPercent] = useState(String(store.cashbackPercent));
  const [modeSaved, setModeSaved] = useState(false);
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["customers", storeId], queryFn: () => api.listCustomers({ storeId }) });
  const [name, setName] = useState(""); const [phone, setPhone] = useState(""); const [err, setErr] = useState("");
  const inv = () => qc.invalidateQueries({ queryKey: ["customers", storeId] });
  const save = useMutation({ mutationFn: async () => api.saveCustomer({ id: null, storeId, name: name.trim(), phone: phone.trim() }), onSuccess: () => { setName(""); setPhone(""); inv(); }, onError: (e) => setErr(e instanceof Error ? e.message : "Erro ao cadastrar.") });
  const adj = useMutation({ mutationFn: async (a: { id: number; pointsDelta: number; cashbackDeltaCents: number }) => api.adjustCustomerBalance(a), onSuccess: inv });
  const del = useMutation({ mutationFn: async (id: number) => api.deleteCustomer({ id }), onSuccess: inv });
  return (<section className="mt-5">
  <form className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4" onSubmit={(e) => { e.preventDefault(); setModeSaved(false); api.saveStoreFlags({ storeId, loyaltyMode: mode, couponsTextEnabled: store.couponsTextEnabled, showInactiveCoupons: store.showInactiveCoupons, cashbackPercent: Math.max(0, Math.min(50, Number(cashbackPercent) || 0)) }).then(() => { setModeSaved(true); qc.invalidateQueries({ queryKey: ["stores"] }); qc.invalidateQueries({ queryKey: ["menu", storeId] }); }).catch(() => setErr("Não foi possível salvar.")); }}>
    <div className="grid gap-2" role="radiogroup" aria-label="Modo Fidelidade/Cashback">
      {([["desativado", "Fidelidade/cashback desativado"], ["fidelidade", "Modo fidelidade ativo"], ["cashback", "Modo cashback ativo"]] as const).map(([v, label]) => (
        <label key={v} className={`flex cursor-pointer items-center gap-3 rounded-xl border px-4 py-3 font-display font-bold ${mode === v ? "border-teal-700 bg-teal-700 text-white" : "border-[var(--border)] bg-white"}`}><input type="radio" name="loyalty-mode" checked={mode === v} onChange={() => setMode(v)} className="h-5 w-5 shrink-0 accent-teal-600" />{label}</label>
      ))}
    </div>
    {mode === "desativado" && <p className="mt-3 text-sm text-[var(--dim)]">Nada é creditado e o cliente não vê pontos nem cashback na sacola. Saldos antigos ficam guardados e voltam se você reativar.</p>}
    {mode === "fidelidade" && <p className="mt-3 text-sm text-[var(--dim)]">O cliente ganha <strong>pontos</strong> em cada pedido entregue (regras e recompensas logo abaixo) e troca por desconto na sacola. Cashback não é creditado neste modo.</p>}
    {mode === "cashback" && (
      <div className="mt-3">
        <label htmlFor="fid-cashback-percent" className={labelCls}>Cashback por compra (%)</label>
        <input id="fid-cashback-percent" type="number" min={0} max={50} className={inputCls + " max-w-40"} value={cashbackPercent} onChange={(e) => setCashbackPercent(e.target.value)} />
        <p className="mt-1 text-sm text-[var(--dim)]">Cada pedido entregue devolve esse % em saldo para o cliente, que usa como desconto no próximo pedido, direto na sacola. Pontos não são creditados neste modo.</p>
      </div>
    )}
    <button type="submit" className="mt-4 w-full rounded-xl bg-[#1d3557] px-4 py-3.5 font-display text-lg font-black text-white">Salvar</button>
    {modeSaved && <p role="status" className="mt-2 text-sm font-semibold text-emerald-600">Salvo! Já vale para os próximos pedidos.</p>}
  </form>
  {mode === "fidelidade" && <LoyaltyPointsAdmin storeId={storeId} store={store} />}
  <h3 className="mt-6 font-display text-lg font-black">Clientes cadastrados</h3>
  <form className="mt-2 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); setErr(""); if (!name.trim()) { setErr("Digite o nome do cliente."); return; } save.mutate(); }}><input aria-label="Nome do novo cliente" {...FIELDS.saveCustomer.name} className={inputCls + " max-w-64"} value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome do cliente" /><input aria-label="Telefone do novo cliente" {...FIELDS.saveCustomer.phone} className={inputCls + " max-w-52"} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Telefone / WhatsApp" /><button type="submit" disabled={save.isPending} className={btnPrimary}><Users size={16} /> Cadastrar cliente</button></form>{err && <p role="alert" className="mt-2 text-sm font-semibold text-red-600">{err}</p>}
  <div className="mt-4 space-y-2">{(q.data?.customers ?? []).map((c) => (<article key={c.id} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4"><div className="flex flex-wrap items-center gap-2"><strong className="font-display">{c.name}</strong><span className="text-sm text-[var(--dim)]">{c.phone} · {c.totalOrders} pedidos · {fmt(c.totalSpentCents)} gastos</span><button type="button" aria-label={`Excluir cliente ${c.name}`} onClick={() => del.mutate(c.id)} className="ml-auto text-[var(--dim)]"><Trash2 size={16} /></button></div><div className="mt-2 flex flex-wrap items-center gap-2 text-sm"><span className="rounded-full bg-[var(--surface-alt)] px-3 py-1.5 font-bold">{c.points} pontos</span><span className="rounded-full bg-emerald-100 px-3 py-1.5 font-bold text-emerald-800">Cashback {fmt(c.cashbackCents)}</span><button type="button" onClick={() => adj.mutate({ id: c.id, pointsDelta: 10, cashbackDeltaCents: 0 })} className="rounded-full border border-[var(--border)] px-3 py-1.5 font-bold">+10 pontos</button><button type="button" onClick={() => adj.mutate({ id: c.id, pointsDelta: -100, cashbackDeltaCents: 0 })} className="rounded-full border border-[var(--border)] px-3 py-1.5 font-bold">Resgatar 100 pontos</button><button type="button" onClick={() => adj.mutate({ id: c.id, pointsDelta: 0, cashbackDeltaCents: -c.cashbackCents })} className="rounded-full border border-[var(--border)] px-3 py-1.5 font-bold">Usar todo o cashback</button></div></article>))}{(q.data?.customers ?? []).length === 0 && <p className="text-[var(--dim)]">Nenhum cliente cadastrado ainda.</p>}</div></section>);
}

function DisparosTab({ storeId, store }: { storeId: number; store: Store }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["broadcasts", storeId], queryFn: () => api.listBroadcasts({ storeId }) });
  const customers = useQuery({ queryKey: ["customers", storeId], queryFn: () => api.listCustomers({ storeId }) });
  const coupons = useQuery({ queryKey: ["coupons", storeId], queryFn: () => api.listCoupons({ storeId }) });
  const TEMPLATES: Record<string, string> = {
    plataforma: "Olá [nome do cliente]! Sempre que quiser pedir delivery, peça pelo link da nossa loja no MaiaFood: " + storeFullLink(store.slug) + " (toque no link para abrir o cardápio).",
    desconto10: "Olá [nome do cliente]! Você ganhou 10% de desconto hoje na " + store.name + ". Peça pelo link da loja no MaiaFood: " + storeFullLink(store.slug),
    novidade: "Olá [nome do cliente]! Tem novidade no cardápio da " + store.name + ". Confira pelo link da loja no MaiaFood: " + storeFullLink(store.slug),
  };
  const [templateKey, setTemplateKey] = useState("plataforma");
  const [customMsg, setCustomMsg] = useState("");
  const [imageName, setImageName] = useState("");
  const [audience, setAudience] = useState<"todos" | "clientes" | "inativos" | "fieis">("todos");
  const [loaded, setLoaded] = useState(false);
  const [includeSent, setIncludeSent] = useState(false);
  const [sentIds, setSentIds] = useState<Set<number>>(new Set());
  const [consent, setConsent] = useState(false);
  const [err, setErr] = useState("");
  const baseMsg = customMsg.trim() ? customMsg.trim() : (TEMPLATES[templateKey] ?? "");
  const preview = baseMsg.replaceAll("[nome do cliente]", "Maria");
  const save = useMutation({
    mutationFn: async () => api.saveBroadcast({ id: null, storeId, title: `Disparo — ${templateKey === "plataforma" ? "Peça online" : templateKey === "desconto10" ? "Desconto 10%" : "Novidade"}`, message: baseMsg, audience, status: "pronto" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["broadcasts", storeId] }),
    onError: (e) => setErr(e instanceof Error ? e.message : "Erro ao salvar campanha."),
  });
  const del = useMutation({ mutationFn: async (id: number) => api.deleteBroadcast({ id }), onSuccess: () => qc.invalidateQueries({ queryKey: ["broadcasts", storeId] }) });
  const allCust = (customers.data?.customers ?? []).filter((c) => c.phone);
  const filteredCust = allCust.filter((c) => audience === "todos" || audience === "clientes" ? true : audience === "fieis" ? c.totalOrders >= 3 : c.totalOrders === 0);
  const visibleCust = loaded ? filteredCust.filter((c) => includeSent || !sentIds.has(c.id)).slice(0, 50) : [];
  const personalize = (name: string) => baseMsg.replaceAll("[nome do cliente]", name.split(" ")[0] || name);
  return (
    <section className="mt-5">
      <div className="rounded-2xl bg-[var(--surface-alt)] p-5">
        <h3 className="font-display text-lg font-black flex items-center gap-2"><Megaphone size={20} /> Disparos no WhatsApp — em 4 passos</h3>
        <p className="mt-1 text-sm text-[var(--dim)]">Prepare a campanha e envie um a um pelo WhatsApp (wa.me), com a mensagem personalizada. <strong>Não há envio em massa automático</strong> sem a API oficial do WhatsApp. Envie só para clientes que aceitaram receber mensagens (consentimento), respeite quem pedir para sair (opt-out: responda “SAIR”) e os limites e políticas do WhatsApp — disparos abusivos podem bloquear o número da loja.</p>
      </div>

      <div className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <h4 className="font-display font-black">Passo 1: Escolha o tipo de mensagem / desconto</h4>
        <label htmlFor="dp-template" className={labelCls}>Mensagem / Desconto a ser enviado *</label>
        <select id="dp-template" className={inputCls} value={templateKey} onChange={(e) => setTemplateKey(e.target.value)}>
          <option value="plataforma">Peça online em nossa plataforma</option>
          <option value="desconto10">Desconto de 10% hoje</option>
          <option value="novidade">Novidade no cardápio</option>
        </select>
        {(coupons.data?.coupons ?? []).filter((c) => c.active).length > 0 && <p className="mt-1 text-xs text-[var(--dim)]">Cupons ativos da loja: {(coupons.data?.coupons ?? []).filter((c) => c.active).map((c) => c.code).join(", ")} — cite o código na mensagem personalizada.</p>}
        <p className="mt-3 text-sm font-semibold">Prévia da Mensagem</p>
        <p className="mt-1 whitespace-pre-wrap rounded-xl bg-emerald-600 p-4 text-sm text-white">{preview}</p>
      </div>

      <div className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <h4 className="font-display font-black">Passo 2 (opcional): Crie uma mensagem personalizada</h4>
        <label htmlFor="dp-custom" className={labelCls}>Sua mensagem (use [nome do cliente] onde entra o nome)</label>
        <textarea id="dp-custom" {...FIELDS.saveBroadcast.message} className={inputCls} rows={3} value={customMsg} onChange={(e) => setCustomMsg(e.target.value)} placeholder="Ex.: Olá [nome do cliente]! Hoje tem promoção especial…" />
      </div>

      <div className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <h4 className="font-display font-black">Passo 3 (opcional): Adicione uma imagem</h4>
        <p className="text-sm text-[var(--dim)]">{imageName ? `Imagem escolhida: ${imageName}` : "Atualmente sem foto."} O link do WhatsApp (wa.me) não anexa a imagem automaticamente — envie a foto manualmente na conversa, logo após a mensagem.</p>
        <div className="mt-2"><p className="text-sm font-semibold">Foto da Galeria</p><input type="file" accept="image/*" className="mt-1 block w-full cursor-pointer rounded-lg border border-[var(--border)] bg-white px-3 py-2.5 text-sm font-semibold text-black" aria-label="Escolher foto da galeria para o disparo" onChange={(e) => setImageName(e.target.files?.[0]?.name ?? "")} /></div>
        {imageName && <button type="button" className="ml-2 text-sm font-semibold text-red-600" onClick={() => setImageName("")}>Remover</button>}
      </div>

      <div className="mt-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <h4 className="font-display font-black">Passo 4: Carregue os clientes e dispare</h4>
        <p className="mt-2 text-sm font-semibold">Enviar escolhendo contato no WhatsApp</p>
        <a href={`https://wa.me/?text=${encodeURIComponent(baseMsg.replaceAll("[nome do cliente]", "tudo bem"))}`} target="_blank" rel="noreferrer" className={`${btnPrimary} mt-1`}>Enviar para Contato</a>
        <p className="mt-4 text-sm font-semibold">Enviar para os clientes da loja no Maia Food</p>
        <label htmlFor="dp-audience" className={labelCls}>Filtro para clientes *</label>
        <select id="dp-audience" className={inputCls} value={audience} onChange={(e) => { setAudience(e.target.value as typeof audience); setLoaded(false); }}>
          <option value="todos">Todos os Clientes</option>
          <option value="clientes">Clientes cadastrados</option>
          <option value="fieis">Clientes fiéis (3+ pedidos)</option>
          <option value="inativos">Sem pedidos ainda</option>
        </select>
        <label className="mt-3 flex cursor-pointer items-center gap-3 text-sm font-semibold"><input type="checkbox" checked={includeSent} onChange={(e) => setIncludeSent(e.target.checked)} className="h-5 w-5 accent-[var(--accent)]" /> Incluir números já disparados nesta sessão</label>
        <label className="mt-2 flex cursor-pointer items-start gap-3 rounded-xl bg-[var(--surface-alt)] px-3 py-2.5 text-sm font-semibold"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-0.5 h-5 w-5 accent-[var(--accent)]" /> Confirmo que estes clientes aceitaram receber mensagens da loja e que vou respeitar pedidos de saída (opt-out) e as políticas do WhatsApp.</label>
        <button type="button" disabled={!consent} className={`${btnPrimary} mt-3`} onClick={() => { setLoaded(true); save.mutate(); }}>Carregar 50 Clientes</button>
        {!consent && <p className="mt-1 text-xs text-[var(--dim)]">Marque a confirmação de consentimento para carregar a lista.</p>}
        {err && <p role="alert" className="mt-2 text-sm font-semibold text-red-600">{err}</p>}
        <p className="mt-3 font-display font-bold">Lista de Clientes: {loaded ? `${visibleCust.length} selecionados` : "Lista vazia"}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          {visibleCust.map((c) => (
            <a key={c.id} href={`https://wa.me/${waIntlPhone(c.phone)}?text=${encodeURIComponent(personalize(c.name))}`} target="_blank" rel="noreferrer" onClick={() => setSentIds((prev) => new Set(prev).add(c.id))} className="rounded-full bg-emerald-600 px-3 py-1.5 text-sm font-bold text-white">Enviar p/ {c.name.split(" ")[0]}</a>
          ))}
          {loaded && visibleCust.length === 0 && <span className="text-sm text-[var(--dim)]">Nenhum cliente neste filtro (cadastre clientes na tela Fidelidade / Cashback{includeSent ? "" : " ou inclua os já disparados"}).</span>}
        </div>
      </div>

      <h4 className="mt-6 font-display text-lg font-black">Campanhas salvas</h4>
      <div className="mt-2 space-y-2">
        {(q.data?.broadcasts ?? []).map((b) => (
          <article key={b.id} className="flex flex-wrap items-center gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
            <strong className="font-display">{b.title}</strong><span className="rounded-full bg-[var(--surface-alt)] px-2.5 py-1 text-xs font-bold capitalize">{b.audience} · {b.status}</span>
            <span className="min-w-0 flex-1 truncate text-sm text-[var(--dim)]">{b.message}</span>
            <button type="button" aria-label={`Excluir campanha ${b.title}`} onClick={() => del.mutate(b.id)} className="text-[var(--dim)]"><Trash2 size={16} /></button>
          </article>
        ))}
        {(q.data?.broadcasts ?? []).length === 0 && <p className="text-sm text-[var(--dim)]">Nenhuma campanha salva ainda — ao carregar clientes no Passo 4, a campanha é salva aqui.</p>}
      </div>
    </section>
  );
}


function IntegracoesTab({ store }: { store: Store }) {
  const qc = useQueryClient();
  const [merchantId, setMerchantId] = useState(store.ifoodMerchantId);
  const [autoAccept, setAutoAccept] = useState(store.ifoodAutoAccept);
  const [syncMenu, setSyncMenu] = useState(store.ifoodSyncMenu);
  const [status, setStatus] = useState(store.ifoodStatus);
  const [saved, setSaved] = useState(false); const [err, setErr] = useState("");
  const save = useMutation({ mutationFn: async () => api.saveIfoodConfig({ storeId: store.id, merchantId: merchantId.trim(), autoAccept, syncMenu, status }), onSuccess: () => { setSaved(true); qc.invalidateQueries({ queryKey: ["stores"] }); qc.invalidateQueries({ queryKey: ["menu", store.id] }); }, onError: (e) => setErr(e instanceof Error ? e.message : "Erro ao salvar.") });
  const badge = store.ifoodStatus === "conectado" ? "bg-emerald-100 text-emerald-800" : store.ifoodStatus === "aguardando" ? "bg-amber-100 text-amber-800" : "bg-red-100 text-red-800";
  return (<section className="mt-5 max-w-2xl"><div className="rounded-2xl border-2 border-red-200 bg-red-50 p-5 dark:border-red-900 dark:bg-red-950"><div className="flex flex-wrap items-center gap-2"><h3 className="font-display text-xl font-black flex items-center gap-2"><Link2 size={20} /> Integração com iFood</h3><span className={`rounded-full px-3 py-1 text-sm font-bold ${badge}`}>{store.ifoodStatus === "conectado" ? "Configurado (aguardando validação iFood)" : store.ifoodStatus === "aguardando" ? "Aguardando credenciais" : "Não conectado"}</span></div>
  <p className="mt-2 text-sm leading-relaxed">A conexão real com o iFood depende da <strong>conta de parceiro do iFood</strong> e das <strong>credenciais da API (Client ID / Client Secret)</strong> da sua loja no Portal do Parceiro iFood. Sem essas credenciais, nenhuma integração real fica ativa — esta tela guarda as configurações da loja e deixa tudo pronto para conectar. Não inventamos credenciais nem marcamos a integração como ativa sem elas.</p></div>
  <form className="mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); setSaved(false); setErr(""); save.mutate(); }}>
  <div><label htmlFor="if-merchant" className={labelCls}>ID da loja no iFood (Merchant ID)</label><input id="if-merchant" {...FIELDS.saveIfoodConfig.merchantId} className={inputCls} value={merchantId} onChange={(e) => setMerchantId(e.target.value)} placeholder="Ex.: 00000000-0000-0000-0000-000000000000" /><p className="mt-1 text-xs text-[var(--dim)]">Você encontra no Portal do Parceiro iFood, na área de integrações da sua loja.</p></div>
  <div><label htmlFor="if-status" className={labelCls}>Status desejado</label><select id="if-status" className={inputCls} value={status} onChange={(e) => setStatus(e.target.value as typeof status)}><option value="desconectado">Desconectado</option><option value="aguardando">Aguardando credenciais / validação</option><option value="conectado">Configurado — aguardando validação do iFood</option></select>{!merchantId.trim() && <p className="mt-1 text-xs font-semibold text-amber-600">Sem Merchant ID, o status volta para “Não conectado” ao salvar.</p>}</div>
  <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3"><input type="checkbox" checked={autoAccept} onChange={(e) => setAutoAccept(e.target.checked)} className="h-5 w-5 accent-[var(--accent)]" /><span className="font-semibold">Aceitar pedidos do iFood automaticamente (quando a conexão estiver ativa)</span></label>
  <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3"><input type="checkbox" checked={syncMenu} onChange={(e) => setSyncMenu(e.target.checked)} className="h-5 w-5 accent-[var(--accent)]" /><span className="font-semibold">Sincronizar cardápio do Maia Food com o iFood (quando ativo)</span></label>
  <div className="rounded-xl bg-[var(--surface-alt)] p-4 text-sm"><p className="font-bold">Como os pedidos do iFood entram hoje</p><p className="mt-1 text-[var(--dim)]">Enquanto a API não está conectada, lance o pedido que chegou no app do iFood pelo <strong>PDV → origem “iFood”</strong>. Ele aparece em Pedidos com a etiqueta iFood, entra no caixa e nos relatórios junto com os demais canais.</p></div>
  {err && <p role="alert" className="text-sm font-semibold text-red-600">{err}</p>}{saved && <p role="status" className="text-sm font-semibold text-emerald-600">Configurações do iFood salvas.</p>}
  <button type="submit" disabled={save.isPending} className={`${btnPrimary} w-full py-3`}>{save.isPending ? "Salvando…" : "Salvar integração iFood"}</button></form></section>);
}


type MarketingSettings = ApiResponse<typeof api, "getMarketing">["settings"];
type MarketingCustomer = ApiResponse<typeof api, "listCustomers">["customers"][number];

function QrImg({ link, size = 224, label }: { link: string; size?: number; label: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    let alive = true;
    QRCode.toDataURL(link, { width: 640, margin: 2 }).then((u) => { if (alive) setUrl(u); }).catch(() => { if (alive) setUrl(""); });
    return () => { alive = false; };
  }, [link]);
  return url
    ? <img src={url} alt={label} style={{ width: size, height: size }} className="mx-auto" />
    : <p className="py-8 text-center text-sm text-[var(--dim)]">Gerando QR Code…</p>;
}

function MkToggle({ label, desc, checked, onChange }: { label: string; desc?: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-start justify-between gap-3 py-2">
      <div><p className="font-semibold">{label}</p>{desc && <p className="text-sm text-[var(--dim)]">{desc}</p>}</div>
      <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)}
        className={`relative h-7 w-12 shrink-0 rounded-full transition ${checked ? "bg-teal-600" : "bg-slate-300"}`}>
        <span className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-all ${checked ? "left-[22px]" : "left-0.5"}`} />
      </button>
    </div>
  );
}

function birthdayParts(b: string): { day: number; month: number } | null {
  const iso = b.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return { day: Number(iso[3]), month: Number(iso[2]) };
  const br = b.match(/(\d{1,2})\/(\d{1,2})/);
  if (br) return { day: Number(br[1]), month: Number(br[2]) };
  return null;
}

function MarketingTab({ storeId, store, openKey, setOpenKey }: { storeId: number; store: Store; openKey: string | null; setOpenKey: (k: string | null) => void }) {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [copied, setCopied] = useState("");
  const menuLink = storeFullLink(store.slug);

  const mk = useQuery({ queryKey: ["marketing", storeId], queryFn: () => api.getMarketing({ storeId }) });
  const customersQ = useQuery({ queryKey: ["customers", storeId], queryFn: () => api.listCustomers({ storeId }) });
  const tablesQ = useQuery({ queryKey: ["tables", storeId], queryFn: () => api.listTables({ storeId }) });
  const menuQ = useQuery({ queryKey: ["menu", storeId], queryFn: () => api.getMenu({ storeId }), enabled: openKey === "pdf" });
  const reportsQ = useQuery({ queryKey: ["reports-detail", storeId], queryFn: () => api.getReportsDetail({ storeId }), enabled: openKey === "automacao" });

  const [draft, setDraft] = useState<MarketingSettings | null>(null);
  useEffect(() => { if (mk.data && !draft) setDraft(mk.data.settings); }, [mk.data, draft]);
  const set = (patch: Partial<MarketingSettings>) => setDraft((d) => (d ? { ...d, ...patch } : d));

  const saveSettings = useMutation({
    mutationFn: async () => { if (!draft) throw new Error("Aguarde carregar."); return api.saveMarketingSettings({ storeId, settings: draft }); },
    onSuccess: (r) => { setDraft(r.settings); setErr(""); setMsg("Configurações de marketing salvas."); qc.invalidateQueries({ queryKey: ["marketing", storeId] }); },
    onError: (e) => setErr(e instanceof Error ? e.message : "Erro ao salvar."),
  });
  const saveBtn = (
    <button type="button" className={`${btnPrimary} mt-3 w-full`} disabled={saveSettings.isPending || !draft} onClick={() => saveSettings.mutate()}>
      {saveSettings.isPending ? "Salvando…" : "Salvar"}
    </button>
  );

  const copy = (key: string, text: string) => { void copyTextToClipboard(text).then((ok) => { if (ok) setCopied(key); }); };
  const copyBtn = (key: string, text: string, label = "Copiar texto") => (
    <button type="button" className={btnGhost} onClick={() => copy(key, text)}><Copy size={15} /> {copied === key ? "Copiado!" : label}</button>
  );
  const personalize = (tpl: string, name: string) => tpl.replaceAll("[nome]", name.split(" ")[0] || "tudo bem").replaceAll("[loja]", store.name).replaceAll("[link]", menuLink);
  const waBtn = (phone: string, text: string, label: string, onClick?: () => void) => (
    <a href={`https://wa.me/${waIntlPhone(phone)}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer" onClick={onClick}
      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-sm font-bold text-white"><MessageCircle size={15} /> {label}</a>
  );

  const customers = customersQ.data?.customers ?? [];
  const invCustomers = () => qc.invalidateQueries({ queryKey: ["customers", storeId] });

  // Cadastro de clientes (criar/editar/excluir, aniversário, embaixador)
  const [custForm, setCustForm] = useState({ id: null as number | null, name: "", phone: "", email: "", birthday: "", neighborhood: "", isAmbassador: false });
  const [custSearch, setCustSearch] = useState("");
  const saveCustomer = useMutation({
    mutationFn: async () => api.saveCustomer({ id: custForm.id, storeId, name: custForm.name.trim(), phone: custForm.phone.trim(), email: custForm.email.trim(), birthday: custForm.birthday, neighborhood: custForm.neighborhood.trim(), street: "", number: "", complement: "", isAmbassador: custForm.isAmbassador }),
    onSuccess: () => { setCustForm({ id: null, name: "", phone: "", email: "", birthday: "", neighborhood: "", isAmbassador: false }); setErr(""); setMsg("Cliente salvo."); invCustomers(); },
    onError: (e) => setErr(e instanceof Error ? e.message : "Erro ao salvar cliente."),
  });
  const deleteCustomer = useMutation({ mutationFn: async (id: number) => api.deleteCustomer({ id }), onSuccess: invCustomers });
  const toggleAmbassador = useMutation({
    mutationFn: async (c: MarketingCustomer) => api.saveCustomer({ id: c.id, storeId, name: c.name, phone: c.phone, email: c.email, birthday: c.birthday, neighborhood: c.neighborhood, street: c.street, number: c.number, complement: c.complement, isAmbassador: !c.isAmbassador }),
    onSuccess: invCustomers,
  });
  const customerForm = (
    <form className="mt-3 grid gap-2 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (!custForm.name.trim()) { setErr("Digite o nome do cliente."); return; } saveCustomer.mutate(); }}>
      <div><label className={labelCls} htmlFor="mk-c-name">Nome *</label><input id="mk-c-name" className={inputCls} value={custForm.name} onChange={(e) => setCustForm({ ...custForm, name: e.target.value })} /></div>
      <div><label className={labelCls} htmlFor="mk-c-phone">WhatsApp com DDD</label><input id="mk-c-phone" className={inputCls} inputMode="tel" value={custForm.phone} onChange={(e) => setCustForm({ ...custForm, phone: e.target.value })} /></div>
      <div><label className={labelCls} htmlFor="mk-c-email">E-mail</label><input id="mk-c-email" className={inputCls} type="email" value={custForm.email} onChange={(e) => setCustForm({ ...custForm, email: e.target.value })} /></div>
      <div><label className={labelCls} htmlFor="mk-c-birth">Aniversário</label><input id="mk-c-birth" className={inputCls} type="date" value={custForm.birthday} onChange={(e) => setCustForm({ ...custForm, birthday: e.target.value })} /></div>
      <div><label className={labelCls} htmlFor="mk-c-hood">Bairro</label><input id="mk-c-hood" className={inputCls} value={custForm.neighborhood} onChange={(e) => setCustForm({ ...custForm, neighborhood: e.target.value })} /></div>
      <label className="flex items-center gap-2 self-end pb-2 font-semibold"><input type="checkbox" checked={custForm.isAmbassador} onChange={(e) => setCustForm({ ...custForm, isAmbassador: e.target.checked })} className="h-5 w-5" /> Embaixador da loja</label>
      <div className="flex gap-2 sm:col-span-2">
        <button type="submit" className={btnPrimary} disabled={saveCustomer.isPending}>{custForm.id ? "Salvar cliente" : "Cadastrar cliente"}</button>
        {custForm.id && <button type="button" className={btnGhost} onClick={() => setCustForm({ id: null, name: "", phone: "", email: "", birthday: "", neighborhood: "", isAmbassador: false })}>Cancelar edição</button>}
      </div>
    </form>
  );
  const editCustomer = (c: MarketingCustomer) => setCustForm({ id: c.id, name: c.name, phone: c.phone, email: c.email, birthday: /^\d{4}-\d{2}-\d{2}/.test(c.birthday) ? c.birthday.slice(0, 10) : "", neighborhood: c.neighborhood, isAmbassador: c.isAmbassador });

  // Cupom de incentivo (Instagram / bônus): cria ou atualiza o cupom real
  const createCoupon = useMutation({
    mutationFn: async (a: { code: string; percent: number; minCents: number }) =>
      api.saveCoupon({ id: null, storeId, code: a.code, discountType: "percent", discountValue: a.percent * 100, minOrderCents: a.minCents, expiresAt: "", maxUses: null, active: true }),
    onSuccess: () => { setErr(""); setMsg("Cupom criado/ativado — já vale na sacola do cliente."); qc.invalidateQueries({ queryKey: ["coupons", storeId] }); },
    onError: (e) => setErr(e instanceof Error ? e.message : "Erro ao criar cupom."),
  });

  const cartStatus = useMutation({
    mutationFn: async (a: { id: number; status: "recuperado" | "descartado" }) => api.setAbandonedCartStatus({ storeId, id: a.id, status: a.status }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["marketing", storeId] }),
  });

  const [prize, setPrize] = useState("");
  const [periodDays, setPeriodDays] = useState(30);
  const draw = useMutation({
    mutationFn: async () => api.drawRaffle({ storeId, prize: prize.trim(), periodDays }),
    onSuccess: () => { setErr(""); qc.invalidateQueries({ queryKey: ["marketing", storeId] }); },
    onError: (e) => setErr(e instanceof Error ? e.message : "Erro ao sortear."),
  });

  const [birthMonth, setBirthMonth] = useState(new Date().getMonth() + 1);
  const today = new Date();
  const birthdays = customers.filter((c) => birthdayParts(c.birthday)?.month === birthMonth)
    .sort((a, b) => (birthdayParts(a.birthday)?.day ?? 0) - (birthdayParts(b.birthday)?.day ?? 0));
  const ambassadors = customers.filter((c) => c.isAmbassador);
  const carts = mk.data?.abandonedCarts ?? [];
  const s = draft;

  const sections: { key: string; title: string; icon: ReactNode; body: ReactNode }[] = [
    {
      key: "carrinho", title: "Recuperar carrinho abandonado", icon: <ShoppingBag size={20} />,
      body: s && (<div>
        <MkToggle label="Registrar sacolas abandonadas" desc="Quando o cliente monta a sacola, informa o WhatsApp e não finaliza, ela aparece aqui para você chamar. Sem WhatsApp informado, nada é registrado." checked={s.abandonedEnabled} onChange={(v) => set({ abandonedEnabled: v })} />
        <div className="mt-2"><label className={labelCls} htmlFor="mk-delay">Esperar quantos minutos antes de chamar</label>
          <input id="mk-delay" type="number" min={1} max={1440} className={inputCls + " max-w-32"} value={s.abandonedDelayMin} onChange={(e) => set({ abandonedDelayMin: Number(e.target.value) })} /></div>
        <div className="mt-2"><label className={labelCls} htmlFor="mk-ab-msg">Mensagem de recuperação</label>
          <textarea id="mk-ab-msg" rows={3} className={inputCls} value={s.abandonedMessage} onChange={(e) => set({ abandonedMessage: e.target.value })} />
          <p className="mt-1 text-xs text-[var(--dim)]">Use [nome], [loja] e [link] — trocamos sozinho na hora de enviar.</p></div>
        {saveBtn}
        <h4 className="mt-5 font-display font-black">Sacolas em aberto ({carts.length})</h4>
        {carts.length === 0 && <p className="mt-1 text-sm text-[var(--dim)]">Nenhuma sacola abandonada agora. Quando um cliente montar a sacola, informar o WhatsApp e sair sem finalizar, ela aparece aqui.</p>}
        <div className="mt-2 space-y-2">{carts.map((c) => {
          const mins = Math.max(0, Math.floor((Date.now() - new Date(c.updatedAt).getTime()) / 60000));
          return (<div key={c.id} className="rounded-xl bg-[var(--bg)] p-3">
            <p className="font-bold">{c.customerName || "Cliente"} · {fmt(c.subtotalCents)} <span className="text-sm font-normal text-[var(--dim)]">há {mins} min{mins < s.abandonedDelayMin ? ` (aguardar ${s.abandonedDelayMin} min)` : ""}</span></p>
            <p className="text-sm text-[var(--dim)]">{c.itemsText}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {waBtn(c.customerPhone, personalize(s.abandonedMessage, c.customerName), "Chamar no WhatsApp", () => cartStatus.mutate({ id: c.id, status: "recuperado" }))}
              <button type="button" className={btnGhost} onClick={() => cartStatus.mutate({ id: c.id, status: "descartado" })}>Descartar</button>
            </div>
          </div>);
        })}</div>
      </div>),
    },
    {
      key: "clientes", title: "Cadastro de Clientes", icon: <Users size={20} />,
      body: (<div>
        <p className="text-sm text-[var(--dim)]">{customers.length} cliente(s) cadastrado(s). Quem pede pelo cardápio ou PDV entra sozinho; aqui você cadastra e corrige.</p>
        {customerForm}
        <div className="mt-4"><label className={labelCls} htmlFor="mk-c-search">Buscar cliente</label>
          <input id="mk-c-search" className={inputCls} value={custSearch} onChange={(e) => setCustSearch(e.target.value)} placeholder="Nome ou telefone" /></div>
        <div className="mt-2 space-y-2">
          {customers.filter((c) => `${c.name} ${c.phone}`.toLowerCase().includes(custSearch.toLowerCase())).slice(0, 50).map((c) => (
            <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--bg)] p-3">
              <div><p className="font-bold">{c.name}{c.isAmbassador ? " ⭐" : ""}</p>
                <p className="text-sm text-[var(--dim)]">{c.phone || "sem telefone"} · {c.totalOrders} pedido(s) · {fmt(c.totalSpentCents)}{c.birthday ? ` · 🎂 ${c.birthday.split("-").reverse().join("/")}` : ""}</p></div>
              <div className="flex gap-2">
                {c.phone && waBtn(c.phone, personalize("Olá [nome]! Aqui é da [loja]. Peça pelo link: [link]", c.name), "WhatsApp")}
                <button type="button" className={btnGhost} onClick={() => editCustomer(c)}><Pencil size={15} /> Editar</button>
                <button type="button" className={btnGhost} aria-label={`Excluir ${c.name}`} onClick={() => { if (window.confirm(`Excluir ${c.name} do cadastro?`)) deleteCustomer.mutate(c.id); }}><Trash2 size={15} /></button>
              </div>
            </div>))}
          {customers.length === 0 && <p className="text-sm text-[var(--dim)]">Nenhum cliente ainda — cadastre acima ou aguarde o primeiro pedido.</p>}
        </div>
      </div>),
    },
    {
      key: "aniversariantes", title: "Cadastro de Aniversariantes", icon: <Cake size={20} />,
      body: s && (<div>
        <p className="text-sm text-[var(--dim)]">A data fica no cadastro do cliente. Escolha o mês e chame quem faz aniversário — a mensagem é a da Automação de Marketing.</p>
        <div className="mt-2"><label className={labelCls} htmlFor="mk-b-month">Mês</label>
          <select id="mk-b-month" className={inputCls + " max-w-52"} value={birthMonth} onChange={(e) => setBirthMonth(Number(e.target.value))}>
            {["Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"].map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
          </select></div>
        <div className="mt-3 space-y-2">
          {birthdays.map((c) => { const p = birthdayParts(c.birthday)!; const isToday = p.day === today.getDate() && p.month === today.getMonth() + 1; return (
            <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--bg)] p-3">
              <p className="font-bold">🎂 {String(p.day).padStart(2, "0")}/{String(p.month).padStart(2, "0")} — {c.name}{isToday ? " (hoje!)" : ""}</p>
              {c.phone ? waBtn(c.phone, personalize(s.autoBirthdayMessage, c.name), "Parabenizar") : <span className="text-sm text-[var(--dim)]">sem telefone</span>}
            </div>); })}
          {birthdays.length === 0 && <p className="text-sm text-[var(--dim)]">Nenhum aniversariante neste mês. Cadastre a data em Cadastro de Clientes.</p>}
        </div>
      </div>),
    },
    {
      key: "embaixadores", title: "Cadastro de Embaixadores", icon: <Star size={20} />,
      body: (<div>
        <p className="text-sm text-[var(--dim)]">Embaixador é o cliente fã que divulga a loja. Marque quem é embaixador e mande o link para ele compartilhar.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {copyBtn("embaixador", `Oi! Você é cliente especial da ${store.name} ⭐ Compartilhe nosso cardápio com quem você gosta: ${menuLink}`, "Copiar convite")}
          <a href={`https://wa.me/?text=${encodeURIComponent(`Peça na ${store.name} pelo link: ${menuLink}`)}`} target="_blank" rel="noreferrer" className={btnPrimary}><Share2 size={15} /> Compartilhar link</a>
        </div>
        <h4 className="mt-4 font-display font-black">Embaixadores ({ambassadors.length})</h4>
        <div className="mt-2 space-y-2">
          {customers.slice(0, 50).map((c) => (
            <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--bg)] p-3">
              <p className="font-bold">{c.name} <span className="text-sm font-normal text-[var(--dim)]">· {c.totalOrders} pedido(s)</span></p>
              <button type="button" className={c.isAmbassador ? btnPrimary : btnGhost} onClick={() => toggleAmbassador.mutate(c)}>
                <Star size={15} /> {c.isAmbassador ? "Embaixador ⭐" : "Marcar embaixador"}
              </button>
            </div>))}
          {customers.length === 0 && <p className="text-sm text-[var(--dim)]">Cadastre clientes primeiro (Cadastro de Clientes).</p>}
        </div>
      </div>),
    },
    {
      key: "instagram", title: "Incentivos Instagram", icon: <Camera size={20} />,
      body: s && (<div>
        <p className="text-sm text-[var(--dim)]">Cliente posta foto marcando a loja e ganha cupom. Crie o cupom aqui e divulgue a regra no Instagram.</p>
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          <div><label className={labelCls} htmlFor="mk-ig">@ da loja</label><input id="mk-ig" className={inputCls} value={s.instagramHandle} onChange={(e) => set({ instagramHandle: e.target.value })} placeholder="brangusburguer" /></div>
          <div><label className={labelCls} htmlFor="mk-ig-code">Código do cupom</label><input id="mk-ig-code" className={inputCls} value={s.instagramCouponCode} onChange={(e) => set({ instagramCouponCode: e.target.value.toUpperCase() })} /></div>
          <div><label className={labelCls} htmlFor="mk-ig-pct">Desconto (%)</label><input id="mk-ig-pct" type="number" min={0} max={90} className={inputCls} value={s.instagramPercent} onChange={(e) => set({ instagramPercent: Number(e.target.value) })} /></div>
        </div>
        {saveBtn}
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className={btnPrimary} disabled={createCoupon.isPending || !s.instagramCouponCode} onClick={() => createCoupon.mutate({ code: s.instagramCouponCode, percent: s.instagramPercent, minCents: 0 })}>Criar/ativar cupom {s.instagramCouponCode}</button>
          {copyBtn("ig-legenda", `Postou, ganhou! 📸 Tire uma foto do seu pedido, poste nos stories marcando @${s.instagramHandle || "sualoja"} e ganhe ${s.instagramPercent}% OFF com o cupom ${s.instagramCouponCode}. Peça pelo link: ${menuLink}`, "Copiar legenda")}
          {s.instagramHandle && <a className={btnGhost} href={`https://instagram.com/${s.instagramHandle.replace(/^@/, "")}`} target="_blank" rel="noreferrer"><ExternalLink size={15} /> Abrir Instagram</a>}
        </div>
        <p className="mt-2 text-sm text-[var(--dim)]">Link direto com cupom aplicado: <strong>{menuLink}?cupom={s.instagramCouponCode}</strong></p>
      </div>),
    },
    {
      key: "google", title: "Avaliação no Google", icon: <Globe size={20} />,
      body: s && (<div>
        <p className="text-sm text-[var(--dim)]">Cole o link de avaliação da sua ficha no Google (Google Maps → sua empresa → Compartilhar → link de avaliação). Ele vira QR e mensagem pronta para pedir avaliação após a entrega.</p>
        <div className="mt-2"><label className={labelCls} htmlFor="mk-google">Link de avaliação do Google</label>
          <input id="mk-google" className={inputCls} value={s.googleReviewUrl} onChange={(e) => set({ googleReviewUrl: e.target.value })} placeholder="https://g.page/r/..." /></div>
        {saveBtn}
        {s.googleReviewUrl ? (<div className="mt-4">
          <div className="marketing-print rounded-2xl border border-[var(--border)] bg-white p-5 text-center text-slate-900">
            <p className="font-display text-2xl font-black">{store.name}</p>
            <p className="mt-1">Gostou? Avalie a gente no Google ⭐⭐⭐⭐⭐</p>
            <QrImg link={s.googleReviewUrl} label="QR Code de avaliação no Google" />
            <p className="break-all text-sm">{s.googleReviewUrl}</p>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={btnPrimary} onClick={() => window.print()}><Printer size={15} /> Imprimir QR</button>
            {copyBtn("google-msg", `Obrigado pelo pedido na ${store.name}! Se gostou, deixe sua avaliação no Google — ajuda demais: ${s.googleReviewUrl}`, "Copiar mensagem")}
            <a className={btnGhost} href={s.googleReviewUrl} target="_blank" rel="noreferrer"><ExternalLink size={15} /> Testar link</a>
          </div>
        </div>) : <p className="mt-3 text-sm font-semibold text-amber-700">Sem o link ainda — cole acima e salve para gerar o QR.</p>}
      </div>),
    },
    {
      key: "qr-delivery", title: "QR Code Delivery", icon: <QrCode size={20} />,
      body: (<div>
        <div className="marketing-print rounded-2xl border border-[var(--border)] bg-white p-5 text-center text-slate-900">
          <p className="font-display text-2xl font-black">{store.name}</p>
          <p className="mt-1">Aponte a câmera e peça pelo cardápio</p>
          <QrImg link={menuLink} size={256} label={`QR Code do cardápio de ${store.name}`} />
          <p className="break-all font-semibold">{menuLink}</p>
          {store.whatsapp && <p className="text-sm">WhatsApp: {fmtPhoneBR(store.whatsapp)}</p>}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className={btnPrimary} onClick={() => window.print()}><Printer size={15} /> Imprimir</button>
          {copyBtn("qr-link", menuLink, "Copiar link")}
          <a className={btnGhost} href={`https://wa.me/?text=${encodeURIComponent(`Peça na ${store.name} pelo link: ${menuLink}`)}`} target="_blank" rel="noreferrer"><Share2 size={15} /> Compartilhar</a>
        </div>
        <p className="mt-2 text-sm text-[var(--dim)]">Cole na embalagem, no balcão e na vitrine: o cliente abre direto o seu cardápio.</p>
      </div>),
    },
    {
      key: "qr-mesa", title: "QR Code Mesa", icon: <QrCode size={20} />,
      body: (<div>
        <p className="text-sm text-[var(--dim)]">Um QR por mesa cadastrada. O cliente abre o cardápio já identificado com a mesa, e o pedido chega com a mesa nas observações.</p>
        {(tablesQ.data?.tables ?? []).length === 0 && <p className="mt-2 text-sm font-semibold text-amber-700">Nenhuma mesa cadastrada ainda — cadastre em Mesas no painel e volte aqui.</p>}
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {(tablesQ.data?.tables ?? []).map((t) => { const link = `${menuLink}?mesa=${encodeURIComponent(t.name)}`; return (
            <div key={t.id} className="marketing-print rounded-2xl border border-[var(--border)] bg-white p-4 text-center text-slate-900">
              <p className="font-display text-xl font-black">{store.name}</p>
              <p className="font-display text-lg font-bold">{t.name}</p>
              <p className="text-sm">Aponte a câmera e peça da mesa</p>
              <QrImg link={link} size={192} label={`QR Code da ${t.name}`} />
              <p className="break-all text-xs">{link}</p>
            </div>); })}
        </div>
        {(tablesQ.data?.tables ?? []).length > 0 && <button type="button" className={`${btnPrimary} mt-3`} onClick={() => window.print()}><Printer size={15} /> Imprimir QR das mesas</button>}
      </div>),
    },
    {
      key: "automacao", title: "Automação de Marketing", icon: <Mail size={20} />,
      body: s && (<div>
        <p className="rounded-xl bg-amber-50 p-3 text-sm font-semibold text-amber-800">Envio 100% automático depende da API oficial do WhatsApp conectada (Configurações → Automação WhatsApp). Sem ela, as listas abaixo geram a mensagem pronta para você enviar um a um — nada é enviado sozinho sem conexão.</p>
        <MkToggle label="Mensagem de aniversário" checked={s.autoBirthdayEnabled} onChange={(v) => set({ autoBirthdayEnabled: v })} />
        <textarea aria-label="Mensagem de aniversário" rows={2} className={inputCls} value={s.autoBirthdayMessage} onChange={(e) => set({ autoBirthdayMessage: e.target.value })} />
        <MkToggle label="Cliente sumido (reativação)" checked={s.autoInactiveEnabled} onChange={(v) => set({ autoInactiveEnabled: v })} />
        <div className="flex items-center gap-2"><span className="text-sm font-semibold">Sem pedir há</span>
          <input aria-label="Dias sem pedir" type="number" min={1} max={365} className={inputCls + " max-w-24"} value={s.autoInactiveDays} onChange={(e) => set({ autoInactiveDays: Number(e.target.value) })} /><span className="text-sm font-semibold">dias</span></div>
        <textarea aria-label="Mensagem de reativação" rows={2} className={`${inputCls} mt-2`} value={s.autoInactiveMessage} onChange={(e) => set({ autoInactiveMessage: e.target.value })} />
        <MkToggle label="Pós-pedido (agradecimento/avaliação)" checked={s.autoPostOrderEnabled} onChange={(v) => set({ autoPostOrderEnabled: v })} />
        <textarea aria-label="Mensagem pós-pedido" rows={2} className={inputCls} value={s.autoPostOrderMessage} onChange={(e) => set({ autoPostOrderMessage: e.target.value })} />
        <p className="mt-1 text-xs text-[var(--dim)]">Use [nome], [loja] e [link].</p>
        {saveBtn}
        <h4 className="mt-5 font-display font-black">Para enviar agora</h4>
        {reportsQ.isLoading && <p className="text-sm text-[var(--dim)]">Carregando listas…</p>}
        <p className="mt-2 font-semibold">🎂 Aniversariantes de hoje</p>
        <div className="mt-1 space-y-2">
          {customers.filter((c) => { const p = birthdayParts(c.birthday); return p && p.day === today.getDate() && p.month === today.getMonth() + 1; }).map((c) => (
            <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--bg)] p-3"><p className="font-bold">{c.name}</p>
              {c.phone ? waBtn(c.phone, personalize(s.autoBirthdayMessage, c.name), "Enviar") : <span className="text-sm text-[var(--dim)]">sem telefone</span>}</div>))}
        </div>
        <p className="mt-3 font-semibold">😴 Clientes sumidos (30+ dias)</p>
        <div className="mt-1 space-y-2">
          {(reportsQ.data?.inactiveCustomers ?? []).filter((c) => (c.daysSinceLastOrder ?? 9999) >= s.autoInactiveDays).slice(0, 20).map((c) => (
            <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[var(--bg)] p-3">
              <p className="font-bold">{c.name} <span className="text-sm font-normal text-[var(--dim)]">{c.daysSinceLastOrder === null ? "nunca pediu" : `há ${c.daysSinceLastOrder} dias`}</span></p>
              {c.phone ? waBtn(c.phone, personalize(s.autoInactiveMessage, c.name), "Enviar") : <span className="text-sm text-[var(--dim)]">sem telefone</span>}</div>))}
          {reportsQ.data && (reportsQ.data.inactiveCustomers ?? []).length === 0 && <p className="text-sm text-[var(--dim)]">Nenhum cliente sumido. 🎉</p>}
        </div>
      </div>),
    },
    {
      key: "bonus", title: "Bônus Novos Clientes", icon: <Gift size={20} />,
      body: s && (<div>
        <MkToggle label="Bônus de primeira compra" desc="Cupom de boas-vindas para divulgar a quem ainda não pediu." checked={s.bonusEnabled} onChange={(v) => set({ bonusEnabled: v })} />
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          <div><label className={labelCls} htmlFor="mk-bonus-code">Código</label><input id="mk-bonus-code" className={inputCls} value={s.bonusCouponCode} onChange={(e) => set({ bonusCouponCode: e.target.value.toUpperCase() })} /></div>
          <div><label className={labelCls} htmlFor="mk-bonus-pct">Desconto (%)</label><input id="mk-bonus-pct" type="number" min={0} max={90} className={inputCls} value={s.bonusPercent} onChange={(e) => set({ bonusPercent: Number(e.target.value) })} /></div>
          <div><label className={labelCls} htmlFor="mk-bonus-min">Pedido mínimo (R$)</label><input id="mk-bonus-min" inputMode="decimal" className={inputCls} value={s.bonusMinCents ? String(s.bonusMinCents / 100).replace(".", ",") : ""} onChange={(e) => set({ bonusMinCents: parseBRL(e.target.value) ?? 0 })} placeholder="0,00" /></div>
        </div>
        {saveBtn}
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className={btnPrimary} disabled={createCoupon.isPending || !s.bonusCouponCode} onClick={() => createCoupon.mutate({ code: s.bonusCouponCode, percent: s.bonusPercent, minCents: s.bonusMinCents })}>Criar/ativar cupom {s.bonusCouponCode}</button>
          {copyBtn("bonus-msg", `Primeira vez na ${store.name}? 🎁 Ganhe ${s.bonusPercent}% OFF com o cupom ${s.bonusCouponCode}. Peça pelo link: ${menuLink}?cupom=${s.bonusCouponCode}`, "Copiar mensagem")}
        </div>
        <p className="mt-2 text-sm text-[var(--dim)]">Link com bônus aplicado: <strong>{menuLink}?cupom={s.bonusCouponCode}</strong></p>
      </div>),
    },
    {
      key: "pdf", title: "Gerar Cardápio PDF", icon: <FileText size={20} />,
      body: (<div>
        <p className="text-sm text-[var(--dim)]">Cardápio montado com os itens ativos da loja. Toque em Imprimir e escolha “Salvar como PDF” no aparelho.</p>
        {menuQ.isLoading && <p className="mt-2 text-sm text-[var(--dim)]">Carregando cardápio…</p>}
        {menuQ.data && (<div className="marketing-print mt-3 rounded-2xl border border-[var(--border)] bg-white p-5 text-slate-900">
          <p className="text-center font-display text-3xl font-black">{store.name}</p>
          {store.description && <p className="text-center text-sm">{store.description}</p>}
          <p className="text-center text-sm font-semibold">{menuLink}{store.whatsapp ? ` · WhatsApp ${fmtPhoneBR(store.whatsapp)}` : ""}</p>
          {menuQ.data.categories.filter((cat) => cat.available).map((cat) => {
            const items = cat.items.filter((i) => i.available && !i.deleted);
            if (!items.length) return null;
            return (<div key={cat.id} className="mt-4">
              <h4 className="border-b-2 border-slate-900 pb-1 font-display text-xl font-black">{cat.name}</h4>
              {items.map((i) => (<div key={i.id} className="flex items-baseline justify-between gap-3 py-1.5">
                <div><p className="font-bold">{i.name}</p>{i.description && <p className="text-sm text-slate-600">{i.description}</p>}</div>
                <p className="shrink-0 font-display font-black">{i.priceFromCents ? `a partir de ${fmt(i.priceFromCents)}` : fmt(i.priceCents)}</p>
              </div>))}
            </div>);
          })}
          <div className="mt-5 text-center"><QrImg link={menuLink} size={160} label="QR Code do cardápio" /><p className="text-sm font-semibold">Peça pelo QR Code</p></div>
        </div>)}
        <button type="button" className={`${btnPrimary} mt-3`} onClick={() => window.print()}><Printer size={15} /> Imprimir / Salvar PDF</button>
      </div>),
    },
    {
      key: "ima", title: "Ímã de Geladeira", icon: <Magnet size={20} />,
      body: (<div>
        <p className="text-sm text-[var(--dim)]">Arte pronta do ímã com o QR da loja: imprima em papel adesivo/magnético ou mande o arquivo para a gráfica.</p>
        <div className="marketing-print mx-auto mt-3 max-w-sm rounded-3xl border-4 border-slate-900 bg-white p-5 text-center text-slate-900">
          <p className="font-display text-3xl font-black">{store.name}</p>
          <p className="mt-1 font-display text-lg font-bold">Bateu a fome? Peça aqui! 🍔</p>
          <QrImg link={menuLink} size={224} label={`QR Code de ${store.name} para ímã de geladeira`} />
          <p className="break-all font-semibold">{menuLink}</p>
          {store.whatsapp && <p className="font-display text-lg font-black">WhatsApp {fmtPhoneBR(store.whatsapp)}</p>}
          {store.hours && <p className="text-sm">{store.hours}</p>}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className={btnPrimary} onClick={() => window.print()}><Printer size={15} /> Imprimir ímã</button>
          {copyBtn("ima-link", menuLink, "Copiar link p/ gráfica")}
        </div>
      </div>),
    },
    {
      key: "redes", title: "Redes Sociais", icon: <Share2 size={20} />,
      body: s && (<div>
        <p className="text-sm text-[var(--dim)]">Links das redes da loja, salvos no MaiaFood para você abrir e divulgar rápido.</p>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <div><label className={labelCls} htmlFor="mk-soc-ig">Instagram</label><input id="mk-soc-ig" className={inputCls} value={s.socialInstagram} onChange={(e) => set({ socialInstagram: e.target.value })} placeholder="https://instagram.com/sualoja" /></div>
          <div><label className={labelCls} htmlFor="mk-soc-fb">Facebook</label><input id="mk-soc-fb" className={inputCls} value={s.socialFacebook} onChange={(e) => set({ socialFacebook: e.target.value })} placeholder="https://facebook.com/sualoja" /></div>
          <div><label className={labelCls} htmlFor="mk-soc-tt">TikTok</label><input id="mk-soc-tt" className={inputCls} value={s.socialTiktok} onChange={(e) => set({ socialTiktok: e.target.value })} placeholder="https://tiktok.com/@sualoja" /></div>
          <div><label className={labelCls} htmlFor="mk-soc-yt">YouTube</label><input id="mk-soc-yt" className={inputCls} value={s.socialYoutube} onChange={(e) => set({ socialYoutube: e.target.value })} placeholder="https://youtube.com/@sualoja" /></div>
        </div>
        {saveBtn}
        <div className="mt-3 flex flex-wrap gap-2">
          {([["Instagram", s.socialInstagram], ["Facebook", s.socialFacebook], ["TikTok", s.socialTiktok], ["YouTube", s.socialYoutube]] as [string, string][]).filter(([, u]) => u).map(([label, u]) => (
            <a key={label} className={btnGhost} href={u.startsWith("http") ? u : `https://${u}`} target="_blank" rel="noreferrer"><ExternalLink size={15} /> {label}</a>))}
          {copyBtn("bio", `${store.name} 🍔 Peça pelo link 👇\n${menuLink}`, "Copiar texto da bio")}
        </div>
      </div>),
    },
    {
      key: "artes", title: "Exemplos de Artes", icon: <ImageIcon size={20} />,
      body: s && (<div>
        <p className="text-sm text-[var(--dim)]">Textos prontos para stories/feed e um cartaz imprimível com o QR da loja. Copie, cole na sua arte e poste.</p>
        <div className="mt-3 space-y-2">
          {([
            ["arte-promo", "Promoção do dia", `🔥 PROMOÇÃO na ${store.name}! Hoje tem desconto pedindo pelo link. Corre: ${menuLink}`],
            ["arte-novidade", "Novidade no cardápio", `✨ NOVIDADE na ${store.name}! Já está no cardápio — peça pelo link: ${menuLink}`],
            ["arte-cupom", "Cupom", `🎁 Cupom ${s.bonusCouponCode} = ${s.bonusPercent}% OFF na ${store.name}. Use no link: ${menuLink}?cupom=${s.bonusCouponCode}`],
            ["arte-fds", "Fim de semana", `🍔 Fim de semana pede ${store.name}! Peça sem sair de casa: ${menuLink}`],
          ] as [string, string, string][]).map(([key, title, text]) => (
            <div key={key} className="rounded-xl bg-[var(--bg)] p-3"><p className="font-bold">{title}</p><p className="mt-1 text-sm text-[var(--dim)]">{text}</p>
              <div className="mt-2">{copyBtn(key, text)}</div></div>))}
        </div>
        <div className="marketing-print mx-auto mt-4 max-w-sm rounded-3xl bg-slate-900 p-6 text-center text-white">
          <p className="font-display text-3xl font-black">{store.name}</p>
          <p className="mt-1 font-display text-xl font-bold text-yellow-300">Peça pelo QR Code!</p>
          <div className="mx-auto mt-3 w-fit rounded-2xl bg-white p-2"><QrImg link={menuLink} size={208} label="QR Code do cartaz" /></div>
          <p className="mt-3 break-all font-semibold">{menuLink}</p>
        </div>
        <button type="button" className={`${btnPrimary} mt-3`} onClick={() => window.print()}><Printer size={15} /> Imprimir cartaz</button>
      </div>),
    },
    {
      key: "sorteio", title: "Sorteio", icon: <Trophy size={20} />,
      body: s && (<div>
        <p className="text-sm text-[var(--dim)]">Sorteia entre os clientes que pediram no período — um voto por cliente, sem contar pedido cancelado.</p>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <div><label className={labelCls} htmlFor="mk-prize">Prêmio</label><input id="mk-prize" className={inputCls} value={prize} onChange={(e) => setPrize(e.target.value)} placeholder="Ex.: 1 lanche grátis" /></div>
          <div><label className={labelCls} htmlFor="mk-period">Pedidos dos últimos (dias)</label><input id="mk-period" type="number" min={1} max={365} className={inputCls} value={periodDays} onChange={(e) => setPeriodDays(Number(e.target.value))} /></div>
        </div>
        <button type="button" className={`${btnPrimary} mt-3`} disabled={draw.isPending || !prize.trim()} onClick={() => draw.mutate()}>
          <Trophy size={16} /> {draw.isPending ? "Sorteando…" : "Sortear ganhador"}
        </button>
        {draw.data && (<div className="mt-3 rounded-2xl bg-emerald-50 p-4 text-center">
          <p className="text-sm font-semibold text-emerald-800">🏆 Ganhador entre {draw.data.participants} cliente(s)</p>
          <p className="font-display text-2xl font-black text-emerald-900">{draw.data.winnerName}</p>
          <div className="mt-2 flex flex-wrap justify-center gap-2">
            {waBtn(draw.data.winnerPhone, `Parabéns, ${draw.data.winnerName.split(" ")[0]}! 🎉 Você ganhou no sorteio da ${store.name}: ${prize}. Chama a gente aqui para resgatar!`, "Avisar ganhador")}
            {copyBtn("sorteio-post", `🏆 Resultado do sorteio da ${store.name}: o prêmio "${prize}" vai para ${draw.data.winnerName}! Parabéns 🎉 Obrigado a todos que participaram — peça pelo link: ${menuLink}`, "Copiar resultado p/ postar")}
          </div>
        </div>)}
        {s.raffleHistory.length > 0 && (<div className="mt-4"><h4 className="font-display font-black">Sorteios anteriores</h4>
          <div className="mt-2 space-y-2">{s.raffleHistory.map((r, i) => (
            <div key={i} className="rounded-xl bg-[var(--bg)] p-3 text-sm"><strong>{r.prize}</strong> → {r.winnerName} · {r.participants} participante(s) · {new Date(r.drawnAt).toLocaleDateString("pt-BR")}</div>))}
          </div></div>)}
      </div>),
    },
    {
      key: "dicas", title: "Dicas de marketing", icon: <Lightbulb size={20} />,
      body: (<div className="space-y-2">
        {[
          ["Cupom de primeira compra", "Ative o Bônus Novos Clientes e divulgue o link com cupom nas redes e no balcão."],
          ["Disparo na hora da fome", "Sexta e sábado no fim da tarde são os melhores horários para chamar no WhatsApp (Disparos WhatsApp)."],
          ["QR em todo lugar", "QR Delivery na embalagem e na vitrine, QR Mesa nas mesas, ímã de geladeira na entrega."],
          ["Cliente que volta", "Fidelidade/Cashback faz o cliente voltar; aniversariante chamado no dia vira pedido."],
          ["Avaliação no Google", "Peça avaliação após a entrega com o QR da Avaliação no Google — loja bem avaliada vende mais."],
          ["Recupere a sacola", "Chame quem montou a sacola e não finalizou em até 1 hora — é o pedido mais fácil de fechar."],
        ].map(([title, desc]) => (<div key={title} className="rounded-xl bg-[var(--bg)] p-3"><p className="font-bold">{title}</p><p className="text-sm text-[var(--dim)]">{desc}</p></div>))}
      </div>),
    },
  ];

  const norm = (t: string) => t.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const filtered = sections.filter((sec) => norm(sec.title).includes(norm(search)));

  return (
    <section className="mt-5">
      <div className="flex gap-2">
        <input aria-label="Buscar Funcionalidade" className={inputCls} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar Funcionalidade" />
        <span className="flex items-center rounded-xl bg-[#1d3557] px-3 text-white"><Search size={18} /></span>
      </div>
      {msg && <p role="status" className="mt-3 rounded-xl bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-700">{msg}</p>}
      {err && <p role="alert" className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm font-semibold text-red-700">{err}</p>}
      {mk.isLoading && <p className="mt-3 text-[var(--dim)]">Carregando marketing…</p>}
      <div className="mt-3 space-y-2">
        {filtered.map((sec) => (
          <div key={sec.key} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
            <button type="button" aria-expanded={openKey === sec.key} onClick={() => setOpenKey(openKey === sec.key ? null : sec.key)}
              className="flex w-full items-center gap-3 px-4 py-3.5 text-left">
              <span aria-hidden>{sec.icon}</span>
              <span className="flex-1 text-center font-display font-bold">{sec.title}</span>
              <span aria-hidden>{openKey === sec.key ? "−" : "›"}</span>
            </button>
            {openKey === sec.key && <div className="border-t border-[var(--border)] px-4 py-3">{sec.body}</div>}
          </div>
        ))}
        {filtered.length === 0 && <p className="text-[var(--dim)]">Nenhuma funcionalidade encontrada para essa busca.</p>}
      </div>
    </section>
  );
}

function ContasTab({ storeId }: { storeId: number }) {
  const qc = useQueryClient();
  // Período padrão: mês atual inteiro, igual à referência (01 até o último dia).
  const now = new Date();
  const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-01`;
  const monthEnd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate()).padStart(2, "0")}`;
  const [fStart, setFStart] = useState(monthStart);
  const [fEnd, setFEnd] = useState(monthEnd);
  const [fPay, setFPay] = useState("");
  const [fCategory, setFCategory] = useState("");
  const [fSupplier, setFSupplier] = useState("");
  const [showDeleted, setShowDeleted] = useState(false);
  // Filtro só vale ao tocar em Gerar (igual à referência).
  const [applied, setApplied] = useState({ start: monthStart, end: monthEnd, pay: "", category: "", supplier: "", showDeleted: false });
  const q = useQuery({ queryKey: ["bills", storeId, applied.showDeleted], queryFn: () => api.listBills({ storeId, includeDeleted: applied.showDeleted }) });
  const [err, setErr] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [desc, setDesc] = useState(""); const [kind, setKind] = useState<"pagar" | "receber">("pagar"); const [amount, setAmount] = useState(""); const [due, setDue] = useState(""); const [category, setCategory] = useState(""); const [supplier, setSupplier] = useState(""); const [payMethod, setPayMethod] = useState(""); const [paidForm, setPaidForm] = useState(false);
  const [editCats, setEditCats] = useState(false);
  const [editSups, setEditSups] = useState(false);
  const [newCat, setNewCat] = useState("");
  const [newSup, setNewSup] = useState("");
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const inv = () => qc.invalidateQueries({ queryKey: ["bills", storeId] });
  const onErr = (e: unknown) => setErr(e instanceof Error ? e.message : "Não foi possível salvar. Tente de novo.");
  const save = useMutation({
    mutationFn: async () => api.saveBill({ id: editingId, storeId, kind, description: desc.trim(), category: category.trim(), supplier: supplier.trim(), amountCents: parseBRL(amount) ?? 0, dueDate: due, paid: paidForm, paymentMethod: payMethod.trim() }),
    onSuccess: () => { setShowForm(false); setEditingId(null); setDesc(""); setAmount(""); setPaidForm(false); inv(); },
    onError: onErr,
  });
  type Bill = { id: number; kind: "pagar" | "receber"; description: string; category: string; supplier: string; amountCents: number; dueDate: string; paid: boolean; paidAt: string; deleted: boolean; paymentMethod: string };
  const togglePaid = useMutation({
    mutationFn: async (b: Bill) => api.saveBill({ id: b.id, storeId, kind: b.kind, description: b.description, category: b.category, supplier: b.supplier, amountCents: b.amountCents, dueDate: b.dueDate, paid: !b.paid, paymentMethod: b.paymentMethod }),
    onSuccess: inv, onError: onErr,
  });
  const del = useMutation({ mutationFn: async (a: { id: number; deleted: boolean }) => api.setBillDeleted({ ...a, storeId }), onSuccess: inv, onError: onErr });
  const saveCat = useMutation({ mutationFn: async (a: { id: number | null; name: string }) => api.saveBillCategory({ ...a, storeId }), onSuccess: () => { setNewCat(""); inv(); }, onError: onErr });
  const delCat = useMutation({ mutationFn: async (id: number) => api.deleteBillCategory({ id, storeId }), onSuccess: inv, onError: onErr });
  const saveSup = useMutation({ mutationFn: async (a: { id: number | null; name: string }) => api.saveBillSupplier({ ...a, storeId }), onSuccess: () => { setNewSup(""); inv(); }, onError: onErr });
  const delSup = useMutation({ mutationFn: async (id: number) => api.deleteBillSupplier({ id, storeId }), onSuccess: inv, onError: onErr });

  const all: Bill[] = q.data?.bills ?? [];
  const categories = q.data?.categories ?? [];
  const suppliers = q.data?.suppliers ?? [];
  const paymentMethods = q.data?.paymentMethods ?? [];
  const filtered = all.filter((b) =>
    (!applied.start || (b.dueDate && b.dueDate >= applied.start)) &&
    (!applied.end || (b.dueDate && b.dueDate <= applied.end)) &&
    (!applied.category || b.category.toLowerCase() === applied.category.toLowerCase()) &&
    (!applied.supplier || b.supplier.toLowerCase() === applied.supplier.toLowerCase()) &&
    (!applied.pay || b.paymentMethod.toLowerCase() === applied.pay.toLowerCase()));
  const pending = fStart !== applied.start || fEnd !== applied.end || fPay !== applied.pay || fCategory !== applied.category || fSupplier !== applied.supplier || showDeleted !== applied.showDeleted;
  const todayIso = new Date().toISOString().slice(0, 10);
  const fmtDate = (d: string) => d ? d.split("-").reverse().join("/") : "sem vencimento";
  const totals = (k: "pagar" | "receber") => {
    const rows = filtered.filter((b) => b.kind === k && !b.deleted);
    return {
      count: rows.length,
      open: rows.filter((b) => !b.paid).reduce((s, b) => s + b.amountCents, 0),
      paid: rows.filter((b) => b.paid).reduce((s, b) => s + b.amountCents, 0),
      total: rows.reduce((s, b) => s + b.amountCents, 0),
    };
  };
  const startNew = () => {
    setEditingId(null); setDesc(""); setKind("pagar"); setAmount(""); setDue(""); setCategory(""); setSupplier(""); setPayMethod(""); setPaidForm(false); setErr("");
    setShowForm(true);
  };
  const startEdit = (b: Bill) => {
    setEditingId(b.id); setDesc(b.description); setKind(b.kind); setAmount((b.amountCents / 100).toFixed(2).replace(".", ",")); setDue(b.dueDate);
    setCategory(b.category); setSupplier(b.supplier); setPayMethod(b.paymentMethod); setPaidForm(b.paid); setErr("");
    setShowForm(true);
  };
  const cardCls = "rounded-3xl bg-[var(--surface-alt)] p-4";
  const innerCls = "rounded-2xl bg-[var(--surface)] p-3";
  const selectCls = "w-full rounded-xl border-2 border-teal-700 bg-[var(--surface)] px-3 py-3 text-center font-display font-bold text-teal-800 outline-none";
  const navyBtn = "w-full rounded-xl bg-[#24425e] px-4 py-3.5 font-display text-base font-bold text-white disabled:opacity-50";
  const grayBtn = "flex-1 rounded-xl bg-[#7a7a7a] px-3 py-3 font-display font-bold text-white";

  const renderEditor = (which: "cat" | "sup") => {
    const items = which === "cat" ? categories : suppliers;
    const noun = which === "cat" ? "categoria" : "fornecedor";
    const newValue = which === "cat" ? newCat : newSup;
    const setNewValue = which === "cat" ? setNewCat : setNewSup;
    const saveMut = which === "cat" ? saveCat : saveSup;
    const delMut = which === "cat" ? delCat : delSup;
    return (
      <div className={`${innerCls} mt-3`}>
        <p className="font-display font-black">{which === "cat" ? "Categorias cadastradas" : "Fornecedores cadastrados"}</p>
        <p className="mt-0.5 text-xs text-[var(--dim)]">Renomear atualiza as contas que usam o nome antigo. {which === "cat" ? "Categoria" : "Fornecedor"} em uso numa conta não exclui.</p>
        <div className="mt-2 space-y-2">
          {items.map((it) => {
            const key = `${which}-${it.id}`;
            const value = drafts[key] ?? it.name;
            return (
              <div key={it.id} className="flex flex-wrap items-center gap-2">
                <input aria-label={`Nome do ${noun} ${it.name}`} className={`${inputCls} min-w-40 flex-1`} value={value} onChange={(e) => setDrafts((d) => ({ ...d, [key]: e.target.value }))} />
                <span className="text-xs text-[var(--dim)]">{it.billCount} conta(s)</span>
                <button type="button" className={btnGhost} disabled={saveMut.isPending || !value.trim() || value.trim() === it.name} onClick={() => { setErr(""); saveMut.mutate({ id: it.id, name: value.trim() }); }}>Salvar</button>
                <button type="button" className={btnGhost} disabled={delMut.isPending} onClick={() => { setErr(""); delMut.mutate(it.id); }}>Excluir</button>
              </div>
            );
          })}
          {items.length === 0 && <p className="text-sm text-[var(--dim)]">Nenhum {noun} cadastrado ainda.</p>}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <input aria-label={`Novo ${noun}`} className={`${inputCls} min-w-40 flex-1`} value={newValue} onChange={(e) => setNewValue(e.target.value)} placeholder={which === "cat" ? "Ex.: Insumos, Aluguel, Energia" : "Nome do fornecedor"} />
          <button type="button" className={btnPrimary} disabled={saveMut.isPending || !newValue.trim()} onClick={() => { setErr(""); saveMut.mutate({ id: null, name: newValue.trim() }); }}>Adicionar</button>
        </div>
      </div>
    );
  };

  const renderList = (k: "pagar" | "receber", title: string) => {
    const rows = filtered.filter((b) => b.kind === k);
    const t = totals(k);
    return (
      <section className={cardCls} aria-label={title}>
        <h4 className="text-center font-display text-2xl font-black">{title}</h4>
        <dl className="mt-3 grid grid-cols-3 gap-2 text-center">
          <div className={innerCls}><dt className="text-xs font-bold text-[var(--dim)]">Em aberto</dt><dd className="font-display font-black">{fmt(t.open)}</dd></div>
          <div className={innerCls}><dt className="text-xs font-bold text-[var(--dim)]">Baixado</dt><dd className="font-display font-black">{fmt(t.paid)}</dd></div>
          <div className={innerCls}><dt className="text-xs font-bold text-[var(--dim)]">Total ({t.count})</dt><dd className="font-display font-black">{fmt(t.total)}</dd></div>
        </dl>
        <div className="mt-3 space-y-2">
          {rows.map((b) => {
            const overdue = !b.paid && !b.deleted && b.dueDate && b.dueDate < todayIso;
            return (
              <article key={b.id} className={`${innerCls} ${b.deleted ? "opacity-55" : ""}`}>
                <div className="flex flex-wrap items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <strong className="font-display">{b.description}</strong>
                    <p className="text-sm text-[var(--dim)]">
                      {[b.category, b.supplier].filter(Boolean).join(" · ") || "Sem categoria/fornecedor"}
                      {" · "}vence {fmtDate(b.dueDate)}
                      {b.paymentMethod ? ` · ${b.paymentMethod}` : ""}
                      {b.paid && b.paidAt ? ` · baixada em ${fmtDate(b.paidAt)}` : ""}
                    </p>
                  </div>
                  <strong className="font-display text-lg font-black">{fmt(b.amountCents)}</strong>
                  <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${b.deleted ? "bg-slate-200 text-slate-700" : b.paid ? "bg-emerald-100 text-emerald-800" : overdue ? "bg-red-100 text-red-800" : "bg-amber-100 text-amber-800"}`}>
                    {b.deleted ? "Excluída" : b.paid ? "Baixada" : overdue ? "Vencida" : "Em aberto"}
                  </span>
                </div>
                <div className="mt-2 flex flex-wrap gap-2">
                  {!b.deleted && (
                    <button type="button" className={b.paid ? btnGhost : btnPrimary} disabled={togglePaid.isPending} onClick={() => { setErr(""); togglePaid.mutate(b); }}>
                      {b.paid ? "Reabrir" : k === "pagar" ? "Baixar / Pagar" : "Baixar / Receber"}
                    </button>
                  )}
                  {!b.deleted && <button type="button" className={btnGhost} onClick={() => startEdit(b)}>Editar</button>}
                  <button type="button" className={btnGhost} disabled={del.isPending} onClick={() => { setErr(""); del.mutate({ id: b.id, deleted: !b.deleted }); }}>
                    {b.deleted ? "Restaurar" : "Excluir"}
                  </button>
                </div>
              </article>
            );
          })}
          {rows.length === 0 && (
            <div className="py-6 text-center text-[var(--dim)]">
              <Menu size={28} className="mx-auto" aria-hidden />
              <p className="mt-1 font-semibold">Lista vazia</p>
              <p className="text-sm">Nenhuma conta neste período/filtro. Ajuste as datas e toque em Gerar.</p>
            </div>
          )}
        </div>
      </section>
    );
  };

  return (
    <section className="mt-5 max-w-3xl space-y-4">
      <div className={cardCls}>
        <div className="space-y-4">
          <div>
            <label htmlFor="bf-start" className="font-display text-lg font-black">Data início</label>
            <div className={`${innerCls} mt-1`}>
              <span className="font-display font-black">Data</span>
              <input id="bf-start" type="date" className={`${inputCls} mt-1`} value={fStart} onChange={(e) => setFStart(e.target.value)} />
            </div>
          </div>
          <div>
            <label htmlFor="bf-end" className="font-display text-lg font-black">Data fim</label>
            <div className={`${innerCls} mt-1`}>
              <span className="font-display font-black">Data</span>
              <input id="bf-end" type="date" className={`${inputCls} mt-1`} value={fEnd} onChange={(e) => setFEnd(e.target.value)} />
            </div>
          </div>
          <button type="button" className={navyBtn} onClick={() => { setErr(""); if (fStart && fEnd && fStart > fEnd) { setErr("A data início está depois da data fim."); return; } setApplied({ start: fStart, end: fEnd, pay: fPay, category: fCategory, supplier: fSupplier, showDeleted }); }}>
            Gerar
          </button>
          {pending && <p className="text-center text-sm font-semibold text-amber-700">Filtro alterado — toque em Gerar para aplicar.</p>}
          <div className={innerCls}>
            <p className="font-display text-lg font-black">Opções</p>
            <div className="mt-2 flex items-center justify-between gap-3 border-t border-[var(--border)] pt-3">
              <span className="font-display font-bold">Exibir excluídas</span>
              <button type="button" role="switch" aria-checked={showDeleted} aria-label="Exibir excluídas" onClick={() => setShowDeleted(!showDeleted)} className={`relative h-8 w-14 shrink-0 rounded-full transition-colors ${showDeleted ? "bg-teal-600" : "bg-slate-300"}`}>
                <span className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-all ${showDeleted ? "left-7" : "left-1"}`} />
              </button>
            </div>
          </div>
          <div>
            <label htmlFor="bf-pay" className="font-display text-lg font-black">Filtro por Pagamento</label>
            <div className={`${innerCls} mt-1`}>
              <select id="bf-pay" className={selectCls} value={fPay} onChange={(e) => setFPay(e.target.value)}>
                <option value="">Selecionar opção</option>
                {paymentMethods.map((m) => <option key={m} value={m}>{m}</option>)}
              </select>
              {paymentMethods.length === 0 && <p className="mt-1 text-center text-sm text-[var(--dim)]">Sem opções disponíveis — lance uma conta com forma de pagamento.</p>}
            </div>
          </div>
          <div>
            <label htmlFor="bf-cat" className="font-display text-lg font-black">Filtro por Categoria</label>
            <div className={`${innerCls} mt-1`}>
              {categories.length === 0 && <p className="mb-2 text-center text-[var(--dim)]">Sem opções disponíveis</p>}
              <select id="bf-cat" className={selectCls} value={fCategory} onChange={(e) => setFCategory(e.target.value)}>
                <option value="">Selecionar opção</option>
                {categories.map((c) => <option key={c.id} value={c.name}>{c.name}</option>)}
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="bf-sup" className="font-display text-lg font-black">Filtro por Fornecedor</label>
            <div className={`${innerCls} mt-1`}>
              {suppliers.length === 0 && <p className="mb-2 text-center text-[var(--dim)]">Sem opções disponíveis</p>}
              <select id="bf-sup" className={selectCls} value={fSupplier} onChange={(e) => setFSupplier(e.target.value)}>
                <option value="">Selecionar opção</option>
                {suppliers.map((s) => <option key={s.id} value={s.name}>{s.name}</option>)}
              </select>
            </div>
          </div>
          <div className="flex gap-2">
            <button type="button" className={grayBtn} aria-expanded={editCats} onClick={() => { setEditCats(!editCats); setEditSups(false); }}>Editar categorias</button>
            <button type="button" className={grayBtn} aria-expanded={editSups} onClick={() => { setEditSups(!editSups); setEditCats(false); }}>Editar fornecedores</button>
          </div>
          {editCats && renderEditor("cat")}
          {editSups && renderEditor("sup")}
          <button type="button" className={navyBtn} onClick={startNew}>Criar Nova Conta</button>
          {err && <p role="alert" className="text-sm font-semibold text-red-600">{err}</p>}
          {q.isPending && <p className="text-sm text-[var(--dim)]">Carregando contas…</p>}
        </div>
      </div>

      {showForm && (
        <form className={cardCls} onSubmit={(e) => { e.preventDefault(); setErr(""); if (!desc.trim()) { setErr("Descreva a conta."); return; } if ((parseBRL(amount) ?? 0) <= 0) { setErr("Digite um valor válido."); return; } save.mutate(); }}>
          <h4 className="font-display text-xl font-black">{editingId ? "Editar conta" : "Criar Nova Conta"}</h4>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2"><label htmlFor="bill-desc" className={labelCls}>Descrição *</label><input id="bill-desc" {...FIELDS.saveBill.description} className={inputCls} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="Ex.: Aluguel, Fornecedor de pães" /></div>
            <div><label htmlFor="bill-kind" className={labelCls}>Tipo</label><select id="bill-kind" className={inputCls} value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}><option value="pagar">Contas a Pagar</option><option value="receber">Contas a Receber</option></select></div>
            <div><label htmlFor="bill-amount" className={labelCls}>Valor (R$) *</label><input id="bill-amount" className={inputCls} value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" placeholder="0,00" /></div>
            <div><label htmlFor="bill-due" className={labelCls}>Vencimento</label><input id="bill-due" type="date" className={inputCls} value={due} onChange={(e) => setDue(e.target.value)} /></div>
            <div><label htmlFor="bill-pay" className={labelCls}>Forma de pagamento</label><input id="bill-pay" {...FIELDS.saveBill.paymentMethod} className={inputCls} value={payMethod} onChange={(e) => setPayMethod(e.target.value)} placeholder="Pix, boleto, cartão…" list="bill-pays" /><datalist id="bill-pays">{paymentMethods.map((m) => <option key={m} value={m} />)}</datalist></div>
            <div><label htmlFor="bill-cat" className={labelCls}>Categoria</label><input id="bill-cat" {...FIELDS.saveBill.category} className={inputCls} value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Digite ou escolha" list="bill-cats" /><datalist id="bill-cats">{categories.map((c) => <option key={c.id} value={c.name} />)}</datalist></div>
            <div><label htmlFor="bill-sup" className={labelCls}>Fornecedor</label><input id="bill-sup" {...FIELDS.saveBill.supplier} className={inputCls} value={supplier} onChange={(e) => setSupplier(e.target.value)} placeholder="Digite ou escolha" list="bill-sups" /><datalist id="bill-sups">{suppliers.map((s) => <option key={s.id} value={s.name} />)}</datalist></div>
            <label className="flex items-center gap-2 text-sm font-semibold sm:col-span-2"><input type="checkbox" checked={paidForm} onChange={(e) => setPaidForm(e.target.checked)} className="h-5 w-5 accent-[var(--accent)]" /> Já baixada ({kind === "pagar" ? "paga" : "recebida"})</label>
          </div>
          <p className="mt-2 text-xs text-[var(--dim)]">Categoria/fornecedor novos digitados aqui entram no cadastro da loja e aparecem nos filtros.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="submit" disabled={save.isPending} className={btnPrimary}>{editingId ? "Salvar conta" : "Criar Nova Conta"}</button>
            <button type="button" className={btnGhost} onClick={() => { setShowForm(false); setEditingId(null); }}>Cancelar</button>
          </div>
        </form>
      )}

      <p className="text-center text-sm font-semibold text-[var(--dim)]">
        Saldo em aberto no período: <strong className="text-[var(--text)]">{fmt(totals("receber").open - totals("pagar").open)}</strong> (a receber − a pagar)
      </p>
      {renderList("pagar", "Contas a Pagar")}
      {renderList("receber", "Contas a Receber")}
    </section>
  );
}

function MensalidadeTab({ storeId, store }: { storeId: number; store: Store }) {
  const q = useQuery({ queryKey: ["mensalidade", storeId], queryFn: () => api.getMensalidade({ storeId }) });
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [qrInvoiceId, setQrInvoiceId] = useState<number | null>(null);
  const [qrUrl, setQrUrl] = useState("");
  const invoices = q.data?.invoices ?? [];
  const qrInvoice = invoices.find((i) => i.id === qrInvoiceId) ?? null;
  const finWa = waIntlPhone(q.data?.financeWhatsapp ?? "");
  const blocked = q.data?.blocked || store.billingBlocked;
  useEffect(() => {
    let alive = true;
    if (!qrInvoice) { setQrUrl(""); return; }
    if (qrInvoice.pixQrCode.startsWith("data:image")) { setQrUrl(qrInvoice.pixQrCode); return; }
    const payload = qrInvoice.pixQrCode || qrInvoice.pixCode;
    if (!payload) { setQrUrl(""); return; }
    QRCode.toDataURL(payload, { width: 320, margin: 2 }).then((url) => { if (alive) setQrUrl(url); }).catch(() => { if (alive) setQrUrl(""); });
    return () => { alive = false; };
  }, [qrInvoiceId, qrInvoice?.pixQrCode, qrInvoice?.pixCode]);
  const statusLabel = (s: string) => s === "pago" ? "Pago" : s === "gratis" ? "Grátis" : s === "atrasado" ? "Atrasado" : "Em aberto";
  const statusCls = (s: string) => s === "pago" || s === "gratis" ? "font-semibold text-emerald-600" : s === "atrasado" ? "font-semibold text-red-600" : "font-semibold text-amber-600";
  const freeUntil = q.data?.freeUntil ?? "";
  const fmtDue = (d: string) => d ? new Date(`${d}T12:00:00`).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).replace(",", "") : "a definir";
  return (
    <section className="mt-5 max-w-3xl">
      {blocked && (
        <div role="alert" className="mt-3 rounded-2xl border border-red-300 bg-red-50 p-4 text-red-900">
          <p className="font-display text-lg font-black">Loja bloqueada por mensalidade vencida</p>
          <p className="mt-1 text-sm">A mensalidade venceu dia 10, os dias 11 e 12 foram tolerância e à meia-noite do dia 13 a loja bloqueou automaticamente. Ela não recebe pedidos até pagar — pague o PIX da fatura abaixo e a liberação é automática na confirmação do pagamento.</p>
        </div>
      )}
      <div className="mt-3 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
        {finWa ? (
          <>
            <p className="text-base">WhatsApp do nosso Financeiro: {fmtPhoneIntl(finWa)}</p>
            <a href={`https://wa.me/${finWa}?text=${encodeURIComponent(`Olá! Sou da loja ${store.name} e preciso falar sobre minha mensalidade do Maia Food.`)}`} target="_blank" rel="noreferrer" className="mt-2 flex items-center justify-center gap-2 rounded-xl bg-[#22c55e] px-4 py-3.5 text-lg font-bold text-white"><MessageCircle size={22} /> Chamar no WhatsApp</a>
          </>
        ) : (
          <p className="text-sm text-[var(--dim)]">WhatsApp do nosso Financeiro: ainda não configurado pelo dono do Maia Food (Painel do Dono → Configurações da plataforma → WhatsApp financeiro).</p>
        )}
        {freeUntil && (
          <p role="status" className="mt-5 rounded-xl bg-emerald-50 px-4 py-3 text-base font-bold text-emerald-800">Sua mensalidade está grátis até {fmtDataBR(freeUntil)} — nada a pagar neste período.</p>
        )}
        <p className="mt-5 text-base leading-relaxed">Caso você tenha uma mensalidade aberta, a data de vencimento é sempre o dia 10. A plataforma está sujeita a bloqueio a partir do dia 13 caso a mensalidade não seja paga. Os dias 11 e 12 são tolerância e, pagando o PIX, a liberação é automática.</p>
        <p className="mt-2 text-sm text-[var(--dim)]">Como o valor é calculado: o sistema soma tudo que sua loja vende no mês e enquadra na faixa — até R$ 2.000 grátis; acima de R$ 2.000 até R$ 5.000, R$ 60; acima de R$ 5.000 até R$ 100.000, R$ 100; acima disso, valor a combinar. Fecha no fim do mês e vence dia 10 do mês seguinte. Neste mês ({store.billingMonthLabel}) sua loja vendeu {fmt(store.monthSalesCents)} — faixa {store.tierLabel}.</p>
        {q.data && !q.data.providerConfigured && (
          <p className="mt-3 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">{q.data.warning || "Cobrança automática ainda não ativada no servidor: por enquanto o pagamento é pelo PIX manual da fatura."}</p>
        )}
        {q.data?.providerConfigured && <p className="mt-3 text-sm font-semibold text-emerald-700">Cobrança automática ativa via {q.data.providerLabel}: pagou o PIX, liberou sozinho.</p>}
        {q.isLoading && <p className="mt-3 text-sm text-[var(--dim)]">Carregando suas faturas…</p>}
      </div>
      <div className="mt-3 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--border)] text-[var(--dim)]">
                <th className="py-2 pr-3 font-bold underline">Vencimento</th>
                <th className="py-2 pr-3 font-bold underline">Valor</th>
                <th className="py-2 pr-3 font-bold underline">Status</th>
                <th className="py-2 pr-3 font-bold underline">QR Code</th>
                <th className="py-2 text-right font-bold underline">Código copia e cola PIX</th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((inv) => (
                <tr key={inv.id} className="border-b border-[var(--border)] align-top">
                  <td className="py-3 pr-3 whitespace-nowrap">{fmtDue(inv.dueDate)}{inv.referenceMonth ? <span className="block text-xs text-[var(--dim)]">Referência {inv.referenceMonth.split("-").reverse().join("/")}</span> : null}</td>
                  <td className="py-3 pr-3 whitespace-nowrap font-semibold">{fmt(inv.amountCents)}</td>
                  <td className="py-3 pr-3"><span className={statusCls(inv.status)}>{statusLabel(inv.status)}</span>{inv.blocking && <span className="mt-1 block text-xs font-bold text-red-700">Bloqueando a loja</span>}</td>
                  <td className="py-3 pr-3">{inv.status !== "pago" && inv.status !== "gratis" && (inv.pixQrCode || inv.pixCode) ? <button type="button" className="font-semibold text-sky-700 underline" onClick={() => setQrInvoiceId(inv.id)}>Ver QR</button> : <span className="text-[var(--dim)]">—</span>}</td>
                  <td className="py-3">{inv.status !== "pago" && inv.status !== "gratis" && inv.pixCode ? <button type="button" className="font-semibold text-sky-700 underline" onClick={() => { void copyTextToClipboard(inv.pixCode).then((ok) => { if (ok) setCopiedId(inv.id); }); }}>{copiedId === inv.id ? "Copiado!" : "Copiar"}</button> : <span className="text-[var(--dim)]">{inv.status === "pago" || inv.status === "gratis" ? "—" : "PIX ainda não gerado"}</span>}</td>
                </tr>
              ))}
              {invoices.length === 0 && !q.isLoading && (
                <tr><td colSpan={5} className="py-5 text-[var(--dim)]">Nenhuma fatura ainda. Se sua loja ficou na faixa grátis no mês fechado, não há nada a pagar; quando houver mensalidade, a fatura aparece aqui com QR Code e código copia e cola.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      {qrInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" role="dialog" aria-label="QR Code PIX da mensalidade">
          <div className="w-full max-w-sm rounded-3xl bg-white p-5 text-center text-slate-900">
            <p className="font-display text-lg font-black">QR Code PIX — {fmt(qrInvoice.amountCents)}</p>
            <p className="text-sm text-slate-600">Vencimento {fmtDue(qrInvoice.dueDate)} · aponte a câmera do app do seu banco</p>
            {qrUrl ? <img src={qrUrl} alt="QR Code PIX da mensalidade" className="mx-auto mt-3 h-64 w-64" /> : <p className="mt-3 text-sm text-slate-600">Não consegui desenhar o QR aqui — use o código copia e cola abaixo.</p>}
            <p className="mt-3 break-all rounded-lg bg-slate-100 p-3 font-mono text-[11px]">{qrInvoice.pixCode}</p>
            <div className="mt-3 flex gap-2">
              <button type="button" className={`${btnPrimary} flex-1`} onClick={() => { void copyTextToClipboard(qrInvoice.pixCode).then((ok) => { if (ok) setCopiedId(qrInvoice.id); }); }}>{copiedId === qrInvoice.id ? "Código copiado!" : "Copiar código PIX"}</button>
              <button type="button" className={`${btnGhost} flex-1`} onClick={() => setQrInvoiceId(null)}>Fechar</button>
            </div>
            <p className="mt-2 text-xs text-slate-500">Depois de pagar, a confirmação chega pelo provedor e a loja libera automaticamente. Se demorar, chame o Financeiro no WhatsApp.</p>
          </div>
        </div>
      )}
    </section>
  );
}

/* --------------------- Sugestões e Atualizações ---------------------- */

function fmtDataBR(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : iso;
}

const SUGESTAO_STATUS: Record<string, { label: string; cls: string }> = {
  nova: { label: "Enviada", cls: "bg-sky-100 text-sky-800" },
  lida: { label: "Lida pela equipe", cls: "bg-amber-100 text-amber-800" },
  respondida: { label: "Respondida", cls: "bg-emerald-100 text-emerald-800" },
  arquivada: { label: "Arquivada", cls: "bg-[var(--surface-alt)] text-[var(--dim)]" },
};

function SugestoesAtualizacoes({ storeId, newsGroupUrl }: { storeId: number; newsGroupUrl: string }) {
  const qc = useQueryClient();
  const [view, setView] = useState<"atualizacoes" | "sugestoes">("atualizacoes");
  const updates = useQuery({ queryKey: ["platform-updates"], queryFn: () => api.listPlatformUpdates({}) });
  const mine = useQuery({ queryKey: ["my-suggestions", storeId], queryFn: () => api.listMySuggestions({ storeId }), enabled: view === "sugestoes" });
  const [category, setCategory] = useState("Sugestão");
  const [message, setMessage] = useState("");
  const [err, setErr] = useState("");
  const [sent, setSent] = useState(false);
  const send = useMutation({
    mutationFn: async () => api.sendSuggestion({ storeId, category, message: message.trim() }),
    onSuccess: () => { setMessage(""); setErr(""); setSent(true); qc.invalidateQueries({ queryKey: ["my-suggestions", storeId] }); },
    onError: (e) => setErr(e instanceof Error ? e.message : "Não foi possível enviar a sugestão."),
  });
  const groupBtn = newsGroupUrl
    ? <a href={newsGroupUrl} target="_blank" rel="noreferrer" className="flex items-center justify-center gap-2 rounded-xl bg-[#22c55e] px-4 py-3.5 text-lg font-bold text-white"><MessageCircle size={22} /> Grupo de Novidades WhatsApp</a>
    : <p className="rounded-xl bg-[var(--surface-alt)] px-4 py-3 text-center text-sm text-[var(--dim)]">Grupo de Novidades WhatsApp: link ainda não configurado pelo dono do Maia Food.</p>;
  if (view === "sugestoes") {
    return (
      <div>
        <h3 className="text-center font-display text-2xl font-black">Sugestões</h3>
        <div className="mt-3 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <div className="flex flex-col gap-2">
            <button type="button" onClick={() => setView("atualizacoes")} className="rounded-xl bg-[#1e9bf0] px-4 py-3.5 text-lg font-bold text-white">Ver Atualizações</button>
            {groupBtn}
          </div>
          <form className="mt-4 grid gap-3" onSubmit={(e) => { e.preventDefault(); if (message.trim().length < 3) { setErr("Escreva a sugestão antes de enviar."); return; } setSent(false); send.mutate(); }}>
            <p className="font-display text-lg font-black">Enviar uma sugestão</p>
            <div>
              <label htmlFor="sug-cat" className={labelCls}>Tipo</label>
              <select id="sug-cat" className={inputCls} value={category} onChange={(e) => setCategory(e.target.value)}>
                <option>Sugestão</option><option>Melhoria</option><option>Nova função</option><option>Problema</option><option>Outro</option>
              </select>
            </div>
            <div>
              <label htmlFor="sug-msg" className={labelCls}>Sua sugestão</label>
              <textarea id="sug-msg" className={inputCls} rows={4} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="O que você quer que o Maia Food faça ou melhore?" />
            </div>
            <button type="submit" disabled={send.isPending} className="rounded-xl bg-[#1e3a5f] px-4 py-3.5 text-lg font-bold text-white">{send.isPending ? "Enviando…" : "Enviar sugestão"}</button>
            {err && <p role="alert" className="text-sm font-semibold text-red-600">{err}</p>}
            {sent && <p role="status" className="text-sm font-semibold text-emerald-600">Sugestão enviada! A resposta da equipe aparece aqui embaixo.</p>}
          </form>
        </div>
        <div className="mt-3 space-y-3">
          <p className="font-display text-lg font-black">Minhas sugestões</p>
          {mine.isLoading && <p className="text-sm text-[var(--dim)]">Carregando…</p>}
          {(mine.data?.suggestions ?? []).map((sg) => {
            const st = SUGESTAO_STATUS[sg.status] ?? SUGESTAO_STATUS.nova!;
            return (
              <article key={sg.id} className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm text-[var(--dim)]">{new Date(sg.createdAt).toLocaleDateString("pt-BR")} · {sg.category}</p>
                  <span className={`rounded-full px-2.5 py-1 text-xs font-black ${st.cls}`}>{st.label}</span>
                </div>
                <p className="mt-2 whitespace-pre-line">{sg.message}</p>
                {sg.ownerReply && (
                  <div className="mt-3 rounded-2xl bg-emerald-50 p-3">
                    <p className="text-xs font-black uppercase tracking-wide text-emerald-700">Resposta do Maia Food{sg.repliedAt ? ` · ${new Date(sg.repliedAt).toLocaleDateString("pt-BR")}` : ""}</p>
                    <p className="mt-1 whitespace-pre-line text-sm">{sg.ownerReply}</p>
                  </div>
                )}
              </article>
            );
          })}
          {!mine.isLoading && (mine.data?.suggestions ?? []).length === 0 && <p className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 text-sm text-[var(--dim)]">Você ainda não enviou nenhuma sugestão. Escreva acima — a equipe lê e responde por aqui.</p>}
        </div>
      </div>
    );
  }
  return (
    <div>
      <h3 className="text-center font-display text-2xl font-black">Atualizações</h3>
      <div className="mt-3 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <div className="flex flex-col gap-2">
          <button type="button" onClick={() => setView("sugestoes")} className="rounded-xl bg-[#1e9bf0] px-4 py-3.5 text-lg font-bold text-white">Ver Sugestões</button>
          {groupBtn}
        </div>
      </div>
      <div className="mt-3 space-y-3">
        {updates.isLoading && <p className="text-sm text-[var(--dim)]">Carregando novidades…</p>}
        {(updates.data?.updates ?? []).map((u) => (
          <article key={u.id} className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <p className="text-base">{fmtDataBR(u.publishedDate)}</p>
            <p className="mt-1 font-display text-lg font-black uppercase leading-snug">{u.title}</p>
            {u.body && <p className="mt-2 whitespace-pre-line leading-relaxed">{u.body}</p>}
          </article>
        ))}
        {!updates.isLoading && (updates.data?.updates ?? []).length === 0 && <p className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4 text-sm text-[var(--dim)]">Nenhuma novidade publicada ainda. Quando o Maia Food lançar algo novo, aparece aqui com a data.</p>}
      </div>
    </div>
  );
}

function MaisTab({ storeId, store, only }: { storeId: number; store: Store; only?: "suporte" | "parceiros" | "indicacoes" | "treinamento" | "sugestoes" }) {
  const platform = useQuery({ queryKey: ["platform"], queryFn: () => api.getPlatformSettings({}) });
  const partners = useQuery({ queryKey: ["partners"], queryFn: () => api.listPartners({}) });
  const [refMonthSel, setRefMonthSel] = useState(() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; });
  const refs = useQuery({ queryKey: ["referrals", storeId, refMonthSel], queryFn: () => api.listReferrals({ storeId, month: refMonthSel }) });
  const qc = useQueryClient();
  const s = platform.data?.settings ?? {};
  const [pixKey, setPixKey] = useState(""); const [bankName, setBankName] = useState(""); const [holder, setHolder] = useState(""); const [bankLoaded, setBankLoaded] = useState(false);
  const [refName, setRefName] = useState(""); const [refStore, setRefStore] = useState(""); const [refMonth, setRefMonth] = useState(""); const [refComm, setRefComm] = useState(""); const [refErr, setRefErr] = useState("");
  const [bug, setBug] = useState("");
  const [bugOpen, setBugOpen] = useState(false);
  const [faqOpen, setFaqOpen] = useState(false);
  if (refs.data && !bankLoaded) { setPixKey(refs.data.bank.pixKey); setBankName(refs.data.bank.bankName); setHolder(refs.data.bank.holderName); setBankLoaded(true); }
  const saveBank = useMutation({ mutationFn: async () => api.saveReferralBank({ storeId, pixKey: pixKey.trim(), bankName: bankName.trim(), holderName: holder.trim() }), onSuccess: () => qc.invalidateQueries({ queryKey: ["referrals", storeId] }) });
  const saveRef = useMutation({ mutationFn: async () => api.saveReferral({ storeId, referredName: refName.trim(), referredStore: refStore.trim(), month: refMonth.trim(), commissionCents: parseBRL(refComm) ?? 0, status: "pendente" }), onSuccess: () => { setRefName(""); setRefStore(""); qc.invalidateQueries({ queryKey: ["referrals", storeId] }); } });
  const [copiedRefLink, setCopiedRefLink] = useState(false);
  const refCode = refs.data?.referralCode || store.referralCode || store.slug;
  const refLink = referralFullLink(refCode);
  const refMonths = Array.from({ length: 12 }, (_, i) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - i); const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; const label = d.toLocaleDateString("pt-BR", { month: "long", year: "numeric" }); return { key, label: label.charAt(0).toUpperCase() + label.slice(1) }; });
  const supportWa = (s.support_whatsapp ?? "").replace(/\D/g, "");
  const waBtn = (num: string, text: string, label: string) => num ? <a href={`https://wa.me/${waIntlPhone(num)}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer" className={btnPrimary}>{label}</a> : <p className="text-sm text-[var(--dim)]">{label}: contato ainda não configurado pelo dono do Maia Food.</p>;
  return (
    <section className="mt-5 space-y-8 max-w-3xl">
      <div hidden={only != null && only !== "suporte"}>
        <h3 className="text-center font-display text-2xl font-black">Suporte ao Cliente</h3>
        <div className="mt-3 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <div className="flex flex-col gap-2">
            {s.news_group_url ? <a href={s.news_group_url} target="_blank" rel="noreferrer" className="flex items-center justify-center gap-2 rounded-xl bg-[#1e3a5f] px-4 py-3.5 font-bold text-white"><MessageCircle size={20} /> Grupo de novidades WhatsApp</a> : <p className="rounded-xl bg-[var(--surface-alt)] px-4 py-3 text-center text-sm text-[var(--dim)]">Grupo de novidades WhatsApp: link ainda não configurado pelo dono do Maia Food.</p>}
            {s.stores_group_url ? <a href={s.stores_group_url} target="_blank" rel="noreferrer" className="flex items-center justify-center gap-2 rounded-xl bg-[#1e3a5f] px-4 py-3.5 font-bold text-white"><MessageCircle size={20} /> Grupo de Lojistas no WhatsApp</a> : <p className="rounded-xl bg-[var(--surface-alt)] px-4 py-3 text-center text-sm text-[var(--dim)]">Grupo de Lojistas no WhatsApp: link ainda não configurado pelo dono do Maia Food.</p>}
            <button type="button" onClick={() => setBugOpen((v) => !v)} className="flex items-center justify-center gap-2 rounded-xl bg-[#f59e0b] px-4 py-3.5 font-bold text-white"><span className="font-display font-black">R$</span> {s.bug_reward_text?.trim() || "Achou um BUG? Ganhe $"}</button>
          </div>
          {bugOpen && (
            <div className="mt-3">
              <label htmlFor="bug-text" className={labelCls}>Descreva o problema</label><textarea id="bug-text" className={inputCls} rows={2} value={bug} onChange={(e) => setBug(e.target.value)} placeholder="O que aconteceu, em qual tela?" />
              {supportWa && bug.trim() ? <a href={`https://wa.me/${waIntlPhone(supportWa)}?text=${encodeURIComponent(`[Bug Maia Food — ${store.name}] ${bug.trim()}`)}`} target="_blank" rel="noreferrer" className="mt-2 flex items-center justify-center gap-2 rounded-xl bg-[#22c55e] px-4 py-3 font-bold text-white"><MessageCircle size={20} /> Enviar bug no WhatsApp</a> : <p className="mt-1 text-xs text-[var(--dim)]">Escreva a descrição{!supportWa ? " (o WhatsApp de suporte será configurado pelo dono)" : ""} para enviar.</p>}
            </div>
          )}
        </div>
        <div className="mt-3 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5 text-center">
          <p className="font-display text-xl font-black">Perguntas Frequentes</p>
          <button type="button" onClick={() => setFaqOpen((v) => !v)} className="mt-1 font-semibold text-sky-600 underline">{faqOpen ? "recolher" : "expandir"}</button>
          {faqOpen && (
            <div className="mt-3 space-y-3 text-left text-sm">
              {(s.faq_text?.trim() ? s.faq_text.split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean) : [
                "Como recebo pedidos?\nPelo cardápio da loja (link em Início do painel) e pelo PDV para pedidos de balcão/telefone.",
                "Como pauso um item?\nTela Pausar Itens, no Início do painel — o item some das vendas sem ser excluído.",
                "Quando vence a mensalidade?\nVence sempre dia 10, com tolerância nos dias 11 e 12 e bloqueio a partir do dia 13. Pague em Suporte → Pagamento Mensalidade.",
                "O iFood já está conectado?\nSó com Merchant ID e credenciais de parceiro, na tela Integrações / iFood. Sem isso, lance pedidos do iFood pelo PDV.",
              ]).map((block, i) => { const [q, ...rest] = block.split("\n"); return <div key={i}><p className="font-bold">{q}</p>{rest.length > 0 && <p className="mt-0.5 text-[var(--dim)]">{rest.join(" ")}</p>}</div>; })}
            </div>
          )}
        </div>
        <div className="mt-3 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <p className="text-center font-display text-xl font-black">Suporte via WhatsApp</p>
          <div className="mt-3 space-y-1 text-base">
            {s.support_hours?.trim() ? <p>{s.support_hours}</p> : <p className="text-[var(--dim)]">Horário de atendimento a configurar pelo dono do Maia Food.</p>}
            {s.support_hours_2?.trim() ? <p>{s.support_hours_2}</p> : null}
            {supportWa ? <p>Telefone: {fmtPhoneIntl(supportWa)}</p> : <p className="text-[var(--dim)]">Telefone ainda não configurado pelo dono.</p>}
          </div>
          <p className="mt-4 font-semibold text-red-500">Se precisar de alterações na sua loja, contate nosso Suporte usando seus números em cadastro!</p>
          {supportWa ? <a href={`https://wa.me/${waIntlPhone(supportWa)}?text=${encodeURIComponent(`Olá! Sou da loja ${store.name} e preciso de suporte no Maia Food.`)}`} target="_blank" rel="noreferrer" className="mt-3 flex items-center justify-center gap-2 rounded-xl bg-[#22c55e] px-4 py-3.5 text-lg font-bold text-white"><MessageCircle size={22} /> Abrir o WhatsApp de Suporte</a> : <p className="mt-3 text-sm text-[var(--dim)]">WhatsApp de suporte ainda não configurado pelo dono do Maia Food.</p>}
        </div>
        <div className="mt-3 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <p className="text-center font-display text-xl font-black">Números de WhatsApp do financeiro/comercial:</p>
          <div className="mt-4 space-y-4">
            <div>
              <p className="text-base">Financeiro: {(s.finance_whatsapp ?? "").replace(/\D/g, "") ? fmtPhoneIntl(s.finance_whatsapp ?? "") : "ainda não configurado pelo dono"}</p>
              {(s.finance_whatsapp ?? "").replace(/\D/g, "") ? <a href={`https://wa.me/${waIntlPhone(s.finance_whatsapp ?? "")}?text=${encodeURIComponent(`Olá! Sou da loja ${store.name}, assunto financeiro.`)}`} target="_blank" rel="noreferrer" className="mt-1.5 flex items-center justify-center gap-2 rounded-xl bg-[#22c55e] px-4 py-3.5 text-lg font-bold text-white"><MessageCircle size={22} /> Abrir o WhatsApp do Financeiro</a> : null}
            </div>
            <div>
              <p className="text-base">Comercial: {(s.commercial_whatsapp ?? "").replace(/\D/g, "") ? fmtPhoneIntl(s.commercial_whatsapp ?? "") : "ainda não configurado pelo dono"}</p>
              {(s.commercial_whatsapp ?? "").replace(/\D/g, "") ? <a href={`https://wa.me/${waIntlPhone(s.commercial_whatsapp ?? "")}?text=${encodeURIComponent(`Olá! Sou da loja ${store.name}, assunto comercial.`)}`} target="_blank" rel="noreferrer" className="mt-1.5 flex items-center justify-center gap-2 rounded-xl bg-[#22c55e] px-4 py-3.5 text-lg font-bold text-white"><MessageCircle size={22} /> Abrir o WhatsApp do Comercial</a> : null}
            </div>
          </div>
        </div>
      </div>
      <div hidden={only != null}>
        <h3 className="font-display text-xl font-black">Impressoras</h3>
        <div className="mt-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 text-sm">
          <p>Impressora atual: <strong>{store.printerName || "não definida"}</strong> · Impressão automática: <strong>{store.autoPrint ? "ligada" : "desligada"}</strong> (configure na tela Impressoras, no Início do painel).</p>
          <p className="mt-1 text-[var(--dim)]">Tipo de impressora (Bluetooth nova/antiga, USB, rede/IP ou janela do aparelho), papel 58/80 mm, impressão customizada, modo, fonte e comanda de teste ficam na tela Impressoras, no Início do painel.</p>
        </div>
      </div>
      <div hidden={only != null && only !== "indicacoes"}>
        <h3 className="font-display text-xl font-black">Indique e ganhe</h3>
        <div className="mt-3 space-y-3">
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <p className="flex items-center gap-2 font-display text-lg font-black"><Gift size={22} className="shrink-0 text-[var(--accent)]" /> Indique lojas e ganhe todo mês</p>
            <p className="mt-1 text-sm text-[var(--dim)]">Você indica outras lojas para o Maia Food e ganha comissão todo mês por cada loja indicada. É simples: você só manda o seu link, e a comissão cai no seu PIX.</p>
          </div>
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <p className="font-display font-black">Como funciona, em 3 passos</p>
            <ol className="mt-3 space-y-3 text-sm">
              <li className="flex gap-3"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#e11d2e] font-display font-black text-white">1</span><p><strong>Copie o seu link individual</strong>, que está logo abaixo nesta tela. Esse link é só seu.</p></li>
              <li className="flex gap-3"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#f59e0b] font-display font-black text-white">2</span><p><strong>Mande o link para uma loja que você conhece</strong> — pelo WhatsApp ou pessoalmente, em qualquer lugar do Brasil. Pode ser hamburgueria, pizzaria, açaí, adega, qualquer loja que vende por delivery.</p></li>
              <li className="flex gap-3"><span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#1faa55] font-display font-black text-white">3</span><p><strong>Ela cria a loja pelo seu link e fica vinculada a você para sempre.</strong> Você não precisa fazer mais nada: a loja aparece aqui embaixo, na sua lista de indicados.</p></li>
            </ol>
          </div>
          <div className="rounded-2xl border-2 border-emerald-300 bg-emerald-50 p-4">
            <p className="flex items-center gap-2 font-display text-lg font-black text-emerald-900"><Wallet size={22} className="shrink-0" /> Quanto você ganha</p>
            <p className="mt-1 text-sm text-emerald-900"><strong className="font-display text-xl">{fmt(refs.data?.commissionCents ?? 2000)} por mês, por loja indicada, vitalício</strong> — enquanto a loja indicada estiver no Maia Food, a comissão é sua, mês após mês.</p>
          </div>
          <div className="rounded-2xl border-2 border-amber-300 bg-amber-50 p-4 text-sm">
            <p className="font-display font-black text-amber-900">A única condição, sem letra miúda</p>
            <p className="mt-1 text-amber-900">A comissão só vale nos meses em que a loja indicada produzir a mensalidade de <strong>{fmt(refs.data?.qualifyingFeeCents ?? 10000)}</strong>, ou seja, <strong>vender acima de R$ 5.000 no mês</strong> pelo Maia Food.</p>
            <p className="mt-1 text-amber-900">Se num mês ela vender menos e ficar no plano grátis ou na mensalidade de R$ 60, a comissão daquele mês é <strong>R$ 0</strong>. Mas fique tranquilo: <strong>o vínculo continua seu</strong>, e quando ela voltar a produzir a mensalidade de {fmt(refs.data?.qualifyingFeeCents ?? 10000)}, a sua comissão de {fmt(refs.data?.commissionCents ?? 2000)} volta junto.</p>
          </div>
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
            <p className="flex items-center gap-2 font-display font-black"><TrendingUp size={20} className="shrink-0 text-[var(--accent)]" /> Exemplo de quanto dá para ganhar</p>
            <p className="mt-1 text-sm text-[var(--dim)]">Contando só as lojas que produziram a mensalidade de {fmt(refs.data?.qualifyingFeeCents ?? 10000)} no mês:</p>
            <div className="mt-3 grid grid-cols-2 gap-2 text-center">
              {[5, 10, 50, 100].map((n) => (
                <div key={n} className="rounded-2xl bg-[var(--surface-alt)] p-3">
                  <p className="text-sm font-semibold text-[var(--dim)]">{n} lojas indicadas</p>
                  <p className="font-display text-xl font-black">{fmt((refs.data?.commissionCents ?? 2000) * n)}<span className="text-sm font-bold text-[var(--dim)]">/mês</span></p>
                </div>
              ))}
            </div>
            <p className="mt-2 text-sm text-[var(--dim)]">Todo mês, sem você precisar fazer nada depois de indicar. Quanto mais lojas você indicar, maior a sua renda mensal.</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 text-sm">
              <p className="flex items-center gap-2 font-display font-black"><Wallet size={19} className="shrink-0 text-[var(--accent)]" /> Como você recebe</p>
              <p className="mt-1 text-[var(--dim)]">Cadastre o seu <strong className="text-[var(--text)]">PIX nos dados bancários</strong> logo abaixo. O total de comissões do mês aparece na lista dos seus indicados, e o pagamento é feito nesse PIX.</p>
            </div>
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 text-sm">
              <p className="flex items-center gap-2 font-display font-black"><Users size={19} className="shrink-0 text-[var(--accent)]" /> Onde você acompanha</p>
              <p className="mt-1 text-[var(--dim)]">Logo abaixo, na <strong className="text-[var(--text)]">lista dos seus indicados</strong>, você vê cada loja que entrou pelo seu link, o faturamento dela em faixa, se ela pagou a mensalidade e quanto de comissão você ganhou no mês.</p>
            </div>
          </div>
        </div>
        <div className="mt-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <p className="font-display font-black">Seu link individual</p>
          <p className="mt-1 break-all rounded-xl bg-[var(--surface-alt)] px-3 py-2.5 font-display font-bold text-[var(--accent)]">{refLink}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={() => { void copyTextToClipboard(refLink).then(setCopiedRefLink); }} className="inline-flex items-center gap-2 rounded-xl bg-[#1a1a1a] px-4 py-3 font-display font-bold text-white"><Copy size={17} /> {copiedRefLink ? "Link copiado!" : "Copiar Link"}</button>
            <a href={`https://wa.me/?text=${encodeURIComponent(referralShareText(store.name, refCode))}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-xl bg-[#1faa55] px-4 py-3 font-display font-bold text-white"><MessageCircle size={17} /> Compartilhar no WhatsApp</a>
          </div>
          <p className="mt-2 text-xs text-[var(--dim)]">Quem criar a loja por esse link já nasce vinculado a você. O pagamento da comissão é manual: o Maia Food paga no PIX que você cadastrar abaixo.</p>
        </div>
        <form className="mt-3 grid gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:grid-cols-3" onSubmit={(e) => { e.preventDefault(); saveBank.mutate(); }}>
          <p className="font-display font-black sm:col-span-3">Dados bancários para recebimento das comissões</p>
          <div><label htmlFor="rb-pix" className={labelCls}>Chave PIX para comissões</label><input id="rb-pix" {...FIELDS.saveReferralBank.pixKey} className={inputCls} value={pixKey} onChange={(e) => setPixKey(e.target.value)} /></div>
          <div><label htmlFor="rb-bank" className={labelCls}>Banco</label><input id="rb-bank" {...FIELDS.saveReferralBank.bankName} className={inputCls} value={bankName} onChange={(e) => setBankName(e.target.value)} /></div>
          <div><label htmlFor="rb-holder" className={labelCls}>Titular</label><input id="rb-holder" {...FIELDS.saveReferralBank.holderName} className={inputCls} value={holder} onChange={(e) => setHolder(e.target.value)} /></div>
          <button type="submit" disabled={saveBank.isPending} className={btnPrimary}>Salvar dados bancários</button>
          {saveBank.isSuccess && <p role="status" className="text-sm font-semibold text-emerald-600">Dados salvos.</p>}
        </form>
        <div className="mt-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <p className="font-display text-lg font-black">Lista dos seus indicados e comissões</p>
          <p className="mt-1 text-sm">Total de comissões a serem pagas neste mês: <strong className="font-display text-lg">{fmt(refs.data?.totalCommissionCents ?? 0)}</strong></p>
          <p className="text-xs text-[var(--dim)]">Automáticas do link: {fmt(refs.data?.automaticCommissionCents ?? 0)} · Registros manuais antigos: {fmt(refs.data?.manualCommissionCents ?? 0)}. O financeiro do Maia Food paga no seu PIX cadastrado acima.</p>
          <div className="mt-3 max-w-56">
            <label htmlFor="ref-month" className={labelCls}>Mês</label>
            <select id="ref-month" className={inputCls} value={refMonthSel} onChange={(e) => setRefMonthSel(e.target.value)}>
              {refMonths.map((m) => <option key={m.key} value={m.key}>{m.label}</option>)}
            </select>
          </div>
          {refs.isLoading && <p className="mt-3 text-sm text-[var(--dim)]">Carregando indicados…</p>}
          <ul className="mt-3 space-y-3">
            {(refs.data?.indicated ?? []).map((ind) => (
              <li key={ind.storeId} className="rounded-2xl border border-[var(--border)] bg-[var(--surface-alt)] p-3 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <p className="font-display font-black">{ind.name}</p>
                  <span className={ind.qualifies ? "rounded-full bg-emerald-100 px-2.5 py-1 text-xs font-black text-emerald-800" : "rounded-full bg-[var(--surface)] px-2.5 py-1 text-xs font-black text-[var(--dim)]"}>{ind.qualifies ? `Comissão ${fmt(ind.commissionCents)}` : "Sem comissão neste mês"}</span>
                </div>
                <dl className="mt-2 grid gap-1">
                  <div className="flex justify-between gap-3 border-b border-[var(--border)] pb-1"><dt className="text-[var(--dim)]">E-mail do negócio</dt><dd className="break-all text-right font-semibold">{ind.email || "—"}</dd></div>
                  <div className="flex justify-between gap-3 border-b border-[var(--border)] pb-1"><dt className="text-[var(--dim)]">Telefone do negócio</dt><dd className="font-semibold">{ind.whatsapp ? fmtPhoneBR(ind.whatsapp) : "—"}</dd></div>
                  <div className="flex justify-between gap-3 border-b border-[var(--border)] pb-1"><dt className="text-[var(--dim)]">Data do cadastro</dt><dd className="font-semibold">{new Date(ind.createdAt).toLocaleDateString("pt-BR")}</dd></div>
                  <div className="flex justify-between gap-3 border-b border-[var(--border)] pb-1"><dt className="text-[var(--dim)]">Faturamento no mês anterior</dt><dd className="text-right font-semibold">{ind.prevMonthSalesLabel}</dd></div>
                  <div className="flex justify-between gap-3 border-b border-[var(--border)] pb-1"><dt className="text-[var(--dim)]">Pagou a mensalidade?</dt><dd className="text-right font-semibold">{ind.paidMonthlyFeeLabel}</dd></div>
                  <div className="flex justify-between gap-3 border-b border-[var(--border)] pb-1"><dt className="text-[var(--dim)]">Faturamento no mês atual</dt><dd className="text-right font-semibold">{ind.monthSalesLabel}</dd></div>
                  <div className="flex justify-between gap-3 border-b border-[var(--border)] pb-1"><dt className="text-[var(--dim)]">Mensalidade produzida</dt><dd className="font-semibold">{ind.monthlyFeeCents === null ? "Sob consulta (acima de R$ 100)" : fmt(ind.monthlyFeeCents)}</dd></div>
                  <div className="flex justify-between gap-3"><dt className="text-[var(--dim)]">Comissão deste mês</dt><dd className="font-display font-black">{fmt(ind.commissionCents)}</dd></div>
                </dl>
              </li>
            ))}
            {!refs.isLoading && (refs.data?.indicated ?? []).length === 0 && <li className="text-sm text-[var(--dim)]">Nenhuma loja indicada pelo seu link ainda. Compartilhe seu link individual acima: quem criar a loja por ele aparece aqui embaixo de você.</li>}
          </ul>
        </div>
        <details className="mt-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <summary className="cursor-pointer font-display font-black">Registros manuais antigos</summary>
          <p className="mt-1 text-sm text-[var(--dim)]">Indicações registradas na mão antes do link automático continuam aqui e entram no total do mês escolhido.</p>
          <form className="mt-3 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); if (!refName.trim()) { setRefErr("Digite o nome do indicado para registrar."); return; } setRefErr(""); saveRef.mutate(); }}>
            <input aria-label="Nome do indicado" {...FIELDS.saveReferral.referredName} className={inputCls + " max-w-56"} value={refName} onChange={(e) => setRefName(e.target.value)} placeholder="Nome do indicado" />
            <input aria-label="Loja do indicado" {...FIELDS.saveReferral.referredStore} className={inputCls + " max-w-56"} value={refStore} onChange={(e) => setRefStore(e.target.value)} placeholder="Loja do indicado" />
            <input aria-label="Mês da comissão" {...FIELDS.saveReferral.month} className={inputCls + " max-w-36"} value={refMonth} onChange={(e) => setRefMonth(e.target.value)} placeholder="Mês (ex.: 2026-12)" />
            <input aria-label="Comissão em reais" className={inputCls + " max-w-36"} value={refComm} onChange={(e) => setRefComm(e.target.value)} placeholder="Comissão R$" inputMode="decimal" />
            <button type="submit" disabled={saveRef.isPending} className={btnPrimary}>Registrar indicado</button>
            {refErr && <p role="alert" className="w-full text-sm font-semibold text-red-600">{refErr}</p>}
          </form>
          <ul className="mt-3 space-y-1 text-sm">{(refs.data?.referrals ?? []).map((r) => (<li key={r.id} className="flex justify-between rounded-xl bg-[var(--surface-alt)] px-3 py-2"><span>{r.referredName}{r.referredStore ? ` — ${r.referredStore}` : ""} · {r.month || "sem mês"} · {r.status}</span><strong>{fmt(r.commissionCents)}</strong></li>))}{(refs.data?.referrals ?? []).length === 0 && <li className="text-[var(--dim)]">Nenhum registro manual.</li>}</ul>
        </details>
      </div>
      <div hidden={only != null && only !== "treinamento"}>
        <h3 className="font-display text-xl font-black">Treinamento + Montagem de Cardápio</h3>
        <div className="mt-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 text-sm">
          {s.training_enabled === "1" ? (<><p>Serviço opcional: nossa equipe monta seu cardápio e treina você para operar o Maia Food.{s.training_price_cents && Number(s.training_price_cents) > 0 ? <> Valor: <strong>{fmt(Number(s.training_price_cents))}</strong> (pagamento único, definido pelo Maia Food).</> : null}</p><div className="mt-2">{waBtn(supportWa, `Olá! Sou da loja ${store.name} e quero o Treinamento + Montagem de Cardápio do Maia Food.`, "Chamar no WhatsApp para começar")}</div></>)
          : <p className="text-[var(--dim)]">Serviço opcional ainda não ativado pelo dono do Maia Food (ele define ativação e valor no Painel do Dono).</p>}
        </div>
      </div>
      <div hidden={only != null && only !== "sugestoes"}>
        <SugestoesAtualizacoes storeId={storeId} newsGroupUrl={s.news_group_url ?? ""} />
      </div>
      <div hidden={only != null && only !== "parceiros"}>
        <h3 className="font-display text-xl font-black">Parceiros</h3>
        <div className="mt-2 grid gap-3 sm:grid-cols-2">
          {(partners.data?.partners ?? []).filter((pt) => pt.active).map((pt) => (
            <article key={pt.id} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4"><p className="font-display font-bold">{pt.name}</p>
              <p className="text-xs font-semibold text-[var(--dim)]">{pt.category}</p><p className="mt-1 text-sm text-[var(--dim)]">{pt.description}</p>
              <div className="mt-2 flex flex-wrap gap-2">{pt.siteUrl && <a href={pt.siteUrl} target="_blank" rel="noreferrer" className={btnGhost}>Acessar site</a>}{pt.whatsapp && <a href={`https://wa.me/${waIntlPhone(pt.whatsapp)}`} target="_blank" rel="noreferrer" className={btnPrimary}>Chamar no WhatsApp</a>}</div>
            </article>))}
          {(partners.data?.partners ?? []).length === 0 && <p className="text-sm text-[var(--dim)]">Nenhum parceiro cadastrado ainda. O dono do Maia Food cadastra parceiros (maquininha, gráfica, tablets, nota fiscal, crédito para fornecedores, logística) no Painel do Dono.</p>}
        </div>
      </div>
    </section>
  );
}


/* -------------------------------- Owner panel ------------------------------ */

function PlatformAdmin() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["platform-owner"], queryFn: () => api.getPlatformSettings({ adminToken: readOwnerToken() }) });
  const KEYS: { key: string; label: string; placeholder?: string; multiline?: boolean }[] = [
    { key: "support_whatsapp", label: "WhatsApp do suporte (com DDD)" },
    { key: "support_hours", label: "Horário do suporte (linha 1)", placeholder: "Ex.: Segunda a sábado, das 9h às 18h" },
    { key: "support_hours_2", label: "Horário do suporte (linha 2)", placeholder: "Ex.: Domingo, das 9h às 13h" },
    { key: "bug_reward_text", label: "Texto do botão de bug (Suporte)", placeholder: "Achou um BUG? Ganhe $" },
    { key: "faq_text", label: "Perguntas Frequentes (Suporte) — pergunta na 1ª linha, resposta embaixo, linha em branco entre elas", placeholder: "Como recebo pedidos?\nPelo cardápio da loja…", multiline: true },
    { key: "finance_whatsapp", label: "WhatsApp financeiro (com DDD)" },
    { key: "commercial_whatsapp", label: "WhatsApp comercial (com DDD)" },
    { key: "due_rule", label: "Regra de vencimento/bloqueio da mensalidade", placeholder: "Vence dia 10, tolerância dias 11 e 12, bloqueio 00:00 do dia 13" },
    { key: "platform_pix_key", label: "Chave PIX da plataforma (fallback manual das faturas)" },
    { key: "platform_pix_name", label: "Nome do recebedor PIX (sua empresa/PJ)", placeholder: "Ex.: MAIA FOOD" },
    { key: "training_enabled", label: "Treinamento + Montagem ativo? (1 = sim, 0 = não)" },
    { key: "training_price_cents", label: "Valor do Treinamento + Montagem (em centavos)", placeholder: "Ex.: 5000 = R$ 50,00 — você define" },
    { key: "news_group_url", label: "Link do grupo de novidades (WhatsApp)" },
    { key: "stores_group_url", label: "Link do grupo de lojistas (WhatsApp)" },
    { key: "videos_montar_url", label: "Link dos vídeos como montar (Pausar Itens / Editar Cardápio)", placeholder: "https://… (YouTube/Drive) — vazio = aviso honesto na tela" },
    { key: "montamos_url", label: "Link Montamos p/ você (vazio = abre a tela Treinamento)", placeholder: "https://…" },
  ];
  const [vals, setVals] = useState<Record<string, string>>({});
  const [loaded, setLoaded] = useState(false);
  const [saved, setSaved] = useState(false);
  if (q.data && !loaded) { setVals(q.data.settings); setLoaded(true); }
  const save = useMutation({
    mutationFn: async () => api.savePlatformSettings({ adminToken: readOwnerToken(), entries: KEYS.map((k) => ({ key: k.key, value: (vals[k.key] ?? "").trim() })) }),
    onSuccess: () => { setSaved(true); qc.invalidateQueries({ queryKey: ["platform"] }); },
  });
  const [invStore, setInvStore] = useState("");
  const [invDue, setInvDue] = useState("");
  const [invAmount, setInvAmount] = useState("");
  const [invPix, setInvPix] = useState("");
  const [invMsg, setInvMsg] = useState("");
  const storesQ = useQuery({ queryKey: ["stores"], queryFn: () => api.listStores({}) });
  const genInvoice = useMutation({
    mutationFn: async () => api.saveInvoice({ adminToken: readOwnerToken(), id: null, storeId: Number(invStore), dueDate: invDue, amountCents: parseBRL(invAmount) ?? 0, status: "aberto", pixCode: invPix.trim() }),
    onSuccess: () => { setInvMsg("Mensalidade gerada — a loja vê na tela Pagamento Mensalidade do painel dela."); qc.invalidateQueries({ queryKey: ["invoices"] }); },
    onError: (e) => setInvMsg(e instanceof Error ? e.message : "Erro ao gerar mensalidade."),
  });
  const partnersQ = useQuery({ queryKey: ["partners"], queryFn: () => api.listPartners({}) });
  const [pName, setPName] = useState(""); const [pCat, setPCat] = useState(""); const [pDesc, setPDesc] = useState(""); const [pSite, setPSite] = useState(""); const [pWa, setPWa] = useState(""); const [pErr, setPErr] = useState("");
  const savePartner = useMutation({
    mutationFn: async () => api.savePartner({ adminToken: readOwnerToken(), id: null, name: pName.trim(), category: pCat.trim(), description: pDesc.trim(), siteUrl: pSite.trim(), whatsapp: pWa.trim(), active: true }),
    onSuccess: () => { setPName(""); setPDesc(""); qc.invalidateQueries({ queryKey: ["partners"] }); },
  });
  const delPartner = useMutation({ mutationFn: async (id: number) => api.deletePartner({ id, adminToken: readOwnerToken() }), onSuccess: () => qc.invalidateQueries({ queryKey: ["partners"] }) });
  const updatesQ = useQuery({ queryKey: ["platform-updates-owner"], queryFn: () => api.listPlatformUpdates({ adminToken: readOwnerToken() }) });
  const [updId, setUpdId] = useState<number | null>(null);
  const [updTitle, setUpdTitle] = useState(""); const [updBody, setUpdBody] = useState("");
  const [updDate, setUpdDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [updActive, setUpdActive] = useState(true); const [updErr, setUpdErr] = useState(""); const [updMsg, setUpdMsg] = useState("");
  const saveUpd = useMutation({
    mutationFn: async () => api.savePlatformUpdate({ id: updId, title: updTitle.trim(), body: updBody.trim(), publishedDate: updDate, active: updActive, adminToken: readOwnerToken() }),
    onSuccess: () => { setUpdId(null); setUpdTitle(""); setUpdBody(""); setUpdActive(true); setUpdErr(""); setUpdMsg("Novidade salva — os lojistas veem na tela Atualizações do painel."); qc.invalidateQueries({ queryKey: ["platform-updates-owner"] }); qc.invalidateQueries({ queryKey: ["platform-updates"] }); },
    onError: (e) => setUpdErr(e instanceof Error ? e.message : "Erro ao salvar a novidade."),
  });
  const delUpd = useMutation({ mutationFn: async (id: number) => api.deletePlatformUpdate({ id, adminToken: readOwnerToken() }), onSuccess: () => { qc.invalidateQueries({ queryKey: ["platform-updates-owner"] }); qc.invalidateQueries({ queryKey: ["platform-updates"] }); } });
  const suggestionsQ = useQuery({ queryKey: ["suggestions-owner"], queryFn: () => api.listSuggestionsOwner({ adminToken: readOwnerToken() }) });
  const [replyDrafts, setReplyDrafts] = useState<Record<number, string>>({});
  const [sugMsg, setSugMsg] = useState("");
  const replySug = useMutation({
    mutationFn: async (v: { id: number; reply: string; status: "lida" | "arquivada" | null }) => api.replySuggestion({ id: v.id, reply: v.reply, status: v.status, adminToken: readOwnerToken() }),
    onSuccess: (_d, v) => { setReplyDrafts((prev) => ({ ...prev, [v.id]: "" })); setSugMsg(v.reply ? "Resposta enviada — o lojista vê na tela Sugestões dele." : "Status atualizado."); qc.invalidateQueries({ queryKey: ["suggestions-owner"] }); },
    onError: (e) => setSugMsg(e instanceof Error ? e.message : "Erro ao responder."),
  });
  return (
    <div className="mt-8 space-y-6">
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <h2 className="font-display text-xl font-black">Configurações da plataforma (você define)</h2>
        <p className="mt-1 text-sm text-[var(--dim)]">Contatos de suporte/financeiro/comercial, regra de vencimento e bloqueio, treinamento e grupos. Nada aqui vem de outro sistema — é você quem define.</p>
        <form className="mt-3 grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); setSaved(false); save.mutate(); }}>
          {KEYS.map((k) => (
            <div key={k.key} className={k.multiline ? "sm:col-span-2" : ""}><label htmlFor={`pf-${k.key}`} className={labelCls}>{k.label}</label>{k.multiline ? <textarea id={`pf-${k.key}`} {...FIELDS.savePlatformSettings.entries.value} className={inputCls} rows={6} value={vals[k.key] ?? ""} placeholder={k.placeholder ?? ""} onChange={(e) => setVals((prev) => ({ ...prev, [k.key]: e.target.value }))} /> : <input id={`pf-${k.key}`} {...FIELDS.savePlatformSettings.entries.value} className={inputCls} value={vals[k.key] ?? ""} placeholder={k.placeholder ?? ""} onChange={(e) => setVals((prev) => ({ ...prev, [k.key]: e.target.value }))} />}</div>
          ))}
          <button type="submit" disabled={save.isPending} className={`${btnPrimary} sm:col-span-2`}>Salvar configurações da plataforma</button>
          {saved && <p role="status" className="text-sm font-semibold text-emerald-600 sm:col-span-2">Configurações salvas.</p>}
        </form>
      </section>
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <h2 className="font-display text-xl font-black">Gerar mensalidade de uma loja</h2>
        <form className="mt-3 grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); setInvMsg(""); if (!invStore) { setInvMsg("Escolha a loja."); return; } if ((parseBRL(invAmount) ?? 0) <= 0) { setInvMsg("Digite o valor da mensalidade."); return; } genInvoice.mutate(); }}>
          <div><label htmlFor="inv-store" className={labelCls}>Loja</label><select id="inv-store" className={inputCls} value={invStore} onChange={(e) => setInvStore(e.target.value)}><option value="">Selecione…</option>{(storesQ.data?.stores ?? []).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></div>
          <div><label htmlFor="inv-due" className={labelCls}>Vencimento</label><input id="inv-due" type="date" className={inputCls} value={invDue} onChange={(e) => setInvDue(e.target.value)} /></div>
          <div><label htmlFor="inv-amount" className={labelCls}>Valor (R$)</label><input id="inv-amount" className={inputCls} value={invAmount} onChange={(e) => setInvAmount(e.target.value)} inputMode="decimal" placeholder="Ex.: 89,90" /></div>
          <div><label htmlFor="inv-pix" className={labelCls}>Código PIX copia e cola</label><input id="inv-pix" {...FIELDS.saveInvoice.pixCode} className={inputCls} value={invPix} onChange={(e) => setInvPix(e.target.value)} placeholder="Cole o código gerado no seu banco" /></div>
          <button type="submit" disabled={genInvoice.isPending} className={`${btnPrimary} sm:col-span-2`}>Gerar mensalidade</button>
          {invMsg && <p role="status" className="text-sm font-semibold sm:col-span-2">{invMsg}</p>}
        </form>
      </section>
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <h2 className="font-display text-xl font-black">Parceiros (cadastráveis por você)</h2>
        <form className="mt-3 grid gap-3 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); if (!pName.trim()) { setPErr("Digite o nome do parceiro para cadastrar."); return; } setPErr(""); savePartner.mutate(); }}>
          <div><label htmlFor="pt-name" className={labelCls}>Nome do parceiro</label><input id="pt-name" {...FIELDS.savePartner.name} className={inputCls} value={pName} onChange={(e) => setPName(e.target.value)} /></div>
          <div><label htmlFor="pt-cat" className={labelCls}>Categoria</label><input id="pt-cat" {...FIELDS.savePartner.category} className={inputCls} value={pCat} onChange={(e) => setPCat(e.target.value)} placeholder="Maquininha, gráfica, tablets, nota fiscal, crédito, logística…" /></div>
          <div className="sm:col-span-2"><label htmlFor="pt-desc" className={labelCls}>Descrição</label><input id="pt-desc" {...FIELDS.savePartner.description} className={inputCls} value={pDesc} onChange={(e) => setPDesc(e.target.value)} /></div>
          <div><label htmlFor="pt-site" className={labelCls}>Site</label><input id="pt-site" {...FIELDS.savePartner.siteUrl} className={inputCls} value={pSite} onChange={(e) => setPSite(e.target.value)} placeholder="https://…" /></div>
          <div><label htmlFor="pt-wa" className={labelCls}>WhatsApp</label><input id="pt-wa" {...FIELDS.savePartner.whatsapp} className={inputCls} value={pWa} onChange={(e) => setPWa(e.target.value)} /></div>
          <button type="submit" disabled={savePartner.isPending} className={`${btnPrimary} sm:col-span-2`}>Cadastrar parceiro</button>
          {pErr && <p role="alert" className="text-sm font-semibold text-red-600 sm:col-span-2">{pErr}</p>}
        </form>
        <ul className="mt-3 space-y-1.5 text-sm">{(partnersQ.data?.partners ?? []).map((pt) => (<li key={pt.id} className="flex items-center justify-between gap-2 rounded-xl bg-[var(--surface-alt)] px-3 py-2"><span><strong>{pt.name}</strong> · {pt.category}</span><button type="button" aria-label={`Excluir parceiro ${pt.name}`} onClick={() => delPartner.mutate(pt.id)} className="text-[var(--dim)]"><Trash2 size={16} /></button></li>))}</ul>
      </section>
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <h2 className="font-display text-xl font-black">Atualizações (novidades para os lojistas)</h2>
        <p className="mt-1 text-sm text-[var(--dim)]">O que você publicar aqui aparece na tela Atualizações do painel de cada loja, com a data que você escolher. Desative para esconder sem excluir.</p>
        <form className="mt-3 grid gap-3" onSubmit={(e) => { e.preventDefault(); if (!updTitle.trim()) { setUpdErr("Digite o título da novidade."); return; } setUpdMsg(""); saveUpd.mutate(); }}>
          <div><label htmlFor="upd-title" className={labelCls}>Título da novidade</label><input id="upd-title" {...FIELDS.savePlatformUpdate.title} className={inputCls} value={updTitle} onChange={(e) => setUpdTitle(e.target.value)} placeholder="Ex.: Nova tela de caixa" /></div>
          <div><label htmlFor="upd-body" className={labelCls}>Texto (uma linha por item, se quiser)</label><textarea id="upd-body" className={inputCls} rows={4} value={updBody} onChange={(e) => setUpdBody(e.target.value)} placeholder={"✅ O que mudou;\n✅ Como o lojista usa;"} /></div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><label htmlFor="upd-date" className={labelCls}>Data exibida</label><input id="upd-date" type="date" className={inputCls} value={updDate} onChange={(e) => setUpdDate(e.target.value)} /></div>
            <label className="flex items-end gap-2 pb-2 font-semibold"><input type="checkbox" checked={updActive} onChange={(e) => setUpdActive(e.target.checked)} className="h-5 w-5 accent-[var(--accent)]" /> Visível para os lojistas</label>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={saveUpd.isPending} className={btnPrimary}>{updId ? "Salvar alterações" : "Publicar novidade"}</button>
            {updId && <button type="button" onClick={() => { setUpdId(null); setUpdTitle(""); setUpdBody(""); setUpdActive(true); }} className={btnGhost}>Cancelar edição</button>}
          </div>
          {updErr && <p role="alert" className="text-sm font-semibold text-red-600">{updErr}</p>}
          {updMsg && <p role="status" className="text-sm font-semibold text-emerald-600">{updMsg}</p>}
        </form>
        <ul className="mt-4 space-y-2">
          {(updatesQ.data?.updates ?? []).map((u) => (
            <li key={u.id} className="rounded-xl bg-[var(--surface-alt)] px-3 py-2.5 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <p><span className="text-[var(--dim)]">{fmtDataBR(u.publishedDate)}</span> · <strong>{u.title}</strong>{!u.active && <span className="ml-2 rounded-full bg-[var(--surface)] px-2 py-0.5 text-xs font-black text-[var(--dim)]">oculta</span>}</p>
                <span className="flex gap-2">
                  <button type="button" className="font-bold text-sky-700" onClick={() => { setUpdId(u.id); setUpdTitle(u.title); setUpdBody(u.body); setUpdDate(u.publishedDate); setUpdActive(u.active); setUpdMsg(""); }}>Editar</button>
                  <button type="button" aria-label={`Excluir novidade ${u.title}`} onClick={() => delUpd.mutate(u.id)} className="text-[var(--dim)]"><Trash2 size={16} /></button>
                </span>
              </div>
              {u.body && <p className="mt-1 whitespace-pre-line text-[var(--dim)]">{u.body}</p>}
            </li>
          ))}
          {!updatesQ.isLoading && (updatesQ.data?.updates ?? []).length === 0 && <li className="text-sm text-[var(--dim)]">Nenhuma novidade publicada ainda.</li>}
        </ul>
      </section>
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <h2 className="font-display text-xl font-black">Sugestões dos lojistas{(suggestionsQ.data?.newCount ?? 0) > 0 ? ` (${suggestionsQ.data!.newCount} nova${suggestionsQ.data!.newCount === 1 ? "" : "s"})` : ""}</h2>
        <p className="mt-1 text-sm text-[var(--dim)]">Sugestões enviadas pelas lojas na tela Sugestões. Responda aqui — a resposta aparece para o lojista na mesma tela.</p>
        {sugMsg && <p role="status" className="mt-2 text-sm font-semibold text-emerald-600">{sugMsg}</p>}
        <ul className="mt-3 space-y-3">
          {(suggestionsQ.data?.suggestions ?? []).map((sg) => {
            const st = SUGESTAO_STATUS[sg.status] ?? SUGESTAO_STATUS.nova!;
            return (
              <li key={sg.id} className="rounded-2xl border border-[var(--border)] bg-[var(--surface-alt)] p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p><strong>{sg.storeName}</strong> · {sg.category} · <span className="text-[var(--dim)]">{new Date(sg.createdAt).toLocaleDateString("pt-BR")}</span></p>
                  <span className={`rounded-full px-2.5 py-1 text-xs font-black ${st.cls}`}>{st.label}</span>
                </div>
                <p className="mt-2 whitespace-pre-line">{sg.message}</p>
                {sg.ownerReply && <p className="mt-2 rounded-xl bg-emerald-50 p-2.5"><span className="font-black text-emerald-700">Sua resposta:</span> <span className="whitespace-pre-line">{sg.ownerReply}</span></p>}
                <div className="mt-3 grid gap-2">
                  <label htmlFor={`sug-reply-${sg.id}`} className={labelCls}>Responder para {sg.storeName}</label>
                  <textarea id={`sug-reply-${sg.id}`} className={inputCls} rows={2} value={replyDrafts[sg.id] ?? ""} onChange={(e) => setReplyDrafts((prev) => ({ ...prev, [sg.id]: e.target.value }))} placeholder="Escreva a resposta…" />
                  <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={replySug.isPending || !(replyDrafts[sg.id] ?? "").trim()} onClick={() => replySug.mutate({ id: sg.id, reply: (replyDrafts[sg.id] ?? "").trim(), status: null })} className={btnPrimary}>Enviar resposta</button>
                    {sg.status === "nova" && <button type="button" disabled={replySug.isPending} onClick={() => replySug.mutate({ id: sg.id, reply: "", status: "lida" })} className={btnGhost}>Marcar como lida</button>}
                    {sg.status !== "arquivada" && <button type="button" disabled={replySug.isPending} onClick={() => replySug.mutate({ id: sg.id, reply: "", status: "arquivada" })} className={btnGhost}>Arquivar</button>}
                    {sg.storeWhatsapp && <a href={`https://wa.me/${waIntlPhone(sg.storeWhatsapp)}?text=${encodeURIComponent(`Olá! Sobre a sugestão que você enviou no Maia Food:`)}`} target="_blank" rel="noreferrer" className={btnGhost}>Chamar no WhatsApp</a>}
                  </div>
                </div>
              </li>
            );
          })}
          {!suggestionsQ.isLoading && (suggestionsQ.data?.suggestions ?? []).length === 0 && <li className="text-sm text-[var(--dim)]">Nenhuma sugestão de lojista ainda.</li>}
        </ul>
      </section>
    </div>
  );
}

/* ------------------------- Cardápio: opções do item ------------------------ */

export type ItemOptionsData = {
  sizes: { name: string; priceCents: number }[];
  flavors: { mode: "single" | "multi"; options: { name: string; priceCents: number }[] };
  extras: { name: string; priceCents: number; paused?: boolean }[];
  compGroups: { name: string; min: number; max: number; required: boolean; options: { name: string; priceCents: number; paused?: boolean }[] }[];
};
export type ItemSelections = { sizeName: string; flavorNames: string[]; extraNames: string[]; compSelections: { group: string; names: string[] }[] };

export function parseItemOptionsClient(raw: string | null | undefined): ItemOptionsData {
  const empty: ItemOptionsData = { sizes: [], flavors: { mode: "single", options: [] }, extras: [], compGroups: [] };
  if (!raw) return empty;
  try {
    const j = JSON.parse(raw) as Partial<ItemOptionsData>;
    return {
      sizes: Array.isArray(j.sizes) ? j.sizes : [],
      flavors: { mode: j.flavors?.mode === "multi" ? "multi" : "single", options: Array.isArray(j.flavors?.options) ? j.flavors.options : [] },
      extras: Array.isArray(j.extras) ? j.extras : [],
      compGroups: Array.isArray(j.compGroups) ? j.compGroups : [],
    };
  } catch { return empty; }
}
export function itemHasOptions(item: MenuItem): boolean {
  const o = parseItemOptionsClient(item.optionsJson);
  return o.sizes.length > 0 || o.flavors.options.length > 0 || o.extras.length > 0 || o.compGroups.length > 0;
}
export function selectionsUnitPrice(item: MenuItem, sel: ItemSelections): number {
  const o = parseItemOptionsClient(item.optionsJson);
  let unit = item.priceCents;
  if (sel.sizeName) { const sz = o.sizes.find((s) => s.name === sel.sizeName); if (sz) unit = sz.priceCents; }
  for (const n of sel.flavorNames) { const f = o.flavors.options.find((x) => x.name === n); if (f) unit += f.priceCents; }
  for (const n of sel.extraNames) { const e = o.extras.find((x) => x.name === n); if (e) unit += e.priceCents; }
  for (const cs of sel.compSelections) { const g = o.compGroups.find((x) => x.name === cs.group); if (g) for (const n of cs.names) { const op = g.options.find((x) => x.name === n); if (op) unit += op.priceCents; } }
  return unit;
}
export function selectionsText(sel: ItemSelections): string {
  const parts: string[] = [];
  if (sel.sizeName) parts.push(`Tamanho: ${sel.sizeName}`);
  for (const n of sel.flavorNames) parts.push(`Sabor: ${n}`);
  for (const n of sel.extraNames) parts.push(`Adicional: ${n}`);
  for (const cs of sel.compSelections) for (const n of cs.names) parts.push(`${cs.group}: ${n}`);
  return parts.join(" · ");
}

export function OptionsSheet({ item, onClose, onAdd }: { item: MenuItem; onClose: () => void; onAdd: (sel: ItemSelections, qty: number, note: string) => void }) {
  const rawOpts = parseItemOptionsClient(item.optionsJson);
  // Complemento/adicional pausado em Pausar Itens some da escolha do cliente.
  const opts: ItemOptionsData = {
    ...rawOpts,
    extras: rawOpts.extras.filter((o) => !o.paused),
    compGroups: rawOpts.compGroups.map((g) => ({ ...g, options: g.options.filter((o) => !o.paused) })).filter((g) => g.options.length > 0),
  };
  const [sizeName, setSizeName] = useState(opts.sizes[0]?.name ?? "");
  const [flavorNames, setFlavorNames] = useState<string[]>([]);
  const [extraNames, setExtraNames] = useState<string[]>([]);
  const [compSel, setCompSel] = useState<Record<string, string[]>>({});
  const [qty, setQty] = useState(1);
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const sel: ItemSelections = { sizeName, flavorNames, extraNames, compSelections: Object.entries(compSel).map(([group, names]) => ({ group, names })) };
  const unit = selectionsUnitPrice(item, sel);
  const toggleList = (list: string[], name: string, single: boolean) => (single ? (list.includes(name) ? [] : [name]) : (list.includes(name) ? list.filter((x) => x !== name) : [...list, name]));
  const confirm = () => {
    for (const g of opts.compGroups) {
      const chosen = compSel[g.name] ?? [];
      const minNeeded = Math.max(g.min, g.required ? 1 : 0);
      if (chosen.length < minNeeded) { setErr(`Escolha pelo menos ${minNeeded} em "${g.name}".`); return; }
      if (g.max > 0 && chosen.length > g.max) { setErr(`Em "${g.name}" você pode escolher no máximo ${g.max}.`); return; }
    }
    if (opts.flavors.options.length > 0 && flavorNames.length === 0) { setErr("Escolha um sabor."); return; }
    onAdd(sel, qty, note.trim());
  };
  const optRow = (name: string, priceCents: number, checked: boolean, onToggle: () => void, kind: "radio" | "checkbox", groupName: string) => (
    <label key={`${groupName}-${name}`} className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-[var(--border)] px-3 py-2.5">
      <span className="flex items-center gap-2 font-semibold">
        <input type={kind} checked={checked} onChange={onToggle} className="h-5 w-5 accent-[var(--accent)]" aria-label={`${groupName}: ${name}`} />
        {name}
      </span>
      <span className="text-sm font-bold text-[var(--dim)]">{priceCents > 0 ? `+ ${fmt(priceCents)}` : "Grátis"}</span>
    </label>
  );
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 sm:items-center" role="dialog" aria-label={`Opções de ${item.name}`}>
      <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-[var(--surface)] p-5 pb-safe sm:rounded-3xl">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="font-display text-xl font-black">{item.name}</h3>
            <p className="text-sm text-[var(--dim)]">Monte do seu jeito — o preço atualiza na hora.</p>
          </div>
          <button type="button" aria-label="Fechar opções" onClick={onClose} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[var(--border)]"><X size={18} /></button>
        </div>
        {opts.sizes.length > 0 && (
          <div className="mt-4">
            <p className="font-display font-black">Tamanho</p>
            <div className="mt-2 grid gap-2">
              {opts.sizes.map((s) => (
                <label key={s.name} className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-[var(--border)] px-3 py-2.5">
                  <span className="flex items-center gap-2 font-semibold"><input type="radio" name={`size-${item.id}`} checked={sizeName === s.name} onChange={() => setSizeName(s.name)} className="h-5 w-5 accent-[var(--accent)]" aria-label={`Tamanho ${s.name}`} />{s.name}</span>
                  <span className="font-display font-bold">{fmt(s.priceCents)}</span>
                </label>
              ))}
            </div>
          </div>
        )}
        {opts.flavors.options.length > 0 && (
          <div className="mt-4">
            <p className="font-display font-black">Sabor{opts.flavors.mode === "multi" ? "es" : ""}</p>
            <div className="mt-2 grid gap-2">
              {opts.flavors.options.map((f) => optRow(f.name, f.priceCents, flavorNames.includes(f.name), () => setFlavorNames((prev) => toggleList(prev, f.name, opts.flavors.mode === "single")), opts.flavors.mode === "single" ? "radio" : "checkbox", "Sabor"))}
            </div>
          </div>
        )}
        {opts.extras.length > 0 && (
          <div className="mt-4">
            <p className="font-display font-black">Adicionais</p>
            <div className="mt-2 grid gap-2">
              {opts.extras.map((e) => optRow(e.name, e.priceCents, extraNames.includes(e.name), () => setExtraNames((prev) => toggleList(prev, e.name, false)), "checkbox", "Adicional"))}
            </div>
          </div>
        )}
        {opts.compGroups.map((g) => (
          <div key={g.name} className="mt-4">
            <p className="font-display font-black">{g.name} {g.required && <span className="text-sm font-bold text-[var(--accent)]">(obrigatório)</span>}</p>
            <p className="text-xs text-[var(--dim)]">{g.min > 0 ? `Mínimo ${g.min}` : "Sem mínimo"}{g.max > 0 ? ` · Máximo ${g.max}` : ""}</p>
            <div className="mt-2 grid gap-2">
              {g.options.map((op) => optRow(op.name, op.priceCents, (compSel[g.name] ?? []).includes(op.name), () => setCompSel((prev) => ({ ...prev, [g.name]: toggleList(prev[g.name] ?? [], op.name, false) })), "checkbox", g.name))}
            </div>
          </div>
        ))}
        <div className="mt-4">
          <label htmlFor={`opt-note-${item.id}`} className={labelCls}>{item.noteLabel || "Observação deste item"}</label>
          <input id={`opt-note-${item.id}`} {...FIELDS.placeOrder.lines.note} className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ex.: bem passado, sem cebola…" />
        </div>
        {err && <p role="alert" className="mt-3 text-sm font-semibold text-red-600">{err}</p>}
        <div className="mt-4 flex items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <button type="button" aria-label="Diminuir quantidade" onClick={() => setQty(Math.max(1, qty - 1))} className="flex h-10 w-10 items-center justify-center rounded-full border border-[var(--border)]"><Minus size={16} /></button>
            <span className="min-w-6 text-center font-display font-black">{qty}</span>
            <button type="button" aria-label="Aumentar quantidade" onClick={() => setQty(Math.min(50, qty + 1))} className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--on-accent)]"><Plus size={16} /></button>
          </span>
          <button type="button" onClick={confirm} className="flex-1 rounded-xl bg-[var(--accent)] px-4 py-3 font-display font-black text-[var(--on-accent)]">Adicionar · {fmt(unit * qty)}</button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------- Acompanhamento do pedido ------------------------ */

/* ------------------------- Atendimento IA (cliente) ------------------------- */

type AiChatData = ApiResponse<typeof api, "getAiChat">;

export function AiChatView({ storeId, onBack }: { storeId: number; onBack: () => void }) {
  const menu = useQuery({ queryKey: ["menu", storeId], queryFn: () => api.getMenu({ storeId }) });
  const store = menu.data?.store;
  const deviceKey = useMemo(() => getDeviceKey(), []);
  const [name, setName] = useState(() => { try { return window.localStorage.getItem("maia-food:customer-name") ?? ""; } catch { return ""; } });
  const [phone, setPhone] = useState(() => { try { return window.localStorage.getItem("maia-food:customer-phone") ?? ""; } catch { return ""; } });
  const [started, setStarted] = useState(false);
  const [identityError, setIdentityError] = useState("");
  const [chat, setChat] = useState<AiChatData | null>(null);
  const [loadingChat, setLoadingChat] = useState(false);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const messages = chat?.messages ?? [];
  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [messages.length, sending]);

  const start = async () => {
    setIdentityError("");
    if (name.trim().length < 2) { setIdentityError("Digite seu nome para a loja te identificar na conversa."); return; }
    if (phone.replace(/\D/g, "").length < 10) { setIdentityError("Digite seu WhatsApp com DDD — é com ele que o atendimento acha seus pedidos e fecha seu pedido."); return; }
    try { window.localStorage.setItem("maia-food:customer-name", name.trim()); window.localStorage.setItem("maia-food:customer-phone", phone.trim()); } catch { /* segue sem salvar */ }
    setLoadingChat(true);
    try {
      const r = await api.getAiChat({ storeId, deviceKey, customerName: name.trim(), customerPhone: phone.trim() });
      setChat(r);
      setStarted(true);
    } catch (e) {
      setIdentityError(e instanceof Error ? e.message : "Não foi possível abrir a conversa agora. Tente de novo.");
    } finally { setLoadingChat(false); }
  };

  const send = async (raw?: string) => {
    const msg = (raw ?? text).trim();
    if (!msg || !chat?.chatId || sending) return;
    setText("");
    setSendError("");
    setSending(true);
    // Mostra a mensagem do cliente na hora; a resposta oficial vem do servidor.
    setChat((prev) => prev ? { ...prev, messages: [...prev.messages, { id: -Date.now(), role: "cliente" as const, text: msg, createdAt: new Date().toISOString() }] } : prev);
    try {
      const r = await api.sendAiChatMessage({ storeId, chatId: chat.chatId, deviceKey, text: msg });
      setChat(r);
    } catch (e) {
      setSendError(e instanceof Error ? e.message : "Não consegui enviar agora. Confira sua conexão e tente de novo — sua conversa não se perde.");
      try { const r = await api.getAiChat({ storeId, deviceKey, customerName: name.trim(), customerPhone: phone.trim() }); setChat(r); } catch { /* mantém o que está na tela */ }
    } finally { setSending(false); }
  };

  const chips = ["Quero fazer um pedido", "Me sugere um lanche?", "Meu pedido já saiu?", "Qual o horário de funcionamento?", "Qual a taxa de entrega?", "Quero falar com o lojista"];

  return (
    <section className="mx-auto max-w-2xl pt-4">
      <button type="button" onClick={onBack} className="inline-flex items-center gap-1 text-sm font-semibold text-[var(--dim)]">
        <ChevronLeft size={16} /> Voltar ao cardápio
      </button>
      <div className="mt-3 rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <h1 className="flex items-center gap-2 font-display text-2xl font-black"><Bot size={26} className="text-[#7c3aed]" /> Atendimento {store ? `— ${store.name}` : ""}</h1>
        <p className="mt-1 text-sm text-[var(--dim)]">Atendimento virtual{store ? ` da ${store.name}` : " da loja"}. Ele responde com o cardápio, os preços e os pedidos reais da loja — e monta seu pedido pela conversa. Se precisar de uma pessoa, é só pedir: ele chama o lojista, que vê toda a conversa.</p>

        {!started ? (
          <div className="mt-4 grid gap-3">
            <p className="text-sm font-semibold">Para começar, me diga quem está falando:</p>
            <div>
              <label htmlFor="ai-name" className={labelCls}>Seu nome</label>
              <input id="ai-name" {...FIELDS.getAiChat.customerName} className={inputCls} value={name} onChange={(e) => setName(e.target.value)} placeholder="Ex.: Maria" autoComplete="name" />
            </div>
            <div>
              <label htmlFor="ai-phone" className={labelCls}>Seu WhatsApp (com DDD)</label>
              <input id="ai-phone" {...FIELDS.getAiChat.customerPhone} className={inputCls} value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="(00) 00000-0000" inputMode="tel" autoComplete="tel" />
              <p className="mt-1 text-xs text-[var(--dim)]">É o mesmo número dos seus pedidos — assim o atendimento acha seu pedido e fecha o novo com seus dados certos.</p>
            </div>
            {identityError && <p role="alert" className="text-sm font-semibold text-red-600">{identityError}</p>}
            <button type="button" disabled={loadingChat} onClick={() => { void start(); }} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#7c3aed] px-4 py-3.5 font-display text-base font-black text-white disabled:opacity-50">
              {loadingChat ? "Abrindo a conversa…" : "Começar a conversa"}
            </button>
          </div>
        ) : chat && !chat.enabled ? (
          <p className="mt-4 rounded-2xl bg-[var(--surface-alt)] p-4 text-sm font-semibold">O atendimento virtual desta loja está desligado no momento. Você pode chamar a loja direto no WhatsApp {store?.whatsapp || ""}.</p>
        ) : (
          <>
            <div className="mt-4 grid max-h-[52vh] gap-2 overflow-y-auto pr-1" aria-live="polite">
              {messages.map((m) => (
                <div key={m.id} className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3.5 py-2.5 text-[15px] leading-snug ${m.role === "cliente" ? "justify-self-end bg-[#7c3aed] text-white" : "justify-self-start bg-[var(--surface-alt)] text-[var(--text)]"}`}>
                  {m.text}
                </div>
              ))}
              {sending && <p className="justify-self-start rounded-2xl bg-[var(--surface-alt)] px-3.5 py-2.5 text-sm text-[var(--dim)]" role="status">Digitando…</p>}
              <div ref={bottomRef} />
            </div>
            {chat?.needsHuman && <p role="status" className="mt-3 rounded-xl bg-amber-100 px-3 py-2 text-sm font-bold text-amber-900">O lojista foi chamado e vai continuar seu atendimento por aqui. Pode continuar escrevendo — ele vê tudo.</p>}
            <div className="mt-3 flex flex-wrap gap-1.5">
              {chips.map((c) => (
                <button key={c} type="button" disabled={sending} onClick={() => { void send(c); }} className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-[13px] font-bold text-[var(--text)] disabled:opacity-50">{c}</button>
              ))}
            </div>
            {sendError && <p role="alert" className="mt-2 text-sm font-semibold text-red-600">{sendError}</p>}
            <form className="mt-3 flex items-stretch gap-2" onSubmit={(e) => { e.preventDefault(); void send(); }}>
              <label htmlFor="ai-msg" className="sr-only">Sua mensagem para o atendimento da loja</label>
              <input id="ai-msg" {...FIELDS.sendAiChatMessage.text} className={`${inputCls} min-w-0 flex-1`} value={text} onChange={(e) => setText(e.target.value)} placeholder="Escreva aqui… ex.: quero um burguer e uma salada" />
              <button type="submit" disabled={sending || !text.trim()} className="inline-flex items-center gap-1.5 rounded-xl bg-[#7c3aed] px-4 font-display font-black text-white disabled:opacity-50">
                <Send size={17} /> Enviar
              </button>
            </form>
            <p className="mt-2 text-xs text-[var(--dim)]">Este atendimento é da {store?.name ?? "loja"} por aqui. Responder direto no seu WhatsApp depende da integração oficial do WhatsApp Business, que ainda não está conectada — nada é enviado para o seu WhatsApp por aqui.</p>
          </>
        )}
      </div>
    </section>
  );
}

export function OrderTracking({ orderId, phone, showExpiredNotice = false, onExpired }: { orderId: number; phone: string; showExpiredNotice?: boolean; onExpired?: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["order-status", orderId, phone], queryFn: () => api.getOrderStatus({ orderId, phone }), refetchInterval: 4000, refetchIntervalInBackground: true, refetchOnWindowFocus: true, staleTime: 0 });
  const [notice, setNotice] = useState("");
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState("");
  const [rateMsg, setRateMsg] = useState("");
  const rate = useMutation({
    mutationFn: async () => api.rateOrder({ orderId, phone, stars, comment: comment.trim() }),
    onSuccess: () => { setRateMsg("Obrigado pela avaliação! Ela ajuda a loja a melhorar."); qc.invalidateQueries({ queryKey: ["order-status", orderId, phone] }); qc.invalidateQueries({ queryKey: ["stores"] }); },
    onError: (e) => setRateMsg(e instanceof Error ? e.message : "Não foi possível salvar a avaliação."),
  });
  const prevStatus = useRef<string | null>(null);
  useEffect(() => {
    const st = q.data?.status;
    if (st && prevStatus.current && prevStatus.current !== st) {
      const label = st === "aguardando_pagamento" ? "Aguardando pagamento Pix" : ORDER_STATUS.find((s) => s.key === st)?.label ?? st;
      setNotice(`Atualização do seu pedido: agora está "${label}".`);
    }
    if (st) prevStatus.current = st;
  }, [q.data?.status]);
  // ~6h depois de entregue/cancelado, o pedido sai do acompanhamento:
  // avisa o pai para limpar o pedido salvo no aparelho (e sumir da tela).
  const trackingExpired = q.data?.trackingExpired ?? false;
  useEffect(() => {
    if (trackingExpired) onExpired?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trackingExpired, orderId]);
  if (q.isPending) return <p className="mt-3 text-sm text-[var(--dim)]">Buscando seu pedido…</p>;
  if (q.error || !q.data) return <p className="mt-3 text-sm font-semibold text-red-600">Não encontramos esse pedido com esse telefone. Confira o número do pedido e o telefone usado na compra.</p>;
  const data = q.data;
  if (data.trackingExpired) {
    // Busca manual de pedido antigo: explica sem mostrar os detalhes.
    // Acompanhamento automático: some em silêncio (o pai limpa a tela).
    if (!showExpiredNotice) return null;
    return (
      <p role="status" className="mt-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-sm font-semibold text-[var(--dim)]">
        O pedido #{data.id} já saiu do acompanhamento — depois de entregue ou cancelado, ele fica visível aqui por 6 horas. Se precisar de alguma coisa sobre esse pedido, fale com a {data.storeName} pelo WhatsApp.
      </p>
    );
  }
  const steps: Order["status"][] = ["novo", "preparando", "pronto", "saiu", "entregue"];
  const currentIdx = steps.indexOf(data.status as Order["status"]);
  const finalBad = data.status === "cancelado" || data.status === "recusado";
  return (
    <div className="mt-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 text-left">
      <p className="font-display font-black">Pedido #{data.id} · {data.storeName}</p>
      <p className="text-sm text-[var(--dim)]">Total {fmt(data.totalCents)} · feito às {new Date(data.createdAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</p>
      {notice && <p role="status" className="mt-2 rounded-xl bg-[var(--gold)] px-3 py-2 font-display text-sm font-black text-black">{notice}</p>}
      {data.status === "entregue" && (
        <p role="status" className="mt-2 flex items-center gap-2 rounded-xl bg-emerald-600 px-3 py-2.5 font-display text-sm font-black text-white">
          <Check size={18} /> Pedido entregue!{data.deliveredAt ? ` Entregue às ${new Date(data.deliveredAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}.` : ""} Bom apetite!
        </p>
      )}
      {data.status === "saiu" && (
        <p role="status" className="mt-2 flex items-center gap-2 rounded-xl bg-emerald-50 px-3 py-2 font-display text-sm font-black text-emerald-800 dark:bg-emerald-950 dark:text-emerald-100">
          <Bike size={18} /> Seu pedido saiu para entrega!{data.courierName ? ` Motoboy: ${data.courierName}.` : ""}{data.dispatchedAt ? ` Saiu às ${new Date(data.dispatchedAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}.` : ""}
        </p>
      )}
      {data.status === "saiu" && data.deliveryCode && (
        <p role="status" className="mt-2 rounded-xl bg-[var(--gold)] px-3 py-2.5 text-center font-display text-sm font-black text-black">
          Informe este código ao motoboy na entrega: <span className="text-xl tracking-[0.3em]">{data.deliveryCode}</span>
        </p>
      )}
      {data.status === "aguardando_pagamento" ? (
        <PixPaymentPanel orderId={data.id} phone={phone} pixCode={data.pixCode} pixQrCode={data.pixQrCode} expiresAt={data.paymentExpiresAt} totalCents={data.totalCents} />
      ) : finalBad ? (
        <p className="mt-3 rounded-xl bg-red-50 px-3 py-2 font-semibold text-red-700 dark:bg-red-950 dark:text-red-200">Pedido {data.status === "recusado" ? "recusado" : "cancelado"}{data.paymentStatus === "expirado" ? " porque o Pix não foi pago no prazo — você não pagou nada. É só fazer o pedido de novo." : data.paymentStatus === "cancelado" ? " antes do pagamento do Pix — você não pagou nada." : " pela loja."}{data.refusalReason && !data.paymentStatus ? ` Motivo: ${data.refusalReason}` : ""}</p>
      ) : (
        <ol className="mt-3 space-y-2">
          {steps.map((s, i) => (
            <li key={s} className={`flex items-center gap-2 font-display font-bold ${i <= currentIdx ? "text-[var(--text)]" : "text-[var(--dim)] opacity-60"}`}>
              <span className={`flex h-6 w-6 items-center justify-center rounded-full text-xs ${i < currentIdx ? "bg-emerald-500 text-white" : i === currentIdx ? "bg-[var(--accent)] text-white" : "bg-[var(--surface-alt)]"}`}>{i < currentIdx ? <Check size={14} /> : i + 1}</span>
              {ORDER_STATUS.find((x) => x.key === s)?.label}
              {i === currentIdx && <span className="text-xs font-black text-[var(--accent)]">agora</span>}
            </li>
          ))}
        </ol>
      )}
      <ul className="mt-3 space-y-1 border-t border-[var(--border)] pt-2 text-sm">
        {data.lines.map((l, i) => (<li key={i}>{l.qty}x {l.itemName}{l.optionsText && <em className="block text-xs font-semibold text-[var(--accent)]">{l.optionsText}</em>}</li>))}
      </ul>
      {data.status === "entregue" && (
        <div className="mt-3 rounded-2xl bg-[var(--surface-alt)] p-3">
          {data.reviewStars !== null && !rateMsg ? (
            <p className="text-sm font-bold">Você avaliou este pedido com {data.reviewStars} {data.reviewStars === 1 ? "estrela" : "estrelas"}. Obrigado!</p>
          ) : (
            <>
              <p className="font-display font-black">Como foi seu pedido?</p>
              <div className="mt-1.5 flex gap-1" role="radiogroup" aria-label="Avaliar o pedido de 1 a 5 estrelas">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button key={n} type="button" role="radio" aria-checked={stars === n} aria-label={`${n} ${n === 1 ? "estrela" : "estrelas"}`} onClick={() => setStars(n)} className="flex h-11 w-11 items-center justify-center rounded-full border border-[var(--border)] bg-white">
                    <Star size={24} className={n <= stars ? "text-amber-500" : "text-[#c9c9c2]"} fill={n <= stars ? "currentColor" : "none"} />
                  </button>
                ))}
              </div>
              <label htmlFor={`rate-comment-${orderId}`} className={labelCls}>Comentário (opcional)</label>
              <input id={`rate-comment-${orderId}`} {...FIELDS.rateOrder.comment} className={inputCls} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Ex.: chegou quentinho e rápido" />
              {rateMsg && <p role="status" className="mt-2 text-sm font-semibold">{rateMsg}</p>}
              <button type="button" disabled={rate.isPending} onClick={() => { if (stars < 1) { setRateMsg("Toque nas estrelas para dar a nota primeiro."); return; } rate.mutate(); }} className={`${btnPrimary} mt-2 w-full`}>
                {rate.isPending ? "Enviando avaliação…" : "Enviar avaliação"}
              </button>
            </>
          )}
          {data.reviewStars !== null && rateMsg && <p role="status" className="text-sm font-bold">{rateMsg}</p>}
        </div>
      )}
      <p className="mt-3 text-xs text-[var(--dim)]">Esta tela atualiza sozinha a cada poucos segundos — não precisa recarregar. Notificação push fora do aplicativo ainda não está ativa; o aviso aparece aqui dentro, na hora da mudança.{(data.status === "entregue" || data.status === "cancelado" || data.status === "recusado") ? " Este pedido fica no acompanhamento por 6 horas e depois sai daqui." : ""}</p>
    </div>
  );
}

/* ------------------------------- Motoboy ------------------------------- */

const LS_COURIER_KEY = "maia-food:courier-session";
type CourierSession = { courierId: number; password: string };
type CourierDelivery = ApiResponse<typeof api, "listCourierDeliveries">["deliveries"][number];

function readCourierSession(): CourierSession | null {
  try {
    const raw = window.localStorage.getItem(LS_COURIER_KEY);
    if (!raw) return null;
    const j = JSON.parse(raw) as { courierId?: number; password?: string; accessCode?: string };
    // Sessões antigas guardavam a senha no campo accessCode (era o código de acesso).
    const password = j.password ?? j.accessCode ?? "";
    return j.courierId && j.courierId > 0 && password ? { courierId: j.courierId, password } : null;
  } catch { return null; }
}

function CourierDeliveryCard({ delivery, session, first, position, total, onMoveUp, onMoveDown }: { delivery: CourierDelivery; session: CourierSession; first: boolean; position: number; total: number; onMoveUp?: () => void; onMoveDown?: () => void }) {
  const qc = useQueryClient();
  const [showProblem, setShowProblem] = useState(false);
  const [problemType, setProblemType] = useState("Cliente ausente");
  const [problemDetail, setProblemDetail] = useState("");
  const [msg, setMsg] = useState("");
  const inv = () => qc.invalidateQueries({ queryKey: ["courier-deliveries", session.courierId] });
  const confirm = useMutation({
    mutationFn: async () => api.courierConfirmDelivery({ courierId: session.courierId, password: session.password, orderId: delivery.id }),
    onSuccess: inv,
    onError: (e) => setMsg(e instanceof Error ? e.message : "Não foi possível confirmar a entrega."),
  });
  const report = useMutation({
    mutationFn: async () => api.courierReportProblem({ courierId: session.courierId, password: session.password, orderId: delivery.id, problem: problemDetail.trim() ? `${problemType}: ${problemDetail.trim()}` : problemType }),
    onSuccess: () => { setShowProblem(false); setMsg(""); inv(); },
    onError: (e) => setMsg(e instanceof Error ? e.message : "Não foi possível avisar a loja."),
  });
  const phoneDigits = delivery.customerPhone.replace(/\D/g, "");
  const mapsUrl = delivery.address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(delivery.address)}` : "";
  return (
    <article className={`rounded-3xl border-2 bg-[var(--surface)] p-4 ${first ? "border-[var(--accent)] shadow-lg" : "border-[var(--border)]"}`}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-display text-xl font-black">Pedido #{delivery.id}</h3>
        {first && <span className="rounded-full bg-[var(--accent)] px-3 py-1 text-xs font-black text-white">PRÓXIMA ENTREGA</span>}
        {delivery.dispatchedAt && <span className="ml-auto text-sm text-[var(--dim)]">Saiu às {new Date(delivery.dispatchedAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</span>}
      </div>
      {total > 1 && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="text-xs font-black uppercase tracking-wide text-[var(--dim)]">{position}ª entrega da sua rota</span>
          <span className="ml-auto flex gap-1.5">
            <button type="button" aria-label={`Subir o pedido ${delivery.id} na minha rota`} disabled={!onMoveUp} onClick={onMoveUp} className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-black disabled:opacity-40"><ChevronUp size={14} /> Subir</button>
            <button type="button" aria-label={`Descer o pedido ${delivery.id} na minha rota`} disabled={!onMoveDown} onClick={onMoveDown} className="inline-flex items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 py-1.5 text-xs font-black disabled:opacity-40"><ChevronDown size={14} /> Descer</button>
          </span>
        </div>
      )}
      <p className="mt-2 font-display text-lg font-bold leading-tight">{delivery.customerName}</p>
      {delivery.address
        ? <p className="mt-0.5 flex items-start gap-1.5 text-base"><MapPin size={18} className="mt-0.5 shrink-0 text-[var(--accent)]" /> {delivery.address}</p>
        : <p className="mt-0.5 text-base text-[var(--dim)]">Sem endereço (retirada/entrega combinada com a loja).</p>}
      {delivery.notes && <p className="mt-1 text-sm text-[var(--dim)]">Obs do pedido: {delivery.notes}</p>}
      <ul className="mt-3 space-y-1 border-t border-[var(--border)] pt-2 text-sm">
        {delivery.lines.map((l, i) => (<li key={i}>{l.qty}x {l.itemName}{l.optionsText && <em className="block text-xs font-semibold text-[var(--accent)]">{l.optionsText}</em>}</li>))}
      </ul>
      <p className="mt-3 rounded-xl bg-[var(--surface-alt)] px-3 py-2 font-display text-base font-black">
        {delivery.paid
          ? <>Já pago no {delivery.paymentMethod} — nada a receber</>
          : <>Receber {fmt(delivery.totalCents)} · {delivery.paymentMethod}{delivery.changeForCents != null && delivery.changeForCents > 0 ? ` · troco para ${fmt(delivery.changeForCents)}` : ""}</>}
      </p>
      {delivery.deliveryCode && <p className="mt-2 rounded-xl bg-[var(--gold)] px-3 py-2 text-center font-display text-sm font-black text-black">Código de confirmação: <span className="text-xl tracking-[0.3em]">{delivery.deliveryCode}</span><span className="block text-xs font-bold">Confira com o cliente na entrega (últimos 4 dígitos do telefone dele).</span></p>}
      {delivery.deliveryProblem && <p role="status" className="mt-2 rounded-xl bg-amber-100 px-3 py-2 text-sm font-bold text-amber-900 dark:bg-amber-950 dark:text-amber-100">Problema avisado para a loja: {delivery.deliveryProblem}</p>}
      <div className="mt-3 grid grid-cols-3 gap-2">
        {phoneDigits
          ? <a href={`tel:+${waIntlPhone(phoneDigits)}`} className={btnGhost}><Phone size={16} /> Ligar</a>
          : <span className={`${btnGhost} opacity-50`} aria-disabled="true"><Phone size={16} /> Ligar</span>}
        {phoneDigits
          ? <a href={`https://wa.me/${waIntlPhone(phoneDigits)}?text=${encodeURIComponent(`Olá, ${delivery.customerName.split(" ")[0]}! Sou o motoboy da entrega do seu pedido #${delivery.id} e já estou a caminho.`)}`} target="_blank" rel="noreferrer" className={btnGhost}><MessageCircle size={16} /> WhatsApp</a>
          : <span className={`${btnGhost} opacity-50`} aria-disabled="true"><MessageCircle size={16} /> WhatsApp</span>}
        {mapsUrl
          ? <a href={mapsUrl} target="_blank" rel="noreferrer" className={btnGhost}><MapPin size={16} /> Mapa</a>
          : <span className={`${btnGhost} opacity-50`} aria-disabled="true"><MapPin size={16} /> Mapa</span>}
      </div>
      {msg && <p role="alert" className="mt-2 text-sm font-semibold text-red-600">{msg}</p>}
      <button type="button" disabled={confirm.isPending} onClick={() => { setMsg(""); confirm.mutate(); }} className="mt-3 flex w-full items-center justify-center gap-2 rounded-2xl bg-emerald-600 px-5 py-4 font-display text-lg font-black text-white disabled:opacity-50">
        <Check size={22} /> {confirm.isPending ? "Confirmando…" : "Confirmar entrega"}
      </button>
      {!showProblem ? (
        <button type="button" onClick={() => setShowProblem(true)} className="mt-2 w-full rounded-xl border border-amber-300 px-4 py-2.5 font-display text-sm font-bold text-amber-700 dark:text-amber-300">Tive um problema nesta entrega</button>
      ) : (
        <div className="mt-2 rounded-xl border border-amber-300 p-3">
          <label htmlFor={`prob-type-${delivery.id}`} className={labelCls}>O que aconteceu?</label>
          <select id={`prob-type-${delivery.id}`} className={inputCls} value={problemType} onChange={(e) => setProblemType(e.target.value)}>
            <option>Cliente ausente</option>
            <option>Endereço errado</option>
            <option>Cliente não atende o telefone</option>
            <option>Outro problema</option>
          </select>
          <label htmlFor={`prob-detail-${delivery.id}`} className={`${labelCls} mt-2`}>Detalhe (opcional)</label>
          <input id={`prob-detail-${delivery.id}`} {...FIELDS.courierReportProblem.problem} className={inputCls} value={problemDetail} onChange={(e) => setProblemDetail(e.target.value)} placeholder="Ex.: portão fechado, ninguém atende" />
          <div className="mt-2 flex gap-2">
            <button type="button" disabled={report.isPending} onClick={() => { setMsg(""); report.mutate(); }} className="flex-1 rounded-xl bg-amber-500 px-4 py-2.5 font-display font-bold text-white disabled:opacity-50">{report.isPending ? "Avisando…" : "Avisar a loja"}</button>
            <button type="button" onClick={() => setShowProblem(false)} className={btnGhost}>Voltar</button>
          </div>
        </div>
      )}
    </article>
  );
}

function CourierView() {
  const [session, setSession] = useState<CourierSession | null>(() => readCourierSession());
  const [checkingSaved, setCheckingSaved] = useState<boolean>(() => readCourierSession() === null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loginErr, setLoginErr] = useState("");
  const [entering, setEntering] = useState(false);
  const resumedRef = useRef(false);

  // Sem sessão no armazenamento comum, tenta reabrir a sessão salva: primeiro a
  // amarrada à CONTA de quem está usando (o servidor identifica a pessoa pelo
  // próprio Muse — não depende de nada guardado no aparelho, então vale mesmo
  // com o armazenamento do celular zerado); depois o token durável do aparelho.
  // Fechar o app NÃO desloga o motoboy.
  useEffect(() => {
    if (session) return;
    let cancelled = false;
    void (async () => {
      try {
        const v = await api.getViewerSession({});
        if (cancelled) return;
        if (v.courierId && v.courierCredential) {
          resumedRef.current = true;
          const s = { courierId: v.courierId, password: v.courierCredential };
          try { window.localStorage.setItem(LS_COURIER_KEY, JSON.stringify(s)); } catch { /* armazenamento indisponível */ }
          setSession(s);
          return;
        }
      } catch { /* sem rede agora: tenta o token guardado no aparelho */ }
      if (cancelled) return;
      const token = await readSessionToken("courier");
      if (!token) { if (!cancelled) setCheckingSaved(false); return; }
      try {
        const r = await api.resumeCourierSession({ deviceKey: getDeviceKey(), token });
        if (cancelled) return;
        if (r.courierId && r.credential) {
          resumedRef.current = true;
          const s = { courierId: r.courierId, password: r.credential };
          try { window.localStorage.setItem(LS_COURIER_KEY, JSON.stringify(s)); } catch { /* armazenamento indisponível */ }
          setSession(s);
          return;
        }
        // O servidor não reconheceu a sessão salva (saiu em outro momento, a loja
        // trocou a senha ou desativou o cadastro): limpa o token e mostra o login.
        saveSessionToken("courier", "");
      } catch { /* sem rede agora: mostra o login; a sessão salva continua guardada no aparelho */ }
      if (!cancelled) setCheckingSaved(false);
    })();
    return () => { cancelled = true; };
  }, [session]);

  const loginAndSave = async (e: FormEvent) => {
    e.preventDefault();
    setLoginErr("");
    setEntering(true);
    try {
      const r = await api.courierLogin({ email: email.trim(), password: password.trim() });
      const s = { courierId: r.courierId, password: password.trim() };
      try { window.localStorage.setItem(LS_COURIER_KEY, JSON.stringify(s)); } catch { /* armazenamento indisponível */ }
      setSession(s);
      // Deixa a sessão durável gravada: fechar e reabrir o app volta direto para as entregas.
      try {
        const rem = await api.rememberCourierSession({ deviceKey: getDeviceKey(), courierId: r.courierId, password: password.trim() });
        saveSessionToken("courier", rem.token);
      } catch { /* a sessão deste aparelho continua valendo no armazenamento comum */ }
    } catch (err) {
      setLoginErr(err instanceof Error ? err.message : "Não foi possível entrar. Confira seu e-mail e senha com a loja.");
    } finally {
      setEntering(false);
    }
  };
  const clearLocalSession = useCallback(() => {
    try { window.localStorage.removeItem(LS_COURIER_KEY); } catch { /* armazenamento indisponível */ }
    setSession(null);
  }, []);
  const logout = useCallback(() => {
    // Sair é a ÚNICA coisa que encerra a sessão do motoboy: apaga o token do aparelho e do servidor.
    clearLocalSession();
    void (async () => {
      const token = await readSessionToken("courier");
      saveSessionToken("courier", "");
      try { await api.forgetCourierSession({ deviceKey: getDeviceKey(), token }); } catch { /* o aparelho já esqueceu a sessão */ }
    })();
  }, [clearLocalSession]);
  const handleInvalid = useCallback(() => {
    setLoginErr("Sua sessão não vale mais (a loja trocou sua senha ou desativou seu cadastro). Entre de novo.");
    // Se a sessão tinha acabado de ser reaberta pela sessão salva (da conta ou do
    // token do aparelho) e mesmo assim não vale, ela é encerrada no servidor
    // também — sem loop de tentar reabrir para sempre.
    if (resumedRef.current) {
      saveSessionToken("courier", "");
      resumedRef.current = false;
      void (async () => { try { await api.forgetCourierSession({ deviceKey: getDeviceKey(), token: "" }); } catch { /* o login aparece de qualquer jeito */ } })();
    }
    clearLocalSession();
  }, [clearLocalSession]);

  if (!session && checkingSaved) {
    return (
      <section className="mx-auto max-w-md pt-6">
        <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <h1 className="flex items-center gap-2 font-display text-2xl font-black"><Bike size={26} className="text-[var(--accent)]" /> Minhas entregas</h1>
          <p className="mt-2 text-[var(--dim)]" role="status">Reabrindo a sua sessão salva neste aparelho…</p>
        </div>
      </section>
    );
  }

  if (!session) {
    return (
      <section className="mx-auto max-w-md pt-6">
        <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <h1 className="flex items-center gap-2 font-display text-2xl font-black"><Bike size={26} className="text-[var(--accent)]" /> Sou motoboy — entrar</h1>
          <p className="mt-1 text-sm text-[var(--dim)]">Entre com o seu e-mail e a sua senha — a conta que a sua loja criou para você em Configurações &gt; Motoboys. Você cai direto no seu painel, e aqui só aparecem as entregas despachadas para você. Depois de entrar, você fica conectado neste aparelho: ao abrir de novo, cai direto nas suas entregas, sem pedir a senha de novo — só sai se tocar em Sair.</p>
          <form className="mt-4 grid gap-3" onSubmit={(e) => { void loginAndSave(e); }}>
            <div><label htmlFor="courier-email" className={labelCls}>E-mail de Usuário <span className="text-red-600">*</span></label><input id="courier-email" {...FIELDS.courierLogin.email} type="email" className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Ex.: voce@email.com.br" autoComplete="email" /></div>
            <div><label htmlFor="courier-password" className={labelCls}>Senha do Usuário <span className="text-red-600">*</span></label><PasswordField id="courier-password" fieldProps={FIELDS.courierLogin.password} value={password} onChange={setPassword} placeholder="A senha do seu cadastro" autoComplete="current-password" /></div>
            {loginErr && <p role="alert" className="text-sm font-semibold text-red-600">{loginErr}</p>}
            <button type="submit" disabled={entering} className={`${btnPrimary} py-3`}>{entering ? "Entrando…" : "Entrar nas minhas entregas"}</button>
          </form>
          <p className="mt-3 text-xs text-[var(--dim)]">Ainda não tem conta? Peça para a loja cadastrar você em Configurações &gt; Motoboys — leva menos de um minuto. Cadastro antigo, feito só com código? Digite seu telefone no lugar do e-mail e o código antigo como senha — e peça para a loja completar seu e-mail no cadastro.</p>
        </div>
      </section>
    );
  }

  return <CourierDeliveries session={session} onLogout={logout} onInvalid={handleInvalid} />;
}

function CourierDeliveries({ session, onLogout, onInvalid }: { session: CourierSession; onLogout: () => void; onInvalid: () => void }) {
  const deliveries = useQuery({
    queryKey: ["courier-deliveries", session.courierId],
    queryFn: () => api.listCourierDeliveries({ courierId: session.courierId, password: session.password }),
    refetchInterval: 5000,
  });
  const orderKey = `maia-food:courier-order-${session.courierId}`;
  const [customOrder, setCustomOrder] = useState<number[]>(() => {
    try {
      const raw = window.localStorage.getItem(orderKey);
      const arr = raw ? (JSON.parse(raw) as unknown) : [];
      return Array.isArray(arr) ? arr.filter((n): n is number => typeof n === "number") : [];
    } catch { return []; }
  });
  const [dragId, setDragId] = useState<number | null>(null);
  useEffect(() => { if (deliveries.error) onInvalid(); }, [deliveries.error, onInvalid]);

  const serverList = deliveries.data?.deliveries ?? [];
  // TODAS as entregas dele de uma vez: a ordem dele (customOrder) manda; entregas novas
  // despachadas entram no fim, sem apagar nem reordenar as que já estavam na lista.
  const list = useMemo(() => {
    const byId = new Map(serverList.map((d) => [d.id, d]));
    const ordered: CourierDelivery[] = [];
    for (const id of customOrder) { const d = byId.get(id); if (d) { ordered.push(d); byId.delete(id); } }
    for (const d of serverList) if (byId.has(d.id)) ordered.push(d);
    return ordered;
  }, [serverList, customOrder]);

  const saveOrder = (ids: number[]) => {
    setCustomOrder(ids);
    try { window.localStorage.setItem(orderKey, JSON.stringify(ids)); } catch { /* armazenamento indisponível */ }
  };
  const move = (id: number, dir: -1 | 1) => {
    const ids = list.map((d) => d.id);
    const i = ids.indexOf(id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= ids.length) return;
    const a = ids[i]!;
    ids[i] = ids[j]!;
    ids[j] = a;
    saveOrder(ids);
  };
  const dropOn = (targetId: number) => {
    if (dragId === null || dragId === targetId) return;
    const ids = list.map((d) => d.id);
    const from = ids.indexOf(dragId);
    const to = ids.indexOf(targetId);
    if (from < 0 || to < 0) return;
    ids.splice(from, 1);
    ids.splice(to, 0, dragId);
    saveOrder(ids);
    setDragId(null);
  };

  return (
    <section className="mx-auto max-w-2xl pt-4">
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="flex items-center gap-2 font-display text-2xl font-black"><Bike size={26} className="text-[var(--accent)]" /> Minhas entregas</h1>
        <button type="button" onClick={onLogout} className="ml-auto text-sm font-semibold text-[var(--dim)] underline underline-offset-2">Sair</button>
      </div>
      <p className="mt-1 text-sm text-[var(--dim)]">
        {deliveries.data ? <>{deliveries.data.courierName} · {deliveries.data.storeName} · hoje você já entregou <strong className="text-[var(--text)]">{deliveries.data.deliveredTodayCount}</strong> {deliveries.data.deliveredTodayCount === 1 ? "pedido" : "pedidos"}. A lista atualiza sozinha quando a loja despacha.</> : "Carregando suas entregas…"}
      </p>
      {deliveries.isPending && <p className="mt-6 text-[var(--dim)]">Buscando suas entregas…</p>}
      {!deliveries.isPending && list.length === 0 && (
        <p className="mt-6 rounded-3xl border border-dashed border-[var(--border)] p-6 text-center text-[var(--dim)]">Nenhuma entrega para você agora. Quando a loja despachar um pedido para você, ele aparece aqui na hora.</p>
      )}
      {list.length === 1 && (
        <p className="mt-3 text-sm text-[var(--dim)]">Quando a loja despachar mais entregas para você, elas entram nesta mesma lista — todas de uma vez, sem esconder esta.</p>
      )}
      {list.length > 1 && (
        <div className="mt-3 rounded-2xl bg-[var(--surface-alt)] px-4 py-3 text-sm">
          <p><strong>Todas as suas {list.length} entregas estão aqui, de uma vez</strong> — nenhuma fica escondida.</p>
          <p className="mt-1">A ordem inicial é a ordem em que a loja despachou: a 1ª é a próxima sugerida. Ainda não há cálculo de distância, então monte o seu caminho: toque em <strong>Subir</strong>/<strong>Descer</strong> em cada entrega (ou arraste no computador) para deixar as de perto juntas e a mais longe por último. Você pode confirmar a entrega de qualquer uma, em qualquer ordem. Entrega nova que a loja despachar entra no fim da lista, sem mexer na sua ordem.</p>
        </div>
      )}
      <div className="mt-4 grid gap-4 pb-6">
        {list.map((d, i) => (
          <div key={d.id} draggable onDragStart={() => setDragId(d.id)} onDragEnd={() => setDragId(null)} onDragOver={(e) => e.preventDefault()} onDrop={() => dropOn(d.id)} className={dragId === d.id ? "opacity-60" : ""}>
            <CourierDeliveryCard delivery={d} session={session} first={i === 0} position={i + 1} total={list.length} onMoveUp={i > 0 ? () => move(d.id, -1) : undefined} onMoveDown={i < list.length - 1 ? () => move(d.id, 1) : undefined} />
          </div>
        ))}
      </div>
    </section>
  );
}

/* ------------------------------- Rede social ------------------------------- */

type SocialPost = ApiResponse<typeof api, "listSocialFeed">["posts"][number];

export function SocialPostCard({ post, deviceKey, onOpenStore, adminRemove }: { post: SocialPost; deviceKey: string; onOpenStore?: (id: number) => void; adminRemove?: boolean }) {
  const qc = useQueryClient();
  const [author, setAuthor] = useState(() => { try { return window.localStorage.getItem("maia-food:customer-name") ?? ""; } catch { return ""; } });
  const [comment, setComment] = useState("");
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState("");
  const inv = () => qc.invalidateQueries({ queryKey: ["social-feed"] });
  const like = useMutation({ mutationFn: async () => api.toggleSocialLike({ postId: post.id, deviceKey }), onSuccess: inv, onError: (e) => setErr(e instanceof Error ? e.message : "Erro.") });
  const follow = useMutation({ mutationFn: async () => api.toggleSocialFollow({ storeId: post.storeId, deviceKey }), onSuccess: inv, onError: (e) => setErr(e instanceof Error ? e.message : "Erro.") });
  const addComment = useMutation({ mutationFn: async () => api.addSocialComment({ postId: post.id, authorName: author.trim() || "Cliente", text: comment.trim() }), onSuccess: () => { setComment(""); inv(); }, onError: (e) => setErr(e instanceof Error ? e.message : "Erro.") });
  const remove = useMutation({ mutationFn: async () => api.deleteSocialPost({ id: post.id, adminToken: readOwnerToken() }), onSuccess: inv, onError: (e) => setErr(e instanceof Error ? e.message : "Erro.") });
  const kindLabel = post.kind === "promocao" ? "Promoção" : post.kind === "novidade" ? "Novidade" : post.kind === "video" ? "Vídeo" : "Foto";
  const shareText = encodeURIComponent(`${post.storeName} no MaiaFood: ${post.text || kindLabel}${post.couponCode ? ` · Cupom: ${post.couponCode}` : ""}`);
  return (
    <article className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-4">
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => onOpenStore?.(post.storeId)} className="font-display font-black underline-offset-2 hover:underline">{post.storeName}</button>
        <span className={`rounded-full px-2.5 py-0.5 text-xs font-black ${post.kind === "promocao" ? "bg-[var(--gold)] text-black" : "bg-[var(--surface-alt)]"}`}>{kindLabel}{post.isOfferToday && post.kind === "promocao" ? " · oferta do dia" : ""}</span>
        <span className="ml-auto text-xs text-[var(--dim)]">{post.followerCount} seguidores</span>
        <button type="button" disabled={follow.isPending} onClick={() => follow.mutate()} className={`rounded-full px-3 py-1.5 text-xs font-black ${post.following ? "bg-[var(--surface-alt)]" : "bg-[var(--accent)] text-[var(--on-accent)]"}`}>{post.following ? "Seguindo" : "Seguir"}</button>
      </div>
      {post.imageUrl && <img src={post.imageUrl} alt={`Publicação de ${post.storeName}`} className="mt-3 max-h-80 w-full rounded-2xl object-cover" loading="lazy" />}
      {post.videoUrl && <p className="mt-3"><a href={post.videoUrl} target="_blank" rel="noreferrer" className="font-semibold text-[var(--accent)] underline underline-offset-2">Assistir ao vídeo da publicação</a> <span className="text-xs text-[var(--dim)]">(abre o link do vídeo)</span></p>}
      {post.text && <p className="mt-3 whitespace-pre-wrap">{post.text}</p>}
      {post.itemName && <p className="mt-2 text-sm font-semibold">Produto do cardápio: {post.itemName}</p>}
      {post.couponCode && (
        <p className="mt-2 flex flex-wrap items-center gap-2">
          <span className="rounded-lg bg-[var(--gold)] px-2.5 py-1 font-display text-sm font-black text-black">Cupom: {post.couponCode}</span>
          <span className="text-xs text-[var(--dim)]">Use este código no carrinho desta loja.</span>
        </p>
      )}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" disabled={like.isPending} onClick={() => like.mutate()} aria-pressed={post.liked} className={`inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-sm font-bold ${post.liked ? "bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300" : "border border-[var(--border)]"}`}>
          <Heart size={16} fill={post.liked ? "currentColor" : "none"} /> {post.likeCount}
        </button>
        <button type="button" onClick={() => { void copyTextToClipboard(storeFullLink(post.storeSlug)).then((ok) => setCopied(ok)); }} className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] px-3 py-2 text-sm font-bold"><Share2 size={15} /> {copied ? "Link copiado!" : "Compartilhar"}</button>
        <a href={`https://wa.me/?text=${shareText}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] px-3 py-2 text-sm font-bold"><Send size={15} /> WhatsApp</a>
        {onOpenStore && <button type="button" onClick={() => onOpenStore(post.storeId)} className="rounded-full bg-[var(--ink)] px-3 py-2 text-sm font-bold text-[var(--on-ink)]">Ver a loja</button>}
        {adminRemove && <button type="button" disabled={remove.isPending} onClick={() => remove.mutate()} className="rounded-full border border-red-300 px-3 py-2 text-sm font-bold text-red-700">Remover (admin)</button>}
      </div>
      {err && <p role="alert" className="mt-2 text-sm font-semibold text-red-600">{err}</p>}
      <div className="mt-3 space-y-2 border-t border-[var(--border)] pt-3">
        {post.comments.map((c) => (<p key={c.id} className="text-sm"><strong>{c.authorName}:</strong> {c.text}</p>))}
        <div className="flex flex-wrap gap-2">
          <input aria-label="Seu nome para comentar" {...FIELDS.addSocialComment.authorName} className="w-36 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-2 text-sm" placeholder="Seu nome" value={author} onChange={(e) => { setAuthor(e.target.value); try { window.localStorage.setItem("maia-food:customer-name", e.target.value); } catch { /* ignore */ } }} />
          <input aria-label={`Comentar na publicação de ${post.storeName}`} {...FIELDS.addSocialComment.text} className="min-w-44 flex-1 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-2 text-sm" placeholder="Escreva um comentário…" value={comment} onChange={(e) => setComment(e.target.value)} />
          <button type="button" disabled={!comment.trim() || addComment.isPending} onClick={() => addComment.mutate()} className="rounded-lg bg-[var(--accent)] px-3 py-2 text-sm font-bold text-[var(--on-accent)] disabled:opacity-40">Comentar</button>
        </div>
      </div>
    </article>
  );
}

export function SocialFeedView({ onLoja }: { onLoja: (id: number) => void }) {
  const deviceKey = useMemo(() => getDeviceKey(), []);
  const feed = useQuery({ queryKey: ["social-feed", deviceKey], queryFn: () => api.listSocialFeed({ deviceKey }), refetchInterval: 20000 });
  const [notifOn, setNotifOn] = useState(() => { try { return window.localStorage.getItem("maia-food:social-notif") !== "off"; } catch { return true; } });
  const posts = feed.data?.posts ?? [];
  const offers = posts.filter((p) => p.isOfferToday);
  const news = posts.filter((p) => p.following && (p.kind === "promocao" || p.kind === "novidade"));
  return (
    <div className="pt-4">
      <h1 className="font-display text-3xl font-black">Rede social do MaiaFood</h1>
      <p className="mt-1 max-w-2xl text-[var(--dim)]">Fotos, vídeos, promoções e novidades dos restaurantes. Siga suas lojas favoritas para ver as novidades delas primeiro.</p>
      <label className="mt-4 flex max-w-md cursor-pointer items-center justify-between gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] px-4 py-3">
        <span className="font-display text-sm font-bold">Avisar novidades das lojas que sigo (aqui no app)</span>
        <input type="checkbox" checked={notifOn} onChange={(e) => { setNotifOn(e.target.checked); try { window.localStorage.setItem("maia-food:social-notif", e.target.checked ? "on" : "off"); } catch { /* ignore */ } }} className="h-6 w-6 shrink-0 accent-[var(--accent)]" aria-label="Receber avisos de novidades das lojas seguidas" />
      </label>
      {feed.isPending && <p className="mt-6 text-[var(--dim)]">Carregando o feed…</p>}
      {offers.length > 0 && (
        <section className="mt-6">
          <h2 className="font-display text-2xl font-black">Ofertas do dia</h2>
          <div className="mt-3 grid gap-4 lg:grid-cols-2">{offers.map((p) => (<SocialPostCard key={p.id} post={p} deviceKey={deviceKey} onOpenStore={onLoja} />))}</div>
        </section>
      )}
      {notifOn && news.length > 0 && (
        <section className="mt-6">
          <h2 className="font-display text-2xl font-black">Novidades das lojas que você segue</h2>
          <div className="mt-3 grid gap-4 lg:grid-cols-2">{news.slice(0, 4).map((p) => (<SocialPostCard key={p.id} post={p} deviceKey={deviceKey} onOpenStore={onLoja} />))}</div>
        </section>
      )}
      <section className="mt-6">
        <h2 className="font-display text-2xl font-black">Feed</h2>
        {!feed.isPending && posts.length === 0 && <p className="mt-3 rounded-2xl border border-dashed border-[var(--border)] p-6 text-center text-[var(--dim)]">Ainda não há publicações. Quando um restaurante aprovado publicar uma foto, promoção ou novidade, aparece aqui.</p>}
        <div className="mt-3 grid gap-4 lg:grid-cols-2">{posts.map((p) => (<SocialPostCard key={p.id} post={p} deviceKey={deviceKey} onOpenStore={onLoja} />))}</div>
      </section>
    </div>
  );
}

export function SocialStoreTab({ storeId, store, menu }: { storeId: number; store: Store; menu: Menu | undefined }) {
  const qc = useQueryClient();
  const deviceKey = useMemo(() => getDeviceKey(), []);
  const feed = useQuery({ queryKey: ["social-feed", deviceKey], queryFn: () => api.listSocialFeed({ deviceKey }) });
  const coupons = useQuery({ queryKey: ["coupons", storeId], queryFn: () => api.listCoupons({ storeId }) });
  const [kind, setKind] = useState<"foto" | "video" | "promocao" | "novidade">("promocao");
  const [text, setText] = useState("");
  const [videoUrl, setVideoUrl] = useState("");
  const [imageKey, setImageKey] = useState<string | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [itemId, setItemId] = useState<number | null>(null);
  const [couponCode, setCouponCode] = useState("");
  const [msg, setMsg] = useState("");
  const inv = () => qc.invalidateQueries({ queryKey: ["social-feed"] });
  const publish = useMutation({
    mutationFn: async () => api.createSocialPost({ storeId, kind, text: text.trim(), imageKey, videoUrl: videoUrl.trim(), itemId, couponCode: couponCode.trim() }),
    onSuccess: () => { setText(""); setVideoUrl(""); setImageKey(null); setImageUrl(null); setItemId(null); setCouponCode(""); setMsg("Publicado! Já aparece no feed e no perfil da sua loja."); inv(); },
    onError: (e) => setMsg(e instanceof Error ? e.message : "Não foi possível publicar."),
  });
  const removePost = useMutation({ mutationFn: async (id: number) => api.deleteSocialPost({ id, storeId }), onSuccess: inv, onError: (e) => setMsg(e instanceof Error ? e.message : "Erro ao remover.") });
  const removeComment = useMutation({ mutationFn: async (id: number) => api.deleteSocialComment({ id }), onSuccess: inv, onError: (e) => setMsg(e instanceof Error ? e.message : "Erro ao remover comentário.") });
  const onPhoto = async (file: File | undefined) => {
    if (!file) return;
    try { const { dataBase64, mimeType } = await preparePhotoUpload(file); const r = await api.uploadItemImage({ dataBase64, mimeType, storeId }); setImageKey(r.imageKey); setImageUrl(r.imageUrl); setMsg(""); }
    catch (e) { setMsg(e instanceof Error ? e.message : "Não foi possível enviar a foto. Tente de novo."); }
  };
  const myPosts = (feed.data?.posts ?? []).filter((p) => p.storeId === storeId);
  const allItems = (menu?.categories ?? []).flatMap((c) => c.items.filter((i) => !i.deleted));
  return (
    <section className="mt-5">
      <p className="text-sm text-[var(--dim)]">Publique para seus clientes no feed do MaiaFood. Seguidores: <strong className="text-[var(--text)]">{myPosts[0]?.followerCount ?? 0}</strong>. Vídeo nesta etapa é por link (cole o link de um vídeo curto, até ~60 segundos) — upload de vídeo direto entra depois.</p>
      {store.approvalStatus !== "aprovada" && <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-800">Sua loja ainda não foi aprovada — as publicações abrem depois da aprovação do Maia Food.</p>}
      <div className="mt-4 grid gap-3 rounded-2xl border border-[var(--border)] bg-white p-4">
        <div>
          <label htmlFor="soc-kind" className={labelCls}>Tipo da publicação</label>
          <select id="soc-kind" className={inputCls} value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            <option value="promocao">Promoção</option>
            <option value="novidade">Novidade</option>
            <option value="foto">Foto</option>
            <option value="video">Vídeo (link)</option>
          </select>
        </div>
        <div>
          <label htmlFor="soc-text" className={labelCls}>Texto da publicação</label>
          <textarea id="soc-text" {...FIELDS.createSocialPost.text} className={inputCls} rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="Ex.: Hoje tem combo com 20% de desconto até às 22h!" />
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="soc-photo" className={labelCls}>Foto (opcional)</label>
            <input id="soc-photo" type="file" accept="image/*" className={inputCls} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void onPhoto(f); }} />
            {imageUrl && <img src={imageUrl} alt="Foto da publicação" className="mt-2 h-32 w-full rounded-xl object-cover" />}
          </div>
          <div>
            <label htmlFor="soc-video" className={labelCls}>Link do vídeo (opcional)</label>
            <input id="soc-video" {...FIELDS.createSocialPost.videoUrl} className={inputCls} value={videoUrl} onChange={(e) => setVideoUrl(e.target.value)} placeholder="https://…" />
          </div>
          <div>
            <label htmlFor="soc-item" className={labelCls}>Ligar a um produto do cardápio (opcional)</label>
            <select id="soc-item" className={inputCls} value={itemId ?? ""} onChange={(e) => setItemId(e.target.value ? Number(e.target.value) : null)}>
              <option value="">Nenhum</option>
              {allItems.map((i) => (<option key={i.id} value={i.id}>{i.name}</option>))}
            </select>
          </div>
          <div>
            <label htmlFor="soc-coupon" className={labelCls}>Cupom da loja (opcional)</label>
            <select id="soc-coupon" className={inputCls} value={couponCode} onChange={(e) => setCouponCode(e.target.value)}>
              <option value="">Nenhum</option>
              {(coupons.data?.coupons ?? []).filter((c) => c.active).map((c) => (<option key={c.id} value={c.code}>{c.code}</option>))}
            </select>
          </div>
        </div>
        {msg && <p role="status" className="text-sm font-semibold">{msg}</p>}
        <button type="button" disabled={publish.isPending || store.approvalStatus !== "aprovada"} onClick={() => publish.mutate()} className={btnPrimary}>Publicar agora</button>
      </div>
      <h3 className="mt-6 font-display text-lg font-black">Minhas publicações</h3>
      {myPosts.length === 0 && <p className="mt-2 text-sm text-[var(--dim)]">Nenhuma publicação ainda.</p>}
      <div className="mt-3 grid gap-4">
        {myPosts.map((p) => (
          <div key={p.id} className="grid gap-2">
            <SocialPostCard post={p} deviceKey={deviceKey} />
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={removePost.isPending} onClick={() => removePost.mutate(p.id)} className="rounded-lg border border-red-300 px-3 py-2 text-sm font-bold text-red-700">Excluir publicação</button>
              {p.comments.map((c) => (<button key={c.id} type="button" disabled={removeComment.isPending} onClick={() => removeComment.mutate(c.id)} className="rounded-lg border border-[var(--border)] px-3 py-2 text-xs font-bold">Remover comentário de {c.authorName}</button>))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

/* --------------------------------- Perfil ---------------------------------- */

export function PerfilTab({ store, onExit, onConfig }: { store: Store; onExit?: () => void; onConfig: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(store.name);
  const [email, setEmail] = useState(store.email);
  const [whatsapp, setWhatsapp] = useState(store.whatsapp);
  const [taxId, setTaxId] = useState(store.taxId);
  const [address, setAddress] = useState(store.address);
  const [description, setDescription] = useState(store.description);
  const [segment, setSegment] = useState<StoreSegment>(store.segment);
  const [city, setCity] = useState(store.city);
  const [state, setState] = useState(store.state);
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [msg, setMsg] = useState("");
  const saveProfile = useMutation({
    mutationFn: async () => api.updateStoreSettingsFull({
      storeId: store.id, name: name.trim(), description: description.trim(), segment, city: city.trim(), state, whatsapp: whatsapp.trim(), email: email.trim(), taxId: taxId.trim(), address: address.trim(), hours: store.hours,
      deliveryFeeCents: store.deliveryFeeCents, minOrderCents: store.minOrderCents, isOpen: store.manualIsOpen, pixKey: store.pixKey, paymentMethods: store.paymentMethods,
      prepTimeMin: store.prepTimeMin, deliveryTimeMin: store.deliveryTimeMin, deliveryRadiusKm: store.deliveryRadiusKm, neighborhoodFees: store.neighborhoodFees,
      autoPrint: store.autoPrint, printerName: store.printerName, openingHoursJson: store.openingHoursJson, scheduledPause: store.scheduledPause,
      loyaltyEnabled: store.loyaltyEnabled, cashbackPercent: store.cashbackPercent,
    }),
    onSuccess: () => { setMsg("Perfil salvo!"); qc.invalidateQueries({ queryKey: ["stores"] }); qc.invalidateQueries({ queryKey: ["menu", store.id] }); },
    onError: (e) => setMsg(e instanceof Error ? e.message : "Não foi possível salvar o perfil."),
  });
  const savePassword = useMutation({
    mutationFn: async () => {
      if (password.length < 4) throw new Error("A senha precisa de pelo menos 4 caracteres.");
      if (password !== password2) throw new Error("As senhas não são iguais.");
      return api.setStorePassword({ storeId: store.id, password, currentPassword, adminToken: readOwnerToken() });
    },
    onSuccess: () => { setPassword(""); setPassword2(""); setCurrentPassword(""); setMsg("Senha salva! Use ela no próximo login."); qc.invalidateQueries({ queryKey: ["stores"] }); qc.invalidateQueries({ queryKey: ["menu", store.id] }); },
    onError: (e) => setMsg(e instanceof Error ? e.message : "Não foi possível salvar a senha."),
  });
  const approvalLabel = store.approvalStatus === "aprovada" ? "Aprovada — aparece no marketplace e recebe pedidos" : store.approvalStatus === "aguardando" ? "Aguardando aprovação do Maia Food" : store.approvalStatus === "recusada" ? "Recusada pelo Maia Food" : "Suspensa no marketplace";
  return (
    <section className="mt-5 grid gap-4">
      <div className="rounded-2xl border border-[var(--border)] bg-white p-4">
        <p className="font-display font-black">Status da loja no marketplace</p>
        <p className="mt-1 text-sm font-semibold">{approvalLabel}</p>
        {store.approvalReason && <p className="mt-1 text-sm text-red-700">Motivo: {store.approvalReason}</p>}
        <p className="mt-1 text-sm text-[var(--dim)]">Link da sua loja no MaiaFood: <strong className="text-[var(--text)]">{storeFullLink(store.slug)}</strong> — copie, compartilhe ou troque o final na tela Meu Link, no Início do painel.</p>
      </div>
      <form className="grid gap-3 rounded-2xl border border-[var(--border)] bg-white p-4" onSubmit={(e) => { e.preventDefault(); saveProfile.mutate(); }}>
        <p className="font-display font-black">Dados do lojista e da loja</p>
        <div><label htmlFor="pf-name" className={labelCls}>Nome da loja</label><input id="pf-name" {...FIELDS.updateStoreSettingsFull.name} className={inputCls} value={name} onChange={(e) => setName(e.target.value)} /></div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label htmlFor="pf-email" className={labelCls}>E-mail (login)</label><input id="pf-email" {...FIELDS.updateStoreSettingsFull.email} type="email" className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} /></div>
          <div><label htmlFor="pf-wa" className={labelCls}>WhatsApp da loja</label><input id="pf-wa" {...FIELDS.updateStoreSettingsFull.whatsapp} className={inputCls} value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} /></div>
          <div><label htmlFor="pf-tax" className={labelCls}>CPF ou CNPJ</label><input id="pf-tax" {...FIELDS.updateStoreSettingsFull.taxId} className={inputCls} value={taxId} onChange={(e) => setTaxId(e.target.value)} /></div>
          <div><label htmlFor="pf-addr" className={labelCls}>Endereço da loja</label><input id="pf-addr" {...FIELDS.updateStoreSettingsFull.address} className={inputCls} value={address} onChange={(e) => setAddress(e.target.value)} /></div>
        </div>
        <div><label htmlFor="pf-desc" className={labelCls}>Descrição da loja</label><input id="pf-desc" {...FIELDS.updateStoreSettingsFull.description} className={inputCls} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Ex.: Lanches artesanais no bairro" /></div>
        <SegmentPicker value={segment} onChange={setSegment} label="Segmento da loja (tipo de comida)" />
        <CityFields idPrefix="pf" city={city} state={state} onCity={setCity} onState={setState} />
        <p className="-mt-1 text-xs text-[var(--dim)]">Cidade onde a loja fica — o cliente da sua cidade acha você no marketplace sem misturar com loja de outra cidade.</p>
        <button type="submit" disabled={saveProfile.isPending} className={btnPrimary}>Salvar perfil</button>
      </form>
      <form className="grid gap-3 rounded-2xl border border-[var(--border)] bg-white p-4" onSubmit={(e) => { e.preventDefault(); savePassword.mutate(); }}>
        <p className="font-display font-black">{store.hasPassword ? "Trocar a senha" : "Criar a senha da loja"}</p>
        {!store.hasPassword && <p className="text-sm text-[var(--dim)]">Sua loja foi criada antes da senha existir. Crie uma agora para proteger seu painel — o login passa a pedir e-mail/WhatsApp + senha.</p>}
        {store.hasPassword && (
          <div>
            <label htmlFor="pf-pass-atual" className={labelCls}>Senha atual</label>
            <input id="pf-pass-atual" type="password" className={inputCls} value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} placeholder="A senha que você usa hoje para entrar" autoComplete="current-password" />
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <div><label htmlFor="pf-pass" className={labelCls}>Senha nova</label><input id="pf-pass" {...FIELDS.setStorePassword.password} type="password" className={inputCls} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Pelo menos 4 caracteres" autoComplete="new-password" /></div>
          <div><label htmlFor="pf-pass2" className={labelCls}>Repita a senha nova</label><input id="pf-pass2" type="password" className={inputCls} value={password2} onChange={(e) => setPassword2(e.target.value)} autoComplete="new-password" /></div>
        </div>
        <p className="text-xs text-[var(--dim)]">A senha fica guardada com hash no servidor — nunca em texto puro.</p>
        <button type="submit" disabled={savePassword.isPending} className={btnPrimary}>{store.hasPassword ? "Salvar nova senha" : "Criar senha"}</button>
      </form>
      {msg && <p role="status" className="text-sm font-semibold">{msg}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={onConfig} className={btnGhost}>Abrir Configurações da loja</button>
        {onExit && <button type="button" onClick={onExit} className={btnGhost}>Sair desta loja neste aparelho</button>}
      </div>
      <p className="text-xs text-[var(--dim)]">Você fica conectado neste aparelho: fechar o aplicativo e abrir de novo cai direto no seu painel, sem pedir e-mail e senha. Para trocar entre as suas lojas, use o seletor no topo do painel ou a tela Minhas lojas. Tocar em Sair desconecta só deste aparelho — sua loja, cardápio e pedidos continuam salvos.</p>
    </section>
  );
}

/* ------------------------- Fidelidade: pontos extras ----------------------- */

export function LoyaltyPointsAdmin({ storeId, store }: { storeId: number; store: Store }) {
  const qc = useQueryClient();
  const admin = useQuery({ queryKey: ["loyalty-admin", storeId], queryFn: () => api.getLoyaltyAdmin({ storeId }) });
  const menu = useQuery({ queryKey: ["menu", storeId], queryFn: () => api.getMenu({ storeId }) });
  const [mode, setMode] = useState(store.loyaltyPointsMode);
  const [value, setValue] = useState(String(store.loyaltyPointsValue));
  const [minOrder, setMinOrder] = useState((store.loyaltyMinOrderCents / 100).toFixed(2).replace(".", ","));
  const [expiry, setExpiry] = useState(String(store.loyaltyExpiryDays));
  const [msg, setMsg] = useState("");
  const [rwName, setRwName] = useState("");
  const [rwKind, setRwKind] = useState<"desconto_reais" | "desconto_percent" | "produto" | "cupom">("desconto_reais");
  const [rwValue, setRwValue] = useState("");
  const [rwPercent, setRwPercent] = useState("");
  const [rwItem, setRwItem] = useState<number | null>(null);
  const [rwCost, setRwCost] = useState("100");
  const [lookupPhone, setLookupPhone] = useState("");
  const [lookupDone, setLookupDone] = useState("");
  const customer = useQuery({ queryKey: ["customer-loyalty", storeId, lookupDone], queryFn: () => api.getCustomerLoyalty({ storeId, phone: lookupDone }), enabled: lookupDone.length >= 8 });
  const inv = () => { qc.invalidateQueries({ queryKey: ["loyalty-admin", storeId] }); qc.invalidateQueries({ queryKey: ["stores"] }); qc.invalidateQueries({ queryKey: ["menu", storeId] }); };
  const saveConfig = useMutation({
    mutationFn: async () => api.saveLoyaltyConfig({ storeId, pointsMode: mode, pointsValue: Math.max(0, Number(value) || 0), minOrderCents: parseBRL(minOrder) ?? 0, expiryDays: Math.max(0, Number(expiry) || 0) }),
    onSuccess: () => { setMsg("Regras de pontos salvas!"); inv(); },
    onError: (e) => setMsg(e instanceof Error ? e.message : "Erro ao salvar as regras."),
  });
  const saveReward = useMutation({
    mutationFn: async () => api.saveLoyaltyReward({ id: null, storeId, name: rwName.trim(), kind: rwKind, valueCents: parseBRL(rwValue) ?? 0, percent: Math.max(0, Math.min(100, Number(rwPercent) || 0)), itemId: rwKind === "produto" ? rwItem : null, pointsCost: Math.max(1, Number(rwCost) || 100), active: true, maxUses: null }),
    onSuccess: () => { setRwName(""); setRwValue(""); setRwPercent(""); setMsg("Recompensa criada!"); inv(); },
    onError: (e) => setMsg(e instanceof Error ? e.message : "Erro ao criar a recompensa."),
  });
  const toggleReward = useMutation({
    mutationFn: async (r: NonNullable<typeof admin.data>["rewards"][number]) => api.saveLoyaltyReward({ id: r.id, storeId, name: r.name, kind: r.kind, valueCents: r.valueCents, percent: r.percent, itemId: r.itemId, pointsCost: r.pointsCost, active: !r.active, maxUses: r.maxUses }),
    onSuccess: inv, onError: (e) => setMsg(e instanceof Error ? e.message : "Erro."),
  });
  const deleteReward = useMutation({ mutationFn: async (id: number) => api.deleteLoyaltyReward({ id, storeId }), onSuccess: inv, onError: (e) => setMsg(e instanceof Error ? e.message : "Erro.") });
  const allItems = (menu.data?.categories ?? []).flatMap((c) => c.items.filter((i) => !i.deleted));
  const kindLabel = (k: string) => (k === "desconto_reais" ? "Desconto em R$" : k === "desconto_percent" ? "Desconto %" : k === "produto" ? "Produto grátis" : "Cupom");
  return (
    <div className="mt-6 grid gap-4">
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <p className="font-display text-lg font-black">Pontos: regras da sua loja</p>
        <p className="mt-1 text-sm text-[var(--dim)]">Os pontos caem sozinhos quando o pedido do cliente é entregue, e são estornados se o pedido for cancelado ou recusado depois. Itens marcados como “não dá pontos” no Editar Item não pontuam pelo valor deles — a regra abaixo usa o total do pedido.</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="loy-mode" className={labelCls}>Como o cliente ganha pontos</label>
            <select id="loy-mode" className={inputCls} value={mode} onChange={(e) => setMode(e.target.value as "por_real" | "fixo")}>
              <option value="por_real">Pontos por real gasto</option>
              <option value="fixo">Pontos fixos por pedido</option>
            </select>
          </div>
          <div><label htmlFor="loy-value" className={labelCls}>{mode === "fixo" ? "Pontos por pedido" : "Pontos a cada R$ 1,00"}</label><input id="loy-value" {...FIELDS.saveLoyaltyConfig.pointsValue} type="number" className={inputCls} value={value} onChange={(e) => setValue(e.target.value)} /></div>
          <div><label htmlFor="loy-min" className={labelCls}>Pedido mínimo para pontuar (R$)</label><input id="loy-min" className={inputCls} value={minOrder} onChange={(e) => setMinOrder(e.target.value)} inputMode="decimal" placeholder="0,00" /></div>
          <div><label htmlFor="loy-exp" className={labelCls}>Pontos expiram após (dias — 0 = nunca)</label><input id="loy-exp" {...FIELDS.saveLoyaltyConfig.expiryDays} type="number" className={inputCls} value={expiry} onChange={(e) => setExpiry(e.target.value)} /></div>
        </div>
        <button type="button" disabled={saveConfig.isPending} onClick={() => saveConfig.mutate()} className={`${btnPrimary} mt-3`}>Salvar regras de pontos</button>
        {store.loyaltyExpiryDays > 0 && <p className="mt-2 text-sm text-[var(--dim)]">Validade ativa: pontos ganhos valem por {store.loyaltyExpiryDays} dias. Avise seus clientes no cardápio e nos disparos quando pontos estiverem perto de vencer.</p>}
      </div>

      {admin.data && (
        <div className="grid grid-cols-3 gap-3">
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4"><p className="font-display text-xl font-black">{admin.data.totals.emitidos}</p><p className="text-xs font-semibold text-[var(--dim)]">Pontos emitidos</p></div>
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4"><p className="font-display text-xl font-black">{admin.data.totals.trocados}</p><p className="text-xs font-semibold text-[var(--dim)]">Pontos trocados</p></div>
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4"><p className="font-display text-xl font-black">{admin.data.totals.expirados}</p><p className="text-xs font-semibold text-[var(--dim)]">Pontos expirados</p></div>
        </div>
      )}

      <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <p className="font-display text-lg font-black">Recompensas que o cliente pode trocar</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div><label htmlFor="rw-name" className={labelCls}>Nome da recompensa</label><input id="rw-name" {...FIELDS.saveLoyaltyReward.name} className={inputCls} value={rwName} onChange={(e) => setRwName(e.target.value)} placeholder="Ex.: R$ 10 de desconto" /></div>
          <div>
            <label htmlFor="rw-kind" className={labelCls}>Tipo</label>
            <select id="rw-kind" className={inputCls} value={rwKind} onChange={(e) => setRwKind(e.target.value as typeof rwKind)}>
              <option value="desconto_reais">Desconto em reais</option>
              <option value="desconto_percent">Desconto em %</option>
              <option value="produto">Produto gratuito</option>
              <option value="cupom">Cupom de valor</option>
            </select>
          </div>
          {(rwKind === "desconto_reais" || rwKind === "cupom") && <div><label htmlFor="rw-value" className={labelCls}>Valor do desconto (R$)</label><input id="rw-value" className={inputCls} value={rwValue} onChange={(e) => setRwValue(e.target.value)} inputMode="decimal" placeholder="10,00" /></div>}
          {rwKind === "desconto_percent" && <div><label htmlFor="rw-percent" className={labelCls}>Desconto (%)</label><input id="rw-percent" {...FIELDS.saveLoyaltyReward.percent} type="number" className={inputCls} value={rwPercent} onChange={(e) => setRwPercent(e.target.value)} placeholder="15" /></div>}
          {rwKind === "produto" && (
            <div>
              <label htmlFor="rw-item" className={labelCls}>Produto gratuito</label>
              <select id="rw-item" className={inputCls} value={rwItem ?? ""} onChange={(e) => setRwItem(e.target.value ? Number(e.target.value) : null)}>
                <option value="">Escolha o produto</option>
                {allItems.map((i) => (<option key={i.id} value={i.id}>{i.name} ({fmt(i.priceCents)})</option>))}
              </select>
            </div>
          )}
          <div><label htmlFor="rw-cost" className={labelCls}>Custo em pontos</label><input id="rw-cost" {...FIELDS.saveLoyaltyReward.pointsCost} type="number" className={inputCls} value={rwCost} onChange={(e) => setRwCost(e.target.value)} /></div>
        </div>
        <button type="button" disabled={!rwName.trim() || saveReward.isPending} onClick={() => saveReward.mutate()} className={`${btnPrimary} mt-3`}>Criar recompensa</button>
        <ul className="mt-3 divide-y divide-[var(--border)]">
          {(admin.data?.rewards ?? []).map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-2 py-2.5">
              <span className="min-w-0 flex-1"><strong>{r.name}</strong> <span className="text-sm text-[var(--dim)]">· {kindLabel(r.kind)} · {r.pointsCost} pontos · {r.usedCount} trocas{r.maxUses ? ` de ${r.maxUses}` : ""}</span></span>
              <button type="button" disabled={toggleReward.isPending} onClick={() => toggleReward.mutate(r)} className={`rounded-lg px-2.5 py-1.5 text-xs font-bold ${r.active ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-700"}`}>{r.active ? "Ativa" : "Inativa"}</button>
              <button type="button" disabled={deleteReward.isPending} onClick={() => deleteReward.mutate(r.id)} className="rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-xs font-bold text-red-700">Excluir</button>
            </li>
          ))}
          {(admin.data?.rewards ?? []).length === 0 && <li className="py-2 text-sm text-[var(--dim)]">Nenhuma recompensa ainda — crie a primeira acima.</li>}
        </ul>
      </div>

      <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
        <p className="font-display text-lg font-black">Histórico de pontos de um cliente</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <input aria-label="Telefone do cliente para ver pontos" {...FIELDS.getCustomerLoyalty.phone} className={inputCls + " max-w-56"} value={lookupPhone} onChange={(e) => setLookupPhone(e.target.value)} placeholder="WhatsApp do cliente" inputMode="tel" />
          <button type="button" className={btnGhost} onClick={() => setLookupDone(lookupPhone.trim())}>Ver saldo e histórico</button>
        </div>
        {customer.data && (
          <div className="mt-3">
            {customer.data.found ? (<p className="font-semibold">{customer.data.name} · <strong>{customer.data.points} pontos</strong> · cashback {fmt(customer.data.cashbackCents)}{customer.data.expiryDays > 0 ? ` · pontos valem por ${customer.data.expiryDays} dias` : ""}</p>) : (<p className="text-sm text-[var(--dim)]">Cliente ainda não tem pontos nesta loja.</p>)}
            <ul className="mt-2 space-y-1 text-sm">
              {customer.data.history.map((h, i) => (<li key={i} className="flex justify-between gap-2"><span>{new Date(h.createdAt).toLocaleDateString("pt-BR")} · {h.reason || h.kind}</span><strong className={h.pointsDelta >= 0 ? "text-emerald-600" : "text-red-600"}>{h.pointsDelta >= 0 ? "+" : ""}{h.pointsDelta}</strong></li>))}
            </ul>
          </div>
        )}
        <p className="mt-4 font-display font-black">Últimos movimentos da loja</p>
        <ul className="mt-2 space-y-1 text-sm">
          {(admin.data?.history ?? []).slice(0, 15).map((h) => (<li key={h.id} className="flex justify-between gap-2"><span>{new Date(h.createdAt).toLocaleDateString("pt-BR")} · {h.phone} · {h.reason || h.kind}</span><strong className={h.pointsDelta >= 0 ? "text-emerald-600" : "text-red-600"}>{h.pointsDelta >= 0 ? "+" : ""}{h.pointsDelta}</strong></li>))}
          {(admin.data?.history ?? []).length === 0 && <li className="text-[var(--dim)]">Nenhum movimento de pontos ainda.</li>}
        </ul>
      </div>
      {msg && <p role="status" className="text-sm font-semibold">{msg}</p>}
    </div>
  );
}

/* --------------------------- Admin geral (dono) ---------------------------- */

export function ApprovalControls({ storeId, status }: { storeId: number; status: Store["approvalStatus"] }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState("");
  const setApproval = useMutation({
    mutationFn: async (a: { status: "aprovada" | "recusada" | "suspensa"; reason?: string }) => api.setStoreApproval({ storeId, status: a.status, reason: a.reason ?? "", adminToken: readOwnerToken() }),
    onSuccess: () => { setMsg("Status atualizado!"); qc.invalidateQueries({ queryKey: ["stores"] }); qc.invalidateQueries({ queryKey: ["owner-overview"] }); },
    onError: (e) => setMsg(e instanceof Error ? e.message : "Erro ao atualizar."),
  });
  return (
    <span className="mt-2 flex flex-wrap items-center gap-2">
      {status !== "aprovada" && <button type="button" disabled={setApproval.isPending} onClick={() => setApproval.mutate({ status: "aprovada" })} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-black text-white">Aprovar loja</button>}
      {status === "aprovada" && <button type="button" disabled={setApproval.isPending} onClick={() => setApproval.mutate({ status: "suspensa", reason: reason.trim() || "Suspensa pelo administrador" })} className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-black text-white">Suspender</button>}
      {status !== "recusada" && <button type="button" disabled={setApproval.isPending} onClick={() => setApproval.mutate({ status: "recusada", reason: reason.trim() || "Cadastro incompleto" })} className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-black text-white">Recusar</button>}
      <input aria-label="Motivo da recusa ou suspensão" {...FIELDS.setStoreApproval.reason} className="w-52 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs" placeholder="Motivo (recusa/suspensão)" value={reason} onChange={(e) => setReason(e.target.value)} />
      {msg && <span className="text-xs font-bold text-emerald-700">{msg}</span>}
    </span>
  );
}

export function AdminGeral({ stores }: { stores: Store[] }) {
  const allOrders = useQuery({ queryKey: ["admin-orders"], queryFn: () => api.listAllOrders({ limit: 150, adminToken: readOwnerToken() }) });
  const allInvoices = useQuery({ queryKey: ["admin-invoices"], queryFn: () => api.listAllInvoices({ adminToken: readOwnerToken() }) });
  const audit = useQuery({ queryKey: ["admin-audit"], queryFn: () => api.listAdminAudit({ adminToken: readOwnerToken() }) });
  const [storeFilter, setStoreFilter] = useState("todas");
  const [statusFilter, setStatusFilter] = useState("todos");
  const orders = (allOrders.data?.orders ?? []).filter((o) => (storeFilter === "todas" || o.storeId === Number(storeFilter)) && (statusFilter === "todos" || o.status === statusFilter));
  const openInvoices = (allInvoices.data?.invoices ?? []).filter((i) => i.status === "aberto");
  const statusPt = (s: string) => ORDER_STATUS.find((x) => x.key === s)?.label ?? s;
  return (
    <section className="mt-6 grid gap-4">
      <h2 className="font-display text-xl font-black">Administração geral do MaiaFood</h2>
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <h3 className="font-display font-black">Pedidos de todas as lojas</h3>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <div>
            <label htmlFor="adm-store" className={labelCls}>Loja</label>
            <select id="adm-store" className={inputCls} value={storeFilter} onChange={(e) => setStoreFilter(e.target.value)}>
              <option value="todas">Todas as lojas</option>
              {stores.map((s) => (<option key={s.id} value={s.id}>{s.name}</option>))}
            </select>
          </div>
          <div>
            <label htmlFor="adm-status" className={labelCls}>Status</label>
            <select id="adm-status" className={inputCls} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="todos">Todos</option>
              {ORDER_STATUS.map((s) => (<option key={s.key} value={s.key}>{s.label}</option>))}
            </select>
          </div>
        </div>
        {allOrders.isPending && <p className="mt-3 text-sm text-[var(--dim)]">Carregando pedidos…</p>}
        <ul className="mt-3 max-h-80 divide-y divide-[var(--border)] overflow-y-auto">
          {orders.map((o) => (<li key={o.id} className="flex flex-wrap justify-between gap-2 py-2 text-sm"><span><strong>#{o.id}</strong> · {o.storeName} · {o.customerName}</span><span className="text-[var(--dim)]">{statusPt(o.status)} · <strong className="text-[var(--text)]">{fmt(o.totalCents)}</strong> · {new Date(o.createdAt).toLocaleDateString("pt-BR")}</span></li>))}
          {!allOrders.isPending && orders.length === 0 && <li className="py-2 text-sm text-[var(--dim)]">Nenhum pedido com esses filtros.</li>}
        </ul>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <h3 className="font-display font-black">Pagamentos e mensalidades</h3>
          <p className="mt-1 text-sm text-[var(--dim)]">{openInvoices.length} mensalidade(s) em aberto · vencimento todo dia 10, tolerância dias 11 e 12, bloqueio 00:00 do dia 13, pela faixa de faturamento de cada loja.</p>
          <ul className="mt-2 divide-y divide-[var(--border)]">
            {(allInvoices.data?.invoices ?? []).slice(0, 12).map((i) => (<li key={i.id} className="flex justify-between gap-2 py-2 text-sm"><span>{i.storeName} · vence {i.dueDate ? i.dueDate.split("-").reverse().join("/") : "—"}</span><span className="font-bold">{fmt(i.amountCents)} · {i.status === "pago" ? "paga" : "em aberto"}</span></li>))}
            {(allInvoices.data?.invoices ?? []).length === 0 && <li className="py-2 text-sm text-[var(--dim)]">Nenhuma mensalidade gerada ainda — elas aparecem na tela Pagamento Mensalidade de cada loja.</li>}
          </ul>
        </div>
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <h3 className="font-display font-black">Usuários e perfis</h3>
          <ul className="mt-2 space-y-1.5 text-sm">
            <li><strong>Administrador geral (você):</strong> vê todas as lojas, suspende/recusa quando precisar (loja nova já nasce aprovada), acompanha faturamento, comissões e este registro de ações.</li>
            <li><strong>Dono da loja:</strong> acessa só a própria loja (cardápio, pedidos, caixa, relatórios e configurações dela).</li>
            <li><strong>Funcionário da loja:</strong> usa o painel da loja com o login dela — financeiro e mensalidade ficam nas telas do dono; libere só os módulos que a pessoa usa (Pedidos, PDV).</li>
            <li><strong>Motoboy:</strong> tem painel próprio, separado do painel da loja — entra pelo botão “Sou motoboy — entrar” na tela inicial, com o e-mail + senha dele que a loja cadastra em Configurações &gt; Motoboys, e só vê as entregas despachadas para ele — nunca o painel da loja nem entregas de outro motoboy ou de outra loja (conferido no servidor a cada chamada).</li>
            <li><strong>Cliente:</strong> vê só os próprios pedidos (acompanhamento por número + telefone), seus pontos e seu perfil de compras.</li>
          </ul>
          <p className="mt-2 text-sm text-[var(--dim)]">Isolamento aplicado no servidor: cada ação confere a loja dos dados — uma loja não lê, edita nem apaga cardápio, pedidos, clientes, caixa ou configurações de outra, mesmo trocando o número da loja na requisição. Senhas ficam guardadas com hash.</p>
        </div>
      </div>
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <h3 className="font-display font-black">Registro de ações do administrador</h3>
        <ul className="mt-2 max-h-64 divide-y divide-[var(--border)] overflow-y-auto">
          {(audit.data?.entries ?? []).map((e) => (<li key={e.id} className="py-2 text-sm"><span className="font-semibold">{e.action.replace(/_/g, " ")}</span> — {e.detail} <span className="text-[var(--dim)]">· {new Date(e.createdAt).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</span></li>))}
          {(audit.data?.entries ?? []).length === 0 && <li className="py-2 text-sm text-[var(--dim)]">Nenhuma ação registrada ainda. Aprovações, recusas, suspensões e cadastros aparecem aqui.</li>}
        </ul>
      </div>
    </section>
  );
}

/* Mensalidade grátis concedida pelo dono: SÓ aqui, no Painel do dono.
   O lojista não vê esta opção, não pede e não gerencia — ele só deixa de
   ser cobrado no período. Concede pelo e-mail/telefone/CPF-CNPJ da pessoa;
   se ela ainda não tem loja, fica pendente e vale quando ela se cadastrar. */
function MensalidadeGratisSection({ stores }: { stores: Store[] }) {
  const qc = useQueryClient();
  const [identifier, setIdentifier] = useState("");
  const [months, setMonths] = useState(12);
  const [reason, setReason] = useState("");
  const [excluded, setExcluded] = useState<number[]>([]);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [confirmRevoke, setConfirmRevoke] = useState<number | null>(null);
  const history = useQuery({ queryKey: ["free-periods"], queryFn: () => api.listFreePeriods({ adminToken: readOwnerToken() }) });
  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["free-periods"] });
    qc.invalidateQueries({ queryKey: ["stores"] });
    qc.invalidateQueries({ queryKey: ["owner-overview"] });
    qc.invalidateQueries({ queryKey: ["admin-invoices"] });
  };
  const matches = (() => {
    const raw = identifier.trim();
    if (raw.length < 3) return [];
    const digits = raw.replace(/\D/g, "");
    const noCountry = digits.startsWith("55") && digits.length > 11 ? digits.slice(2) : digits;
    return stores.filter((s) => {
      if (raw.includes("@")) return (s.email ?? "").trim().toLowerCase() === raw.toLowerCase();
      const wa = (s.whatsapp ?? "").replace(/\D/g, "");
      const waNo = wa.startsWith("55") && wa.length > 11 ? wa.slice(2) : wa;
      const tax = (s.taxId ?? "").replace(/\D/g, "");
      if (digits.length === 11 || digits.length === 14) return tax === digits || wa === digits || waNo === digits;
      if (digits.length >= 10) return wa === digits || waNo === noCountry;
      return false;
    });
  })();
  const selected = matches.filter((s) => !excluded.includes(s.id));
  const grant = useMutation({
    mutationFn: async () => api.grantFreePeriod({
      identifier: identifier.trim(), months, reason: reason.trim(),
      storeIds: selected.map((s) => s.id), adminToken: readOwnerToken(),
    }),
    onSuccess: (r) => {
      setErr("");
      const parts = r.grants.map((g) => g.pending
        ? `pendente para esse dado — vale quando a loja se cadastrar, grátis até ${fmtDataBR(g.endsOn)}`
        : `${g.storeName} grátis até ${fmtDataBR(g.endsOn)}`);
      setMsg(`Concedido: ${parts.join("; ")}.${r.waivedInvoices > 0 ? ` ${r.waivedInvoices} fatura(s) aberta(s) viraram grátis.` : ""}`);
      setIdentifier(""); setReason(""); setExcluded([]);
      invalidate();
    },
    onError: (e) => { setMsg(""); setErr(e instanceof Error ? e.message : "Não foi possível conceder."); },
  });
  const revoke = useMutation({
    mutationFn: async (id: number) => api.revokeFreePeriod({ id, adminToken: readOwnerToken() }),
    onSuccess: () => { setConfirmRevoke(null); setMsg("Mensalidade grátis revogada — a cobrança volta nos próximos vencimentos, sem cobrar o período já coberto."); invalidate(); },
    onError: (e) => setErr(e instanceof Error ? e.message : "Não foi possível revogar."),
  });
  const statusLabel: Record<string, string> = { ativa: "Ativa", pendente: "Pendente (aguardando cadastro)", encerrada: "Encerrada", revogada: "Revogada" };
  const statusCls: Record<string, string> = {
    ativa: "bg-emerald-100 text-emerald-800", pendente: "bg-amber-100 text-amber-800",
    encerrada: "bg-[var(--surface-alt)] text-[var(--dim)]", revogada: "bg-red-100 text-red-800",
  };
  const kindLabel: Record<string, string> = { email: "E-mail", telefone: "Telefone", cpf_cnpj: "CPF/CNPJ" };
  return (
    <section className="mt-6 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
      <h2 className="font-display text-xl font-black">Mensalidade grátis — só você concede</h2>
      <p className="mt-1 text-sm text-[var(--dim)]">
        Dê um período de mensalidade grátis (ex.: 1 ano) para uma pessoa pelo e-mail, telefone ou CPF/CNPJ dela.
        Isso é invisível para o lojista: ele não vê opção de pedir, não pede e não gerencia — só deixa de ser cobrado no período, sem bloqueio.
        Se a pessoa ainda não tem loja, fica pendente e vale sozinho quando ela se cadastrar com esse dado.
      </p>
      <form className="mt-4 grid gap-3 sm:grid-cols-[1fr_auto]" onSubmit={(e) => { e.preventDefault(); setMsg(""); setErr(""); grant.mutate(); }}>
        <div>
          <label htmlFor="free-identifier" className={labelCls}>E-mail, telefone ou CPF/CNPJ da pessoa</label>
          <input id="free-identifier" className={inputCls} value={identifier} onChange={(e) => { setIdentifier(e.target.value); setExcluded([]); }} placeholder="ex.: loja@exemplo.com, 43 99999-9999 ou CPF/CNPJ" autoComplete="off" />
        </div>
        <div>
          <label htmlFor="free-months" className={labelCls}>Período grátis</label>
          <select id="free-months" className={inputCls} value={months} onChange={(e) => setMonths(Number(e.target.value))}>
            <option value={1}>1 mês</option>
            <option value={3}>3 meses</option>
            <option value={6}>6 meses</option>
            <option value={12}>1 ano (12 meses)</option>
            <option value={24}>2 anos (24 meses)</option>
          </select>
        </div>
        <div className="sm:col-span-2">
          <label htmlFor="free-reason" className={labelCls}>Motivo (opcional, só você vê)</label>
          <input id="free-reason" className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="ex.: parceria, loja pioneira, acordo comercial" maxLength={300} />
        </div>
        {identifier.trim().length >= 3 && (
          <div className="rounded-xl bg-[var(--surface-alt)] p-3 sm:col-span-2">
            {matches.length === 0 ? (
              <p className="text-sm font-semibold">Nenhuma loja com esse dado ainda — a concessão fica <strong>pendente</strong> e vale quando a loja se cadastrar com ele.</p>
            ) : (
              <>
                <p className="text-sm font-bold">Lojas encontradas — conceder para:</p>
                <ul className="mt-2 space-y-1.5">
                  {matches.map((s) => (
                    <li key={s.id}>
                      <label className="flex items-center gap-2 text-sm font-semibold">
                        <input type="checkbox" className="h-5 w-5 accent-[var(--accent)]" checked={!excluded.includes(s.id)}
                          onChange={(e) => setExcluded((prev) => e.target.checked ? prev.filter((id) => id !== s.id) : [...prev, s.id])} />
                        {s.name}{s.cityLabel ? ` · ${s.cityLabel}` : ""}
                      </label>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
        <div className="sm:col-span-2">
          <button type="submit" disabled={grant.isPending || identifier.trim().length < 3 || (matches.length > 0 && selected.length === 0)} className={btnPrimary}>
            {grant.isPending ? "Concedendo…" : `Conceder ${months === 12 ? "1 ano" : months === 24 ? "2 anos" : `${months} ${months === 1 ? "mês" : "meses"}`} grátis`}
          </button>
          {msg && <p role="status" className="mt-2 text-sm font-semibold text-emerald-700">{msg}</p>}
          {err && <p role="alert" className="mt-2 text-sm font-semibold text-red-600">{err}</p>}
        </div>
      </form>
      <div className="mt-5">
        <h3 className="font-display text-base font-black">Histórico de concessões</h3>
        {history.isLoading && <p className="mt-2 text-sm text-[var(--dim)]">Carregando…</p>}
        <ul className="mt-2 divide-y divide-[var(--border)]">
          {(history.data?.periods ?? []).map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-2 py-2.5 text-sm">
              <span className={`rounded-full px-2.5 py-1 text-xs font-black ${statusCls[p.status] ?? ""}`}>{statusLabel[p.status] ?? p.status}</span>
              <span className="font-semibold">{p.storeName || "Sem loja ainda"}</span>
              <span className="text-[var(--dim)]">
                {kindLabel[p.identifierKind]} {p.identifierValue} · {p.months} {p.months === 1 ? "mês" : "meses"} · {fmtDataBR(p.startsOn)} a <strong className="text-[var(--text)]">{fmtDataBR(p.endsOn)}</strong>
                {p.reason ? ` · ${p.reason}` : ""}
              </span>
              {(p.status === "ativa" || p.status === "pendente") && (
                confirmRevoke === p.id ? (
                  <button type="button" disabled={revoke.isPending} onClick={() => revoke.mutate(p.id)} className="ml-auto rounded-lg bg-red-600 px-3 py-1.5 text-sm font-bold text-white">
                    Revogar mesmo?
                  </button>
                ) : (
                  <button type="button" onClick={() => setConfirmRevoke(p.id)} className="ml-auto rounded-lg border border-[var(--border)] px-3 py-1.5 text-sm font-bold">
                    Revogar
                  </button>
                )
              )}
            </li>
          ))}
          {!history.isLoading && (history.data?.periods ?? []).length === 0 && (
            <li className="py-2 text-sm text-[var(--dim)]">Nenhuma mensalidade grátis concedida ainda.</li>
          )}
        </ul>
      </div>
    </section>
  );
}

function DonoView(props: {
  stores: Store[];
  loading: boolean;
  onLoja: (id: number) => void;
  onPainel: (id: number) => void;
}) {
  const [token, setToken] = useState(readOwnerToken());
  const [password, setPassword] = useState("");
  const [err, setErr] = useState("");
  const session = useQuery({ queryKey: ["owner-session", token], queryFn: () => api.ownerSession({ adminToken: token }) });
  const login = useMutation({
    mutationFn: async () => api.ownerLogin({ password }),
    onSuccess: (r) => { saveOwnerToken(r.token); setToken(r.token); setPassword(""); setErr(""); },
    onError: (e) => setErr(e instanceof Error ? e.message : "Não foi possível entrar."),
  });
  if (session.isPending) return <p className="py-10 text-[var(--dim)]">Conferindo o acesso do dono…</p>;
  if (!session.data?.authenticated) {
    return (
      <div className="mx-auto max-w-md pt-10">
        <section className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <h1 className="font-display text-2xl font-black">Painel do dono — Maia Food</h1>
          <p className="mt-1 text-sm text-[var(--dim)]">Área restrita ao dono da plataforma. Cliente e lojista não entram aqui: o cliente usa o link da loja e o lojista entra pelo login da loja dele.</p>
          {session.data && !session.data.configured ? (
            <p role="alert" className="mt-4 rounded-xl bg-amber-100 px-3 py-2 text-sm font-bold text-amber-900">Falta um passo para trancar de vez: defina a senha do dono na variável <strong>MAIA_OWNER_PASSWORD</strong> do servidor (Railway &gt; serviço renascimento angelical &gt; Variáveis &gt; Nova variável), implante e volte aqui para entrar com essa senha. Enquanto ela não existe, o painel fica fechado para todo mundo.</p>
          ) : (
            <form className="mt-4 space-y-3" onSubmit={(e) => { e.preventDefault(); setErr(""); login.mutate(); }}>
              <div>
                <label htmlFor="owner-pass" className={labelCls}>Senha do dono</label>
                <input id="owner-pass" type="password" autoComplete="current-password" className={inputCls} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="A senha que você definiu na Railway" />
              </div>
              {err && <p role="alert" className="text-sm font-semibold text-red-600">{err}</p>}
              <button type="submit" disabled={login.isPending || !password} className={`${btnPrimary} w-full`}>{login.isPending ? "Entrando…" : "Entrar no Painel do dono"}</button>
            </form>
          )}
        </section>
      </div>
    );
  }
  return (
    <div>
      <div className="flex justify-end pt-3">
        <button type="button" className="text-sm font-semibold text-[var(--dim)] underline underline-offset-2" onClick={() => { saveOwnerToken(""); setToken(""); }}>Sair do Painel do dono</button>
      </div>
      <DonoPanel {...props} />
    </div>
  );
}

function DonoPanel({
  stores,
  loading,
  onLoja,
  onPainel,
}: {
  stores: Store[];
  loading: boolean;
  onLoja: (id: number) => void;
  onPainel: (id: number) => void;
}) {
  const queryClient = useQueryClient();
  const [error, setError] = useState("");
  const invalidate = () => { queryClient.invalidateQueries({ queryKey: ["stores"] }); queryClient.invalidateQueries({ queryKey: ["owner-overview"] }); };
  const overview = useQuery({ queryKey: ["owner-overview"], queryFn: () => api.getOwnerOverview({ adminToken: readOwnerToken() }) });
  const onErr = (e: unknown) => setError(e instanceof Error ? e.message : "Algo deu errado. Tente de novo.");

  const activeRevenue = stores.filter((s) => s.subscriptionStatus === "ativa").reduce((sum, s) => sum + s.monthlyFeeCents, 0);
  const pendingTotal = stores.reduce((sum, s) => sum + s.pendingOrders, 0);

  return (
    <div className="pt-4">
      <h1 className="font-display text-3xl font-black">Painel do dono — Maia Food</h1>
      <p className="mt-1 max-w-2xl text-[var(--dim)]">
        Aqui você cadastra as lojas que alugam o sistema e acompanha as assinaturas. A mensalidade segue o faturamento do mês de cada loja.
      </p>

      <section className="mt-5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <h2 className="font-display text-xl font-black">Planos por faturamento mensal</h2>
        <p className="mt-1 text-sm text-[var(--dim)]">Faixa calculada pelas vendas do mês da loja no Maia Food (pedidos não cancelados). A loja muda de faixa automaticamente conforme vende.</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {PLAN_TIERS.map((t) => (
            <div key={t.key} className="rounded-xl bg-[var(--surface-alt)] p-4">
              <p className="font-display font-black">{t.label}</p>
              <p className="text-xs font-semibold text-[var(--dim)]">{t.rangeLabel}</p>
              <p className="mt-2 font-display text-2xl font-black">{t.feeCents === null ? "A combinar" : t.feeCents === 0 ? "Grátis" : fmt(t.feeCents) + "/mês"}</p>
              {t.key === "sob_consulta" && <p className="mt-1 text-xs text-[var(--dim)]">Você define o valor loja a loja no campo Mensalidade abaixo.</p>}
            </div>
          ))}
        </div>
      </section>

      <div className="mt-5 grid grid-cols-3 gap-3">
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <p className="font-display text-xl font-black sm:text-3xl">{stores.length}</p>
          <p className="text-xs font-semibold text-[var(--dim)] sm:text-sm">Lojas cadastradas</p>
        </div>
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <p className="font-display text-xl font-black sm:text-3xl">{fmt(activeRevenue)}</p>
          <p className="text-xs font-semibold text-[var(--dim)] sm:text-sm">Mensalidades ativas / mês</p>
        </div>
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <p className="font-display text-xl font-black sm:text-3xl">{pendingTotal}</p>
          <p className="text-xs font-semibold text-[var(--dim)] sm:text-sm">Pedidos em andamento</p>
        </div>
      </div>

      {overview.data && (
        <section className="mt-6 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <h2 className="font-display text-xl font-black flex items-center gap-2"><Calculator size={20} /> Visão geral do negócio</h2>
          <div className="mt-3 grid gap-3 sm:grid-cols-4">
            <div className="rounded-xl bg-[var(--surface-alt)] p-3"><p className="font-display text-xl font-black">{fmt(overview.data.mrrCents)}</p><p className="text-xs font-semibold text-[var(--dim)]">MRR — mensalidades cadastradas ativas</p></div>
            <div className="rounded-xl bg-[var(--surface-alt)] p-3"><p className="font-display text-xl font-black">{fmt(overview.data.monthSalesCents)}</p><p className="text-xs font-semibold text-[var(--dim)]">Faturamento do mês em todas as lojas</p></div>
            <div className="rounded-xl bg-[var(--surface-alt)] p-3"><p className="font-display text-xl font-black">{fmt(overview.data.todaySalesCents)}</p><p className="text-xs font-semibold text-[var(--dim)]">Vendas de hoje em todas as lojas ({overview.data.todayOrders})</p></div>
            <div className="rounded-xl bg-[var(--surface-alt)] p-3"><p className="font-display text-xl font-black">{overview.data.activeStores} ativas</p><p className="text-xs font-semibold text-[var(--dim)]">{overview.data.pendingStores} pendentes · {overview.data.suspendedStores} suspensas · {overview.data.totalStores} no total</p></div>
          </div>
          <ul className="mt-3 divide-y divide-[var(--border)]">
            {overview.data.perStore.map((s) => (<li key={s.storeId} className="flex flex-wrap justify-between gap-2 py-2 text-sm"><span className="font-semibold">{s.name} <span className="ml-1 rounded-full bg-[var(--surface-alt)] px-2 py-0.5 text-xs font-bold">{s.tierLabel}{s.suggestedFeeCents !== null ? ` · ${s.suggestedFeeCents === 0 ? "Grátis" : fmt(s.suggestedFeeCents) + "/mês"}` : " · a combinar"}</span><span className="block text-xs font-normal text-[var(--dim)]">{s.email || "sem e-mail"}{s.whatsapp ? ` · WhatsApp ${s.whatsapp}` : ""}{s.taxId ? ` · CPF/CNPJ ${s.taxId}` : ""} · <strong className="text-[var(--text)]">a pagar {s.suggestedFeeCents === null ? "a combinar" : fmt(s.suggestedFeeCents)} — vence dia {s.dueDate.split("-").reverse().join("/")}</strong> (fecha no fim do mês)</span></span><span className="text-[var(--dim)]">Mês: <strong className="text-[var(--text)]">{fmt(s.monthCents)}</strong> ({s.monthCount}) · Hoje: <strong className="text-[var(--text)]">{fmt(s.todayCents)}</strong> ({s.todayCount}) · Total: <strong className="text-[var(--text)]">{fmt(s.totalCents)}</strong></span></li>))}
          </ul>
        </section>
      )}

      <MensalidadeGratisSection stores={stores} />

      <section className="mt-6 rounded-2xl border-2 border-[var(--accent)] bg-[var(--surface)] p-5">
        <h2 className="font-display text-xl font-black">Cadastrar nova loja — bem simples</h2>
        <p className="mt-1 text-sm text-[var(--dim)]">Nome da loja, cidade/UF, e-mail, CPF ou CNPJ e WhatsApp da loja. A loja nasce no plano Grátis e você cai direto no painel dela.</p>
        <div className="mt-4 max-w-xl">
          <CreateStoreForm compact byOwner onCreated={(id) => onPainel(id)} />
        </div>
        {error && <p role="alert" className="mt-3 text-sm font-semibold text-red-600 dark:text-red-400">{error}</p>}
      </section>

      {stores.some((s) => s.approvalStatus === "aguardando") && (
        <section className="mt-6 rounded-2xl border-2 border-amber-400 bg-amber-50 p-5 dark:bg-amber-950/40">
          <h2 className="font-display text-xl font-black">Lojas aguardando aprovação ({stores.filter((s) => s.approvalStatus === "aguardando").length})</h2>
          <p className="mt-1 text-sm text-[var(--dim)]">Estas são lojas antigas que ficaram pendentes; loja nova já nasce aprovada automaticamente e já vende.</p>
          <ul className="mt-3 space-y-3">
            {stores.filter((s) => s.approvalStatus === "aguardando").map((s) => (
              <li key={s.id} className="rounded-xl bg-[var(--surface)] p-3">
                <strong>{s.name}</strong> <span className="text-sm text-[var(--dim)]">{s.cityLabel ? `· ${s.cityLabel} ` : "· sem cidade "}· {s.email || "sem e-mail"} · {s.whatsapp} · {s.taxId}</span>
                <ApprovalControls storeId={s.id} status={s.approvalStatus} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mt-6">
        <h2 className="font-display text-xl font-black">Lojas e assinaturas</h2>
        {loading && <p className="mt-3 text-[var(--dim)]">Carregando lojas…</p>}
        <div className="mt-3 space-y-3">
          {stores.map((store) => (
            <OwnerStoreRow key={store.id} store={store} onLoja={() => onLoja(store.id)} onPainel={() => onPainel(store.id)} invalidate={invalidate} onError={onErr} />
          ))}
          {!loading && stores.length === 0 && <p className="text-[var(--dim)]">Nenhuma loja cadastrada ainda.</p>}
        </div>
      </section>

      <SaudeGeralSection />

      <PlatformAdmin />

      <AdminGeral stores={stores} />
    </div>
  );
}

function OwnerStoreRow({
  store,
  onLoja,
  onPainel,
  invalidate,
  onError,
}: {
  store: Store;
  onLoja: () => void;
  onPainel: () => void;
  invalidate: () => void;
  onError: (e: unknown) => void;
}) {
  const [plan, setPlan] = useState<"gratis" | "essencial" | "profissional" | "sob_consulta">((store.plan === "basico" ? "gratis" : store.plan === "completo" ? "profissional" : store.plan) as "gratis" | "essencial" | "profissional" | "sob_consulta");
  const [fee, setFee] = useState((store.monthlyFeeCents / 100).toFixed(2).replace(".", ","));
  const [status, setStatus] = useState(store.subscriptionStatus);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saved, setSaved] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const save = useMutation({
    mutationFn: async () => {
      const tier = PLAN_TIERS.find((t) => t.key === plan);
      const feeCents = plan === "sob_consulta" ? parseBRL(fee) : (tier?.feeCents ?? parseBRL(fee));
      if (feeCents === null || feeCents === undefined) throw new Error("Mensalidade inválida.");
      return api.updateStoreSubscription({ storeId: store.id, plan, monthlyFeeCents: feeCents, subscriptionStatus: status, adminToken: readOwnerToken() });
    },
    onSuccess: () => { setSaved(true); invalidate(); },
    onError,
  });
  const remove = useMutation({
    mutationFn: async () => api.deleteStore({ storeId: store.id, adminToken: readOwnerToken() }),
    onSuccess: invalidate,
    onError,
  });

  const statusStyle =
    status === "ativa"
      ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900 dark:text-emerald-100"
      : status === "pendente"
        ? "bg-amber-100 text-amber-800 dark:bg-amber-900 dark:text-amber-100"
        : "bg-red-100 text-red-800 dark:bg-red-900 dark:text-red-100";

  return (
    <article className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-display text-lg font-black">{store.name}</h3>
        <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${statusStyle}`}>
          {status === "ativa" ? "Assinatura ativa" : status === "pendente" ? "Pagamento pendente" : "Suspensa"}
        </span>
        <span className={`rounded-full px-2.5 py-1 text-xs font-black ${store.approvalStatus === "aprovada" ? "bg-emerald-100 text-emerald-800" : store.approvalStatus === "aguardando" ? "bg-amber-200 text-amber-900" : "bg-red-100 text-red-800"}`}>Marketplace: {store.approvalStatus === "aprovada" ? "Aprovada" : store.approvalStatus === "aguardando" ? "Aguardando aprovação" : store.approvalStatus === "recusada" ? "Recusada" : "Suspensa"}</span>
        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-alt)] px-2.5 py-1 text-xs font-bold"><MapPin size={12} /> {store.cityLabel || "Sem cidade cadastrada"}</span>
        <span className="rounded-full bg-[var(--surface-alt)] px-2.5 py-1 text-xs font-bold">Faixa do mês: {store.tierLabel} · {store.suggestedFeeCents === null ? "a combinar" : store.suggestedFeeCents === 0 ? "Grátis" : fmt(store.suggestedFeeCents) + "/mês"}</span>
        <span className="text-sm text-[var(--dim)]">{storeFullLink(store.slug)} · {store.itemCount} itens · {store.pendingOrders} em andamento · Faturamento do mês: <strong className="text-[var(--text)]">{fmt(store.monthSalesCents)}</strong> ({store.monthOrdersCount} pedidos){store.email ? ` · ${store.email}` : ""}{store.whatsapp ? ` · WhatsApp ${store.whatsapp}` : ""}{store.taxId ? ` · CPF/CNPJ ${store.taxId}` : ""} · Mensalidade vence dia {store.billingDueDate.split("-").reverse().join("/")}</span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-2 rounded-xl bg-[var(--surface-alt)] px-3 py-2">
        <span className="inline-flex items-center gap-1.5 text-sm"><Link2 size={15} /> Link da loja: <button type="button" onClick={onLoja} aria-label={`Abrir o cardápio da loja ${store.name} pelo link ${storeFullLink(store.slug)}`} className="break-all text-left font-bold text-[var(--text)] underline decoration-[var(--accent)] decoration-2 underline-offset-2">{storeFullLink(store.slug)}</button></span>
        <button type="button" onClick={() => { void copyTextToClipboard(storeFullLink(store.slug)).then((ok) => setCopiedLink(ok)); }} className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--ink)] px-3 py-1.5 text-sm font-bold text-[var(--on-ink)]">
          <Copy size={14} /> {copiedLink ? "Link copiado!" : "Copiar link"}
        </button>
        <button type="button" onClick={onLoja} className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-sm font-bold">
          <ExternalLink size={14} /> Abrir link
        </button>
      </div>
      <ApprovalControls storeId={store.id} status={store.approvalStatus} />
      {store.approvalReason && <p className="mt-1 text-xs font-semibold text-red-700">Motivo registrado: {store.approvalReason}</p>}
      <div className="mt-3 grid gap-3 sm:grid-cols-[auto_auto_auto_1fr] sm:items-end">
        <div>
          <label htmlFor={`plan-${store.id}`} className={labelCls}>Plano (faixa)</label>
          <select id={`plan-${store.id}`} className={inputCls} value={plan} onChange={(e) => { const v = e.target.value as typeof plan; setPlan(v); const t = PLAN_TIERS.find((x) => x.key === v); if (t && t.feeCents !== null) setFee((t.feeCents / 100).toFixed(2).replace(".", ",")); setSaved(false); }}>
            <option value="gratis">Grátis — até R$ 2.000</option>
            <option value="essencial">Essencial — R$ 60 · até R$ 5.000</option>
            <option value="profissional">Profissional — R$ 100 · até R$ 100.000</option>
            <option value="sob_consulta">Sob consulta — acima de R$ 100.000</option>
          </select>
        </div>
        <div>
          <label htmlFor={`fee-${store.id}`} className={labelCls}>{plan === "sob_consulta" ? "Mensalidade a combinar (R$)" : "Mensalidade (R$)"}</label>
          <input id={`fee-${store.id}`} aria-label={`Mensalidade de ${store.name} em reais`} className={inputCls} value={fee} onChange={(e) => { setFee(e.target.value); setSaved(false); }} inputMode="decimal" disabled={plan !== "sob_consulta"} />
          {plan === "sob_consulta" ? <p className="mt-1 text-xs text-[var(--dim)]">Valor livre — você combina com a loja.</p> : <p className="mt-1 text-xs text-[var(--dim)]">Pela faixa atual do mês: {store.suggestedFeeCents === null ? "a combinar" : fmt(store.suggestedFeeCents)}</p>}
        </div>
        <div>
          <label htmlFor={`status-${store.id}`} className={labelCls}>Assinatura</label>
          <select id={`status-${store.id}`} className={inputCls} value={status} onChange={(e) => { setStatus(e.target.value as Store["subscriptionStatus"]); setSaved(false); }}>
            <option value="ativa">Ativa</option>
            <option value="pendente">Pendente</option>
            <option value="suspensa">Suspensa</option>
            <option value="bloqueada">Bloqueada (mensalidade)</option>
          </select>
        </div>
        <div className="flex flex-wrap gap-2 sm:justify-end">
          <button type="button" disabled={save.isPending} onClick={() => { setSaved(false); save.mutate(); }} className={btnPrimary}>
            {saved ? <><Check size={16} /> Salvo</> : "Salvar"}
          </button>
          <button type="button" onClick={onLoja} className={btnGhost}>Cardápio</button>
          <button type="button" onClick={onPainel} className={btnGhost}>Painel</button>
          {confirmDelete ? (
            <button type="button" disabled={remove.isPending} onClick={() => remove.mutate()} className="inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 font-semibold text-white">
              Excluir loja e tudo dela?
            </button>
          ) : (
            <button type="button" aria-label={`Excluir loja ${store.name}`} onClick={() => setConfirmDelete(true)} className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border)] text-[var(--dim)]">
              <Trash2 size={16} />
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
