// Teste da integração iFood com um iFood FALSO local (nenhuma chamada real).
//
// Uso:
//   1) Suba o MaiaFood descartável apontando para o iFood falso:
//      DATA_DIR=/tmp/maia-ifood PORT=4011 \
//      IFOOD_CLIENT_ID=teste-client IFOOD_CLIENT_SECRET=teste-secret \
//      IFOOD_API_BASE_URL=http://localhost:4010 IFOOD_POLLING=0 \
//      MAIA_OWNER_PASSWORD=teste-dono bun server/standalone-server.ts
//   2) Rode: MAIA_URL=http://localhost:4011 bun scripts/ifood-flow-test.mjs
//      (este script sobe o iFood falso na porta 4010)
//
// Cobre: conectar pelo código do Portal do Parceiro, pedido PLACED caindo
// já aceito no painel, acknowledgment, duplicado sem duplicar, webhook
// assinado válido/inválido, pronto/despachado/cancelado sincronizando de
// volta e desconectar. Credenciais aqui são falsas, só do teste local.
import { createHmac } from "node:crypto";

const BASE = (process.env.MAIA_URL ?? "http://localhost:4011").replace(/\/$/, "");
const FAKE_PORT = Number(process.env.IFOOD_FAKE_PORT ?? 4010);
const CLIENT_SECRET = process.env.IFOOD_CLIENT_SECRET ?? process.env.SEGREDO_DO_CLIENTE_IFOOD ?? "teste-secret";
const stamp = Date.now().toString(36);
const results = [];

// ---------------------------------------------------------- iFood falso --
const fake = { queuedEvents: [], acks: [], calls: [], detailStatus: "PLACED" };
const orderDetail = {
  id: "ifood-order-1", displayId: "4821", orderType: "DELIVERY", status: "PLACED",
  merchant: { id: "merchant-1", name: "Loja Teste iFood" },
  customer: { name: "Cliente iFood", documentNumber: "", phone: { number: "43999990000", localizer: "123456" } },
  items: [{
    id: "it-1", name: "Smash Bacon", externalCode: "", quantity: 2,
    unitPrice: 25, optionsPrice: 6, totalPrice: 56, observations: "sem picles",
    options: [{ name: "Bacon extra", quantity: 1, price: 3 }],
  }],
  total: { subTotal: 56, deliveryFee: 6, benefits: 5, additionalFees: 0, orderAmount: 57 },
  payments: { prepaid: 57, pending: 0, methods: [{ method: "CREDIT", type: "ONLINE", value: 57 }] },
  delivery: {
    deliveredBy: "MERCHANT", deliveryFee: 6,
    deliveryAddress: { formattedAddress: "Rua Teste, 100 - Centro, Rolândia/PR", city: "Rolândia", state: "PR" },
  },
};
const fakeServer = Bun.serve({
  port: FAKE_PORT,
  async fetch(req) {
    const url = new URL(req.url);
    const path = url.pathname;
    const text = await req.text();
    fake.calls.push(`${req.method} ${path}`);
    const json = (data, status = 200) => Response.json(data, { status });
    if (path === "/authentication/v1.0/oauth/userCode") {
      const form = new URLSearchParams(text);
      if (!form.get("clientId")) return json({ message: "clientId obrigatório" }, 400);
      return json({ userCode: "ABCD-1234", authorizationCodeVerifier: "verifier-teste", verificationUrl: "https://portal.ifood.com.br/apps/code", verificationUrlComplete: "https://portal.ifood.com.br/apps/code?c=ABCD-1234", expiresIn: 600 });
    }
    if (path === "/authentication/v1.0/oauth/token") {
      const form = new URLSearchParams(text);
      if (form.get("grantType") === "authorization_code") {
        if (form.get("authorizationCode") !== "AUTH-OK" || form.get("authorizationCodeVerifier") !== "verifier-teste") {
          return json({ message: "código inválido" }, 400);
        }
        return json({ accessToken: "acc-1", refreshToken: "ref-1", expiresIn: 10800 });
      }
      if (form.get("grantType") === "refresh_token" && form.get("refreshToken")) {
        return json({ accessToken: "acc-2", refreshToken: "ref-2", expiresIn: 10800 });
      }
      return json({ message: "grant inválido" }, 400);
    }
    if (!(req.headers.get("authorization") ?? "").startsWith("Bearer acc-")) return json({ message: "sem token" }, 401);
    if (path === "/merchant/v1.0/merchants") return json([{ id: "merchant-1", name: "Loja Teste iFood" }]);
    if (path === "/events/v1.0/events:polling") {
      if (req.headers.get("x-polling-merchants") !== "merchant-1") return json({ message: "merchant header" }, 400);
      const events = fake.queuedEvents; fake.queuedEvents = [];
      return json(events);
    }
    if (path === "/events/v1.0/events/acknowledgment") {
      fake.acks.push(...JSON.parse(text || "[]").map((e) => e.id));
      return json({}, 202);
    }
    if (path === "/order/v1.0/orders/ifood-order-1") return json({ ...orderDetail, status: fake.detailStatus });
    if (path === "/order/v1.0/orders/ifood-order-1/cancellationReasons") {
      return json([{ code: "501", description: "Loja fechada" }]);
    }
    if (/^\/order\/v1\.0\/orders\/ifood-order-1\/(confirm|startPreparation|readyToPickup|dispatch|requestCancellation)$/.test(path)) {
      return json({}, 202);
    }
    return json({ message: `rota falsa desconhecida ${path}` }, 404);
  },
});

// --------------------------------------------------------------- harness --
const tokens = [];
async function rawCall(action, args = {}) {
  const res = await fetch(`${BASE}/actions`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, args: { ...args, _auth: { storeTokens: [...tokens] } } }),
  });
  return { res, body: await res.json().catch(() => ({})) };
}
async function call(action, args = {}) {
  const { res, body } = await rawCall(action, args);
  if (!res.ok || body.error) throw new Error(`${action}: HTTP ${res.status} ${body.error ?? ""}`);
  if (body.data?.accessToken) tokens.push(body.data.accessToken);
  return body.data;
}
async function callExpectError(action, args = {}) {
  const { res, body } = await rawCall(action, args);
  if (res.ok && !body.error) throw new Error(`${action}: esperado erro, veio sucesso`);
  return body.error ?? `HTTP ${res.status}`;
}
async function check(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}${detail ? ` — ${detail}` : ""}`);
  } catch (e) {
    results.push({ name, ok: false });
    console.log(`FAIL  ${name} — ${e?.message ?? e}`);
  }
}

let storeId, localOrderId;

await check("healthz mostra iFood configurado (credencial falsa do teste)", async () => {
  const j = await (await fetch(`${BASE}/healthz`)).json();
  if (!j.ok || !j.ifoodConfigured) throw new Error(JSON.stringify(j));
  return `${j.actions} ações`;
});

await check("cria loja de teste e item que casa pelo nome", async () => {
  const s = await call("createStore", {
    name: `Loja iFood Teste ${stamp}`, email: `ifood-${stamp}@teste.local`,
    taxId: "12345678000190", whatsapp: "43999998888", password: "teste1234",
    city: "Rolândia", state: "PR",
  });
  storeId = s.id;
  if (!storeId) throw new Error(JSON.stringify(s).slice(0, 200));
  const cat = await call("saveCategory", { storeId, name: "Lanches" });
  await call("saveItem", { storeId, categoryId: cat.id, name: "Smash Bacon", priceCents: 2800, description: "Item de teste" });
  return `loja ${storeId}`;
});

await check("status honesto: plataforma ok, loja NÃO conectada antes de autorizar", async () => {
  const st = await call("getIfoodStatus", { storeId });
  if (!st.platformConfigured || st.connected) throw new Error(JSON.stringify(st));
  if (!st.webhookUrl.endsWith("/webhooks/ifood")) throw new Error(st.webhookUrl);
  return st.status;
});

await check("código errado é recusado, sem marcar conectado", async () => {
  const link = await call("startIfoodConnect", { storeId });
  if (link.userCode !== "ABCD-1234") throw new Error(JSON.stringify(link));
  const err = await callExpectError("completeIfoodConnect", { storeId, authorizationCode: "ERRADO", merchantId: "" });
  const st = await call("getIfoodStatus", { storeId });
  if (st.connected) throw new Error("marcou conectado com código errado");
  return err.slice(0, 60);
});

await check("conectar pelo código do Portal do Parceiro liga o merchant certo", async () => {
  await call("startIfoodConnect", { storeId });
  const r = await call("completeIfoodConnect", { storeId, authorizationCode: "AUTH-OK", merchantId: "" });
  if (!r.connected || r.merchantId !== "merchant-1") throw new Error(JSON.stringify(r));
  const st = await call("getIfoodStatus", { storeId });
  if (!st.connected || st.merchantName !== "Loja Teste iFood") throw new Error(JSON.stringify(st));
  return r.merchantName;
});

await check("pedido PLACED cai no painel JÁ ACEITO, com valores e confirmação no iFood", async () => {
  fake.queuedEvents = [{ id: "ev-1", code: "PLACED", fullCode: "ORDER_PLACED", orderId: "ifood-order-1", merchantId: "merchant-1" }];
  const sync = await call("syncIfoodNow", { storeId });
  if (sync.events !== 1 || sync.processed !== 1) throw new Error(JSON.stringify(sync));
  if (!fake.acks.includes("ev-1")) throw new Error("sem acknowledgment");
  if (!fake.calls.includes("POST /order/v1.0/orders/ifood-order-1/confirm")) throw new Error("não confirmou no iFood");
  const { orders } = await call("listOrders", { storeId });
  const o = orders.find((x) => x.source === "ifood");
  if (!o) throw new Error("pedido iFood não apareceu em Pedidos");
  localOrderId = o.id;
  if (o.status !== "preparando") throw new Error(`status ${o.status}, esperado preparando (já aceito)`);
  if (o.externalDisplayId !== "4821" || o.totalCents !== 5700 || o.deliveryFeeCents !== 600 || o.discountCents !== 500) {
    throw new Error(JSON.stringify({ d: o.externalDisplayId, t: o.totalCents, f: o.deliveryFeeCents, disc: o.discountCents }));
  }
  if (!o.paid || o.customerName !== "Cliente iFood" || !o.address.includes("Rua Teste")) throw new Error("cliente/endereço/pago errados");
  const line = o.lines?.[0];
  if (!line || line.qty !== 2 || line.unitPriceCents !== 2800 || !String(line.optionsText).includes("Bacon extra")) {
    throw new Error(`linha errada: ${JSON.stringify(line)}`);
  }
  return `pedido #${o.id} preparando, R$ 57,00`;
});

await check("evento duplicado não duplica o pedido", async () => {
  fake.queuedEvents = [{ id: "ev-1", code: "PLACED", orderId: "ifood-order-1", merchantId: "merchant-1" }];
  await call("syncIfoodNow", { storeId });
  const { orders } = await call("listOrders", { storeId });
  const count = orders.filter((x) => x.source === "ifood").length;
  if (count !== 1) throw new Error(`${count} pedidos iFood`);
  return "1 pedido só";
});

await check("webhook com assinatura inválida é recusado (401)", async () => {
  const body = JSON.stringify({ id: "ev-wh-bad", code: "DISPATCHED", orderId: "ifood-order-1", merchantId: "merchant-1" });
  const res = await fetch(`${BASE}/webhooks/ifood`, {
    method: "POST", headers: { "content-type": "application/json", "x-ifood-signature": "0".repeat(64) }, body,
  });
  if (res.status !== 401) throw new Error(`HTTP ${res.status}`);
  return "401";
});

await check("webhook assinado atualiza status (DISPATCHED -> saiu)", async () => {
  fake.detailStatus = "DISPATCHED";
  const body = JSON.stringify({ id: "ev-wh-1", code: "DISPATCHED", orderId: "ifood-order-1", merchantId: "merchant-1" });
  const signature = createHmac("sha256", CLIENT_SECRET).update(body).digest("hex");
  const res = await fetch(`${BASE}/webhooks/ifood`, {
    method: "POST", headers: { "content-type": "application/json", "x-ifood-signature": signature }, body,
  });
  if (res.status !== 202) throw new Error(`HTTP ${res.status}`);
  await new Promise((r) => setTimeout(r, 700));
  const { orders } = await call("listOrders", { storeId });
  const o = orders.find((x) => x.id === localOrderId);
  if (o.status !== "saiu") throw new Error(`status ${o.status}`);
  return "saiu";
});

await check("cancelar no painel pede cancelamento no iFood com motivo da API", async () => {
  await call("updateOrderStatus", { orderId: localOrderId, status: "cancelado", refusalReason: "Sem bacon" });
  if (!fake.calls.includes("GET /order/v1.0/orders/ifood-order-1/cancellationReasons")) throw new Error("não buscou motivos");
  if (!fake.calls.includes("POST /order/v1.0/orders/ifood-order-1/requestCancellation")) throw new Error("não pediu cancelamento");
  return "requestCancellation enviado";
});

await check("desconectar apaga o vínculo e volta a não conectado", async () => {
  await call("disconnectIfood", { storeId });
  const st = await call("getIfoodStatus", { storeId });
  if (st.connected || st.merchantId) throw new Error(JSON.stringify(st));
  const err = await callExpectError("syncIfoodNow", { storeId });
  return err.slice(0, 60);
});

fakeServer.stop(true);
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} testes iFood passaram.`);
process.exit(failed.length ? 1 : 0);
