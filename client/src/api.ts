// Typed RPC client. Types come straight from `server/src/actions.ts` — no
// codegen. `createActionClient` returns a proxy that POSTs `{action, args}`
// to `./actions` and returns the typed response.
//
// Segurança por loja (2026-12-16): este cliente injeta sozinho o envelope
// _auth em TODA ação — token do dono lojista (emitido no login com senha),
// sessão da equipe e/ou token do dono da plataforma guardados neste
// aparelho. O servidor confere antes de cada handler; sem token válido, o
// painel de outra loja não abre. Login/cadastro/recuperação/resume devolvem
// accessToken e ele é guardado aqui na hora, antes de a tela continuar.

import type { Actions } from "../../server/src/actions";
import { createActionClient } from "@hatch/space-sdk/client";

const STORE_ACCESS_KEY = "maia-food:store-access-token";
const STORE_ACCESS_COOKIE = "maia-food-store-access-token";
const STAFF_SESSION_KEY = "maia-food:staff-session";
const OWNER_TOKEN_KEY = "maia-food:owner-token";

function readLocal(key: string): string {
  try { return window.localStorage.getItem(key) ?? ""; } catch { return ""; }
}
function writeLocal(key: string, value: string) {
  try {
    if (value) window.localStorage.setItem(key, value);
    else window.localStorage.removeItem(key);
  } catch { /* armazenamento indisponível neste aparelho */ }
}
function readCookie(name: string): string {
  try {
    const prefix = `${name}=`;
    for (const part of document.cookie.split(";")) {
      const item = part.trim();
      if (item.startsWith(prefix)) return decodeURIComponent(item.slice(prefix.length));
    }
  } catch { /* sem cookie neste ambiente */ }
  return "";
}
function writeCookie(name: string, value: string) {
  try {
    const maxAge = value ? 400 * 24 * 60 * 60 : 0;
    document.cookie = `${name}=${encodeURIComponent(value)}; path=/; max-age=${maxAge}; SameSite=Lax`;
  } catch { /* sem cookie neste ambiente */ }
}

export function readStoreAccessToken(): string {
  const token = readLocal(STORE_ACCESS_KEY) || readCookie(STORE_ACCESS_COOKIE);
  if (token) { writeLocal(STORE_ACCESS_KEY, token); writeCookie(STORE_ACCESS_COOKIE, token); }
  return token;
}
export function saveStoreAccessToken(token: string) {
  writeLocal(STORE_ACCESS_KEY, token);
  writeCookie(STORE_ACCESS_COOKIE, token);
}
function readStaffAuth(): { staffId: number | null; staffToken: string } {
  try {
    const raw = readLocal(STAFF_SESSION_KEY);
    if (!raw) return { staffId: null, staffToken: "" };
    const parsed = JSON.parse(raw) as { staffId?: unknown; token?: unknown };
    return typeof parsed.staffId === "number" && typeof parsed.token === "string" && parsed.token
      ? { staffId: parsed.staffId, staffToken: parsed.token }
      : { staffId: null, staffToken: "" };
  } catch { return { staffId: null, staffToken: "" }; }
}

const baseApi = createActionClient<typeof Actions>();

const TOKEN_CAPTURE_ACTIONS = new Set([
  "loginStore", "createStore", "resetPasswordWithCode", "resumeStoreSession",
  "getViewerSession", "setStorePassword",
]);

export const api = new Proxy(baseApi, {
  get(target, prop, receiver) {
    const value = Reflect.get(target, prop, receiver);
    if (typeof prop !== "string" || typeof value !== "function") return value;
    return async (args: Record<string, unknown> = {}) => {
      const staff = readStaffAuth();
      const withAuth = {
        ...(args ?? {}),
        _auth: {
          storeToken: readStoreAccessToken(),
          staffId: staff.staffId,
          staffToken: staff.staffToken,
          adminToken: readLocal(OWNER_TOKEN_KEY),
        },
      };
      const result: any = await (value as (a: unknown) => Promise<unknown>).call(target, withAuth);
      if (TOKEN_CAPTURE_ACTIONS.has(prop) && result && typeof result.accessToken === "string" && result.accessToken) {
        saveStoreAccessToken(result.accessToken);
        writeLocal(STAFF_SESSION_KEY, "");
      }
      if (prop === "forgetStoreSession") saveStoreAccessToken("");
      if (prop === "loginStaff" && result?.access?.id && result?.token) {
        writeLocal(STAFF_SESSION_KEY, JSON.stringify({ staffId: result.access.id, token: result.token }));
        saveStoreAccessToken("");
      }
      if (prop === "logoutStaff") writeLocal(STAFF_SESSION_KEY, "");
      if (prop === "ownerLogin" && result?.token) writeLocal(OWNER_TOKEN_KEY, result.token);
      return result;
    };
  },
}) as typeof baseApi;

// Re-exported for convenience so client code can do
//
//     import { api, type ApiResponse } from "./api";
//     type Article = ApiResponse<typeof api, "listArticles">["articles"][number];
//
// They are also available directly from "@hatch/space-sdk/client".
export type { ApiRequest, ApiResponse } from "@hatch/space-sdk/client";
