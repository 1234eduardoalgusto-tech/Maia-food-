// Smoke test for the standalone MaiaFood server.
//
// Usage: MAIA_URL=http://localhost:3000 bun ./scripts/flow-test.mjs
// It creates its own test store (unique e-mail/WhatsApp/CPF) and only
// touches that store, so it is safe to run against a copy of the real
// database — but run it against a COPY, never the live app.db.

const BASE = (process.env.MAIA_URL ?? "http://localhost:3000").replace(/\/$/, "");
const stamp = Date.now().toString(36);
const results = [];

function withCity(action, args) {
  // Abertura da loja exige cidade/UF (vira entrega padrão automática):
  // testes antigos sem cidade ganham Rolândia/PR, como no cadastro real.
  // Loja sem senha não entra mais: teste antigo sem senha ganha a padrão.
  if (action === "createStore") {
    return { city: "Rolândia", state: "PR", password: "teste1234", ...args };
  }
  return args;
}
// Segurança por loja: o harness guarda os tokens que login/cadastro/equipe/
// dono devolvem e injeta _auth como o cliente real faz. callRaw manda o
// _auth exato pedido (inclusive nenhum) para os testes negativos.
const capturedStoreTokens = [];
let capturedStaffAuth = null;
function captureAuth(action, data) {
  if (data && typeof data.accessToken === "string" && data.accessToken && !capturedStoreTokens.includes(data.accessToken)) {
    capturedStoreTokens.push(data.accessToken);
  }
  if (action === "loginStaff" && data?.access?.id && data?.token) capturedStaffAuth = { staffId: data.access.id, staffToken: data.token };
  if (action === "logoutStaff") capturedStaffAuth = null;
}
function authFor(args) {
  if (args._auth) return args._auth;
  // Chamada explícita como equipe testa SÓ a equipe (sem token do dono junto,
  // senão a barreira do gerente ficaria escondida no teste).
  if (args.staffId && args.staffToken) return { staffId: args.staffId, staffToken: args.staffToken };
  return {
    storeTokens: [...capturedStoreTokens],
    staffId: capturedStaffAuth?.staffId ?? null,
    staffToken: capturedStaffAuth?.staffToken ?? "",
    adminToken: typeof adminToken === "string" ? adminToken : "",
  };
}
async function rawCall(action, args = {}) {
  args = withCity(action, args);
  const res = await fetch(`${BASE}/actions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, args, actionCallId: `test-${action}-${stamp}` }),
  });
  const body = await res.json().catch(() => ({}));
  return { res, body };
}
async function call(action, args = {}) {
  const { res, body } = await rawCall(action, { ...args, _auth: authFor(args) });
  if (!res.ok || body.error) throw new Error(`${action}: HTTP ${res.status} ${body.error ?? ""}`);
  captureAuth(action, body.data);
  return body.data;
}
async function callRaw(action, args = {}, auth = {}) {
  const { res, body } = await rawCall(action, { ...args, _auth: auth });
  if (!res.ok || body.error) throw new Error(`${action}: HTTP ${res.status} ${body.error ?? ""}`);
  return body.data;
}
async function callRawExpectError(action, args = {}, auth = {}) {
  const { res, body } = await rawCall(action, { ...args, _auth: auth });
  if (res.ok && !body.error) throw new Error(`${action}: esperado erro, mas retornou sucesso`);
  return body.error ?? `HTTP ${res.status}`;
}
async function callExpectError(action, args = {}) {
  const { res, body } = await rawCall(action, { ...args, _auth: authFor(args) });
  if (res.ok && !body.error) throw new Error(`${action}: esperado erro, mas retornou sucesso`);
  return body.error ?? `HTTP ${res.status}`;
}

function check(name, fn) {
  return (async () => {
    try {
      const detail = await fn();
      results.push({ name, ok: true, detail: detail ?? "" });
      console.log(`PASS  ${name}${detail ? ` — ${detail}` : ""}`);
    } catch (e) {
      results.push({ name, ok: false, detail: String(e?.message ?? e) });
      console.log(`FAIL  ${name} — ${e?.message ?? e}`);
    }
  })();
}

// 1x1 PNG transparente
const PNG_1X1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

let storeId, categoryId, itemId, orderId, courierId;
const OWNER_PASSWORD = process.env.MAIA_OWNER_PASSWORD ?? "senha-dono-teste";
let adminToken = "";

await check("healthz", async () => {
  const r = await fetch(`${BASE}/healthz`);
  const j = await r.json();
  if (!j.ok || j.actions < 100) throw new Error(`healthz inesperado: ${JSON.stringify(j)}`);
  return `${j.actions} ações, IA=${j.aiConfigured ? "configurada" : "não configurada"}`;
});

await check("painel do dono: sem sessão, ação administrativa é recusada no servidor", async () => {
  const err = await callExpectError("getOwnerOverview", {});
  if (!/dono|MAIA_OWNER_PASSWORD/.test(err)) throw new Error(`erro inesperado: ${err}`);
  const err2 = await callExpectError("ownerLogin", { password: "senha-errada" });
  return err.slice(0, 60);
});

await check("painel do dono: login com a senha do servidor libera a sessão", async () => {
  const d = await call("ownerLogin", { password: OWNER_PASSWORD });
  if (!d.token) throw new Error("sem token");
  adminToken = d.token;
  const sess = await call("ownerSession", { adminToken });
  if (!sess.configured || !sess.authenticated) throw new Error(JSON.stringify(sess));
  const ov = await call("getOwnerOverview", { adminToken });
  return `token ok, ${ov.totalStores} loja(s) na visão do dono`;
});

await check("página inicial serve 200", async () => {
  const r = await fetch(`${BASE}/`);
  if (!r.ok || !r.headers.get("content-type")?.includes("text/html")) throw new Error(`HTTP ${r.status}`);
  const html = await r.text();
  if (!html.includes("Maia Food")) throw new Error("HTML sem título Maia Food");
});

await check("listStores", async () => {
  const d = await call("listStores", {});
  return `${d.stores.length} loja(s)`;
});

await check("criar loja (teste)", async () => {
  const d = await call("createStore", {
    name: "Loja Teste Deploy",
    email: `teste-deploy-${stamp}@exemplo.com`,
    taxId: "12345678901",
    whatsapp: `43999${String(Date.now() % 1000000).padStart(6, "0")}`,
    password: "teste1234",
    segment: "Pizza", // segmento escolhido pelo dono no cadastro
    createdByOwner: false, // lojista comum: tem que nascer aprovada automaticamente
  });
  storeId = d.id;
  if (!/^loja-teste-deploy(-\d+)?$/.test(d.slug)) throw new Error(`slug sem hífen entre palavras: ${d.slug}`);
  return `id=${storeId} slug=${d.slug}`;
});

await check("loja nova nasce aprovada automaticamente (sem aprovação manual)", async () => {
  const d = await call("getStoreBySlug", { slug: "loja-teste-deploy" });
  // slug pode ganhar sufixo se já existir; nesse caso confere pela lista
  if (d.found && d.storeId === storeId && d.approvalStatus !== "aprovada") throw new Error(`approvalStatus=${d.approvalStatus}`);
  const stores = await call("listStores", {});
  const mine = stores.stores.find((s) => s.id === storeId);
  if (!mine || mine.approvalStatus !== "aprovada") throw new Error(`loja na lista com approvalStatus=${mine?.approvalStatus}`);
  return "aprovada";
});

await check("login da loja", async () => {
  const d = await call("loginStore", { identifier: `teste-deploy-${stamp}@exemplo.com`, password: "teste1234" });
  if (!d.stores.some((s) => s.id === storeId)) throw new Error("loja não voltou no login");
});

await check("criar categoria + item", async () => {
  const c = await call("saveCategory", { storeId, name: "Lanches Teste" });
  categoryId = c.id;
  const it = await call("saveItem", { storeId, categoryId, name: "Burguer Teste", description: "Item de teste do deploy", priceCents: 3200 });
  itemId = it.id;
  return `categoria=${categoryId} item=${itemId}`;
});

await check("upload de foto + blob serve 200", async () => {
  const up = await call("uploadItemImage", { dataBase64: PNG_1X1, mimeType: "image/png", storeId, label: "Foto teste" });
  if (!up.imageKey.startsWith("menu-images/")) throw new Error(`imageKey inesperado: ${up.imageKey}`);
  const r = await fetch(`${BASE}${up.imageUrl}`);
  if (!r.ok) throw new Error(`blob HTTP ${r.status}`);
  return up.imageKey;
});

await check("cardápio mostra o item", async () => {
  const d = await call("getMenu", { storeId });
  const found = d.categories.flatMap((c) => c.items).find((i) => i.id === itemId);
  if (!found || found.priceCents !== 3200) throw new Error("item não apareceu no cardápio");
});

await check("pedido online 2x R$32 = R$64", async () => {
  const d = await call("placeOrder", {
    storeId, customerName: "Cliente Teste", customerPhone: "43999999999",
    address: "Rua Teste, 123", paymentMethod: "Pix",
    lines: [{ itemId, qty: 2 }],
  });
  orderId = d.orderId;
  if (d.totalCents !== 6400) throw new Error(`total ${d.totalCents}, esperado 6400`);
  return `pedido #${orderId}`;
});

await check("pedido aparece em Pedidos + avança para pronto", async () => {
  await call("updateOrderStatus", { orderId, status: "preparando" });
  await call("updateOrderStatus", { orderId, status: "pronto" });
  const d = await call("listOrders", { storeId });
  const o = d.orders?.find((x) => x.id === orderId) ?? d.orders?.[0];
  if (!o) throw new Error("pedido não listado");
});

await check("PDV cria pedido manual", async () => {
  const d = await call("createManualOrder", {
    storeId, customerName: "Cliente Balcão", paymentMethod: "Dinheiro",
    source: "balcao", orderType: "retirada",
    lines: [{ itemId, qty: 1 }],
  });
  if (d.totalCents !== 3200) throw new Error(`total PDV ${d.totalCents}`);
  return `pedido #${d.orderId}`;
});

await check("PDV: busca cliente preenche endereços salvos, sem duplicar", async () => {
  const phone = "43977776666";
  await call("createManualOrder", { storeId, customerName: "Cliente PDV Endereço", customerPhone: phone, paymentMethod: "Pix", orderType: "delivery", neighborhood: "Centro", street: "Rua A", streetNumber: "10", complement: "Casa", email: "pdv@exemplo.com", birthday: "1990-01-01", setDefaultAddress: true, lines: [{ itemId, qty: 1 }] });
  await call("createManualOrder", { storeId, customerName: "Cliente PDV Endereço", customerPhone: phone, paymentMethod: "Pix", orderType: "delivery", neighborhood: "Jardim", street: "Rua B", streetNumber: "20", lines: [{ itemId, qty: 1 }] });
  await call("createManualOrder", { storeId, customerName: "Cliente PDV Endereço", customerPhone: phone, paymentMethod: "Pix", orderType: "delivery", neighborhood: "Jardim", street: "Rua B", streetNumber: "20", lines: [{ itemId, qty: 1 }] });
  const byPhone = await call("searchCustomers", { storeId, query: phone });
  const c = byPhone.customers?.find((x) => x.phone.replace(/\D/g, "") === phone);
  if (!c) throw new Error("busca por telefone não achou o cliente");
  if (c.email !== "pdv@exemplo.com" || c.birthday !== "1990-01-01") throw new Error(`cadastro não preencheu: ${JSON.stringify(c)}`);
  if (c.addresses?.length !== 2) throw new Error(`esperava 2 endereços salvos, veio ${c.addresses?.length}: ${JSON.stringify(c.addresses)}`);
  if (!c.addresses.some((a) => a.street === "Rua A" && a.isDefault)) throw new Error("endereço padrão não marcado");
  const byName = await call("searchCustomers", { storeId, query: "Cliente PDV Endereço" });
  if (!byName.customers?.some((x) => x.id === c.id)) throw new Error("busca por nome não achou");
  const list = await call("listCustomers", { storeId });
  if (!list.customers?.some((x) => x.id === c.id)) throw new Error("cliente fora da lista (total cadastrados)");
  return `endereços=${c.addresses.length}`;
});

await check("motoboy: cadastro, login, despacho e entrega", async () => {
  const c = await call("saveCourier", {
    storeId, name: "Motoboy Teste", phone: "43988888888",
    email: `motoboy-${stamp}@exemplo.com`, password: "senha123", feeCents: 700,
  });
  courierId = c.id;
  const login = await call("courierLogin", { email: `motoboy-${stamp}@exemplo.com`, password: "senha123" });
  if (login.courierId !== courierId) throw new Error("login do motoboy não voltou o id certo");
  await call("assignCourierAndDispatch", { orderId, courierId });
  const list = await call("listCourierDeliveries", { courierId, password: "senha123" });
  const mine = (list.deliveries ?? list.orders ?? []).find((x) => x.id === orderId || x.orderId === orderId);
  if (!mine && JSON.stringify(list).indexOf(String(orderId)) < 0) throw new Error("pedido não apareceu nas entregas do motoboy");
  const saiu = await call("getOrderStatus", { orderId, phone: "+55 43 99999-9999" });
  if (saiu.status !== "saiu" || !saiu.dispatchedAt) throw new Error(`cliente tinha que ver saiu: ${JSON.stringify(saiu)}`);
  await call("courierConfirmDelivery", { orderId, courierId, password: "senha123" });
  const entregue = await call("getOrderStatus", { orderId, phone: "43999999999" });
  if (entregue.status !== "entregue" || !entregue.deliveredAt) throw new Error(`cliente tinha que ver entregue: ${JSON.stringify(entregue)}`);
  return `motoboy #${courierId}; cliente viu saiu (+55) e entregue com horário`;
});

await check("despacho sem motoboy + loja confirma entregue", async () => {
  const d = await call("placeOrder", {
    storeId, customerName: "Cliente Sem Motoboy", customerPhone: "43999999999",
    address: "Rua Teste, 456", paymentMethod: "Pix",
    lines: [{ itemId, qty: 1 }],
  });
  await call("updateOrderStatus", { orderId: d.orderId, status: "preparando" });
  await call("updateOrderStatus", { orderId: d.orderId, status: "pronto" });
  await call("assignCourierAndDispatch", { orderId: d.orderId, courierId: null });
  const saiu = await call("getOrderStatus", { orderId: d.orderId, phone: "43999999999" });
  if (saiu.status !== "saiu" || !saiu.dispatchedAt || saiu.courierName !== "" || saiu.deliveryCode !== "9999") throw new Error(`cliente tinha que ver saiu sem motoboy + código 9999: ${JSON.stringify(saiu)}`);
  await call("updateOrderStatus", { orderId: d.orderId, status: "entregue" });
  const entregue = await call("getOrderStatus", { orderId: d.orderId, phone: "43999999999" });
  if (entregue.status !== "entregue" || !entregue.deliveredAt) throw new Error(`loja tinha que confirmar entregue: ${JSON.stringify(entregue)}`);
  return `pedido #${d.orderId} saiu sem motoboy e foi entregue pela loja`;
});

await check("pedidos entregues/cancelados não somem da listagem nem do login", async () => {
  const d = await call("placeOrder", { storeId, customerName: "Cliente Cancelado", customerPhone: "43999999999", address: "Rua Teste, 999", paymentMethod: "Pix", lines: [{ itemId, qty: 1 }] });
  await call("updateOrderStatus", { orderId: d.orderId, status: "cancelado", refusalReason: "teste" });
  const list = await call("listOrders", { storeId, limit: 200 });
  const entregues = list.orders.filter((o) => o.status === "entregue").length;
  const cancelados = list.orders.filter((o) => o.status === "cancelado" || o.status === "recusado").length;
  if (entregues < 2 || cancelados < 1) throw new Error(`entregues=${entregues} cancelados=${cancelados} total=${list.orders.length}`);
  // Contadores do servidor: totais da loja, iguais mesmo com limit=1.
  const paged = await call("listOrders", { storeId, limit: 1 });
  if (!list.counts || list.counts.entregue !== entregues || list.counts.cancelado + list.counts.recusado !== cancelados || list.counts.total !== list.orders.length) throw new Error(`counts divergem: ${JSON.stringify(list.counts)}`);
  if (paged.orders.length !== 1 || paged.counts.total !== list.counts.total || paged.counts.entregue !== entregues) throw new Error(`counts com limit=1 divergem: ${JSON.stringify(paged.counts)}`);
  const login = await call("loginStore", { identifier: `teste-deploy-${stamp}@exemplo.com`, password: "teste1234" });
  const mine = login.stores.find((s) => s.id === storeId);
  if (!mine || mine.totalOrders !== list.orders.length || !mine.slug) throw new Error(`login sem total de pedidos/link: ${JSON.stringify(mine)}`);
  return `entregues=${entregues} cancelados=${cancelados} login totalOrders=${mine.totalOrders} slug=${mine.slug}`;
});

await check("retenção 30 dias: finalizado antigo arquiva do painel, relatório mantém", async () => {
  const dbPath = process.env.MAIA_TEST_DB_PATH;
  if (!dbPath) return "sem MAIA_TEST_DB_PATH (rodar contra banco descartável para exercitar)";
  const mk = async (name) => (await call("placeOrder", { storeId, customerName: name, customerPhone: "43999999999", address: "Rua Teste, 30", paymentMethod: "Pix", lines: [{ itemId, qty: 1 }] })).orderId;
  const oldDelivered = await mk("Cliente Arquivado Entregue");
  await call("updateOrderStatus", { orderId: oldDelivered, status: "entregue" });
  const oldCancelled = await mk("Cliente Arquivado Cancelado");
  await call("updateOrderStatus", { orderId: oldCancelled, status: "cancelado", refusalReason: "teste" });
  const oldActive = await mk("Cliente Antigo Em Andamento");
  const recentDelivered = await mk("Cliente Recente Entregue");
  await call("updateOrderStatus", { orderId: recentDelivered, status: "entregue" });
  const twentyDays = await mk("Cliente Vinte Dias Atras");
  await call("updateOrderStatus", { orderId: twentyDays, status: "entregue" });
  const before = await call("listOrders", { storeId, limit: 200 });
  const reportBefore = await call("getReports", { storeId });
  const topBefore = reportBefore.topItems.find((i) => i.name === "Burguer Teste")?.qty ?? 0;
  // Envelhece 31 dias direto no banco descartável (fechamento antigo).
  const { Database } = await import("bun:sqlite");
  const sqlite = new Database(dbPath);
  const oldMs = Date.now() - 31 * 24 * 60 * 60 * 1000;
  sqlite.query("UPDATE orders SET created_at = ?, delivered_at = ? WHERE id = ?").run(oldMs, oldMs, oldDelivered);
  sqlite.query("UPDATE orders SET created_at = ? WHERE id IN (?, ?)").run(oldMs, oldCancelled, oldActive);
  const twentyMs = Date.now() - 20 * 24 * 60 * 60 * 1000;
  sqlite.query("UPDATE orders SET created_at = ?, delivered_at = ? WHERE id = ?").run(twentyMs, twentyMs, twentyDays);
  const stillThere = sqlite.query("SELECT COUNT(*) AS n FROM orders WHERE id IN (?, ?)").get(oldDelivered, oldCancelled).n;
  sqlite.close();
  if (stillThere !== 2) throw new Error("pedido arquivado foi apagado do banco");
  const after = await call("listOrders", { storeId, limit: 200 });
  const ids = new Set(after.orders.map((o) => o.id));
  if (ids.has(oldDelivered) || ids.has(oldCancelled)) throw new Error("finalizado com 31 dias continua na listagem do painel");
  // Virada das 6h (Eduardo, 2026-12-20): em andamento antigo também some
  // do quadro/contadores, mas a busca acha a comanda (nada apagado).
  if (ids.has(oldActive)) throw new Error("pedido em andamento de 31 dias continua no quadro apos a virada das 6h");
  const activeSearch = await call("listOrders", { storeId, limit: 200, search: "Antigo Em Andamento" });
  if (!activeSearch.orders.some((o) => o.id === oldActive)) throw new Error("busca nao achou o pedido antigo fora do quadro");
  if (!ids.has(recentDelivered)) throw new Error("entregue recente sumiu do painel");
  // Saem do quadro: arquivado entregue/cancelado (31d), em andamento
  // antigo (31d) e o entregue de 20 dias (virada das 6h; busca acha).
  if (ids.has(twentyDays)) throw new Error("entregue de 20 dias continua no quadro apos a virada das 6h");
  if (after.counts.entregue !== before.counts.entregue - 2 || after.counts.cancelado !== before.counts.cancelado - 1 || after.counts.total !== before.counts.total - 4) {
    throw new Error(`contadores não arquivaram: antes=${JSON.stringify(before.counts)} depois=${JSON.stringify(after.counts)}`);
  }
  // Dentro dos 30 dias: busca por nº, por nome e por data acha o pedido de
  // 20 dias atrás, com as linhas da comanda completa.
  const byNumber = await call("listOrders", { storeId, limit: 200, search: String(twentyDays) });
  const foundByNumber = byNumber.orders.find((o) => o.id === twentyDays);
  if (!foundByNumber || foundByNumber.lines.length === 0 || foundByNumber.totalCents !== 3200) throw new Error(`busca por nº não achou a comanda de 20 dias: ${JSON.stringify(byNumber.orders.map((o) => o.id))}`);
  const byName = await call("listOrders", { storeId, limit: 200, search: "Vinte Dias" });
  if (!byName.orders.some((o) => o.id === twentyDays)) throw new Error("busca por nome não achou o pedido de 20 dias");
  const dayStart = new Date(twentyMs); dayStart.setHours(0, 0, 0, 0);
  const byDate = await call("listOrders", { storeId, limit: 200, dateFrom: dayStart.toISOString(), dateTo: new Date(dayStart.getTime() + 24 * 60 * 60 * 1000).toISOString() });
  if (!byDate.orders.some((o) => o.id === twentyDays)) throw new Error("busca por data não achou o pedido de 20 dias");
  const archivedSearch = await call("listOrders", { storeId, limit: 200, search: "Arquivado" });
  if (archivedSearch.orders.length !== 0) throw new Error("pedido arquivado apareceu na busca");
  const reportAfter = await call("getReports", { storeId });
  const topAfter = reportAfter.topItems.find((i) => i.name === "Burguer Teste")?.qty ?? 0;
  if (topAfter !== topBefore) throw new Error(`relatório perdeu o arquivado: top itens ${topBefore} -> ${topAfter}`);
  return `arquivados #${oldDelivered}/#${oldCancelled} fora da listagem e dos contadores, ainda no banco e no relatório`;
});

await check("virada das 6h: pedido com 24h+ some do quadro, busca e relatorio mantem", async () => {
  const dbPath = process.env.MAIA_TEST_DB_PATH;
  if (!dbPath) return "sem MAIA_TEST_DB_PATH (rodar contra banco descartável para exercitar)";
  const mk = async (name) => (await call("placeOrder", { storeId, customerName: name, customerPhone: "43999999999", address: "Rua Teste, 6h", paymentMethod: "Pix", lines: [{ itemId, qty: 1 }] })).orderId;
  const velho = await mk("Cliente Virada Seis Horas");
  await call("updateOrderStatus", { orderId: velho, status: "preparando" });
  const novo = await mk("Cliente Menos De Um Dia");
  const { Database } = await import("bun:sqlite");
  const sqlite = new Database(dbPath);
  // 49h atras: ja passou uma virada das 6h depois de completar 24h.
  sqlite.query("UPDATE orders SET created_at = ? WHERE id = ?").run(Date.now() - 49 * 60 * 60 * 1000, velho);
  // 23h atras: ainda nao completou 24h, continua no quadro.
  sqlite.query("UPDATE orders SET created_at = ? WHERE id = ?").run(Date.now() - 23 * 60 * 60 * 1000, novo);
  sqlite.close();
  const list = await call("listOrders", { storeId, limit: 200 });
  const ids = new Set(list.orders.map((o) => o.id));
  if (ids.has(velho)) throw new Error("pedido de 49h em preparacao continua no quadro");
  if (!ids.has(novo)) throw new Error("pedido de 23h sumiu antes de completar 24h");
  const busca = await call("listOrders", { storeId, limit: 200, search: "Virada Seis" });
  if (!busca.orders.some((o) => o.id === velho && o.lines.length > 0)) throw new Error("busca nao achou a comanda do pedido que sumiu do quadro");
  return `pedido #${velho} fora do quadro e dos contadores, achado na busca; #${novo} (23h) continua`;
});

await check("automação WhatsApp: salvar, token nunca volta, aviso aceito/saiu (stub)", async () => {
  const before = await call("getWhatsAppAutomation", { storeId });
  if (before.connected) throw new Error("loja nova não podia nascer conectada");
  const noCred = await call("testWhatsAppAutomation", { storeId });
  if (noCred.ok || !/Não conectado/.test(noCred.message)) throw new Error(`sem credenciais tinha que ser honesto: ${JSON.stringify(noCred)}`);
  const saved = await call("saveWhatsAppAutomation", { storeId, enabled: true, phoneNumberId: "123456789012345", accessToken: "token-de-teste-nao-real", clearToken: false, outExtraText: "Pedido saiu p/ entrega", robotMode: "ia" });
  if (!saved.connected) throw new Error("salvar com credenciais tinha que conectar");
  const cfg = await call("getWhatsAppAutomation", { storeId });
  if (!cfg.enabled || !cfg.hasToken || !cfg.connected || cfg.robotMode !== "ia" || cfg.outExtraText !== "Pedido saiu p/ entrega") throw new Error(`config inesperada: ${JSON.stringify(cfg)}`);
  if (JSON.stringify(cfg).includes("token-de-teste")) throw new Error("token vazou na resposta");
  const stores = await call("listStores", {});
  if (JSON.stringify(stores).includes("token-de-teste")) throw new Error("token vazou no listStores");
  const test = await call("testWhatsAppAutomation", { storeId });
  if (!test.message) throw new Error("teste de conexão sem mensagem");
  // Com WHATSAPP_API_STUB=1 no servidor, o aviso é enviado de verdade pelo
  // caminho do código (stub da Graph API); sem stub, a falha é registrada
  // e o pedido segue — nos dois casos o fluxo não trava.
  const d = await call("placeOrder", { storeId, customerName: "Cliente WhatsApp", customerPhone: "43999999999", address: "Rua Teste, 789", paymentMethod: "Pix", lines: [{ itemId, qty: 1 }] });
  const accepted = await call("updateOrderStatus", { orderId: d.orderId, status: "preparando" });
  if (!accepted.whatsappNotice) throw new Error("aceitar tinha que tentar avisar no WhatsApp");
  await call("updateOrderStatus", { orderId: d.orderId, status: "pronto" });
  const dispatched = await call("assignCourierAndDispatch", { orderId: d.orderId, courierId: null });
  if (!dispatched.whatsappNotice) throw new Error("despachar tinha que tentar avisar no WhatsApp");
  const cfg2 = await call("getWhatsAppAutomation", { storeId });
  return `teste="${test.message.slice(0, 40)}" aceito="${accepted.whatsappNotice.slice(0, 50)}" saiu="${dispatched.whatsappNotice.slice(0, 50)}" ultimo="${cfg2.lastEvent.slice(0, 60)}"`;
});

await check("getViewerSession vazio fora da Muse (esperado)", async () => {
  const d = await call("getViewerSession", {});
  if (d.storeId || d.courierId) throw new Error("sessão de conta não deveria existir fora da Muse");
  return "sem sessão de conta, como documentado";
});

await check("Gerar descrição sem LLM devolve erro honesto", async () => {
  const err = await callExpectError("generateItemDescription", { name: "Burguer Teste" });
  if (!/IA externa não configurada/.test(err)) throw new Error(`erro diferente do esperado: ${err}`);
  return err.slice(0, 60);
});

await check("Saúde do Sistema roda", async () => {
  const d = await call("runHealthCheck", { storeId });
  return `achados=${d.foundNow} corrigidos=${d.fixedNow}`;
});

await check("loja suspensa pelo admin continua bloqueada para pedidos", async () => {
  await call("setStoreApproval", { storeId, status: "suspensa", reason: "Teste de suspensão", adminToken });
  const err = await callExpectError("placeOrder", {
    storeId, customerName: "Cliente Teste", customerPhone: "43999999999",
    address: "Rua Teste, 123", paymentMethod: "Pix",
    lines: [{ itemId, qty: 1 }],
  });
  await call("setStoreApproval", { storeId, status: "aprovada", adminToken });
  return err.slice(0, 60);
});


await check("segmento: loja criada com o segmento do dono aparece em lista, slug e cardápio", async () => {
  const stores = await call("listStores", {});
  const mine = stores.stores.find((s) => s.id === storeId);
  if (!mine || mine.segment !== "Pizza") throw new Error(`segment na lista=${mine?.segment}`);
  const bySlug = await call("getStoreBySlug", { slug: mine.slug });
  if (!bySlug.found || bySlug.segment !== "Pizza") throw new Error(`segment no slug=${bySlug.segment}`);
  const menu = await call("getMenu", { storeId });
  if (menu.store.segment !== "Pizza") throw new Error(`segment no cardápio=${menu.store.segment}`);
  // filtro do marketplace (mesma regra do cliente): só lojas do segmento
  const pizzas = stores.stores.filter((s) => s.approvalStatus === "aprovada" && s.segment === "Pizza");
  if (!pizzas.some((s) => s.id === storeId)) throw new Error("loja não apareceu no filtro Pizza");
  const lanches = stores.stores.filter((s) => s.segment === "Lanches / Hamburgueria");
  if (lanches.some((s) => s.id === storeId)) throw new Error("loja Pizza vazou para o filtro Lanches");
  return "Pizza em listStores/getStoreBySlug/getMenu + filtro";
});

await check("segmento: dono troca o segmento nas configurações", async () => {
  const stores = await call("listStores", {});
  const mine = stores.stores.find((s) => s.id === storeId);
  await call("updateStoreSettingsFull", {
    storeId, name: mine.name, description: mine.description, segment: "Lanches / Hamburgueria",
    whatsapp: mine.whatsapp, email: mine.email, taxId: mine.taxId, address: mine.address, hours: mine.hours,
    deliveryFeeCents: mine.deliveryFeeCents, minOrderCents: mine.minOrderCents, isOpen: mine.isOpen,
    pixKey: mine.pixKey, paymentMethods: mine.paymentMethods, prepTimeMin: mine.prepTimeMin,
    deliveryTimeMin: mine.deliveryTimeMin, deliveryRadiusKm: mine.deliveryRadiusKm,
    neighborhoodFees: mine.neighborhoodFees, autoPrint: mine.autoPrint, printerName: mine.printerName,
    openingHoursJson: mine.openingHoursJson, scheduledPause: mine.scheduledPause,
    loyaltyEnabled: mine.loyaltyEnabled, cashbackPercent: mine.cashbackPercent,
  });
  const after = await call("listStores", {});
  const changed = after.stores.find((s) => s.id === storeId);
  if (!changed || changed.segment !== "Lanches / Hamburgueria") throw new Error(`segment depois da troca=${changed?.segment}`);
  // salvar sem segment (telas antigas) não pode resetar o segmento
  await call("updateStoreSettings", {
    storeId, name: changed.name, description: changed.description, whatsapp: changed.whatsapp,
    address: changed.address, hours: changed.hours, deliveryFeeCents: changed.deliveryFeeCents,
    minOrderCents: changed.minOrderCents, isOpen: changed.isOpen,
  });
  const kept = (await call("listStores", {})).stores.find((s) => s.id === storeId);
  if (!kept || kept.segment !== "Lanches / Hamburgueria") throw new Error(`segment resetou sem querer: ${kept?.segment}`);
  return "Pizza -> Lanches / Hamburgueria, sem reset em salvamento antigo";
});

await check("segmento: cadastro sem segmento nasce Outro e segmento inválido é recusado", async () => {
  const d = await call("createStore", {
    name: "Loja Teste Sem Segmento",
    email: `teste-sem-segmento-${stamp}@exemplo.com`,
    taxId: `9${String(Date.now() % 10000000000).padStart(10, "0")}`,
    whatsapp: `43988${String(Date.now() % 1000000).padStart(6, "0")}`,
    password: "teste1234",
    createdByOwner: false,
  });
  const mine = (await call("listStores", {})).stores.find((s) => s.id === d.id);
  if (!mine || mine.segment !== "Outro") throw new Error(`segment padrão=${mine?.segment}`);
  const err = await callExpectError("createStore", {
    name: "Loja Teste Segmento Invalido",
    email: `teste-segmento-invalido-${stamp}@exemplo.com`,
    taxId: "11122233344",
    whatsapp: `43977${String(Date.now() % 1000000).padStart(6, "0")}`,
    segment: "Comida Inventada",
    password: "teste1234",
    createdByOwner: false,
  });
  return `padrão Outro; inválido recusado (${err.slice(0, 40)})`;
});

await check("segmento: lista expandida, nome antigo Lanches mapeado e filtro novo", async () => {
  const brasileira = await call("createStore", {
    name: "Loja Teste Brasileira",
    email: `teste-brasileira-${stamp}@exemplo.com`,
    taxId: "12312312387",
    whatsapp: `43966${String(Date.now() % 1000000).padStart(6, "0")}`,
    segment: "Comida Brasileira",
    password: "teste1234",
    createdByOwner: false,
  });
  // cliente antigo ainda mandando o nome velho "Lanches": aceito e mapeado
  const legada = await call("createStore", {
    name: "Loja Teste Legada",
    email: `teste-legada-${stamp}@exemplo.com`,
    taxId: "32132132198",
    whatsapp: `43955${String(Date.now() % 1000000).padStart(6, "0")}`,
    segment: "Lanches",
    password: "teste1234",
    createdByOwner: false,
  });
  const stores = (await call("listStores", {})).stores;
  const b = stores.find((x) => x.id === brasileira.id);
  if (!b || b.segment !== "Comida Brasileira") throw new Error(`segment brasileira=${b?.segment}`);
  const l = stores.find((x) => x.id === legada.id);
  if (!l || l.segment !== "Lanches / Hamburgueria") throw new Error(`segment legado não mapeou: ${l?.segment}`);
  const bySlug = await call("getStoreBySlug", { slug: l.slug });
  if (!bySlug.found || bySlug.segment !== "Lanches / Hamburgueria") throw new Error(`slug legado=${bySlug.segment}`);
  // filtro do marketplace: nome novo casa a loja legada, nome velho não vaza
  const filtroNovo = stores.filter((x) => x.approvalStatus === "aprovada" && x.segment === "Lanches / Hamburgueria");
  if (!filtroNovo.some((x) => x.id === legada.id)) throw new Error("loja legada fora do filtro novo");
  if (stores.some((x) => x.segment === "Lanches")) throw new Error("nome antigo vazou na leitura");
  const filtroBrasileira = stores.filter((x) => x.segment === "Comida Brasileira");
  if (!filtroBrasileira.some((x) => x.id === brasileira.id)) throw new Error("brasileira fora do filtro");
  return "Comida Brasileira criada; Lanches antigo lido como Lanches / Hamburgueria + filtros";
});

await check("link direto: slug casa ignorando hífen e maiúsculas", async () => {
  const mine = (await call("listStores", {})).stores.find((s) => s.id === storeId);
  // /brangus-burguer tem que achar a loja de slug "brangusburguer" e vice-versa
  const semHifen = await call("getStoreBySlug", { slug: mine.slug.replace(/-/g, "") });
  if (!semHifen.found || semHifen.storeId !== storeId) throw new Error(`sem hífen não achou: ${JSON.stringify(semHifen)}`);
  const maiusculas = await call("getStoreBySlug", { slug: mine.slug.toUpperCase() });
  if (!maiusculas.found || maiusculas.storeId !== storeId) throw new Error(`maiúsculas não achou: ${JSON.stringify(maiusculas)}`);
  return `${mine.slug} == ${mine.slug.replace(/-/g, "")} == ${mine.slug.toUpperCase()}`;
});

await check("link direto: servidor entrega o app em /algum-slug (SPA fallback)", async () => {
  for (const path of ["/brangus-burguer", "/brangusburguer"]) {
    const r = await fetch(`${BASE}${path}`);
    const html = await r.text();
    if (!r.ok || !html.includes("Maia Food")) throw new Error(`${path}: HTTP ${r.status}`);
  }
  return "/brangus-burguer e /brangusburguer servem o app";
});

await check("link direto: trocar o final não colide ignorando hífen, e hífen próprio pode mudar", async () => {
  const d = await call("createStore", {
    name: "Loja Teste Link Direto",
    email: `teste-link-direto-${stamp}@exemplo.com`,
    taxId: "55566677788",
    whatsapp: `43966${String(Date.now() % 1000000).padStart(6, "0")}`,
    createdByOwner: false,
  });
  const mine = (await call("listStores", {})).stores.find((s) => s.id === storeId);
  const err = await callExpectError("updateStoreSlug", { storeId: d.id, slug: mine.slug.replace(/-/g, "") });
  const changed = await call("updateStoreSlug", { storeId: d.id, slug: d.slug.replace(/-/g, "") });
  const back = await call("getStoreBySlug", { slug: d.slug });
  if (!back.found || back.storeId !== d.id) throw new Error(`link com hífen parou de achar depois da troca: ${JSON.stringify(back)}`);
  return `colisão recusada (${err.slice(0, 40)}); ${d.slug} -> ${changed.slug} e o link antigo continua achando`;
});


await check("indique e ganhe: link individual vincula a loja indicada a quem indicou", async () => {
  const referrer = (await call("listStores", {})).stores.find((x) => x.id === storeId);
  const resolved = await call("resolveReferralCode", { code: referrer.referralCode });
  if (!resolved.found || resolved.storeId !== storeId) throw new Error(`código não resolveu: ${JSON.stringify(resolved)}`);
  const d = await call("createStore", {
    name: "Loja Indicada Teste",
    email: `indicada-${stamp}@exemplo.com`,
    taxId: "22233344455",
    whatsapp: `43955${String(Date.now() % 1000000).padStart(6, "0")}`,
    referralCode: referrer.referralCode,
    password: "indicada1234",
    createdByOwner: false,
  });
  if (d.referredByStoreId !== storeId) throw new Error(`vínculo não aplicado: ${JSON.stringify(d)}`);
  if (d.id === storeId) throw new Error("indicado caiu na loja de quem indicou");
  // isolamento do indicado: login dele abre SÓ a loja dele; sem a senha de
  // quem indicou ele não entra no painel do indicador, não troca a senha
  // dele e a busca de cadastro não vaza e-mail/WhatsApp/CPF do indicador.
  const ownLogin = await call("loginStore", { identifier: `indicada-${stamp}@exemplo.com`, password: "indicada1234" });
  if (ownLogin.stores.length !== 1 || ownLogin.stores[0].id !== d.id) throw new Error(`login do indicado abriu outra loja: ${JSON.stringify(ownLogin.stores)}`);
  // depois de criar/entrar, a sessão fica salva no aparelho dele: reabrir
  // pelo link normal volta direto ao painel da loja DELE (não do indicador).
  const deviceKey = `indicado-${stamp}-device`;
  const remembered = await call("rememberStoreSession", { deviceKey, storeId: d.id });
  const resumed = await call("resumeStoreSession", { deviceKey, token: remembered.token });
  if (resumed.storeId !== d.id) throw new Error(`sessão salva do indicado não voltou para a loja dele: ${JSON.stringify(resumed)}`);
  await callExpectError("loginStore", { identifier: referrer.email, password: "indicada1234" });
  await callExpectError("loginStore", { identifier: referrer.email, password: "" });
  await callRawExpectError("setStorePassword", { storeId, password: "invadida1234" }, { storeToken: d.accessToken });
  const found = await call("findStoresForLogin", { identifier: referrer.email });
  const leaked = found.stores.find((s) => s.id === storeId);
  if (!leaked || "email" in leaked || "whatsapp" in leaked || "taxId" in leaked) throw new Error(`busca vazou dados do indicador: ${JSON.stringify(leaked)}`);
  globalThis.__indicatedId = d.id;
  const refs = await call("listReferrals", { storeId });
  if (refs.referralLinkPath !== `/?r=${referrer.referralCode}`) throw new Error(`link individual: ${refs.referralLinkPath}`);
  const ind = refs.indicated.find((i) => i.storeId === d.id);
  if (!ind) throw new Error("indicada não apareceu embaixo de quem indicou");
  if (ind.commissionCents !== 0 || ind.qualifies) throw new Error(`sem vendas tinha que ser R$ 0: ${JSON.stringify(ind)}`);
  // isolamento: a indicada não vê a si mesma nem os indicados do indicador
  const own = await call("listReferrals", { storeId: d.id });
  if (own.indicated.length !== 0) throw new Error("indicada viu indicados que não são dela");
  return `indicada #${d.id} vinculada, comissão inicial R$ 0`;
});

await check("indique e ganhe: mensalidade de R$ 100 gera comissão de R$ 20; R$ 60 gera R$ 0", async () => {
  const indicatedId = globalThis.__indicatedId;
  const cat = await call("saveCategory", { storeId: indicatedId, name: "Teste Indicação" });
  const item = await call("saveItem", { storeId: indicatedId, categoryId: cat.id, name: "Item Caro Teste", priceCents: 300000 });
  // 2 x R$ 3.000 = R$ 6.000 de vendas no mês -> mensalidade R$ 100 -> comissão R$ 20
  await call("placeOrder", { storeId: indicatedId, customerName: "Cliente Teste", customerPhone: "43999999999", address: "Rua Teste, 123", paymentMethod: "Pix", lines: [{ itemId: item.id, qty: 2 }] });
  let refs = await call("listReferrals", { storeId });
  let ind = refs.indicated.find((i) => i.storeId === indicatedId);
  if (!ind.qualifies || ind.monthlyFeeCents !== 10000 || ind.commissionCents !== 2000) throw new Error(`esperado fee 10000/comissão 2000: ${JSON.stringify(ind)}`);
  if (refs.automaticCommissionCents !== 2000) throw new Error(`total automático ${refs.automaticCommissionCents}`);
  // segunda indicada vendendo R$ 3.000 -> mensalidade R$ 60 -> comissão R$ 0
  const referrer = (await call("listStores", {})).stores.find((x) => x.id === storeId);
  const d2 = await call("createStore", {
    name: "Loja Indicada Faixa Sessenta",
    email: `indicada60-${stamp}@exemplo.com`,
    taxId: "33344455566",
    whatsapp: `43944${String(Date.now() % 1000000).padStart(6, "0")}`,
    referralCode: referrer.referralCode,
    createdByOwner: false,
  });
  const cat2 = await call("saveCategory", { storeId: d2.id, name: "Teste Indicação" });
  const item2 = await call("saveItem", { storeId: d2.id, categoryId: cat2.id, name: "Item Teste", priceCents: 300000 });
  await call("placeOrder", { storeId: d2.id, customerName: "Cliente Teste", customerPhone: "43999999999", address: "Rua Teste, 123", paymentMethod: "Pix", lines: [{ itemId: item2.id, qty: 1 }] });
  refs = await call("listReferrals", { storeId });
  const ind2 = refs.indicated.find((i) => i.storeId === d2.id);
  if (ind2.qualifies || ind2.monthlyFeeCents !== 6000 || ind2.commissionCents !== 0) throw new Error(`faixa R$ 60 tinha que dar comissão R$ 0: ${JSON.stringify(ind2)}`);
  if (refs.totalCommissionCents !== 2000) throw new Error(`total do mês ${refs.totalCommissionCents}, esperado 2000`);
  // mês passado (sem vendas): comissão volta a R$ 0 — vitalício, mas mês a mês
  const past = new Date(); past.setDate(1); past.setMonth(past.getMonth() - 1);
  const pastKey = `${past.getFullYear()}-${String(past.getMonth() + 1).padStart(2, "0")}`;
  const refsPast = await call("listReferrals", { storeId, month: pastKey });
  if (refsPast.automaticCommissionCents !== 0) throw new Error(`mês passado sem vendas: ${refsPast.automaticCommissionCents}`);
  return "R$ 6.000 -> comissão R$ 20; R$ 3.000 -> R$ 0; mês sem vendas -> R$ 0";
});

await check("indique e ganhe: auto-indicação não vale e registro manual antigo continua", async () => {
  const referrer = (await call("listStores", {})).stores.find((x) => x.id === storeId);
  // mesmo e-mail de quem indicou usando o próprio link: recusado (loja já existe)
  const err = await callExpectError("createStore", {
    name: "Loja Auto Indicacao",
    email: `teste-deploy-${stamp}@exemplo.com`,
    taxId: "44455566677",
    whatsapp: `43933${String(Date.now() % 1000000).padStart(6, "0")}`,
    referralCode: referrer.referralCode,
    password: "outra-senha-123",
    createdByOwner: false,
  });
  const now = new Date();
  const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  await call("saveReferral", { storeId, referredName: "Indicado Manual Teste", referredStore: "Loja Manual", month: monthKey, commissionCents: 500, status: "pendente" });
  const refs = await call("listReferrals", { storeId, month: monthKey });
  if (refs.manualCommissionCents !== 500) throw new Error(`manual ${refs.manualCommissionCents}`);
  if (refs.totalCommissionCents !== refs.automaticCommissionCents + 500) throw new Error(`total ${refs.totalCommissionCents}`);
  return `auto-indicação recusada (${err.slice(0, 40)}); manual R$ 5 entra no total`;
});


await check("mensalidade: fatura gerada com QR/copia-e-cola (provedor stub/manual) e loja grátis sem fatura", async () => {
  const indicatedId = globalThis.__indicatedId;
  const now = new Date();
  const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const gen = await call("generateMonthlyInvoice", { storeId: indicatedId, referenceMonth: monthKey });
  if (!gen.invoice || gen.feeCents !== 10000) throw new Error(`fatura esperada R$ 100: ${JSON.stringify(gen)}`);
  if (!gen.invoice.pixCode || !gen.invoice.pixQrCode) throw new Error("fatura sem QR/copia-e-cola");
  const due = new Date(now.getFullYear(), now.getMonth() + 1, 10);
  const dueKey = `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, "0")}-10`;
  if (gen.invoice.dueDate !== dueKey) throw new Error(`vencimento ${gen.invoice.dueDate}, esperado ${dueKey}`);
  globalThis.__billingInvoice = gen.invoice;
  const again = await call("generateMonthlyInvoice", { storeId: indicatedId, referenceMonth: monthKey });
  if (again.created || again.invoice.id !== gen.invoice.id) throw new Error("fatura duplicou no mesmo mês");
  // Cobrança expirada no provedor não prende a fatura: gerar de novo troca
  // o QR/cobrança da MESMA fatura (stub simula a expiração via webhook).
  const health = await (await fetch(`${BASE}/healthz`)).json();
  if (health.paymentProvider === "stub" && gen.invoice.providerChargeId) {
    await call("paymentWebhook", { provider: "stub", chargeId: gen.invoice.providerChargeId, status: "expired", secret: process.env.PAYMENT_WEBHOOK_SECRET ?? "teste-webhook" });
    const regen = await call("generateMonthlyInvoice", { storeId: indicatedId, referenceMonth: monthKey });
    if (regen.created || regen.invoice.id !== gen.invoice.id) throw new Error("regeneração duplicou a fatura");
    if (!regen.invoice.providerChargeId || regen.invoice.providerChargeId === gen.invoice.providerChargeId) throw new Error(`QR não regenerou após expiração: ${JSON.stringify(regen.invoice)}`);
    if (!regen.invoice.pixCode) throw new Error("fatura regenerada sem código PIX");
    globalThis.__billingInvoice = regen.invoice;
  }
  // loja grátis (sem vendas no mês) não gera fatura
  const free = await call("createStore", { name: "Loja Gratis Mensalidade", email: `gratis-mens-${stamp}@exemplo.com`, taxId: "66677788899", whatsapp: `43922${String(Date.now() % 1000000).padStart(6, "0")}`, createdByOwner: false });
  globalThis.__freeStoreId = free.id;
  const genFree = await call("generateMonthlyInvoice", { storeId: free.id, referenceMonth: monthKey });
  if (genFree.invoice || genFree.feeCents !== 0) throw new Error(`loja grátis gerou fatura: ${JSON.stringify(genFree)}`);
  // isolamento: a loja grátis não vê a fatura da outra
  const other = await call("listInvoices", { storeId: free.id });
  if (other.invoices.some((i) => i.id === gen.invoice.id)) throw new Error("fatura vazou para outra loja");
  return `fatura #${gen.invoice.id} R$ 100 vence ${dueKey} provedor=${gen.invoice.provider}; grátis sem fatura; isolamento ok`;
});

await check("mensalidade: tolerância dias 11-12 aberta, 00:00 do dia 13 bloqueia, webhook pago desbloqueia", async () => {
  const indicatedId = globalThis.__indicatedId;
  const inv = globalThis.__billingInvoice;
  const health = await (await fetch(`${BASE}/healthz`)).json();
  const fmtDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const today = new Date();
  // vencimento há 2 dias = hoje é dia 12 (tolerância): ainda aberta
  const dueTolerance = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 2);
  await call("saveInvoice", { adminToken, id: inv.id, storeId: indicatedId, dueDate: fmtDate(dueTolerance), amountCents: inv.amountCents, status: "aberto", pixCode: inv.pixCode });
  let list = await call("listInvoices", { storeId: indicatedId });
  if (list.blocked) throw new Error("bloqueou na tolerância (dia 12)");
  // vencimento há 3 dias = hoje é dia 13 (00:00 já passou): bloqueada
  const dueBlock = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 3);
  await call("saveInvoice", { adminToken, id: inv.id, storeId: indicatedId, dueDate: fmtDate(dueBlock), amountCents: inv.amountCents, status: "aberto", pixCode: inv.pixCode });
  list = await call("listInvoices", { storeId: indicatedId });
  const mine = list.invoices.find((i) => i.id === inv.id);
  if (!list.blocked || !mine.blocking || mine.status !== "atrasado") throw new Error(`dia 13 tinha que bloquear: ${JSON.stringify(list)}`);
  const menu = await call("getMenu", { storeId: indicatedId });
  const itemId2 = menu.categories.flatMap((c) => c.items)[0].id;
  const err = await callExpectError("placeOrder", { storeId: indicatedId, customerName: "Cliente Bloqueio", customerPhone: "43999999999", address: "Rua Teste, 123", paymentMethod: "Pix", lines: [{ itemId: itemId2, qty: 1 }] });
  if (!/não está recebendo pedidos|bloqueada por mensalidade/i.test(err)) throw new Error(`pedido bloqueado com mensagem errada: ${err}`);
  if (health.paymentProvider !== "stub") return `bloqueio dia 13 ok; webhook pulado (provedor=${health.paymentProvider}, rode com PAYMENT_PROVIDER=stub)`;
  if (!/^ORDTEST/.test(inv.providerChargeId)) throw new Error(`stub tinha que simular order da API de Orders (ORD...): ${inv.providerChargeId}`);
  // segredo errado não libera
  await callExpectError("paymentWebhook", { provider: "stub", chargeId: inv.providerChargeId, status: "paid", secret: "errado" });
  // Webhook no formato da API de Orders do Mercado Pago: POST
  // ?data.id=ORD...&type=order, corpo { type:"order", data:{ id } },
  // x-signature = HMAC-SHA256 do manifesto com a chave secreta.
  const { createHmac, randomUUID } = await import("node:crypto");
  const webhookSecret = process.env.PAYMENT_WEBHOOK_SECRET ?? "teste-webhook";
  const sendOrderWebhook = async (status, secret = webhookSecret) => {
    const ts = String(Math.floor(Date.now() / 1000));
    const requestId = randomUUID();
    const manifest = `id:${inv.providerChargeId.toLowerCase()};request-id:${requestId};ts:${ts};`;
    const v1 = createHmac("sha256", secret).update(manifest).digest("hex");
    const res = await fetch(`${BASE}/webhooks/pagamento?data.id=${encodeURIComponent(inv.providerChargeId)}&type=order`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-signature": `ts=${ts},v1=${v1}`, "x-request-id": requestId },
      // status só existe no stub: simula o estado da order no provedor;
      // a confirmação consulta esse estado (processed/accredited).
      body: JSON.stringify({ type: "order", action: "order.updated", data: { id: inv.providerChargeId }, status }),
    });
    return { res, body: await res.json().catch(() => ({})) };
  };
  // assinatura errada é recusada e não libera
  const bad = await sendOrderWebhook("paid", "segredo-errado");
  if (bad.res.ok || bad.body.paid) throw new Error(`assinatura errada tinha que recusar: HTTP ${bad.res.status}`);
  // order ainda aguardando transferência (action_required) não libera
  const pending = await sendOrderWebhook("action_required");
  if (!pending.res.ok || pending.body.paid || !pending.body.blocked) throw new Error(`pendente não podia liberar: ${JSON.stringify(pending.body)}`);
  // order processada/acreditada libera na hora
  const wh = await sendOrderWebhook("processed");
  if (!wh.res.ok || !wh.body.paid || wh.body.blocked) throw new Error(`webhook não liberou: HTTP ${wh.res.status} ${JSON.stringify(wh.body)}`);
  list = await call("listInvoices", { storeId: indicatedId });
  if (list.blocked || list.invoices.find((i) => i.id === inv.id).status !== "pago") throw new Error("fatura não ficou paga/desbloqueada");
  const order = await call("placeOrder", { storeId: indicatedId, customerName: "Cliente Liberado", customerPhone: "43999999999", address: "Rua Teste, 123", paymentMethod: "Pix", lines: [{ itemId: itemId2, qty: 1 }] });
  if (!order.orderId) throw new Error("pedido não voltou depois de pagar");
  return "dia 12 aberta, dia 13 bloqueada, assinatura errada recusada, pendente não liberou, order processed desbloqueou e pedido voltou";
});

await check("mensalidade: aviso no painel — sem fatura sem banner, vence, tolerância 11-12, bloqueado dia 13, paga some", async () => {
  const fmtDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const today = new Date();
  const shift = (days) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + days);
  const loja = await call("createStore", { name: "Loja Aviso Mensalidade", email: `aviso-mens-${stamp}@exemplo.com`, taxId: "77788899900", whatsapp: `43911${String(Date.now() % 1000000).padStart(6, "0")}`, createdByOwner: false });
  // sem fatura (faixa grátis): nenhum banner
  let notice = await call("getMensalidadeNotice", { storeId: loja.id });
  if (notice.phase !== "nenhuma" || notice.invoiceId !== null || notice.openCount !== 0) throw new Error(`sem fatura tinha que ser nenhuma: ${JSON.stringify(notice)}`);
  // fatura em aberto vencendo amanhã: aviso "vence dia X" com valor
  const inv = await call("saveInvoice", { adminToken, id: null, storeId: loja.id, dueDate: fmtDate(shift(1)), amountCents: 6000, status: "aberto", pixCode: "" });
  notice = await call("getMensalidadeNotice", { storeId: loja.id });
  if (notice.phase !== "vence" || notice.invoiceId !== inv.id || notice.amountCents !== 6000 || notice.dueDate !== fmtDate(shift(1)) || notice.blocked) throw new Error(`fase vence errada: ${JSON.stringify(notice)}`);
  // venceu ontem = hoje é dia 11 (tolerância): aviso de tolerância, sem bloquear
  await call("saveInvoice", { adminToken, id: inv.id, storeId: loja.id, dueDate: fmtDate(shift(-1)), amountCents: 6000, status: "aberto", pixCode: "" });
  notice = await call("getMensalidadeNotice", { storeId: loja.id });
  if (notice.phase !== "tolerancia" || notice.blocked) throw new Error(`fase tolerancia errada: ${JSON.stringify(notice)}`);
  // venceu há 3 dias = hoje é dia 13: bloqueado
  await call("saveInvoice", { adminToken, id: inv.id, storeId: loja.id, dueDate: fmtDate(shift(-3)), amountCents: 6000, status: "aberto", pixCode: "" });
  notice = await call("getMensalidadeNotice", { storeId: loja.id });
  if (notice.phase !== "bloqueado" || !notice.blocked) throw new Error(`fase bloqueado errada: ${JSON.stringify(notice)}`);
  // pagou: banner some e desbloqueia
  await call("saveInvoice", { adminToken, id: inv.id, storeId: loja.id, dueDate: fmtDate(shift(-3)), amountCents: 6000, status: "pago", pixCode: "" });
  notice = await call("getMensalidadeNotice", { storeId: loja.id });
  if (notice.phase !== "nenhuma" || notice.blocked || notice.openCount !== 0) throw new Error(`paga tinha que sumir o banner: ${JSON.stringify(notice)}`);
  return "nenhuma -> vence R$ 60 -> tolerancia -> bloqueado -> paga nenhuma";
});

await check("mensalidade grátis do dono: concede 1 ano por e-mail, sem cobrança/bloqueio/banner, pendente amarra no cadastro, estende e revoga", async () => {
  const fmtDate = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const today = new Date();
  const shift = (days) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + days);
  const email = `gratis-dono-${stamp}@exemplo.com`;
  const loja = await call("createStore", { name: "Loja Gratis do Dono", email, taxId: "55566677788", whatsapp: `43933${String(Date.now() % 1000000).padStart(6, "0")}`, createdByOwner: false });
  // fatura vencida bloqueando (dia 13)
  const inv = await call("saveInvoice", { adminToken, id: null, storeId: loja.id, dueDate: fmtDate(shift(-3)), amountCents: 10000, status: "aberto", pixCode: "" });
  let list = await call("listInvoices", { storeId: loja.id });
  if (!list.blocked) throw new Error("loja tinha que estar bloqueada antes da concessão");
  // invisível p/ lojista: sem sessão do dono, conceder/listar/revogar recusam
  await callExpectError("grantFreePeriod", { identifier: email, months: 12 });
  await callExpectError("listFreePeriods", {});
  await callExpectError("revokeFreePeriod", { id: 1 });
  // dono concede 1 ano pelo e-mail
  const grant = await call("grantFreePeriod", { adminToken, identifier: email.toUpperCase(), months: 12, reason: "teste flow" });
  if (grant.grants.length !== 1 || grant.grants[0].storeId !== loja.id || grant.grants[0].pending) throw new Error(`concessão errada: ${JSON.stringify(grant)}`);
  const expectedEnd = fmtDate(new Date(today.getFullYear() + 1, today.getMonth(), today.getDate() - 1));
  if (grant.grants[0].startsOn !== fmtDate(today) || grant.grants[0].endsOn !== expectedEnd) throw new Error(`período ${grant.grants[0].startsOn}..${grant.grants[0].endsOn}, esperado ${fmtDate(today)}..${expectedEnd}`);
  if (grant.waivedInvoices !== 1) throw new Error(`fatura aberta tinha que virar grátis: ${JSON.stringify(grant)}`);
  list = await call("listInvoices", { storeId: loja.id });
  const mine = list.invoices.find((i) => i.id === inv.id);
  if (list.blocked || mine.status !== "gratis" || mine.blocking || list.freeUntil !== expectedEnd) throw new Error(`depois de conceder: ${JSON.stringify(list)}`);
  const notice = await call("getMensalidadeNotice", { storeId: loja.id });
  if (notice.phase !== "nenhuma" || notice.blocked || notice.openCount !== 0) throw new Error(`banner tinha que sumir: ${JSON.stringify(notice)}`);
  const mens = await call("getMensalidade", { storeId: loja.id });
  if (mens.freeUntil !== expectedEnd || mens.blocked) throw new Error(`tela mensalidade: freeUntil=${mens.freeUntil} blocked=${mens.blocked}`);
  // mês atual coberto: nenhuma fatura nova nasce
  const monthKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}`;
  const gen = await call("generateMonthlyInvoice", { storeId: loja.id, referenceMonth: monthKey });
  if (gen.invoice || gen.feeCents !== 0) throw new Error(`mês coberto gerou fatura: ${JSON.stringify(gen)}`);
  // conceder de novo estende (começa no dia seguinte ao fim atual)
  const ext = await call("grantFreePeriod", { adminToken, identifier: email, months: 12 });
  if (ext.grants[0].startsOn !== fmtDate(new Date(today.getFullYear() + 1, today.getMonth(), today.getDate()))) throw new Error(`extensão começou em ${ext.grants[0].startsOn}`);
  // pendente: pessoa ainda sem loja ganha pelo telefone e amarra no cadastro
  const pendEmail = `pendente-gratis-${stamp}@exemplo.com`;
  const pend = await call("grantFreePeriod", { adminToken, identifier: pendEmail, months: 12, reason: "antes do cadastro" });
  if (!pend.grants[0].pending || pend.grants[0].storeId !== null) throw new Error(`pendente errada: ${JSON.stringify(pend)}`);
  let history = await call("listFreePeriods", { adminToken });
  if (history.periods.find((p) => p.id === pend.grants[0].id)?.status !== "pendente") throw new Error("histórico sem pendente");
  const nova = await call("createStore", { name: "Loja Pendente Gratis", email: pendEmail, taxId: "44455566677", whatsapp: `43944${String(Date.now() % 1000000).padStart(6, "0")}`, createdByOwner: false });
  history = await call("listFreePeriods", { adminToken });
  const linked = history.periods.find((p) => p.id === pend.grants[0].id);
  if (linked.status !== "ativa" || linked.storeId !== nova.id) throw new Error(`pendente não amarrou no cadastro: ${JSON.stringify(linked)}`);
  const mensNova = await call("getMensalidade", { storeId: nova.id });
  if (mensNova.freeUntil !== expectedEnd) throw new Error(`loja nova sem freeUntil: ${mensNova.freeUntil}`);
  // revogar as duas da primeira loja: cobrança volta, sem retroativo
  await call("revokeFreePeriod", { adminToken, id: ext.grants[0].id });
  await call("revokeFreePeriod", { adminToken, id: grant.grants[0].id });
  await callExpectError("revokeFreePeriod", { adminToken, id: grant.grants[0].id });
  list = await call("listInvoices", { storeId: loja.id });
  if (list.freeUntil !== "" || list.invoices.find((i) => i.id === inv.id).status !== "gratis") throw new Error("revogar cobrou retroativo ou manteve freeUntil");
  const inv2 = await call("saveInvoice", { adminToken, id: null, storeId: loja.id, dueDate: fmtDate(shift(1)), amountCents: 6000, status: "aberto", pixCode: "" });
  const notice2 = await call("getMensalidadeNotice", { storeId: loja.id });
  if (notice2.phase !== "vence" || notice2.invoiceId !== inv2.id) throw new Error(`cobrança não voltou após revogar: ${JSON.stringify(notice2)}`);
  history = await call("listFreePeriods", { adminToken });
  if (history.periods.find((p) => p.id === grant.grants[0].id)?.status !== "revogada") throw new Error("histórico sem revogada");
  return `1 ano até ${expectedEnd}, fatura virou grátis, pendente amarrou, extensão + revogação ok`;
});

await check("tipos de pedido: só delivery recusa retirada (cliente, PDV) e exige um ligado", async () => {
  const indicatedId = globalThis.__indicatedId;
  const menu0 = await call("getMenu", { storeId: indicatedId });
  const itemId2 = menu0.categories.flatMap((c) => c.items)[0].id;
  const stores = await call("listStores", {});
  const mine = stores.stores.find((s) => s.id === indicatedId);
  const base = { storeId: indicatedId, name: mine.name, description: mine.description, whatsapp: mine.whatsapp, email: mine.email, taxId: mine.taxId, address: mine.address, hours: mine.hours, deliveryFeeCents: mine.deliveryFeeCents, minOrderCents: mine.minOrderCents, isOpen: true, pixKey: mine.pixKey, paymentMethods: mine.paymentMethods, prepTimeMin: mine.prepTimeMin, deliveryTimeMin: mine.deliveryTimeMin, deliveryRadiusKm: mine.deliveryRadiusKm, neighborhoodFees: mine.neighborhoodFees, autoPrint: mine.autoPrint, printerName: mine.printerName, openingHoursJson: mine.openingHoursJson, scheduledPause: mine.scheduledPause, loyaltyEnabled: mine.loyaltyEnabled, cashbackPercent: mine.cashbackPercent };
  // nenhum ligado é recusado
  const errNone = await callExpectError("updateStoreSettingsFull", { ...base, acceptsDelivery: false, acceptsPickup: false });
  if (!/pelo menos um/.test(errNone)) throw new Error(`erro inesperado: ${errNone}`);
  // loja só delivery (caso Brangus)
  await call("updateStoreSettingsFull", { ...base, acceptsDelivery: true, acceptsPickup: false });
  const menu = await call("getMenu", { storeId: indicatedId });
  if (menu.store.acceptsPickup !== false || menu.store.acceptsDelivery !== true) throw new Error("cardápio não refletiu só delivery");
  const errPickup = await callExpectError("placeOrder", { storeId: indicatedId, orderType: "retirada", customerName: "Cliente Retirada", customerPhone: "43999999999", paymentMethod: "Pix", lines: [{ itemId: itemId2, qty: 1 }] });
  if (!/só com entrega/.test(errPickup)) throw new Error(`retirada devia recusar: ${errPickup}`);
  const errNoAddr = await callExpectError("placeOrder", { storeId: indicatedId, orderType: "delivery", customerName: "Cliente Sem Endereço", customerPhone: "43999999999", paymentMethod: "Pix", lines: [{ itemId: itemId2, qty: 1 }] });
  if (!/endereço/.test(errNoAddr)) throw new Error(`delivery sem endereço devia recusar: ${errNoAddr}`);
  const okOrder = await call("placeOrder", { storeId: indicatedId, orderType: "delivery", customerName: "Cliente Delivery", customerPhone: "43999999999", address: "Rua Teste, 123", paymentMethod: "Pix", lines: [{ itemId: itemId2, qty: 1 }] });
  const errPdv = await callExpectError("createManualOrder", { storeId: indicatedId, customerName: "Cliente PDV", customerPhone: "43999999999", paymentMethod: "Pix", orderType: "retirada", lines: [{ itemId: itemId2, qty: 1 }] });
  if (!/retirada/.test(errPdv)) throw new Error(`PDV retirada devia recusar: ${errPdv}`);
  const list = await call("listOrders", { storeId: indicatedId, limit: 200 });
  const saved = list.orders.find((o) => o.id === okOrder.orderId);
  if (!saved || saved.orderType !== "delivery") throw new Error(`orderType salvo=${saved?.orderType}`);
  // volta ao padrão (delivery + retirada) para não afetar outras conferências
  await call("updateStoreSettingsFull", { ...base, acceptsDelivery: true, acceptsPickup: true });
  return "só delivery: retirada recusada no cliente e no PDV, delivery ok, nenhum ligado recusado";
});

await check("taxa de entrega sem motoboy: salva sozinha e vale no pedido", async () => {
  const indicatedId = globalThis.__indicatedId;
  const couriers = await call("listCouriers", { storeId: indicatedId });
  const menu0 = await call("getMenu", { storeId: indicatedId });
  const itemId2 = menu0.categories.flatMap((c) => c.items)[0].id;
  const originalFee = menu0.store.deliveryFeeCents;
  const r = await call("updateDeliveryFee", { storeId: indicatedId, deliveryFeeCents: 700 });
  if (r.deliveryFeeCents !== 700) throw new Error(`taxa salva=${r.deliveryFeeCents}`);
  const menu = await call("getMenu", { storeId: indicatedId });
  if (menu.store.deliveryFeeCents !== 700) throw new Error(`cardápio taxa=${menu.store.deliveryFeeCents}`);
  const ok = await call("placeOrder", { storeId: indicatedId, orderType: "delivery", customerName: "Cliente Taxa", customerPhone: "43999999999", address: "Rua Teste, 123", paymentMethod: "Pix", lines: [{ itemId: itemId2, qty: 1 }] });
  const list = await call("listOrders", { storeId: indicatedId, limit: 200 });
  const saved = list.orders.find((o) => o.id === ok.orderId);
  if (!saved || saved.deliveryFeeCents !== 700) throw new Error(`pedido taxa=${saved?.deliveryFeeCents}`);
  await call("updateDeliveryFee", { storeId: indicatedId, deliveryFeeCents: originalFee });
  return `taxa R$ 7,00 salva sem depender de motoboy (${couriers.couriers.length} cadastrado(s)), cardápio e pedido com a taxa, restaurada`;
});

await check("funcionalidades opcionais: salvar, senhas protegidas e efeitos reais", async () => {
  const indicatedId = globalThis.__indicatedId;
  const menu0 = await call("getMenu", { storeId: indicatedId });
  const itemId2 = menu0.categories.flatMap((c) => c.items)[0].id;
  const feat = { ...menu0.store.optionalFeatures, freeDelivery: true, orderPassword3: true, autoAcceptOrders: true, requireCpf: true, cancelPasswordEnabled: true, cancelPassword: "cancel123", discountPasswordEnabled: true, discountPassword: "desc123", tableServiceFeePercent: 10, disableServiceFee10: false, acceptsPickup: true, autoAcceptIfood: true, courierLocationVisible: true, emailNotifications: true };
  delete feat.hasCancelPassword; delete feat.hasDiscountPassword;
  const saved = await call("saveOptionalFeatures", { storeId: indicatedId, features: feat });
  if (!saved.optionalFeatures.hasCancelPassword || JSON.stringify(saved).includes("cancel123")) throw new Error("senha vazou ou não salvou");
  const errCpf = await callExpectError("placeOrder", { storeId: indicatedId, orderType: "delivery", customerName: "Sem CPF", customerPhone: "43999999999", address: "Rua Teste, 123", paymentMethod: "Pix", lines: [{ itemId: itemId2, qty: 1 }] });
  if (!/CPF/.test(errCpf)) throw new Error(`CPF obrigatório devia recusar: ${errCpf}`);
  const ok = await call("placeOrder", { storeId: indicatedId, orderType: "delivery", customerName: "Com CPF", customerPhone: "43999999999", customerCpf: "12345678901", address: "Rua Teste, 123", paymentMethod: "Pix", lines: [{ itemId: itemId2, qty: 1 }] });
  if (!/^\d{3}$/.test(ok.pickupCode)) throw new Error(`senha 3 dígitos: ${ok.pickupCode}`);
  let list = await call("listOrders", { storeId: indicatedId, limit: 200 });
  const savedOrder = list.orders.find((o) => o.id === ok.orderId);
  if (savedOrder.status !== "preparando" || savedOrder.deliveryFeeCents !== 0) throw new Error(`auto-aceite/entrega grátis: ${savedOrder.status} fee=${savedOrder.deliveryFeeCents}`);
  const errCancel = await callExpectError("updateOrderStatus", { orderId: ok.orderId, status: "cancelado" });
  if (!/Senha de cancelamento/.test(errCancel)) throw new Error(`cancelar sem senha devia recusar: ${errCancel}`);
  await call("updateOrderStatus", { orderId: ok.orderId, status: "cancelado", cancelPassword: "cancel123" });
  const errDisc = await callExpectError("createManualOrder", { storeId: indicatedId, customerName: "PDV Desc", customerPhone: "43999999999", paymentMethod: "Pix", orderType: "mesa", manualDiscountCents: 100, lines: [{ itemId: itemId2, qty: 1 }] });
  if (!/Senha de desconto/.test(errDisc)) throw new Error(`desconto sem senha devia recusar: ${errDisc}`);
  const mesa = await call("createManualOrder", { storeId: indicatedId, customerName: "PDV Mesa", customerPhone: "43999999999", paymentMethod: "Pix", orderType: "mesa", manualDiscountCents: 100, discountPassword: "desc123", lines: [{ itemId: itemId2, qty: 1 }] });
  list = await call("listOrders", { storeId: indicatedId, limit: 200 });
  const mesaOrder = list.orders.find((o) => o.id === mesa.orderId);
  if (!(mesaOrder.serviceFeeCents > 0)) throw new Error(`taxa de serviço mesa: ${mesaOrder.serviceFeeCents}`);
  // restaura padrões
  const feat2 = { ...saved.optionalFeatures, freeDelivery: false, orderPassword3: false, autoAcceptOrders: false, requireCpf: false, cancelPasswordEnabled: false, cancelPassword: "", discountPasswordEnabled: false, discountPassword: "", acceptsPickup: true, autoAcceptIfood: false };
  delete feat2.hasCancelPassword; delete feat2.hasDiscountPassword;
  await call("saveOptionalFeatures", { storeId: indicatedId, features: feat2 });
  return "CPF, senha 3 dígitos, auto-aceite, entrega grátis, senhas cancelamento/desconto, taxa mesa ok";
});

await check("relatório anual: mês a mês, total do ano e mensalidade paga", async () => {
  const year = new Date().getFullYear();
  const month = new Date().getMonth() + 1;
  const before = await call("getAnnualReport", { storeId, year });
  if (before.months.length !== 12) throw new Error(`meses=${before.months.length}`);
  if (before.months.reduce((s, m) => s + m.totalCents, 0) !== before.totalCents) throw new Error("soma dos meses != total do ano");
  const placed = await call("placeOrder", { storeId, customerName: "Cliente Anual", customerPhone: "43999999999", address: "Rua Teste, 10", paymentMethod: "Pix", lines: [{ itemId, qty: 1 }] });
  const cancelled = await call("placeOrder", { storeId, customerName: "Cliente Anual Cancelado", customerPhone: "43999999999", address: "Rua Teste, 10", paymentMethod: "Pix", lines: [{ itemId, qty: 1 }] });
  await call("updateOrderStatus", { orderId: cancelled.orderId, status: "cancelado", refusalReason: "teste" });
  const list = await call("listOrders", { storeId, limit: 200 });
  const placedTotal = list.orders.find((o) => o.id === placed.orderId)?.totalCents ?? 0;
  if (!placedTotal) throw new Error("pedido do relatório anual não apareceu na listagem");
  await call("saveInvoice", { adminToken, id: null, storeId, dueDate: `${year}-${String(month).padStart(2, "0")}-10`, amountCents: 12345, status: "pago", pixCode: "" });
  const after = await call("getAnnualReport", { storeId, year });
  const mBefore = before.months[month - 1]; const mAfter = after.months[month - 1];
  if (after.totalCents !== before.totalCents + placedTotal) throw new Error(`total do ano ${before.totalCents} -> ${after.totalCents}, esperado +${placedTotal} (cancelado fora)`);
  if (mAfter.orders !== mBefore.orders + 1 || mAfter.totalCents !== mBefore.totalCents + placedTotal) throw new Error("mês atual não somou só o pedido válido");
  if (mAfter.mensalidadePagaCents !== mBefore.mensalidadePagaCents + 12345) throw new Error(`mensalidade paga no mês ${mBefore.mensalidadePagaCents} -> ${mAfter.mensalidadePagaCents}`);
  if (after.totalMensalidadePagaCents !== before.totalMensalidadePagaCents + 12345) throw new Error("total de mensalidade paga do ano não somou");
  if (!after.availableYears.includes(year)) throw new Error("ano atual fora do seletor");
  const empty = await call("getAnnualReport", { storeId, year: year - 5 });
  if (empty.totalCents !== 0 || empty.months.some((m) => m.orders !== 0)) throw new Error("ano sem vendas devia vir zerado");
  return `${year}: total=${after.totalCents} pedidos=${after.totalOrders} mensalidadePaga=${after.totalMensalidadePagaCents}`;
});

await check("item completo: foto 5, estoque, frete grátis, agendamento, lucratividade", async () => {
  const full = await call("saveItem", { storeId, categoryId, name: "Item Completo Teste", description: "Completo", priceCents: 1000, imageKey5: "demo:smash", stockControlled: true, stock: 2, priceFromCents: 900, pdvId: "PDV99", strikePriceCents: 1500, costCents: 400, tagPromo: true, tagBestSeller: true, tagNew: true, isHighlight: true, isAlcoholic: true, priceByKg: true, freeShipping: true, requiresSchedule: true, customTag1: "Artesanal", noteLabel: "Ponto da carne?", complements: "Molho" });
  const menu = await call("getMenu", { storeId });
  const found = menu.categories.flatMap((c) => c.items).find((i) => i.id === full.id);
  if (!found || found.imageKey5 !== "demo:smash" || found.pdvId !== "PDV99" || found.costCents !== 400 || !found.freeShipping || !found.requiresSchedule) throw new Error(`item completo não voltou: ${JSON.stringify(found)}`);
  const errSched = await callExpectError("placeOrder", { storeId, orderType: "delivery", customerName: "Sem Agenda", customerPhone: "43999999999", address: "Rua Teste, 1", paymentMethod: "Pix", lines: [{ itemId: full.id, qty: 1 }] });
  if (!/agendamento/.test(errSched)) throw new Error(`agendamento obrigatório devia recusar: ${errSched}`);
  const errStock = await callExpectError("placeOrder", { storeId, orderType: "delivery", customerName: "Estoque", customerPhone: "43999999999", address: "Rua Teste, 1", paymentMethod: "Pix", scheduledAt: "amanhã 19h", lines: [{ itemId: full.id, qty: 3 }] });
  if (!/estoque/.test(errStock)) throw new Error(`estoque devia recusar: ${errStock}`);
  const ok = await call("placeOrder", { storeId, orderType: "delivery", customerName: "Completo", customerPhone: "43999999999", address: "Rua Teste, 1", paymentMethod: "Pix", scheduledAt: "amanhã 19h", lines: [{ itemId: full.id, qty: 2 }] });
  const list = await call("listOrders", { storeId, limit: 200 });
  const ord = list.orders.find((o) => o.id === ok.orderId);
  if (!ord || ord.deliveryFeeCents !== 0 || ord.scheduledAt !== "amanhã 19h") throw new Error(`frete grátis/agendamento: fee=${ord?.deliveryFeeCents} sched=${ord?.scheduledAt}`);
  const menu2 = await call("getMenu", { storeId });
  const after = menu2.categories.flatMap((c) => c.items).find((i) => i.id === full.id);
  if (after.stock !== 0) throw new Error(`estoque devia baixar para 0, ficou ${after.stock}`);
  const errOut = await callExpectError("placeOrder", { storeId, orderType: "delivery", customerName: "Esgotado", customerPhone: "43999999999", address: "Rua Teste, 1", paymentMethod: "Pix", scheduledAt: "amanhã 19h", lines: [{ itemId: full.id, qty: 1 }] });
  if (!/esgotado|estoque/.test(errOut)) throw new Error(`esgotado devia recusar: ${errOut}`);
  const rep = await call("getReports", { storeId });
  const prof = rep.profitability.find((r) => r.name === "Item Completo Teste");
  if (!prof || prof.qty !== 2 || prof.revenueCents !== 2000 || prof.costCents !== 800 || prof.profitCents !== 1200) throw new Error(`lucratividade: ${JSON.stringify(prof)}`);
  // item fora do dia ativo não vende online
  const otherDay = (new Date().getDay() + 1) % 7;
  const hidden = await call("saveItem", { storeId, categoryId, name: "Item Outro Dia", priceCents: 1000, activeDays: String(otherDay) });
  const errDay = await callExpectError("placeOrder", { storeId, orderType: "delivery", customerName: "Dia", customerPhone: "43999999999", address: "Rua Teste, 1", paymentMethod: "Pix", lines: [{ itemId: hidden.id, qty: 1 }] });
  if (!/dia\/horário/.test(errDay)) throw new Error(`dia ativo devia recusar: ${errDay}`);
  const mesaHidden = await call("saveItem", { storeId, categoryId, name: "Item Sem Mesa", priceCents: 1000, showTable: false });
  const errMesa = await callExpectError("createManualOrder", { storeId, customerName: "Mesa", paymentMethod: "Pix", orderType: "mesa", lines: [{ itemId: mesaHidden.id, qty: 1 }] });
  if (!/Mesa/.test(errMesa)) throw new Error(`showTable devia recusar: ${errMesa}`);
  return "foto5, estoque baixa/esgota, frete 0, agendamento, lucro 1200, dia/mesa ok";
});


await check("editar cardápio: grupo liga/desliga, lixeira, estoque, matéria-prima e ficha técnica", async () => {
  const cat = await call("saveCategory", { storeId, name: "Grupo Editável Teste" });
  const item = await call("saveItem", { storeId, categoryId: cat.id, name: "Item Editável Teste", priceCents: 2000 });
  // grupo desativado: aparece no getMenu como available=false e não vende
  await call("setCategoryAvailable", { id: cat.id, storeId, available: false });
  let menu = await call("getMenu", { storeId });
  const g = menu.categories.find((c) => c.id === cat.id);
  if (!g || g.available !== false) throw new Error(`grupo devia voltar desativado: ${JSON.stringify(g)}`);
  const errGroup = await callExpectError("placeOrder", { storeId, customerName: "Grupo Off", customerPhone: "43999999999", address: "Rua Teste, 1", paymentMethod: "Pix", lines: [{ itemId: item.id, qty: 1 }] });
  if (!/grupo.*desativado/i.test(errGroup)) throw new Error(`grupo desativado devia recusar venda: ${errGroup}`);
  await call("setCategoryAvailable", { id: cat.id, storeId, available: true });
  // estoque rápido
  const adj = await call("adjustItemStock", { id: item.id, storeId, quantity: 5 });
  if (adj.stock !== 5) throw new Error(`estoque devia ser 5, foi ${adj.stock}`);
  const adj2 = await call("adjustItemStock", { id: item.id, storeId, delta: -2 });
  if (adj2.stock !== 3) throw new Error(`estoque devia ser 3, foi ${adj2.stock}`);
  // matéria-prima + ficha técnica recalcula custo e baixa estoque no pedido
  const raw = await call("saveRawMaterial", { storeId, name: "Insumo Teste", unit: "un", costCents: 300, stockMilli: 10000, minStockMilli: 2000 });
  // CMV/Estoque > Meus Insumos: so o nome ja entra (quantidade/minimo
  // vazios, como o Eduardo fez com Alface) e toque repetido nao duplica.
  const alface = await call("saveRawMaterial", { id: null, storeId, name: "Alface", unit: "un", costCents: 0, yieldPercent: 100, stockMilli: null, minStockMilli: 0 });
  const alface2 = await call("saveRawMaterial", { id: null, storeId, name: "alface", unit: "un", costCents: 0, yieldPercent: 100, stockMilli: null, minStockMilli: 0 });
  if (alface2.id !== alface.id) throw new Error("Alface repetido devia reaproveitar o mesmo insumo, sem duplicar");
  const matsAlface = await call("listRawMaterials", { storeId });
  if (matsAlface.materials.filter((m) => m.name.toLowerCase() === "alface").length !== 1) throw new Error("Alface devia estar 1x na lista de insumos");
  // Quantidade embaixo do insumo na lista, editavel ali mesmo (ajuste):
  // Alface nasceu sem quantidade, lojista coloca 12, depois zera (acabou).
  const qtdAlface = await call("adjustRawStock", { storeId, rawMaterialId: alface.id, type: "ajuste", quantityMilli: 12000, note: "Quantidade editada na lista de insumos" });
  if (qtdAlface.stockMilli !== 12000) throw new Error(`quantidade da Alface devia ser 12000, foi ${qtdAlface.stockMilli}`);
  const matsQtd = await call("listRawMaterials", { storeId });
  if (matsQtd.materials.find((m) => m.id === alface.id)?.stockMilli !== 12000) throw new Error("lista devia mostrar a quantidade 12 da Alface embaixo do insumo");
  const qtdZero = await call("adjustRawStock", { storeId, rawMaterialId: alface.id, type: "ajuste", quantityMilli: 0, note: "Acabou" });
  if (qtdZero.stockMilli !== 0) throw new Error(`quantidade zero devia valer, foi ${qtdZero.stockMilli}`);
  // Botao Editar na linha do insumo: nome/unidade/quantidade/minimo mudam
  // no mesmo registro, sem duplicar; renomear p/ nome existente e recusado.
  await call("saveRawMaterial", { id: alface.id, storeId, name: "Alface americana", unit: "kg", costCents: 0, yieldPercent: 100, stockMilli: 3000, minStockMilli: 500 });
  const matsEdit = await call("listRawMaterials", { storeId });
  const editada = matsEdit.materials.find((m) => m.id === alface.id);
  if (!editada || editada.name !== "Alface americana" || editada.unit !== "kg" || editada.stockMilli !== 3000 || editada.minStockMilli !== 500) throw new Error(`edicao do insumo nao salvou: ${JSON.stringify(editada)}`);
  if (matsEdit.materials.filter((m) => m.name.toLowerCase().startsWith("alface")).length !== 1) throw new Error("editar insumo nao podia duplicar na lista");
  const errDup = await callExpectError("saveRawMaterial", { id: alface.id, storeId, name: "Insumo Teste", unit: "kg", costCents: 0, yieldPercent: 100, stockMilli: 3000, minStockMilli: 500 });
  if (!/já existe/i.test(errDup)) throw new Error(`renomear p/ nome existente devia recusar: ${errDup}`);
  const recipe = await call("saveItemRecipe", { itemId: item.id, storeId, ingredients: [{ rawMaterialId: raw.id, quantityMilli: 2000 }] });
  if (recipe.totalCostCents !== 600) throw new Error(`custo da ficha devia ser 600, foi ${recipe.totalCostCents}`);
  const got = await call("getItemRecipe", { itemId: item.id, storeId });
  if (got.totalCostCents !== 600 || got.ingredients.length !== 1) throw new Error(`ficha não voltou: ${JSON.stringify(got)}`);
  menu = await call("getMenu", { storeId });
  const foundItem = menu.categories.flatMap((c) => c.items).find((i) => i.id === item.id);
  if (foundItem.costCents !== 600) throw new Error(`custo do item devia ser 600, foi ${foundItem.costCents}`);
  await call("placeOrder", { storeId, customerName: "Ficha", customerPhone: "43999999999", address: "Rua Teste, 1", paymentMethod: "Pix", lines: [{ itemId: item.id, qty: 2 }] });
  const mats = await call("listRawMaterials", { storeId });
  const mat = mats.materials.find((m) => m.id === raw.id);
  if (!mat || mat.stockMilli !== 6000 || mat.usedInItems !== 1) throw new Error(`estoque do insumo devia baixar p/ 6000: ${JSON.stringify(mat)}`);
  // duplicar copia item + ficha, pausado
  const dup = await call("duplicateItem", { id: item.id, storeId });
  menu = await call("getMenu", { storeId });
  const copy = menu.categories.flatMap((c) => c.items).find((i) => i.id === dup.id);
  if (!copy || !copy.name.includes("cópia") || copy.available) throw new Error(`cópia inválida: ${JSON.stringify(copy)}`);
  const dupRecipe = await call("getItemRecipe", { itemId: dup.id, storeId });
  if (dupRecipe.totalCostCents !== 600) throw new Error("cópia devia levar a ficha técnica");
  // lixeira: excluir manda p/ Excluídos, não vende, restaura, apaga de vez só na lixeira
  const errPurge = await callExpectError("purgeItem", { id: dup.id, storeId });
  if (!/lixeira/.test(errPurge)) throw new Error(`purge fora da lixeira devia recusar: ${errPurge}`);
  await call("trashItem", { id: dup.id, storeId });
  menu = await call("getMenu", { storeId });
  if (!menu.categories.flatMap((c) => c.items).find((i) => i.id === dup.id)?.deleted) throw new Error("item devia estar na lixeira");
  const errTrash = await callExpectError("placeOrder", { storeId, customerName: "Lixeira", customerPhone: "43999999999", address: "Rua Teste, 1", paymentMethod: "Pix", lines: [{ itemId: dup.id, qty: 1 }] });
  if (!/excluído/.test(errTrash)) throw new Error(`item na lixeira devia recusar venda: ${errTrash}`);
  await call("restoreItem", { id: dup.id, storeId });
  menu = await call("getMenu", { storeId });
  if (menu.categories.flatMap((c) => c.items).find((i) => i.id === dup.id)?.deleted) throw new Error("item devia ter sido restaurado");
  await call("trashItem", { id: dup.id, storeId });
  await call("purgeItem", { id: dup.id, storeId });
  menu = await call("getMenu", { storeId });
  if (menu.categories.flatMap((c) => c.items).some((i) => i.id === dup.id)) throw new Error("item apagado de vez ainda aparece");
  return "grupo off não vende, estoque 5->3, ficha custo 600 e baixa insumo, duplicar, lixeira/restaurar/purge ok";
});


await check("caixa: abertura, operação, vendas do dia por pagamento/tipo, filtro e fechamento", async () => {
  const loja = await call("createStore", { name: "Loja Caixa Teste", email: `caixa-${stamp}@exemplo.com`, taxId: "11122233344", whatsapp: `43922${String(Date.now() % 1000000).padStart(6, "0")}`, createdByOwner: false });
  const cat = await call("saveCategory", { storeId: loja.id, name: "Caixa" });
  const item = await call("saveItem", { storeId: loja.id, categoryId: cat.id, name: "Item Caixa", priceCents: 1000 });
  const auto = await call("setCashAutoOpen", { storeId: loja.id, mode: "automatica" });
  if (auto.mode !== "automatica") throw new Error("abertura automática não ligou");
  await call("setCashAutoOpen", { storeId: loja.id, mode: "manual" });
  const errOp = await callExpectError("addCashMovement", { storeId: loja.id, type: "sangria", amountCents: 100, description: "cedo" });
  if (!/Abra o caixa/.test(errOp)) throw new Error(`operação sem caixa devia recusar: ${errOp}`);
  await call("openCash", { storeId: loja.id, openingCents: 10000 });
  const courier = await call("saveCourier", { storeId: loja.id, name: "Motoboy Caixa", phone: "43988887777", email: `moto-caixa-${stamp}@exemplo.com`, password: "senha123", feeCents: 700 });
  const cashOrder = await call("createManualOrder", { storeId: loja.id, customerName: "Dinheiro", paymentMethod: "Dinheiro", orderType: "delivery", scheduledAt: "hoje 19h", manualDiscountCents: 500, lines: [{ itemId: item.id, qty: 2 }] });
  await call("assignCourierAndDispatch", { orderId: cashOrder.orderId, courierId: courier.id });
  await call("createManualOrder", { storeId: loja.id, customerName: "Crédito", paymentMethod: "Cartão Crédito", orderType: "retirada", lines: [{ itemId: item.id, qty: 1 }] });
  await call("createManualOrder", { storeId: loja.id, customerName: "Mesa Pix", paymentMethod: "Pix", orderType: "mesa", lines: [{ itemId: item.id, qty: 1 }] });
  await call("createManualOrder", { storeId: loja.id, customerName: "iFood", paymentMethod: "iFood Online", source: "ifood", orderType: "express", lines: [{ itemId: item.id, qty: 1 }] });
  await call("createManualOrder", { storeId: loja.id, customerName: "99", paymentMethod: "99Food Pago", orderType: "delivery", lines: [{ itemId: item.id, qty: 1 }] });
  await call("createManualOrder", { storeId: loja.id, customerName: "Débito", paymentMethod: "Cartão Débito", orderType: "delivery", lines: [{ itemId: item.id, qty: 1 }] });
  await call("createManualOrder", { storeId: loja.id, customerName: "Vale", paymentMethod: "Vale Refeição", orderType: "retirada", lines: [{ itemId: item.id, qty: 1 }] });
  await call("createManualOrder", { storeId: loja.id, customerName: "Online", paymentMethod: "Pagamento Online", orderType: "retirada", lines: [{ itemId: item.id, qty: 1 }] });
  const fiado = await call("createManualOrder", { storeId: loja.id, customerName: "Fiado Cancelado", customerPhone: "43988880000", paymentMethod: "Fiado", orderType: "delivery", lines: [{ itemId: item.id, qty: 1 }] });
  await call("updateOrderStatus", { orderId: fiado.orderId, status: "cancelado", refusalReason: "teste caixa" });
  await call("addCashMovement", { storeId: loja.id, type: "sangria", amountCents: 2000, description: "depósito" });
  await call("addCashMovement", { storeId: loja.id, type: "suprimento", amountCents: 500, description: "troco" });
  const d = await call("getCashDetail", { storeId: loja.id, orderType: "todos" });
  const sm = d.summary;
  const expect = { openingCents: 10000, cashCents: 1500, creditCents: 1000, debitCents: 1000, voucherCents: 1000, pixCents: 1100, onlineCents: 1000, ifoodCents: 1000, ninetyNineCents: 1000, fiadoCents: 0, totalSalesCents: 8600, deliverySalesCents: 4500, pickupSalesCents: 3000, tableSalesCents: 1100, expressSalesCents: 1000, scheduledCents: 1500, scheduledCount: 1, cancelledCents: 1000, cancelledCount: 1, ifoodIncentivesCents: 0, discountsCents: 500, courierPayoutsCents: 700, movementsNetCents: -1500 };
  for (const [k, v] of Object.entries(expect)) if (sm[k] !== v) throw new Error(`caixa ${k}=${sm[k]}, esperado ${v}: ${JSON.stringify(sm)}`);
  if (d.cashInDrawerCents !== 10000) throw new Error(`gaveta=${d.cashInDrawerCents}, esperado 10000`);
  if (d.cashAutoOpen !== "manual" || !sm.openedAt) throw new Error(`abertura automática/horário: ${d.cashAutoOpen} ${sm.openedAt}`);
  const f = await call("getCashDetail", { storeId: loja.id, orderType: "retirada" });
  if (f.summary.totalSalesCents !== 3000 || f.summary.creditCents !== 1000 || f.summary.cashCents !== 0 || f.summary.pickupSalesCents !== 3000 || f.cashInDrawerCents !== 10000) throw new Error(`filtro retirada errado: ${JSON.stringify(f.summary)} gaveta=${f.cashInDrawerCents}`);
  await call("closeCash", { storeId: loja.id, closingCents: 10000, notes: "" });
  const after = await call("getCash", { storeId: loja.id });
  const hist = await call("getCashDetail", { storeId: loja.id, orderType: "todos" });
  if (after.openSession !== null || hist.sessions[0]?.closingCents !== 10000) throw new Error("fechamento/histórico não gravou");
  return "abertura 10000, gaveta 10000, total 8600, delivery 4500, retirada 3000, mesa 1100, repasse 700, filtro e fechamento ok";
});


await check("pausar itens: item pausado não vende, complemento pausado some e recusa, reativar volta", async () => {
  const loja = await call("createStore", { name: "Loja Pausar Teste", email: `pausar-${stamp}@exemplo.com`, taxId: "88899900011", whatsapp: `43933${String(Date.now() % 1000000).padStart(6, "0")}`, createdByOwner: false });
  const cat = await call("saveCategory", { storeId: loja.id, name: "Lanches Pausar" });
  const optionsJson = JSON.stringify({
    sizes: [], flavors: { mode: "single", options: [] },
    extras: [{ name: "Bacon extra", priceCents: 500 }],
    compGroups: [{ name: "Molhos", min: 0, max: 2, required: false, options: [{ name: "Molho da casa", priceCents: 200 }, { name: "Molho picante", priceCents: 200 }] }],
  });
  const item = await call("saveItem", { storeId: loja.id, categoryId: cat.id, name: "Lanche Pausar", priceCents: 2000, stock: 9, optionsJson });
  const line = { itemId: item.id, qty: 1, extraNames: ["Bacon extra"], compSelections: [{ group: "Molhos", names: ["Molho da casa"] }] };
  const ok1 = await call("createManualOrder", { storeId: loja.id, customerName: "Antes", paymentMethod: "Pix", orderType: "retirada", lines: [line] });
  if (ok1.totalCents !== 2700) throw new Error(`total com complemento/adicional=${ok1.totalCents}, esperado 2700`);
  // Pausa o complemento e o adicional (Pausar Itens > Complementos)
  await call("setComplementPaused", { id: item.id, storeId: loja.id, kind: "complemento", group: "Molhos", name: "Molho da casa", paused: true });
  await call("setComplementPaused", { id: item.id, storeId: loja.id, kind: "adicional", group: "", name: "Bacon extra", paused: true });
  const menu = await call("getMenu", { storeId: loja.id });
  const opts = JSON.parse(menu.categories.flatMap((c) => c.items).find((i) => i.id === item.id).optionsJson);
  if (!opts.compGroups[0].options.find((o) => o.name === "Molho da casa").paused) throw new Error("complemento não gravou pausado");
  if (!opts.extras[0].paused) throw new Error("adicional não gravou pausado");
  const errComp = await callExpectError("placeOrder", { storeId: loja.id, orderType: "retirada", customerName: "Cliente", customerPhone: "43999998888", paymentMethod: "Pix", lines: [{ itemId: item.id, qty: 1, compSelections: [{ group: "Molhos", names: ["Molho da casa"] }] }] });
  if (!/pausado/.test(errComp)) throw new Error(`complemento pausado devia recusar: ${errComp}`);
  const errExtra = await callExpectError("createManualOrder", { storeId: loja.id, customerName: "PDV", paymentMethod: "Pix", orderType: "retirada", lines: [{ itemId: item.id, qty: 1, extraNames: ["Bacon extra"] }] });
  if (!/pausado/.test(errExtra)) throw new Error(`adicional pausado devia recusar no PDV: ${errExtra}`);
  const errWrong = await callExpectError("setComplementPaused", { id: item.id, storeId: storeId, kind: "complemento", group: "Molhos", name: "Molho picante", paused: true });
  if (!/outra loja|nesta loja/.test(errWrong)) throw new Error(`isolamento de loja falhou: ${errWrong}`);
  // Complemento não pausado continua vendendo; reativar volta a vender
  const ok2 = await call("placeOrder", { storeId: loja.id, orderType: "retirada", customerName: "Cliente", customerPhone: "43999998888", paymentMethod: "Pix", lines: [{ itemId: item.id, qty: 1, compSelections: [{ group: "Molhos", names: ["Molho picante"] }] }] });
  if (ok2.totalCents !== 2200) throw new Error(`total molho picante=${ok2.totalCents}, esperado 2200`);
  await call("setComplementPaused", { id: item.id, storeId: loja.id, kind: "complemento", group: "Molhos", name: "Molho da casa", paused: false });
  await call("setComplementPaused", { id: item.id, storeId: loja.id, kind: "adicional", group: "", name: "Bacon extra", paused: false });
  const ok3 = await call("createManualOrder", { storeId: loja.id, customerName: "Depois", paymentMethod: "Pix", orderType: "retirada", lines: [line] });
  if (ok3.totalCents !== 2700) throw new Error(`reativado total=${ok3.totalCents}, esperado 2700`);
  // Item pausado não vende; reativado vende
  await call("setItemAvailable", { id: item.id, storeId: loja.id, available: false });
  const errItem = await callExpectError("placeOrder", { storeId: loja.id, orderType: "retirada", customerName: "Cliente", customerPhone: "43999998888", paymentMethod: "Pix", lines: [{ itemId: item.id, qty: 1 }] });
  if (!/indispon|pausad|fechad/i.test(errItem)) throw new Error(`item pausado devia recusar: ${errItem}`);
  await call("setItemAvailable", { id: item.id, storeId: loja.id, available: true });
  const ok4 = await call("placeOrder", { storeId: loja.id, orderType: "retirada", customerName: "Cliente", customerPhone: "43999998888", paymentMethod: "Pix", lines: [{ itemId: item.id, qty: 1 }] });
  if (ok4.totalCents !== 2000) throw new Error(`item reativado total=${ok4.totalCents}, esperado 2000`);
  return "complemento/adicional pausado recusa cliente+PDV, isolamento ok, reativar e item pausado/reativado ok";
});

await check("relatórios: menu detalhado, visitantes, auditoria item/pagamento, DRE, fiado, bairros", async () => {
  const loja = await call("createStore", { name: "Loja Relatórios Teste", email: `rel-${stamp}@exemplo.com`, taxId: "99900011122", whatsapp: `43933${String(Date.now() % 1000000).padStart(6, "0")}`, createdByOwner: false });
  const cat = await call("saveCategory", { storeId: loja.id, name: "Rel" });
  const item = await call("saveItem", { storeId: loja.id, categoryId: cat.id, name: "Item Relatório", priceCents: 2000, costCents: 500 });
  await call("saveItem", { id: item.id, storeId: loja.id, categoryId: cat.id, name: "Item Relatório Novo", priceCents: 2500, costCents: 500 });
  const trash = await call("saveItem", { storeId: loja.id, categoryId: cat.id, name: "Item Saiu", priceCents: 1000 });
  await call("trashItem", { id: trash.id, storeId: loja.id });
  // visitas: mesmo aparelho em 30 min conta uma vez; outro aparelho conta
  const v1 = await call("trackMenuVisit", { storeId: loja.id, deviceKey: "aparelho-a", source: "cardapio" });
  const v2 = await call("trackMenuVisit", { storeId: loja.id, deviceKey: "aparelho-a", source: "cardapio" });
  const v3 = await call("trackMenuVisit", { storeId: loja.id, deviceKey: "aparelho-b", source: "cardapio" });
  if (!v1.counted || v2.counted || !v3.counted) throw new Error(`visitas dedupe: ${JSON.stringify([v1, v2, v3])}`);
  // cliente + pedido delivery com bairro no endereço + fiado + agendado + cupom
  await call("saveCustomer", { storeId: loja.id, name: "Cliente Rel", phone: "43977776666", neighborhood: "Centro" });
  const custs = await call("listCustomers", { storeId: loja.id });
  await call("adjustCustomerBalance", { id: custs.customers[0].id, pointsDelta: 30, cashbackDeltaCents: 0 });
  await call("saveCoupon", { storeId: loja.id, code: "REL10", discountType: "percent", discountValue: 1000, active: true });
  await call("placeOrder", { storeId: loja.id, customerName: "Cliente Rel", customerPhone: "43977776666", address: "Rua A, 10 — Centro", paymentMethod: "Pix", couponCode: "REL10", lines: [{ itemId: item.id, qty: 2 }] });
  await call("createManualOrder", { storeId: loja.id, customerName: "Fiado Rel", customerPhone: "43977775555", paymentMethod: "Fiado", orderType: "delivery", address: "Rua B, 20", neighborhood: "Jardim", street: "Rua B", streetNumber: "20", scheduledAt: "amanhã 19h", lines: [{ itemId: item.id, qty: 1 }] });
  const now = new Date();
  const due = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-15`;
  await call("saveBill", { storeId: loja.id, kind: "pagar", description: "Aluguel", category: "Estrutura", amountCents: 100000, dueDate: due, paid: true });
  await call("saveBill", { storeId: loja.id, kind: "receber", description: "Evento", amountCents: 50000, dueDate: due, paid: false });
  const raw = await call("saveRawMaterial", { storeId: loja.id, name: "Insumo Rel", unit: "un", costCents: 200, stockMilli: 5000, minStockMilli: 1000 });
  await call("saveItemRecipe", { itemId: item.id, storeId: loja.id, ingredients: [{ rawMaterialId: raw.id, quantityMilli: 1000 }] });
  // alteração de formas de pagamento (auditoria sem chave PIX)
  const menu = await call("getMenu", { storeId: loja.id });
  const st = menu.store;
  await call("updateStoreSettingsFull", { storeId: loja.id, name: st.name, description: st.description, whatsapp: st.whatsapp, email: st.email, taxId: st.taxId, address: st.address, hours: st.hours, deliveryFeeCents: st.deliveryFeeCents, minOrderCents: st.minOrderCents, isOpen: true, pixKey: "chave-teste@exemplo.com", paymentMethods: "Pix,Dinheiro,Fiado", prepTimeMin: st.prepTimeMin, deliveryTimeMin: st.deliveryTimeMin, deliveryRadiusKm: st.deliveryRadiusKm, neighborhoodFees: st.neighborhoodFees, autoPrint: st.autoPrint, printerName: st.printerName, openingHoursJson: st.openingHoursJson, scheduledPause: st.scheduledPause, loyaltyEnabled: st.loyaltyEnabled, cashbackPercent: st.cashbackPercent });
  const d = await call("getReportsDetail", { storeId: loja.id });
  if (d.visitors.today !== 2 || d.visitors.uniqueToday !== 2 || d.visitors.last7Days.length !== 7) throw new Error(`visitantes: ${JSON.stringify(d.visitors)}`);
  if (!d.itemAudit.some((a) => a.action === "criado") || !d.itemAudit.some((a) => a.action === "editado" && /preço/.test(a.detail)) || !d.itemAudit.some((a) => a.action.includes("lixeira"))) throw new Error(`auditoria item: ${JSON.stringify(d.itemAudit)}`);
  if (!d.paymentAudit.some((a) => /formas de pagamento/.test(a.action)) || !d.paymentAudit.some((a) => /chave PIX alterada/.test(a.action)) || JSON.stringify(d.paymentAudit).includes("chave-teste")) throw new Error(`auditoria pagamento: ${JSON.stringify(d.paymentAudit)}`);
  if (d.dre.orders !== 2 || d.dre.expensesPaidCents !== 100000 || d.dre.receivablesOpenCents !== 52500 || d.dre.resultCents !== d.dre.revenueCents - 100000 - d.dre.mensalidadePaidCents) throw new Error(`DRE: ${JSON.stringify(d.dre)}`);
  if (!d.customers.some((c) => c.name === "Cliente Rel" && c.points === 30 && c.daysSinceLastOrder === 0)) throw new Error(`clientes: ${JSON.stringify(d.customers)}`);
  if (d.inactiveCustomers.some((c) => c.name === "Cliente Rel")) throw new Error("cliente que pediu hoje não pode estar inativo");
  if (!d.loyalty.additions.some((a) => a.pointsDelta === 30)) throw new Error(`adições fidelidade: ${JSON.stringify(d.loyalty)}`);
  if (!d.neighborhoods.some((n) => n.name === "Centro" && n.orders === 1)) throw new Error(`bairros: ${JSON.stringify(d.neighborhoods)}`);
  if (!d.scheduledOrders.some((o) => o.customerName === "Fiado Rel")) throw new Error(`agendados: ${JSON.stringify(d.scheduledOrders)}`);
  if (!d.couponsReport.some((c) => c.code === "REL10" && c.ordersWithCoupon === 1 && c.discountCents > 0)) throw new Error(`cupons: ${JSON.stringify(d.couponsReport)}`);
  if (d.fiado.orders.length !== 0 || d.fiado.entries.length !== 1 || !d.fiado.entries[0].orderId || d.fiado.entries[0].customerName !== "Fiado Rel" || d.fiado.entries[0].customerPhone !== "43977775555" || d.fiado.entries[0].amountCents !== 2500 || d.fiado.entriesOpenCents !== 2500 || d.fiado.receivablesOpenCents !== 52500) throw new Error(`fiado automatico do pedido: ${JSON.stringify(d.fiado)}`);
  if (!d.rawMaterialsReport.materials.some((m) => m.name === "Insumo Rel" && m.consumedMilli === 3000 && m.consumedCostCents === 600)) throw new Error(`matéria-prima: ${JSON.stringify(d.rawMaterialsReport)}`);
  if (!d.intelligence.insights.length || d.intelligence.onlineOrders30d !== 1) throw new Error(`inteligência: ${JSON.stringify(d.intelligence)}`);
  return "visitantes 2 (dedupe), auditoria item/pagamento sem PIX, DRE, cliente/fidelidade, bairro Centro, agendado, cupom, fiado, matéria-prima 600 ok";
});

await check("fiado: lançado na mão + automático do pedido, listar, baixar, reabrir, apagar", async () => {
  const loja = await call("createStore", { name: "Loja Fiado Teste", email: `fiado-${stamp}@exemplo.com`, taxId: "99900033344", whatsapp: `43955${String(Date.now() % 1000000).padStart(6, "0")}`, createdByOwner: false });
  const outra = await call("createStore", { name: "Loja Fiado Outra", email: `fiado2-${stamp}@exemplo.com`, taxId: "99900044455", whatsapp: `43966${String(Date.now() % 1000000).padStart(6, "0")}`, createdByOwner: false });
  const e1 = await call("addFiadoEntry", { storeId: loja.id, customerName: "João Fiado", customerPhone: "(43) 99999-1111", amountCents: 4500 });
  const e2 = await call("addFiadoEntry", { storeId: loja.id, customerName: "Maria Fiado", customerPhone: "43988882222", amountCents: 3000 });
  await callExpectError("addFiadoEntry", { storeId: loja.id, customerName: "", customerPhone: "43999991111", amountCents: 1000 });
  await callExpectError("addFiadoEntry", { storeId: loja.id, customerName: "Sem Telefone", customerPhone: "123", amountCents: 1000 });
  await callExpectError("addFiadoEntry", { storeId: loja.id, customerName: "Sem Valor", customerPhone: "43999991111", amountCents: 0 });
  let d = await call("getReportsDetail", { storeId: loja.id });
  if (d.fiado.entries.length !== 2 || d.fiado.entriesOpenCents !== 7500 || d.fiado.receivablesOpenCents !== 7500) throw new Error(`fiado lançado: ${JSON.stringify(d.fiado)}`);
  if (!d.fiado.entries.some((e) => e.id === e1.id && e.customerName === "João Fiado" && e.customerPhone === "(43) 99999-1111" && e.amountCents === 4500 && !e.paid)) throw new Error(`fiado nome/telefone/valor: ${JSON.stringify(d.fiado.entries)}`);
  if (d.fiado.receivables.length !== 0) throw new Error(`fiado não pode duplicar em contas à receber: ${JSON.stringify(d.fiado.receivables)}`);
  // outra loja não vê nem baixa o fiado desta
  const dOutra = await call("getReportsDetail", { storeId: outra.id });
  if (dOutra.fiado.entries.length !== 0) throw new Error(`fiado vazou para outra loja: ${JSON.stringify(dOutra.fiado.entries)}`);
  await callExpectError("setFiadoEntryPaid", { id: e1.id, storeId: outra.id, paid: true });
  // baixar (recebeu) sai do aberto; reabrir volta; apagar some da lista
  await call("setFiadoEntryPaid", { id: e1.id, storeId: loja.id, paid: true });
  d = await call("getReportsDetail", { storeId: loja.id });
  const baixado = d.fiado.entries.find((e) => e.id === e1.id);
  if (!baixado?.paid || !baixado.paidAt || d.fiado.entriesOpenCents !== 3000) throw new Error(`fiado baixar: ${JSON.stringify(d.fiado)}`);
  await call("setFiadoEntryPaid", { id: e1.id, storeId: loja.id, paid: false });
  await call("setBillDeleted", { id: e2.id, storeId: loja.id, deleted: true });
  d = await call("getReportsDetail", { storeId: loja.id });
  if (d.fiado.entries.length !== 1 || d.fiado.entriesOpenCents !== 4500) throw new Error(`fiado reabrir/apagar: ${JSON.stringify(d.fiado)}`);
  // aparece em Contas a Pagar e Receber como conta a receber categoria Fiado
  const bills = await call("listBills", { storeId: loja.id, includeDeleted: false });
  if (!bills.bills.some((b) => b.id === e1.id && b.kind === "receber" && b.category === "Fiado")) throw new Error(`fiado em contas: ${JSON.stringify(bills.bills)}`);
  // fiado AUTOMATICO do pedido: PDV e cardapio online lancam sozinhos
  // nome/telefone/valor; baixar marca o pedido pago; cancelar tira da lista
  const catF = await call("saveCategory", { storeId: loja.id, name: "Fiado" });
  const itemF = await call("saveItem", { storeId: loja.id, categoryId: catF.id, name: "Item Fiado", priceCents: 3200 });
  await callExpectError("createManualOrder", { storeId: loja.id, customerName: "Sem Telefone Fiado", paymentMethod: "Fiado", orderType: "retirada", lines: [{ itemId: itemF.id, qty: 1 }] });
  const pedFiado = await call("createManualOrder", { storeId: loja.id, customerName: "Zé Fiado", customerPhone: "43999993333", paymentMethod: "Fiado", orderType: "retirada", lines: [{ itemId: itemF.id, qty: 2 }] });
  d = await call("getReportsDetail", { storeId: loja.id });
  const auto = d.fiado.entries.find((e) => e.orderId === pedFiado.orderId);
  if (!auto || auto.customerName !== "Zé Fiado" || auto.customerPhone !== "43999993333" || auto.amountCents !== 6400 || auto.paid) throw new Error(`fiado automatico PDV: ${JSON.stringify(d.fiado.entries)}`);
  if (d.fiado.orders.some((o) => o.id === pedFiado.orderId)) throw new Error(`fiado automatico nao pode duplicar em pedidos: ${JSON.stringify(d.fiado.orders)}`);
  // baixar o fiado marca o pedido pago; reabrir desmarca
  await call("setFiadoEntryPaid", { id: auto.id, storeId: loja.id, paid: true });
  let ords = await call("listOrders", { storeId: loja.id, limit: 200 });
  if (!ords.orders.find((o) => o.id === pedFiado.orderId)?.paid) throw new Error("baixar fiado tinha que marcar o pedido pago");
  await call("setFiadoEntryPaid", { id: auto.id, storeId: loja.id, paid: false });
  ords = await call("listOrders", { storeId: loja.id, limit: 200 });
  if (ords.orders.find((o) => o.id === pedFiado.orderId)?.paid) throw new Error("reabrir fiado tinha que desmarcar o pedido pago");
  // cliente NAO ve nem escolhe fiado: placeOrder no fiado e recusado.
  // Quem coloca e o lojista, no pedido recebido (setOrderFiado).
  await callExpectError("placeOrder", { storeId: loja.id, customerName: "Ana Fiado", customerPhone: "43988884444", address: "Rua C, 30 — Centro", paymentMethod: "Fiado", lines: [{ itemId: itemF.id, qty: 1 }] });
  const pedOnline = await call("placeOrder", { storeId: loja.id, customerName: "Ana Fiado", customerPhone: "43988884444", address: "Rua C, 30 — Centro", paymentMethod: "Pix", lines: [{ itemId: itemF.id, qty: 1 }] });
  await call("setOrderFiado", { orderId: pedOnline.orderId });
  ords = await call("listOrders", { storeId: loja.id, limit: 200 });
  if (ords.orders.find((o) => o.id === pedOnline.orderId)?.paymentMethod !== "Fiado") throw new Error("setOrderFiado tinha que mudar o pagamento do pedido recebido para Fiado");
  d = await call("getReportsDetail", { storeId: loja.id });
  if (!d.fiado.entries.some((e) => e.orderId === pedOnline.orderId && e.customerName === "Ana Fiado" && e.customerPhone === "43988884444" && e.amountCents === pedOnline.totalCents && !e.paid)) throw new Error(`fiado do pedido recebido: ${JSON.stringify(d.fiado.entries)}`);
  // acompanhamento do cliente nao expoe fiado
  const tracking = await call("getOrderStatus", { orderId: pedOnline.orderId, phone: "43988884444" });
  if ("paymentMethod" in tracking) throw new Error(`cliente nao pode ver fiado no acompanhamento: ${JSON.stringify(tracking)}`);
  // sem telefone nao entra no fiado; ja pago tambem nao
  const semTel = await call("createManualOrder", { storeId: loja.id, customerName: "Sem Telefone", paymentMethod: "Dinheiro", orderType: "retirada", lines: [{ itemId: itemF.id, qty: 1 }] });
  await callExpectError("setOrderFiado", { orderId: semTel.orderId });
  await call("setOrderPaidCourier", { orderId: semTel.orderId, paid: true });
  await callExpectError("setOrderFiado", { orderId: semTel.orderId });
  // cancelar o pedido tira o fiado da lista
  await call("updateOrderStatus", { orderId: pedOnline.orderId, status: "cancelado", refusalReason: "teste fiado" });
  d = await call("getReportsDetail", { storeId: loja.id });
  if (d.fiado.entries.some((e) => e.orderId === pedOnline.orderId)) throw new Error(`fiado de pedido cancelado tinha que sair: ${JSON.stringify(d.fiado.entries)}`);
  return "fiado telefone/nome/valor lançado, automático PDV, pedido recebido colocado no fiado pelo lojista (cliente nao ve/escolhe), listado sem duplicar, baixado marcando pedido pago, reaberto, cancelado fora, apagado, isolado por loja ok";
});

await check("contas a pagar/receber: categorias/fornecedores CRUD, baixar, excluir/restaurar", async () => {
  const loja = await call("createStore", { name: "Loja Contas Teste", email: `contas-${stamp}@exemplo.com`, taxId: "99900022233", whatsapp: `43944${String(Date.now() % 1000000).padStart(6, "0")}`, createdByOwner: false });
  const now = new Date();
  const due = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-10`;
  // categoria/fornecedor digitados na conta entram no cadastro
  const bill = await call("saveBill", { storeId: loja.id, kind: "pagar", description: "Pães da semana", category: "Insumos", supplier: "Padaria Central", amountCents: 45000, dueDate: due, paid: false, paymentMethod: "Pix" });
  const rec = await call("saveBill", { storeId: loja.id, kind: "receber", description: "Evento empresa", category: "Eventos", amountCents: 80000, dueDate: due, paid: false, paymentMethod: "Boleto" });
  let d = await call("listBills", { storeId: loja.id, includeDeleted: false });
  const catInsumos = d.categories.find((c) => c.name === "Insumos");
  const supPadaria = d.suppliers.find((c) => c.name === "Padaria Central");
  if (!catInsumos || catInsumos.billCount !== 1 || !supPadaria || supPadaria.billCount !== 1) throw new Error(`cadastro automático: ${JSON.stringify([d.categories, d.suppliers])}`);
  if (!d.paymentMethods.includes("Pix") || !d.paymentMethods.includes("Boleto")) throw new Error(`formas de pagamento: ${JSON.stringify(d.paymentMethods)}`);
  // CRUD direto + duplicado recusado
  const catNova = await call("saveBillCategory", { storeId: loja.id, name: "Energia" });
  const dupErr = await callExpectError("saveBillCategory", { storeId: loja.id, name: "energia" });
  if (!/Já existe/.test(dupErr)) throw new Error(`duplicado: ${dupErr}`);
  const supNovo = await call("saveBillSupplier", { storeId: loja.id, name: "Mercado Bom" });
  // renomear propaga para as contas
  await call("saveBillCategory", { id: catInsumos.id, storeId: loja.id, name: "Insumos e descartáveis" });
  await call("saveBillSupplier", { id: supPadaria.id, storeId: loja.id, name: "Padaria Central LTDA" });
  d = await call("listBills", { storeId: loja.id, includeDeleted: false });
  const b1 = d.bills.find((b) => b.id === bill.id);
  if (b1.category !== "Insumos e descartáveis" || b1.supplier !== "Padaria Central LTDA") throw new Error(`renomear não propagou: ${JSON.stringify(b1)}`);
  // excluir em uso recusa; sem uso exclui
  const inUseErr = await callExpectError("deleteBillCategory", { id: catInsumos.id, storeId: loja.id });
  if (!/em uso/.test(inUseErr)) throw new Error(`excluir em uso: ${inUseErr}`);
  await call("deleteBillCategory", { id: catNova.id, storeId: loja.id });
  await call("deleteBillSupplier", { id: supNovo.id, storeId: loja.id });
  // baixar grava data; reabrir limpa
  await call("saveBill", { id: bill.id, storeId: loja.id, kind: "pagar", description: b1.description, category: b1.category, supplier: b1.supplier, amountCents: b1.amountCents, dueDate: b1.dueDate, paid: true, paymentMethod: b1.paymentMethod });
  d = await call("listBills", { storeId: loja.id, includeDeleted: false });
  const baixada = d.bills.find((b) => b.id === bill.id);
  if (!baixada.paid || !baixada.paidAt) throw new Error(`baixa sem data: ${JSON.stringify(baixada)}`);
  await call("saveBill", { id: bill.id, storeId: loja.id, kind: "pagar", description: b1.description, category: b1.category, supplier: b1.supplier, amountCents: b1.amountCents, dueDate: b1.dueDate, paid: false, paymentMethod: b1.paymentMethod });
  // excluir some da lista normal, aparece em excluídas e restaura; outra loja não mexe
  await call("setBillDeleted", { id: rec.id, storeId: loja.id, deleted: true });
  d = await call("listBills", { storeId: loja.id, includeDeleted: false });
  if (d.bills.some((b) => b.id === rec.id)) throw new Error("excluída apareceu na lista normal");
  d = await call("listBills", { storeId: loja.id, includeDeleted: true });
  if (!d.bills.find((b) => b.id === rec.id)?.deleted) throw new Error("excluída não apareceu em Exibir excluídas");
  const isoErr = await callExpectError("setBillDeleted", { id: rec.id, storeId: storeId, deleted: false });
  if (!/não encontrad/.test(isoErr)) throw new Error(`isolamento: ${isoErr}`);
  await call("setBillDeleted", { id: rec.id, storeId: loja.id, deleted: false });
  d = await call("listBills", { storeId: loja.id, includeDeleted: false });
  const restored = d.bills.find((b) => b.id === rec.id);
  const reopened = d.bills.find((b) => b.id === bill.id);
  if (!restored || restored.deleted || reopened.paid || reopened.paidAt) throw new Error(`restaurar/reabrir: ${JSON.stringify([restored, reopened])}`);
  return "cadastro automático, CRUD, renomear propaga, em uso não exclui, baixa com data, excluir/restaurar e isolamento ok";
});


await check("fidelidade/cashback + cupons: modo, cupom de texto, validade e saldo no checkout", async () => {
  const loja = await call("createStore", { name: "Loja Fidelidade Teste", email: `fid-${stamp}@exemplo.com`, taxId: "99900033344", whatsapp: `43955${String(Date.now() % 1000000).padStart(6, "0")}`, createdByOwner: false });
  const cat = await call("saveCategory", { storeId: loja.id, name: "Lanches" });
  const item = await call("saveItem", { storeId: loja.id, categoryId: cat.id, name: "Burger Fid", priceCents: 2000 });
  const phone = "43988887777";
  await call("saveCoupon", { storeId: loja.id, code: "FID10", discountType: "percent", discountValue: 1000, minOrderCents: 0, active: true });
  await call("saveCoupon", { storeId: loja.id, code: "VELHO10", discountType: "percent", discountValue: 1000, minOrderCents: 0, expiresAt: "2020-01-01", active: true });
  // cupom vencido não valida nem fecha pedido
  const venc = await call("validateCoupon", { storeId: loja.id, code: "VELHO10", subtotalCents: 2000 });
  if (venc.valid || !/venceu/.test(venc.message)) throw new Error(`vencido: ${JSON.stringify(venc)}`);
  // modo cashback 10%: pedido online entregue credita R$ 2,00 (2000*10%), sem pontos
  await call("saveStoreFlags", { storeId: loja.id, loyaltyMode: "cashback", couponsTextEnabled: true, showInactiveCoupons: true, cashbackPercent: 10 });
  const o1 = await call("placeOrder", { storeId: loja.id, customerName: "Cliente Fid", customerPhone: phone, address: "Rua A, 10 — Centro", paymentMethod: "Pix", couponCode: "", lines: [{ itemId: item.id, qty: 1 }] });
  await call("updateOrderStatus", { orderId: o1.orderId, status: "entregue" });
  let loy = await call("getCustomerLoyalty", { storeId: loja.id, phone });
  if (loy.loyaltyMode !== "cashback" || loy.cashbackCents !== 200 || loy.points !== 0) throw new Error(`cashback creditado: ${JSON.stringify(loy)}`);
  // usar saldo no checkout: total 2000-200=1800 e saldo zera
  const o2 = await call("placeOrder", { storeId: loja.id, customerName: "Cliente Fid", customerPhone: phone, address: "Rua A, 10 — Centro", paymentMethod: "Pix", couponCode: "", useCashback: true, lines: [{ itemId: item.id, qty: 1 }] });
  if (o2.totalCents !== 1800) throw new Error(`total com cashback: ${o2.totalCents}`);
  loy = await call("getCustomerLoyalty", { storeId: loja.id, phone });
  if (loy.cashbackCents !== 0) throw new Error(`saldo após uso: ${loy.cashbackCents}`);
  // cancelar devolve o saldo usado
  await call("updateOrderStatus", { orderId: o2.orderId, status: "cancelado" });
  loy = await call("getCustomerLoyalty", { storeId: loja.id, phone });
  if (loy.cashbackCents !== 200) throw new Error(`saldo após cancelamento: ${loy.cashbackCents}`);
  // cupom de texto desligado: não valida, online e PDV recusam
  await call("saveStoreFlags", { storeId: loja.id, loyaltyMode: "cashback", couponsTextEnabled: false, showInactiveCoupons: false, cashbackPercent: 10 });
  const off = await call("validateCoupon", { storeId: loja.id, code: "FID10", subtotalCents: 2000 });
  if (off.valid || !/cupom de texto/.test(off.message)) throw new Error(`texto desligado valida: ${JSON.stringify(off)}`);
  const errOnline = await callExpectError("placeOrder", { storeId: loja.id, customerName: "Cliente Fid", customerPhone: phone, address: "Rua A, 10 — Centro", paymentMethod: "Pix", couponCode: "FID10", lines: [{ itemId: item.id, qty: 1 }] });
  if (!/cupom de texto/.test(errOnline)) throw new Error(`online com texto desligado: ${errOnline}`);
  const errPdv = await callExpectError("createManualOrder", { storeId: loja.id, customerName: "Cliente Fid", customerPhone: phone, paymentMethod: "Pix", source: "balcao", orderType: "retirada", couponCode: "FID10", lines: [{ itemId: item.id, qty: 1 }] });
  if (!/cupom de texto/.test(errPdv)) throw new Error(`PDV com texto desligado: ${errPdv}`);
  // modo fidelidade: PDV credita só pontos (20), entrega não duplica, cashback intacto
  await call("saveStoreFlags", { storeId: loja.id, loyaltyMode: "fidelidade", couponsTextEnabled: true, showInactiveCoupons: true });
  const o3 = await call("createManualOrder", { storeId: loja.id, customerName: "Cliente Fid", customerPhone: phone, paymentMethod: "Pix", source: "balcao", orderType: "retirada", couponCode: "FID10", lines: [{ itemId: item.id, qty: 1 }] });
  if (o3.totalCents !== 1800) throw new Error(`PDV com cupom: ${o3.totalCents}`);
  await call("updateOrderStatus", { orderId: o3.orderId, status: "entregue" });
  loy = await call("getCustomerLoyalty", { storeId: loja.id, phone });
  if (loy.points !== 20 || loy.cashbackCents !== 200) throw new Error(`fidelidade sem duplicar: ${JSON.stringify(loy)}`);
  // desativado: nada credita
  await call("saveStoreFlags", { storeId: loja.id, loyaltyMode: "desativado", couponsTextEnabled: true, showInactiveCoupons: true });
  const o4 = await call("placeOrder", { storeId: loja.id, customerName: "Cliente Fid", customerPhone: phone, address: "Rua A, 10 — Centro", paymentMethod: "Pix", couponCode: "", lines: [{ itemId: item.id, qty: 1 }] });
  await call("updateOrderStatus", { orderId: o4.orderId, status: "entregue" });
  loy = await call("getCustomerLoyalty", { storeId: loja.id, phone });
  if (loy.points !== 20 || loy.cashbackCents !== 200 || loy.rewards.length !== 0) throw new Error(`desativado creditou: ${JSON.stringify(loy)}`);
  return "cashback credita/usa/estorna, cupom vencido e texto desligado recusados online+PDV, fidelidade só pontos sem duplicar, desativado nada";
});

await check("marketing: configurações, carrinho abandonado, cupom bônus, sorteio, isolamento cliente", async () => {
  const loja = await call("createStore", { name: "Loja Marketing Teste", email: `mk-${stamp}@exemplo.com`, taxId: "99900044455", whatsapp: `43966${String(Date.now() % 1000000).padStart(6, "0")}`, createdByOwner: false });
  const cat = await call("saveCategory", { storeId: loja.id, name: "Lanches" });
  const item = await call("saveItem", { storeId: loja.id, categoryId: cat.id, name: "Burger Mk", priceCents: 3000 });
  // padrão + salvar configurações (link Google inválido recusa)
  let mk = await call("getMarketing", { storeId: loja.id });
  if (!mk.settings.abandonedEnabled || mk.abandonedCarts.length !== 0) throw new Error(`padrão: ${JSON.stringify(mk.settings)}`);
  const badGoogle = await callExpectError("saveMarketingSettings", { storeId: loja.id, settings: { ...mk.settings, googleReviewUrl: "g.page/sem-https" } });
  if (!/https/.test(badGoogle)) throw new Error(`google inválido: ${badGoogle}`);
  mk = await call("saveMarketingSettings", { storeId: loja.id, settings: { ...mk.settings, instagramHandle: "@lojamk", googleReviewUrl: "https://g.page/r/teste", bonusEnabled: true, bonusCouponCode: "bemvindo10", bonusPercent: 10, socialInstagram: "https://instagram.com/lojamk" } });
  if (mk.settings.instagramHandle !== "lojamk" || mk.settings.bonusCouponCode !== "BEMVINDO10") throw new Error(`salvar: ${JSON.stringify(mk.settings)}`);
  // carrinho abandonado: sem telefone não registra; com telefone registra e atualiza sem duplicar
  let tr = await call("trackAbandonedCart", { storeId: loja.id, deviceKey: "dev-mk-1", customerName: "Ana", customerPhone: "", itemsText: "1x Burger Mk", subtotalCents: 3000 });
  if (tr.tracked) throw new Error("registrou sem telefone");
  tr = await call("trackAbandonedCart", { storeId: loja.id, deviceKey: "dev-mk-1", customerName: "Ana", customerPhone: "43988880001", itemsText: "1x Burger Mk", subtotalCents: 3000 });
  if (!tr.tracked) throw new Error("não registrou com telefone");
  await call("trackAbandonedCart", { storeId: loja.id, deviceKey: "dev-mk-1", customerName: "Ana", customerPhone: "43988880001", itemsText: "2x Burger Mk", subtotalCents: 6000 });
  mk = await call("getMarketing", { storeId: loja.id });
  if (mk.abandonedCarts.length !== 1 || mk.abandonedCarts[0].subtotalCents !== 6000) throw new Error(`carrinho: ${JSON.stringify(mk.abandonedCarts)}`);
  // outra loja não mexe no carrinho; recuperado sai da lista
  const outra = await call("createStore", { name: "Loja Mk Outra", email: `mk2-${stamp}@exemplo.com`, taxId: "99900055566", whatsapp: `43977${String(Date.now() % 1000000).padStart(6, "0")}`, createdByOwner: false });
  const isoErr = await callExpectError("setAbandonedCartStatus", { storeId: outra.id, id: mk.abandonedCarts[0].id, status: "descartado" });
  if (!/não encontrado/.test(isoErr)) throw new Error(`isolamento carrinho: ${isoErr}`);
  await call("setAbandonedCartStatus", { storeId: loja.id, id: mk.abandonedCarts[0].id, status: "recuperado" });
  mk = await call("getMarketing", { storeId: loja.id });
  if (mk.abandonedCarts.length !== 0) throw new Error("recuperado continuou na lista");
  // convertido ao fechar pedido
  await call("trackAbandonedCart", { storeId: loja.id, deviceKey: "dev-mk-2", customerName: "Beto", customerPhone: "43988880002", itemsText: "1x Burger Mk", subtotalCents: 3000 });
  await call("trackAbandonedCart", { storeId: loja.id, deviceKey: "dev-mk-2", converted: true });
  mk = await call("getMarketing", { storeId: loja.id });
  if (mk.abandonedCarts.length !== 0) throw new Error("convertido continuou na lista");
  // cupom bônus criado pela tela vale no checkout (3000 - 10% = 2700)
  await call("saveCoupon", { storeId: loja.id, code: "BEMVINDO10", discountType: "percent", discountValue: 1000, minOrderCents: 0, active: true });
  const o1 = await call("placeOrder", { storeId: loja.id, customerName: "Ana", customerPhone: "43988880001", address: "Rua A, 10 — Centro", paymentMethod: "Pix", couponCode: "BEMVINDO10", lines: [{ itemId: item.id, qty: 1 }] });
  if (o1.totalCents !== 2700) throw new Error(`bônus no checkout: ${o1.totalCents}`);
  const o2 = await call("placeOrder", { storeId: loja.id, customerName: "Beto", customerPhone: "43988880002", address: "Rua B, 20 — Centro", paymentMethod: "Pix", couponCode: "", lines: [{ itemId: item.id, qty: 1 }] });
  await call("updateOrderStatus", { orderId: o2.orderId, status: "cancelado" });
  // sorteio: só quem pediu (Ana), cancelado fora; histórico gravado
  const draw = await call("drawRaffle", { storeId: loja.id, prize: "1 lanche grátis", periodDays: 30 });
  if (draw.participants !== 1 || draw.winnerPhone !== "43988880001") throw new Error(`sorteio: ${JSON.stringify(draw)}`);
  mk = await call("getMarketing", { storeId: loja.id });
  if (mk.settings.raffleHistory.length !== 1 || mk.settings.raffleHistory[0].prize !== "1 lanche grátis") throw new Error(`histórico sorteio: ${JSON.stringify(mk.settings.raffleHistory)}`);
  const emptyDraw = await callExpectError("drawRaffle", { storeId: outra.id, prize: "Nada", periodDays: 30 });
  if (!/Nenhum cliente/.test(emptyDraw)) throw new Error(`sorteio vazio: ${emptyDraw}`);
  // cadastro: aniversário + embaixador; editar cliente de outra loja recusa
  const cust = await call("saveCustomer", { storeId: loja.id, name: "Ana", phone: "43988880001", birthday: "1990-12-13", isAmbassador: true });
  const customers = await call("listCustomers", { storeId: loja.id });
  const ana = customers.customers.find((c) => c.id === cust.id);
  if (!ana || !ana.isAmbassador || ana.birthday !== "1990-12-13") throw new Error(`cadastro: ${JSON.stringify(ana)}`);
  const custIso = await callExpectError("saveCustomer", { id: cust.id, storeId: outra.id, name: "Invadida" });
  if (!/não encontrado/.test(custIso)) throw new Error(`isolamento cliente: ${custIso}`);
  return "config salva/limpa, carrinho registra/atualiza/recupera/converte com isolamento, bônus vale no checkout, sorteio só quem pediu + histórico, aniversário/embaixador";
});

await check("suporte/mensalidade: dono configura financeiro, horários, FAQ e bug; PIX da plataforma só p/ dono", async () => {
  await call("savePlatformSettings", { adminToken, entries: [
    { key: "finance_whatsapp", value: "43911110001" },
    { key: "commercial_whatsapp", value: "43911110002" },
    { key: "support_whatsapp", value: "43911110003" },
    { key: "support_hours", value: "Segunda a sábado, das 9h às 18h" },
    { key: "support_hours_2", value: "Domingo, das 9h às 13h" },
    { key: "bug_reward_text", value: "Achou um BUG? Ganhe $" },
    { key: "faq_text", value: "Como recebo pedidos?\nPelo cardápio da loja.\n\nQuando vence a mensalidade?\nDia 10, bloqueio dia 13." },
    { key: "news_group_url", value: "https://chat.whatsapp.com/teste-novidades" },
    { key: "stores_group_url", value: "https://chat.whatsapp.com/teste-lojistas" },
  ] });
  const pub = await call("getPlatformSettings", {});
  const st = pub.settings;
  if (st.finance_whatsapp !== "43911110001" || st.commercial_whatsapp !== "43911110002" || st.support_whatsapp !== "43911110003") throw new Error(`contatos: ${JSON.stringify(st)}`);
  if (!/9h às 18h/.test(st.support_hours) || !/Domingo/.test(st.support_hours_2) || !/BUG/.test(st.bug_reward_text)) throw new Error(`horários/bug: ${JSON.stringify(st)}`);
  if (!/Como recebo pedidos/.test(st.faq_text) || !/dia 13/.test(st.faq_text)) throw new Error(`faq: ${st.faq_text}`);
  if (!/novidades/.test(st.news_group_url) || !/lojistas/.test(st.stores_group_url)) throw new Error(`grupos: ${JSON.stringify(st)}`);
  if ("platform_pix_key" in st || "platform_pix_name" in st) throw new Error("PIX da plataforma vazou sem sessão do dono");
  const semDono = await callExpectError("savePlatformSettings", { entries: [{ key: "finance_whatsapp", value: "43999999999" }] });
  if (!/dono|senha/i.test(semDono)) throw new Error(`salvar sem dono: ${semDono}`);
  const depois = await call("getPlatformSettings", {});
  if (depois.settings.finance_whatsapp !== "43911110001") throw new Error("financeiro mudou sem dono");
  return "financeiro/comercial/suporte, horários 1/2, FAQ, bug e grupos configuráveis pelo dono; PIX oculto; salvar sem dono recusa";
});

await check("sugestões/atualizações: dono publica novidade datada, lojista sugere e dono responde", async () => {
  const semDonoUpd = await callExpectError("savePlatformUpdate", { title: "Novidade pirata", body: "x", publishedDate: "2026-12-13", active: true });
  if (!/dono|senha/i.test(semDonoUpd)) throw new Error(`publicar sem dono: ${semDonoUpd}`);
  const badDate = await callExpectError("savePlatformUpdate", { adminToken, title: "Data errada", publishedDate: "13/12/2026" });
  if (!/data/i.test(badDate)) throw new Error(`data inválida: ${badDate}`);
  const upd = await call("savePlatformUpdate", { adminToken, title: `Novidade teste ${stamp}`, body: "✅ Item um;\n✅ Item dois;", publishedDate: "2026-12-13", active: true });
  const oculta = await call("savePlatformUpdate", { adminToken, title: `Oculta teste ${stamp}`, body: "não mostrar", publishedDate: "2026-12-14", active: false });
  const pub = await call("listPlatformUpdates", {});
  const mine = pub.updates.find((u) => u.id === upd.id);
  if (!mine || mine.publishedDate !== "2026-12-13" || !/Item um/.test(mine.body)) throw new Error(`novidade pública: ${JSON.stringify(mine)}`);
  if (pub.updates.some((u) => u.id === oculta.id)) throw new Error("novidade oculta vazou para o lojista");
  const ownerList = await call("listPlatformUpdates", { adminToken });
  if (!ownerList.updates.some((u) => u.id === oculta.id && !u.active)) throw new Error("dono não vê a novidade oculta para editar");
  await call("savePlatformUpdate", { adminToken, id: upd.id, title: `Novidade teste ${stamp} editada`, body: "texto novo", publishedDate: "2026-12-12", active: true });
  const pub2 = await call("listPlatformUpdates", {});
  if (!/editada/.test(pub2.updates.find((u) => u.id === upd.id)?.title ?? "")) throw new Error("edição da novidade não refletiu");

  const loja = await call("createStore", { name: "Loja Sugestão Teste", email: `sg-${stamp}@exemplo.com`, taxId: "99900077788", whatsapp: `43988${String(Date.now() % 1000000).padStart(6, "0")}`, createdByOwner: false });
  const outra = await call("createStore", { name: "Loja Sugestão Outra", email: `sg2-${stamp}@exemplo.com`, taxId: "99900088899", whatsapp: `43999${String(Date.now() % 1000000).padStart(6, "0")}`, createdByOwner: false });
  const sug = await call("sendSuggestion", { storeId: loja.id, category: "Nova função", message: `Quero relatório por motoboy ${stamp}` });
  const vazia = await callExpectError("sendSuggestion", { storeId: loja.id, category: "Sugestão", message: "  " });
  if (!vazia) throw new Error("sugestão vazia aceita");
  const minhas = await call("listMySuggestions", { storeId: loja.id });
  if (!minhas.suggestions.some((x) => x.id === sug.id && x.status === "nova")) throw new Error(`minhas: ${JSON.stringify(minhas)}`);
  const daOutra = await call("listMySuggestions", { storeId: outra.id });
  if (daOutra.suggestions.some((x) => x.id === sug.id)) throw new Error("sugestão vazou para outra loja");
  const semDonoList = await callExpectError("listSuggestionsOwner", {});
  if (!/dono|senha/i.test(semDonoList)) throw new Error(`listar sem dono: ${semDonoList}`);
  const ownerSugs = await call("listSuggestionsOwner", { adminToken });
  const seen = ownerSugs.suggestions.find((x) => x.id === sug.id);
  if (!seen || seen.storeName !== "Loja Sugestão Teste" || ownerSugs.newCount < 1) throw new Error(`dono vê: ${JSON.stringify(seen)} novas=${ownerSugs.newCount}`);
  const semDonoReply = await callExpectError("replySuggestion", { id: sug.id, reply: "resposta pirata" });
  if (!/dono|senha/i.test(semDonoReply)) throw new Error(`responder sem dono: ${semDonoReply}`);
  await call("replySuggestion", { adminToken, id: sug.id, reply: "Boa ideia, entra na próxima atualização!" });
  const depois = await call("listMySuggestions", { storeId: loja.id });
  const answered = depois.suggestions.find((x) => x.id === sug.id);
  if (!answered || answered.status !== "respondida" || !/Boa ideia/.test(answered.ownerReply) || !answered.repliedAt) throw new Error(`resposta p/ loja: ${JSON.stringify(answered)}`);
  await call("deletePlatformUpdate", { adminToken, id: upd.id });
  await call("deletePlatformUpdate", { adminToken, id: oculta.id });
  const pub3 = await call("listPlatformUpdates", {});
  if (pub3.updates.some((u) => u.id === upd.id)) throw new Error("novidade excluída continua visível");
  return "novidade datada publica/edita/oculta/exclui só pelo dono; sugestão isolada por loja; dono lista e responde; loja vê a resposta";
});

await check("topo do painel: Fechar Delivery/MaiaFood+iFood/Tudo e Agendar Fechamento com efeito real", async () => {
  const loja = await call("createStore", { name: "Loja Fechamento Teste", email: `fc-${stamp}@exemplo.com`, taxId: "99900066677", whatsapp: `43977${String(Date.now() % 1000000).padStart(6, "0")}`, createdByOwner: false });
  const cat = await call("saveCategory", { storeId: loja.id, name: "Teste" });
  const item = await call("saveItem", { storeId: loja.id, categoryId: cat.id, name: "Item Fechamento", priceCents: 2000 });
  const online = (orderType) => call("placeOrder", { storeId: loja.id, orderType, customerName: "Cliente Fecha", customerPhone: "43999999999", address: orderType === "delivery" ? "Rua Teste, 1" : "", paymentMethod: "Pix", lines: [{ itemId: item.id, qty: 1 }] });
  const onlineErr = (orderType) => callExpectError("placeOrder", { storeId: loja.id, orderType, customerName: "Cliente Fecha", customerPhone: "43999999999", address: orderType === "delivery" ? "Rua Teste, 1" : "", paymentMethod: "Pix", lines: [{ itemId: item.id, qty: 1 }] });
  const manual = (orderType, source = "balcao") => call("createManualOrder", { storeId: loja.id, customerName: "Cliente PDV Fecha", paymentMethod: "Pix", orderType, source, lines: [{ itemId: item.id, qty: 1 }] });
  const manualErr = (orderType, source = "balcao") => callExpectError("createManualOrder", { storeId: loja.id, customerName: "Cliente PDV Fecha", paymentMethod: "Pix", orderType, source, lines: [{ itemId: item.id, qty: 1 }] });
  const channels = (a) => call("setStoreChannels", { storeId: loja.id, ...a });
  const storeNow = async () => (await call("listStores", {})).stores.find((x) => x.id === loja.id);

  // Fechar Delivery: delivery recusa (online e PDV), retirada/mesa continuam
  await channels({ isOpen: true, deliveryOpen: false, onlineOpen: true, ifoodOpen: true });
  if (!/delivery.*está fechado/i.test(await onlineErr("delivery"))) throw new Error("online delivery não recusou");
  if (!/delivery.*está fechado/i.test(await manualErr("delivery"))) throw new Error("PDV delivery não recusou");
  await online("retirada"); await manual("mesa");
  // Fechar MaiaFood+iFood: online e iFood recusam, PDV mesa/retirada continua
  await channels({ isOpen: true, deliveryOpen: true, onlineOpen: false, ifoodOpen: false });
  if (!/MaiaFood|não está recebendo pedidos/i.test(await onlineErr("retirada"))) throw new Error("online não recusou com MaiaFood fechado");
  if (!/iFood está fechado/i.test(await manualErr("delivery", "ifood"))) throw new Error("iFood não recusou");
  await manual("retirada");
  let st = await storeNow();
  if (st.onlineOpen || st.ifoodOpen || !st.isOpen) throw new Error(`canais plataformas: ${JSON.stringify({ o: st.onlineOpen, i: st.ifoodOpen, open: st.isOpen })}`);
  // Agendar fechamento valendo agora (delivery) e reabertura no passado de janela encerrada
  const past = new Date(Date.now() - 3600e3).toISOString(); const future = new Date(Date.now() + 3600e3).toISOString();
  await channels({ isOpen: true, deliveryOpen: true, onlineOpen: true, ifoodOpen: true, scheduledCloseAt: past, scheduledReopenAt: future, scheduledCloseScope: "delivery" });
  st = await storeNow();
  if (!st.scheduledCloseActive || st.deliveryOpen) throw new Error(`agendado ativo: ${JSON.stringify({ a: st.scheduledCloseActive, d: st.deliveryOpen })}`);
  if (!/delivery.*está fechado/i.test(await onlineErr("delivery"))) throw new Error("agendamento não bloqueou delivery");
  await online("retirada");
  const badWindow = await callExpectError("setStoreChannels", { storeId: loja.id, isOpen: true, deliveryOpen: true, scheduledCloseAt: future, scheduledReopenAt: past, scheduledCloseScope: "tudo" });
  if (!/reabertura/i.test(badWindow)) throw new Error(`janela inválida: ${badWindow}`);
  // Janela já encerrada: volta sozinho
  await channels({ isOpen: true, deliveryOpen: true, onlineOpen: true, ifoodOpen: true, scheduledCloseAt: new Date(Date.now() - 7200e3).toISOString(), scheduledReopenAt: past, scheduledCloseScope: "tudo" });
  st = await storeNow();
  if (st.scheduledCloseActive || !st.isOpen) throw new Error("janela encerrada não reabriu sozinha");
  await online("delivery");
  // Fechar Tudo: nada entra; Abrir Tudo volta
  await channels({ isOpen: false, deliveryOpen: false, onlineOpen: false, ifoodOpen: false, clearScheduledClose: true });
  if (!/fechada|não está recebendo pedidos/i.test(await onlineErr("retirada"))) throw new Error("tudo fechado: online passou");
  if (!/Fechar Tudo/i.test(await manualErr("mesa"))) throw new Error("tudo fechado: PDV mesa passou");
  await channels({ isOpen: true, deliveryOpen: true, onlineOpen: true, ifoodOpen: true, clearScheduledClose: true });
  await online("delivery");
  return "delivery/plataformas/tudo recusam no servidor, mesa/retirada continuam, agendamento vale na janela e reabre sozinho";
});


await check("horarios: virando a madrugada fecha/abre de verdade no servidor", async () => {
  const loja = await call("createStore", { name: "Loja Horario Teste", email: `hr-${stamp}@exemplo.com`, taxId: "99900100011", whatsapp: `43911${String(Date.now() % 1000000).padStart(6, "0")}`, createdByOwner: false });
  const cat = await call("saveCategory", { storeId: loja.id, name: "Teste" });
  const item = await call("saveItem", { storeId: loja.id, categoryId: cat.id, name: "Item Horario", priceCents: 2000 });
  const st0 = (await call("listStores", {})).stores.find((x) => x.id === loja.id);
  const saveHours = (openingHoursJson) => call("updateStoreSettingsFull", { storeId: loja.id, name: st0.name, description: "", whatsapp: st0.whatsapp, email: st0.email, taxId: st0.taxId, address: "", hours: "", deliveryFeeCents: 0, minOrderCents: 0, isOpen: true, pixKey: "", paymentMethods: "Pix", prepTimeMin: 30, deliveryTimeMin: 45, deliveryRadiusKm: 5, neighborhoodFees: "", autoPrint: false, printerName: "", openingHoursJson, scheduledPause: "", loyaltyEnabled: false, cashbackPercent: 5 });
  const storeNow = async () => (await call("listStores", {})).stores.find((x) => x.id === loja.id);
  const DAYS = ["Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado", "Domingo"];
  const fmt = (m) => `${String(Math.floor(((m % 1440) + 1440) % 1440 / 60)).padStart(2, "0")}:${String(((m % 60) + 60) % 60).padStart(2, "0")}`;
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
  const nowMin = (Number(parts.find((x) => x.type === "hour").value) % 24) * 60 + Number(parts.find((x) => x.type === "minute").value);
  const allDays = (range) => JSON.stringify(Object.fromEntries(DAYS.map((d) => [d, range])));
  const online = () => call("placeOrder", { storeId: loja.id, orderType: "retirada", customerName: "Cliente Horario", customerPhone: "43999999999", address: "", paymentMethod: "Pix", lines: [{ itemId: item.id, qty: 1 }] });
  // Janela que comeca daqui a 2h: agora esta fora do horario
  await saveHours(allDays(`${fmt(nowMin + 120)}-${fmt(nowMin + 180)}`));
  let st = await storeNow();
  if (st.isOpen || st.hoursOpen !== false || !st.manualIsOpen) throw new Error(`fora do horario deveria fechar p/ cliente: ${JSON.stringify({ o: st.isOpen, h: st.hoursOpen, m: st.manualIsOpen })}`);
  if (!/fora do horário de funcionamento/i.test(await callExpectError("placeOrder", { storeId: loja.id, orderType: "retirada", customerName: "Cliente Horario", customerPhone: "43999999999", address: "", paymentMethod: "Pix", lines: [{ itemId: item.id, qty: 1 }] }))) throw new Error("pedido online fora do horario nao recusou com a mensagem certa");
  // PDV manual do lojista continua lancando fora do horario
  await call("createManualOrder", { storeId: loja.id, customerName: "Cliente PDV Horario", paymentMethod: "Pix", orderType: "mesa", source: "balcao", lines: [{ itemId: item.id, qty: 1 }] });
  // Janela cobrindo agora (vira a madrugada quando o teste roda perto da meia-noite)
  await saveHours(allDays(`${fmt(nowMin - 60)}-${fmt(nowMin + 60)}`));
  st = await storeNow();
  if (!st.isOpen || st.hoursOpen !== true) throw new Error(`dentro do horario deveria abrir: ${JSON.stringify({ o: st.isOpen, h: st.hoursOpen, label: st.hoursLabel })}`);
  await online();
  // Formato invalido recusa com erro claro; 18h-3h normaliza p/ 18:00-03:00
  const bad = await callExpectError("updateStoreSettingsFull", { storeId: loja.id, name: st0.name, description: "", whatsapp: st0.whatsapp, email: st0.email, taxId: st0.taxId, address: "", hours: "", deliveryFeeCents: 0, minOrderCents: 0, isOpen: true, pixKey: "", paymentMethods: "Pix", prepTimeMin: 30, deliveryTimeMin: 45, deliveryRadiusKm: 5, neighborhoodFees: "", autoPrint: false, printerName: "", openingHoursJson: allDays("25:00-26:00"), scheduledPause: "", loyaltyEnabled: false, cashbackPercent: 5 });
  if (!/inválido/i.test(bad)) throw new Error(`horario invalido: ${bad}`);
  await saveHours(allDays("18h-3h"));
  st = await storeNow();
  if (!st.hoursLabel.includes("18:00–03:00")) throw new Error(`label madrugada: ${st.hoursLabel}`);
  return `fora do horario fecha online (PDV manual segue), dentro abre, invalido recusa, 18h-3h vira ${st.hoursLabel}`;
});


await check("agente impressora: pareamento, fila automatica sem duplicar, erro/retry, revogacao e isolamento", async () => {
  const loja = await call("createStore", { name: "Loja Impressora Teste", email: `imp-${stamp}@exemplo.com`, taxId: "99900200022", whatsapp: `43912${String(Date.now() % 1000000).padStart(6, "0")}`, createdByOwner: false });
  const cat = await call("saveCategory", { storeId: loja.id, name: "Teste" });
  const item = await call("saveItem", { storeId: loja.id, categoryId: cat.id, name: "Lanche Impressora", priceCents: 3000 });
  const st0 = (await call("listStores", {})).stores.find((x) => x.id === loja.id);
  const setAutoPrint = (autoPrint) => call("updateStoreSettingsFull", { storeId: loja.id, name: st0.name, description: "", whatsapp: st0.whatsapp, email: st0.email, taxId: st0.taxId, address: "", hours: "", deliveryFeeCents: 0, minOrderCents: 0, isOpen: true, pixKey: "", paymentMethods: "Pix", prepTimeMin: 30, deliveryTimeMin: 45, deliveryRadiusKm: 5, neighborhoodFees: "", autoPrint, printerName: "", openingHoursJson: st0.openingHoursJson, scheduledPause: "", loyaltyEnabled: false, cashbackPercent: 5 });
  const online = () => call("placeOrder", { storeId: loja.id, orderType: "retirada", customerName: "Cliente Impressora", customerPhone: "43999999999", address: "", paymentMethod: "Pix", lines: [{ itemId: item.id, qty: 1 }] });
  // Sem agente pareado, pedido com impressao automatica NAO acumula fila
  await setAutoPrint(true);
  const o0 = await online();
  let status = await call("getPrintAgentStatus", { storeId: loja.id });
  if (status.agents.length !== 0 || status.pending !== 0) throw new Error(`fila sem agente: ${JSON.stringify(status)}`);
  // Codigo errado recusa; codigo certo pareia uma vez so
  if (!/inválido ou vencido/i.test(await callExpectError("pairPrintAgent", { code: "ZZZZ-9999", agentName: "PC teste", printerLabel: "COM5" }))) throw new Error("codigo errado nao recusou");
  const pairing = await call("createPrintPairingCode", { storeId: loja.id });
  if (!/^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(pairing.code)) throw new Error(`formato do codigo: ${pairing.code}`);
  const agent = await call("pairPrintAgent", { code: pairing.code.toLowerCase(), agentName: "PC teste", printerLabel: "Bluetooth antiga na COM5" });
  if (!agent.token || agent.storeId !== loja.id) throw new Error("pareamento sem token/loja");
  if (!/inválido ou vencido/i.test(await callExpectError("pairPrintAgent", { code: pairing.code, agentName: "PC outro", printerLabel: "" }))) throw new Error("codigo reusado nao recusou");
  const hb = await call("printAgentHeartbeat", { token: agent.token, printerLabel: "Bluetooth antiga na COM5" });
  if (!hb.ok || hb.pending !== 0) throw new Error(`heartbeat: ${JSON.stringify(hb)}`);
  status = await call("getPrintAgentStatus", { storeId: loja.id });
  if (status.agents.length !== 1 || !status.agents[0].online) throw new Error("agente nao aparece online");
  // Pedido novo entra na fila sozinho, com comanda completa; reimprimir manual soma outra via
  const o1 = await online();
  status = await call("getPrintAgentStatus", { storeId: loja.id });
  if (status.pending !== 1 || status.recentJobs[0].orderId !== o1.orderId) throw new Error(`fila automatica: ${JSON.stringify(status.recentJobs)}`);
  await call("enqueuePrintJob", { storeId: loja.id, orderId: o1.orderId });
  const claimed = await call("claimPrintJobs", { token: agent.token, printerLabel: "Bluetooth antiga na COM5", limit: 5 });
  if (claimed.jobs.length !== 2) throw new Error(`claim esperava 2, veio ${claimed.jobs.length}`);
  if (!claimed.jobs[0].receiptText.includes("LANCHE IMPRESSORA") && !claimed.jobs[0].receiptText.includes("Lanche Impressora")) throw new Error(`comanda sem item: ${claimed.jobs[0].receiptText}`);
  if (!/TOTAL/.test(claimed.jobs[0].receiptText)) throw new Error("comanda sem total");
  // Erro aparece no painel e retry volta p/ fila; sucesso marca impresso
  await call("completePrintJob", { token: agent.token, jobId: claimed.jobs[0].id, ok: false, error: "Porta COM5 nao abriu (teste)" });
  status = await call("getPrintAgentStatus", { storeId: loja.id });
  if (status.failed !== 1 || !/COM5/.test(status.recentJobs.find((j) => j.id === claimed.jobs[0].id).lastError)) throw new Error("erro nao apareceu no status");
  await call("retryPrintJob", { storeId: loja.id, jobId: claimed.jobs[0].id });
  const claimed2 = await call("claimPrintJobs", { token: agent.token, printerLabel: "", limit: 5 });
  if (claimed2.jobs.length !== 1 || claimed2.jobs[0].id !== claimed.jobs[0].id || claimed2.jobs[0].attempts !== 2) throw new Error("retry nao voltou p/ fila");
  await call("completePrintJob", { token: agent.token, jobId: claimed2.jobs[0].id, ok: true, error: "" });
  await call("completePrintJob", { token: agent.token, jobId: claimed.jobs[1].id, ok: true, error: "" });
  if (!/já foi impressa/i.test(await callExpectError("retryPrintJob", { storeId: loja.id, jobId: claimed2.jobs[0].id }))) throw new Error("retry de impressa nao recusou");
  // Teste entra na fila; cancelar tira; outra loja nao mexe na fila desta
  const test = await call("enqueuePrintTest", { storeId: loja.id });
  await call("cancelPrintJob", { storeId: loja.id, jobId: test.jobId });
  const outra = await call("createStore", { name: "Loja Impressora Outra", email: `imp2-${stamp}@exemplo.com`, taxId: "99900300033", whatsapp: `43913${String(Date.now() % 1000000).padStart(6, "0")}`, createdByOwner: false });
  if (!/não encontrad/i.test(await callRawExpectError("enqueuePrintJob", { storeId: outra.id, orderId: o1.orderId }, { storeToken: outra.accessToken }))) throw new Error("isolamento: pedido de outra loja entrou na fila");
  if (!/não encontrad|outra loja/i.test(await callRawExpectError("retryPrintJob", { storeId: outra.id, jobId: test.jobId }, { storeToken: outra.accessToken }))) throw new Error("isolamento: retry de outra loja passou");
  // Revogar corta o token na hora
  await call("revokePrintAgent", { storeId: loja.id, agentId: agent.agentId });
  if (!/revogado|não reconhecido/i.test(await callExpectError("claimPrintJobs", { token: agent.token, printerLabel: "", limit: 5 }))) throw new Error("token revogado continuou valendo");
  status = await call("getPrintAgentStatus", { storeId: loja.id });
  if (status.agents.length !== 0) throw new Error("agente revogado continua listado");
  return `pareia 1x, pedido #${o1.orderId} entrou sozinho na fila, erro/retry/cancelar ok, revogacao corta o token`;
});



await check("minhas lojas: dono com varias lojas, marketplace por cidade e cidade padrao automatica no pedido", async () => {
  const wa = `43912${String(Date.now() % 1000000).padStart(6, "0")}`;
  const base = { name: "Burger Multi Teste", email: `multi-${stamp}@exemplo.com`, taxId: "10120230344", whatsapp: wa, password: "multi1234", segment: "Lanches / Hamburgueria", createdByOwner: false };
  const a = await call("createStore", { ...base, city: "Rolândia", state: "pr" });
  // Mesma marca, outra cidade, mesmo dono (mesmo e-mail/CPF/WhatsApp + mesma senha)
  const b = await call("createStore", { ...base, city: "São Paulo", state: "SP" });
  if (!b.slug.includes("sao-paulo")) throw new Error(`slug da 2a loja sem a cidade: ${b.slug}`);
  // Cadastro repetido da MESMA loja (mesmo nome + mesma cidade) recusa
  if (!/já está cadastrada/i.test(await callExpectError("createStore", { ...base, city: "rolandia", state: "PR" }))) throw new Error("duplicada mesma cidade nao recusou");
  // Outra loja no cadastro dele com senha errada recusa
  if (!/MESMA senha/i.test(await callExpectError("createStore", { ...base, city: "Cambé", state: "PR", password: "outrasenha" }))) throw new Error("senha errada do dono nao recusou");
  // UF invalida recusa
  if (!/UF/i.test(await callExpectError("createStore", { name: "Loja UF Teste", email: `uf-${stamp}@exemplo.com`, taxId: "20230340455", whatsapp: `43911${String(Date.now() % 1000000).padStart(6, "0")}`, city: "Rolândia", state: "XX", password: "multi1234", createdByOwner: false }))) throw new Error("UF invalida nao recusou");
  // Minhas lojas: as duas juntas, com cidade; login devolve as duas
  const mine = await call("listMyStores", { storeId: a.id });
  if (mine.total !== 2 || !mine.stores.some((x) => x.cityLabel === "Rolândia/PR") || !mine.stores.some((x) => x.cityLabel === "São Paulo/SP")) throw new Error(`listMyStores: ${JSON.stringify(mine.stores.map((x) => x.cityLabel))}`);
  const login = await call("loginStore", { identifier: base.email, password: "multi1234" });
  if (login.stores.length !== 2) throw new Error(`login devia listar 2 lojas: ${login.stores.length}`);
  // Marketplace por cidade: filtro nao mistura
  const all = (await call("listStores", {})).stores;
  const rolandia = all.filter((x) => x.approvalStatus === "aprovada" && x.city === "Rolândia");
  if (!rolandia.some((x) => x.id === a.id) || rolandia.some((x) => x.id === b.id)) throw new Error("filtro de cidade misturou lojas");
  const bySlug = await call("getStoreBySlug", { slug: b.slug });
  if (!bySlug.found || bySlug.storeId !== b.id || bySlug.cityLabel !== "São Paulo/SP") throw new Error(`link direto 2a loja: ${JSON.stringify(bySlug)}`);
  // Abertura sem cidade/UF recusa (cidade da loja é obrigatória na criação)
  if (!/cidade e a UF/i.test(await callExpectError("createStore", { name: "Loja Sem Cidade", email: `semcidade-${stamp}@exemplo.com`, taxId: "30340450566", whatsapp: `43910${String(Date.now() % 1000000).padStart(6, "0")}`, city: "", state: "", password: "multi1234", createdByOwner: false }))) throw new Error("loja sem cidade nao recusou");
  // Cidade da abertura já é entrega padrão automática, sem recadastro
  let auto = await call("getStoreCities", { storeId: a.id });
  const padrao = auto.cities.find((c) => c.isDefault);
  if (!padrao || padrao.label !== "Rolândia/PR" || !padrao.active) throw new Error(`padrao automatica: ${JSON.stringify(auto.cities)}`);
  const autoB = await call("getStoreCities", { storeId: b.id });
  if (!autoB.cities.some((c) => c.isDefault && c.label === "São Paulo/SP")) throw new Error(`padrao 2a loja: ${JSON.stringify(autoB.cities)}`);
  if (!/padrão automática/i.test(await callExpectError("deleteStoreCity", { id: padrao.id, storeId: a.id }))) throw new Error("excluir padrao nao recusou");
  // Sem tela de Multi Cidades: padrao automatica vale sem ativar nada (enabled=false)
  if (auto.enabled) throw new Error("loja nova nao devia nascer com toggle ligado");
  const c1 = await call("saveStoreCity", { id: padrao.id, storeId: a.id, name: "Rolândia", state: "PR", deliveryFeeCents: 700, minOrderCents: 2000, deliveryTimeMin: 40 });
  const c2 = await call("saveStoreCity", { storeId: a.id, name: "Cambé", state: "PR" });
  if (!/já está cadastrada/i.test(await callExpectError("saveStoreCity", { storeId: a.id, name: "rolandia", state: "PR" }))) throw new Error("cidade duplicada nao recusou");
  if (!/não encontrad|outra loja/i.test(await callRawExpectError("deleteStoreCity", { id: c1.id, storeId: b.id }, { storeToken: b.accessToken }))) throw new Error("isolamento: excluir cidade de outra loja passou");
  await call("deleteStoreCity", { id: c2.id, storeId: a.id });
  let cities = await call("getStoreCities", { storeId: a.id });
  if (cities.cities.length !== 1 || cities.deletedCities.length !== 1) throw new Error(`cadastradas/excluidas: ${JSON.stringify(cities)}`);
  await call("restoreStoreCity", { id: c2.id, storeId: a.id });
  await call("deleteStoreCity", { id: c2.id, storeId: a.id });
  await call("purgeStoreCity", { id: c2.id, storeId: a.id });
  cities = await call("getStoreCities", { storeId: a.id });
  if (cities.deletedCities.length !== 0) throw new Error("apagar de vez nao apagou");
  // Pedido: sem escolher cidade usa a padrão automática; abaixo do minimo recusa; com cidade usa taxa dela
  const cat = await call("saveCategory", { storeId: a.id, name: "Multi" });
  const item = await call("saveItem", { storeId: a.id, categoryId: cat.id, name: "Burger Multi", priceCents: 1500 });
  const orderArgs = { storeId: a.id, orderType: "delivery", customerName: "Cliente Multi", customerPhone: "43999999999", address: "Rua Teste, 123 — Centro", paymentMethod: "Pix", lines: [{ itemId: item.id, qty: 2 }] };
  const placedPadrao = await call("placeOrder", orderArgs);
  if (placedPadrao.totalCents !== 3000 + 700) throw new Error(`pedido na padrao automatica: ${placedPadrao.totalCents}`);
  if (!/mínimo para entrega em Rolândia\/PR/i.test(await callExpectError("placeOrder", { ...orderArgs, deliveryCityId: c1.id, lines: [{ itemId: item.id, qty: 1 }] }))) throw new Error("minimo da cidade nao recusou");
  const placed = await call("placeOrder", { ...orderArgs, deliveryCityId: c1.id });
  if (placed.totalCents !== 3000 + 700) throw new Error(`total com taxa da cidade: ${placed.totalCents}`);
  const orders = await call("listOrders", { storeId: a.id });
  const mineOrder = orders.orders.find((o) => o.id === placed.orderId);
  if (!mineOrder || mineOrder.deliveryCity !== "Rolândia/PR") throw new Error(`cidade no pedido: ${mineOrder?.deliveryCity}`);
  // Toggle antigo desligado nao muda nada: padrao automatica continua valendo
  await call("setMultiCityEnabled", { storeId: a.id, enabled: false });
  const placed2 = await call("placeOrder", orderArgs);
  if (placed2.totalCents !== 3000 + 700) throw new Error(`pedido padrao sem toggle: ${placed2.totalCents}`);
  return `2 lojas do mesmo dono (${a.slug} + ${b.slug}), cidade no pedido com taxa R$ 7,00`;
});



await check("pix automatico: lojista conecta sozinho, pedido so libera depois de pago, expira/cancela devolve estoque", async () => {
  const health = await (await fetch(`${BASE}/healthz`)).json();
  if (health.paymentProvider !== "stub") return `pulado (provedor=${health.paymentProvider}, rode com PAYMENT_PROVIDER=stub)`;
  const loja = await call("createStore", { name: "Loja Pix Teste", email: `pix-${stamp}@exemplo.com`, taxId: "99900400044", whatsapp: `43914${String(Date.now() % 1000000).padStart(6, "0")}`, city: "Rolândia", state: "PR", createdByOwner: false });
  const cat = await call("saveCategory", { storeId: loja.id, name: "Teste" });
  const item = await call("saveItem", { storeId: loja.id, categoryId: cat.id, name: "Lanche Pix", priceCents: 5000, stock: 5, stockControlled: true });
  const orderArgs = { storeId: loja.id, orderType: "retirada", customerName: "Cliente Pix", customerPhone: "43999999999", address: "", paymentMethod: "Pix", lines: [{ itemId: item.id, qty: 1 }] };
  const stockOf = async () => (await call("getMenu", { storeId: loja.id })).categories.flatMap((c) => c.items).find((i) => i.id === item.id).stock;
  // Sem conectar: Pix segue manual e o pedido entra no painel como antes
  let st = await call("getMercadoPagoStatus", { storeId: loja.id });
  if (st.connected || !st.platformConfigured) throw new Error(`status inicial: ${JSON.stringify(st)}`);
  const manual = await call("placeOrder", orderArgs);
  if (manual.pix || manual.paymentStatus) throw new Error(`sem conexao devia ser manual: ${JSON.stringify(manual)}`);
  await call("updateOrderStatus", { orderId: manual.orderId, status: "cancelado", refusalReason: "teste" });
  // Lojista conecta sozinho (stub simula o OAuth) e o Pix automatico liga
  const conn = await call("startMercadoPagoConnect", { storeId: loja.id });
  if (!conn.connected) throw new Error(`conectar stub: ${JSON.stringify(conn)}`);
  st = await call("getMercadoPagoStatus", { storeId: loja.id });
  if (!st.connected || !st.enabled) throw new Error(`status conectado: ${JSON.stringify(st)}`);
  const menuStore = (await call("getMenu", { storeId: loja.id })).store;
  if (!menuStore.mpPixConnected || !menuStore.mpPixEnabled) throw new Error("cardapio nao sabe do Pix automatico");
  if (JSON.stringify(menuStore).includes("stub-seller-token")) throw new Error("token do lojista vazou para o cardapio");
  // Pedido Pix: QR/copia-e-cola, aguardando, FORA do painel e dos contadores
  const placed = await call("placeOrder", orderArgs);
  if (!placed.pix?.pixCode || placed.paymentStatus !== "aguardando") throw new Error(`pedido Pix sem cobranca: ${JSON.stringify(placed)}`);
  let orders = await call("listOrders", { storeId: loja.id });
  if (orders.orders.some((o) => o.id === placed.orderId) || orders.counts.novo !== 0) throw new Error("pedido aguardando Pix apareceu no painel");
  let pixSt = await call("getOrderPixStatus", { orderId: placed.orderId, phone: "43999999999" });
  if (pixSt.status !== "aguardando_pagamento" || !pixSt.pixCode) throw new Error(`status Pix: ${JSON.stringify(pixSt)}`);
  const track = await call("getOrderStatus", { orderId: placed.orderId, phone: "43999999999" });
  if (track.status !== "aguardando_pagamento") throw new Error(`acompanhamento: ${track.status}`);
  if ((await stockOf()) !== 3) throw new Error(`estoque devia baixar na criacao: ${await stockOf()}`);
  // Webhook com segredo errado recusa; pago libera para o painel ja pago
  await callExpectError("paymentWebhook", { provider: "stub", chargeId: placed.pix.chargeId, status: "paid", secret: "errado" });
  const wh = await call("paymentWebhook", { provider: "stub", chargeId: placed.pix.chargeId, status: "paid", secret: process.env.PAYMENT_WEBHOOK_SECRET ?? "teste-webhook" });
  if (!wh.paid || wh.orderId !== placed.orderId) throw new Error(`webhook pago: ${JSON.stringify(wh)}`);
  orders = await call("listOrders", { storeId: loja.id });
  const released = orders.orders.find((o) => o.id === placed.orderId);
  if (!released || released.status !== "novo" || !released.paid || released.paymentStatus !== "pago") throw new Error(`liberado: ${JSON.stringify(released)}`);
  // Cliente desiste: cancela e devolve estoque
  const placed2 = await call("placeOrder", orderArgs);
  await call("cancelPixOrder", { orderId: placed2.orderId, phone: "43999999999" });
  pixSt = await call("getOrderPixStatus", { orderId: placed2.orderId, phone: "43999999999" });
  if (pixSt.status !== "cancelado" || pixSt.paymentStatus !== "cancelado") throw new Error(`cancelado: ${JSON.stringify(pixSt)}`);
  if ((await stockOf()) !== 3) throw new Error(`estoque nao devolveu no cancelamento: ${await stockOf()}`);
  // Expirado no provedor: cancela e devolve
  const placed3 = await call("placeOrder", orderArgs);
  await call("paymentWebhook", { provider: "stub", chargeId: placed3.pix.chargeId, status: "expired", secret: process.env.PAYMENT_WEBHOOK_SECRET ?? "teste-webhook" });
  pixSt = await call("getOrderPixStatus", { orderId: placed3.orderId, phone: "43999999999" });
  if (pixSt.status !== "cancelado" || pixSt.paymentStatus !== "expirado") throw new Error(`expirado: ${JSON.stringify(pixSt)}`);
  if ((await stockOf()) !== 3) throw new Error(`estoque nao devolveu na expiracao: ${await stockOf()}`);
  // Cartao continua na maquininha: entra direto, sem cobranca online
  const card = await call("placeOrder", { ...orderArgs, paymentMethod: "Cartão" });
  if (card.pix) throw new Error("cartao gerou cobranca online");
  orders = await call("listOrders", { storeId: loja.id });
  if (!orders.orders.some((o) => o.id === card.orderId && o.status === "novo")) throw new Error("pedido cartao nao entrou no painel");
  // Desligar volta ao Pix manual; desconectar tambem
  await call("setMercadoPagoPixEnabled", { storeId: loja.id, enabled: false });
  const off = await call("placeOrder", orderArgs);
  if (off.pix) throw new Error("desligado ainda gerou Pix automatico");
  await call("disconnectMercadoPago", { storeId: loja.id });
  st = await call("getMercadoPagoStatus", { storeId: loja.id });
  if (st.connected || st.enabled) throw new Error(`desconectado: ${JSON.stringify(st)}`);
  return `pedido #${placed.orderId} liberou so depois do webhook pago; cancelar/expirar devolveu estoque; cartao sem cobranca online`;
});


await check("equipe/permissoes: dono principal em todas as lojas, gerente so na dele sem financeiro/mensalidade", async () => {
  const wa = `43913${String(Date.now() % 1000000).padStart(6, "0")}`;
  const base = { name: "Burger Equipe Teste", email: `equipe-dono-${stamp}@exemplo.com`, taxId: "30340450566", whatsapp: wa, password: "dono1234", segment: "Lanches / Hamburgueria", createdByOwner: false };
  const a = await call("createStore", { ...base, city: "Rolândia", state: "PR" });
  const b = await call("createStore", { ...base, city: "Londrina", state: "PR" });
  const staffEmail = `gerente-${stamp}@exemplo.com`;
  // Sem a senha principal (ou com a errada) ninguem mexe na equipe
  if (!/equipe|dono/i.test(await callRawExpectError("listStoreStaff", { storeId: a.id }, {}))) throw new Error("listar equipe sem senha do dono passou");
  if (!/não confere/i.test(await callExpectError("saveStoreStaff", { storeId: a.id, ownerPassword: "errada123", name: "Gerente Teste", email: staffEmail, role: "gerente", password: "gerente123" }))) throw new Error("criar gerente com senha errada passou");
  // Gerente padrao: pedidos/config sim; financeiro/relatorios/mensalidade/equipe NAO
  const created = await call("saveStoreStaff", { storeId: a.id, ownerPassword: "dono1234", name: "Gerente Teste", email: staffEmail, phone: "43988887777", role: "gerente", password: "gerente123" });
  const perms = created.staff.permissions;
  for (const yes of ["pedidos", "pdv", "mesas", "caixa", "cardapio", "estoque", "configuracoes"]) if (!perms.includes(yes)) throw new Error(`gerente sem ${yes}: ${perms}`);
  for (const no of ["financeiro", "mensalidade", "relatorios", "equipe"]) if (perms.includes(no)) throw new Error(`gerente nasceu com ${no}: ${perms}`);
  if (JSON.stringify(created).includes("passwordHash") || JSON.stringify(created).includes("sessionTokenHash")) throw new Error("hash vazou na resposta da equipe");
  // Duplicado na mesma loja recusa; mesma pessoa na outra loja do dono pode (acesso separado)
  if (!/já tem acesso nesta loja/i.test(await callExpectError("saveStoreStaff", { storeId: a.id, ownerPassword: "dono1234", name: "Outro", email: staffEmail, role: "atendente", password: "outro123" }))) throw new Error("duplicado na loja nao recusou");
  const createdB = await call("saveStoreStaff", { storeId: b.id, ownerPassword: "dono1234", name: "Gerente Teste", email: staffEmail, role: "gerente", password: "gerente123" });
  // Login errado recusa; login certo com acesso em 2 lojas pede escolher a loja
  if (!/não confere/i.test(await callExpectError("loginStaff", { identifier: staffEmail, password: "errada123" }))) throw new Error("login equipe senha errada passou");
  const choices = await call("loginStaff", { identifier: staffEmail, password: "gerente123" });
  if (choices.access || choices.choices.length !== 2) throw new Error(`escolha de loja: ${JSON.stringify(choices)}`);
  const login = await call("loginStaff", { identifier: staffEmail, password: "gerente123", staffId: created.staff.id });
  if (!login.token || login.access.storeId !== a.id || login.access.permissions.includes("financeiro")) throw new Error(`login gerente: ${JSON.stringify(login.access)}`);
  const resumed = await call("resumeStaffSession", { staffId: created.staff.id, token: login.token });
  if (!resumed.access || resumed.access.storeId !== a.id) throw new Error("sessao do gerente nao reabriu na loja dele");
  // Sem permissao Equipe, ele nao lista a equipe; e o acesso dele nao abre a outra loja
  if (!/não liberou|equipe|dono/i.test(await callExpectError("listStoreStaff", { storeId: a.id, staffId: created.staff.id, staffToken: login.token }))) throw new Error("gerente sem permissao listou a equipe");
  if (!/outra loja|equipe|dono/i.test(await callExpectError("listStoreStaff", { storeId: b.id, staffId: created.staff.id, staffToken: login.token }))) throw new Error("gerente abriu equipe da outra loja");
  // Barreira do Eduardo (2026-12-16): financeiro/relatorios/mensalidade/Pix
  // sao SO do dono — nem o dono marcando libera p/ gerente; o resto fica.
  const freed = await call("saveStoreStaff", { id: created.staff.id, storeId: a.id, ownerPassword: "dono1234", name: "Gerente Teste", email: staffEmail, phone: "43988887777", role: "gerente", permissions: [...perms, "financeiro", "mensalidade", "relatorios"], active: true });
  for (const no of ["financeiro", "mensalidade", "relatorios"]) if (freed.staff.permissions.includes(no)) throw new Error(`barreira falhou: gerente ficou com ${no}`);
  for (const yes of ["pedidos", "pdv", "caixa", "cardapio", "estoque", "configuracoes"]) if (!freed.staff.permissions.includes(yes)) throw new Error(`outra ferramenta caiu junto: ${yes}`);
  const resumed2 = await call("resumeStaffSession", { staffId: created.staff.id, token: login.token });
  if (!resumed2.access || resumed2.access.permissions.some((x) => ["financeiro", "mensalidade", "relatorios"].includes(x))) throw new Error("sessao do gerente reabriu com financeiro");
  // Desativar derruba a sessao e o login; excluir some de vez
  await call("saveStoreStaff", { id: created.staff.id, storeId: a.id, ownerPassword: "dono1234", name: "Gerente Teste", email: staffEmail, phone: "43988887777", role: "gerente", permissions: freed.staff.permissions, active: false });
  const dead = await call("resumeStaffSession", { staffId: created.staff.id, token: login.token });
  if (dead.access) throw new Error("sessao continuou depois de desativar");
  await call("deleteStoreStaff", { id: created.staff.id, storeId: a.id, ownerPassword: "dono1234" });
  await call("deleteStoreStaff", { id: createdB.staff.id, storeId: b.id, ownerPassword: "dono1234" });
  const list = await call("listStoreStaff", { storeId: a.id, ownerPassword: "dono1234" });
  if (list.staff.length !== 0 || !list.canManage) throw new Error(`equipe apos excluir: ${JSON.stringify(list)}`);
  return "gerente sem financeiro/relatorios/mensalidade nem marcando (so dono), outras ferramentas normais, dono gerencia as 2 lojas";
});


await check("acompanhamento cliente 6h: entregue/cancelado some da tela do cliente, historico do lojista fica", async () => {
  const dbPath = process.env.MAIA_TEST_DB_PATH;
  if (!dbPath) return "sem MAIA_TEST_DB_PATH (rodar contra banco descartável para exercitar)";
  const mk = async (name) => (await call("placeOrder", { storeId, customerName: name, customerPhone: "43999999999", address: "Rua Teste, 6h", paymentMethod: "Pix", lines: [{ itemId, qty: 1 }] })).orderId;
  const delivered = await mk("Cliente Acompanhamento Entregue");
  await call("updateOrderStatus", { orderId: delivered, status: "entregue" });
  const cancelled = await mk("Cliente Acompanhamento Cancelado");
  await call("updateOrderStatus", { orderId: cancelled, status: "cancelado", refusalReason: "teste" });
  const recent = await mk("Cliente Acompanhamento Recente");
  await call("updateOrderStatus", { orderId: recent, status: "cancelado", refusalReason: "teste" });
  const active = await mk("Cliente Acompanhamento Andamento");
  // Recem-finalizado: cliente ainda ve, com prazo de ~6h.
  const fresh = await call("getOrderStatus", { orderId: recent, phone: "43999999999" });
  if (fresh.trackingExpired || !fresh.trackingVisibleUntil || fresh.lines.length === 0) throw new Error(`recem-cancelado tinha que estar visivel: ${JSON.stringify(fresh)}`);
  const freshHours = (new Date(fresh.trackingVisibleUntil).getTime() - new Date(fresh.finishedAt).getTime()) / 3600000;
  if (Math.abs(freshHours - 6) > 0.01) throw new Error(`prazo do acompanhamento nao e 6h: ${freshHours}`);
  // Envelhece a finalizacao p/ 7h atras direto no banco descartavel.
  const { Database } = await import("bun:sqlite");
  const sqlite = new Database(dbPath);
  const oldMs = Date.now() - 7 * 60 * 60 * 1000;
  sqlite.query("UPDATE orders SET created_at = ?, delivered_at = ?, finished_at = ? WHERE id = ?").run(oldMs, oldMs, oldMs, delivered);
  sqlite.query("UPDATE orders SET created_at = ?, finished_at = ? WHERE id = ?").run(oldMs, oldMs, cancelled);
  sqlite.query("UPDATE orders SET created_at = ? WHERE id = ?").run(oldMs, active);
  const stillThere = sqlite.query("SELECT COUNT(*) AS n FROM orders WHERE id IN (?, ?)").get(delivered, cancelled).n;
  sqlite.close();
  if (stillThere !== 2) throw new Error("pedido expirado p/ cliente foi apagado do banco");
  for (const [id, status] of [[delivered, "entregue"], [cancelled, "cancelado"]]) {
    const st = await call("getOrderStatus", { orderId: id, phone: "43999999999" });
    if (!st.trackingExpired || st.status !== status || st.lines.length !== 0 || st.totalCents !== 0 || st.deliveryCode !== "") {
      throw new Error(`pedido ${status} de 7h atras tinha que sumir do cliente sem detalhes: ${JSON.stringify(st)}`);
    }
  }
  // Em andamento antigo nunca some do acompanhamento.
  const activeSt = await call("getOrderStatus", { orderId: active, phone: "43999999999" });
  if (activeSt.trackingExpired || activeSt.lines.length === 0) throw new Error(`pedido em andamento sumiu do cliente: ${JSON.stringify(activeSt)}`);
  // Lojista continua vendo os dois no painel (historico intacto).
  const list = await call("listOrders", { storeId, limit: 200 });
  const ids = new Set(list.orders.map((o) => o.id));
  if (!ids.has(delivered) || !ids.has(cancelled)) throw new Error("pedido expirado p/ cliente sumiu do painel do lojista");
  return `entregue #${delivered} e cancelado #${cancelled} fora do cliente apos 6h, ainda no painel; em andamento #${active} continua`;
});

await check("cmv: insumos da ficha + rateio luz/gas/agua/aluguel/funcionarios, CMV % e preco sugerido", async () => {
  const loja = await call("createStore", {
    name: "Loja CMV Teste", email: `cmv-${stamp}@exemplo.com`, taxId: `9${String(Date.now() % 10000000000).padStart(10, "0")}`,
    whatsapp: `43988${String(Date.now() % 1000000).padStart(6, "0")}`,
    password: "senha-teste-123", segment: "Lanches / Hamburgueria", createdByOwner: false,
  });
  const cat = await call("saveCategory", { storeId: loja.id, name: "Lanches" });
  const item = await call("saveItem", { storeId: loja.id, categoryId: cat.id, name: "Lanche CMV", priceCents: 2000 });
  const semCusto = await call("saveItem", { storeId: loja.id, categoryId: cat.id, name: "Item Sem Ficha", priceCents: 1000 });
  const raw = await call("saveRawMaterial", { storeId: loja.id, name: "Insumo CMV", unit: "un", costCents: 300, stockMilli: null, minStockMilli: 0 });
  await call("saveItemRecipe", { itemId: item.id, storeId: loja.id, ingredients: [{ rawMaterialId: raw.id, quantityMilli: 2000 }] });
  // Fixos R$ 6.000/mes / 1.000 produtos = R$ 6,00 de rateio por produto.
  const saved = await call("saveCmv", { storeId: loja.id, settings: {
    luzCents: 45000, gasCents: 30000, aguaCents: 12000, aluguelCents: 150000,
    funcionariosCents: 300000, outrosCents: 63000, produtosMes: 1000, margemPercent: 30, ifoodPercent: 30,
  } });
  if (saved.fixedTotalCents !== 600000 || saved.overheadPerUnitCents !== 600) throw new Error(`rateio errado: ${JSON.stringify(saved)}`);
  const row = saved.items.find((i) => i.id === item.id);
  // Insumos R$ 6 (CMV 30% de R$ 20) + rateio R$ 6 = custo completo R$ 12, sobra R$ 8.
  if (!row || row.ingredientCostCents !== 600 || row.cmvPercent !== 30 || row.totalCostCents !== 1200 || row.profitCents !== 800) {
    throw new Error(`CMV do item errado: ${JSON.stringify(row)}`);
  }
  // Preco sugerido p/ sobrar 30%: 1200 / 0,70 = 1714,28 -> 1715.
  if (row.suggestedPriceCents !== 1715) throw new Error(`preco sugerido errado: ${row.suggestedPriceCents}`);
  // iFood taxa 30% + margem 30%: 1200 / (1-0,30-0,30) = R$ 30,00; a R$ 20 no
  // iFood sobra 2000*0,70-1200 = R$ 2,00.
  if (row.suggestedIfoodPriceCents !== 3000 || row.ifoodProfitCents !== 200) throw new Error(`preco iFood errado: ${JSON.stringify(row)}`);
  // Taxa 45% editavel: 1200 / (1-0,30-0,45) = R$ 48,00.
  const saved45 = await call("saveCmv", { storeId: loja.id, settings: { ...saved.settings, ifoodPercent: 45 } });
  const row45 = saved45.items.find((i) => i.id === item.id);
  if (saved45.settings.ifoodPercent !== 45 || row45.suggestedIfoodPriceCents !== 4800) throw new Error(`taxa iFood 45 errada: ${JSON.stringify(row45)}`);
  // Delivery/canal: embalagem R$1,50 + imposto 6% + pagamento 1% + meta 32%
  // + fechamento real (8k+27k-9k=26k; 26k/84k=31%).
  const savedCanal = await call("saveCmv", { storeId: loja.id, settings: { ...saved.settings,
    embalagemCents: 150, impostoPercent: 6, pagamentoPercent: 1, cmvMetaPercent: 32,
    estoqueInicialCents: 800000, comprasMesCents: 2700000, estoqueFinalCents: 900000, faturamentoMesCents: 8400000 } });
  const rowCanal = savedCanal.items.find((i) => i.id === item.id);
  if (!rowCanal || rowCanal.packagingCents !== 150 || rowCanal.totalCostCents !== 1350 || rowCanal.deliveryCmvPercent !== 37.5
    || rowCanal.contributionCents !== 1110 || rowCanal.ifoodContributionCents !== 530 || rowCanal.priceByMetaCents !== 2344
    || savedCanal.period.realCmvCents !== 2600000 || savedCanal.period.realPercent !== 31) {
    throw new Error(`CMV canal/real errado: ${JSON.stringify({ rowCanal, period: savedCanal.period })}`);
  }
  await call("saveCmv", { storeId: loja.id, settings: saved.settings });
  const sem = saved.items.find((i) => i.id === semCusto.id);
  if (!sem || sem.ingredientCostCents !== null || saved.itemsWithoutCost !== 1) throw new Error(`item sem ficha devia ficar sem custo: ${JSON.stringify(sem)}`);
  // Persistiu, sem campo travado: os valores antigos (agua/luz/gas/...)
  // viraram itens editaveis da lista, mesmo valor, campo antigo zerado.
  const got = await call("getCmv", { storeId: loja.id });
  const itemLuz = got.settings.custosExtras.find((c) => c.nome === "Luz / energia");
  if (got.settings.luzCents !== 0 || !itemLuz || itemLuz.valorCents !== 45000
    || got.settings.custosExtras.length !== 6 || got.settings.produtosMes !== 1000
    || got.fixedTotalCents !== 600000 || got.overheadPerUnitCents !== 600) {
    throw new Error(`CMV nao persistiu/nao converteu p/ lista: ${JSON.stringify(got.settings)}`);
  }
  // Valor antigo salvo nos campos travados (loja de antes da limpeza) e
  // preservado como item da lista: agua desligada continua fora da soma,
  // observacao da luz vai junto, total nao muda nem dobra.
  const savedToggle = await call("saveCmv", { storeId: loja.id, settings: { ...saved.settings,
    luzCents: 45000, gasCents: 30000, aguaCents: 12000, aluguelCents: 150000,
    funcionariosCents: 300000, outrosCents: 63000,
    custosDesativados: ["agua"], observacoes: { luz: "conta da loja" },
    custosExtras: [{ grupo: "Administrativo", nome: "Contador", valorCents: 12000, observacao: "", ativo: true },
      { grupo: "Utilidades", nome: "Internet", valorCents: 99900, observacao: "", ativo: false }] } });
  // 600000 - agua 12000 + contador 12000 = 600000; internet desligada fora.
  const aguaItem = savedToggle.settings.custosExtras.find((c) => c.nome === "Água");
  const luzItem = savedToggle.settings.custosExtras.find((c) => c.nome === "Luz / energia");
  if (savedToggle.fixedTotalCents !== 600000 || savedToggle.settings.aguaCents !== 0
    || !aguaItem || aguaItem.valorCents !== 12000 || aguaItem.ativo !== false
    || !luzItem || luzItem.observacao !== "conta da loja"
    || savedToggle.settings.custosExtras.length !== 8) {
    throw new Error(`conversao de custo fixo antigo p/ lista errada: ${JSON.stringify(savedToggle.settings)}`);
  }
  // Lista do lojista (tela Custos fixos, sem campo de cima): adicionar com
  // nome/valor proprios entra na soma e no rateio; editar nome/valor de um
  // item (inclusive os convertidos) e apagar outro recalcula; persiste.
  const savedExtras = await call("saveCmv", { storeId: loja.id, settings: { ...saved.settings,
    custosExtras: [...saved.settings.custosExtras,
      { grupo: "Outros", nome: "Internet", valorCents: 15000, observacao: "", ativo: true },
      { grupo: "Outros", nome: "Contador", valorCents: 12000, observacao: "", ativo: true }] } });
  // 600000 + internet 15000 + contador 12000 = 627000; rateio 627/produto.
  if (savedExtras.fixedTotalCents !== 627000 || savedExtras.overheadPerUnitCents !== 627
    || savedExtras.settings.custosExtras.length !== 8) {
    throw new Error(`custo fixo da lista nao somou: ${JSON.stringify(savedExtras.settings)}`);
  }
  const savedExtrasEdit = await call("saveCmv", { storeId: loja.id, settings: { ...savedExtras.settings,
    custosExtras: savedExtras.settings.custosExtras
      .filter((c) => c.nome !== "Contador")
      .map((c) => (c.nome === "Internet" ? { ...c, nome: "Internet fibra", valorCents: 18000 } : c)) } });
  // Editou nome/valor da internet (150->180) e apagou o contador: 618000.
  const gotExtras = await call("getCmv", { storeId: loja.id });
  const fibra = gotExtras.settings.custosExtras.find((c) => c.nome === "Internet fibra");
  if (savedExtrasEdit.fixedTotalCents !== 618000 || savedExtrasEdit.overheadPerUnitCents !== 618
    || gotExtras.settings.custosExtras.length !== 7 || !fibra || fibra.valorCents !== 18000
    || gotExtras.fixedTotalCents !== 618000) {
    throw new Error(`editar/apagar custo fixo da lista errado: ${JSON.stringify(gotExtras.settings)}`);
  }
  // Apagar item convertido (ex.: Luz) tira da soma: 618000 - 45000 = 573000.
  const semLuz = await call("saveCmv", { storeId: loja.id, settings: { ...gotExtras.settings,
    custosExtras: gotExtras.settings.custosExtras.filter((c) => c.nome !== "Luz / energia") } });
  if (semLuz.fixedTotalCents !== 573000 || semLuz.settings.custosExtras.some((c) => c.nome === "Luz / energia")) {
    throw new Error(`apagar custo convertido errado: ${JSON.stringify(semLuz.settings)}`);
  }
  await call("saveCmv", { storeId: loja.id, settings: saved.settings });
  // Modulo integrado: ingrediente criado na calculadora entra na ficha
  // tecnica do produto e aparece no cadastro universal (CMV+estoque).
  const cheddar = await call("addCmvIngredient", {
    storeId: loja.id, name: "Cheddar", unit: "un", costCents: 250,
    itemId: semCusto.id, quantityMilli: 2000,
  });
  const semRow = cheddar.report.items.find((i) => i.id === semCusto.id);
  if (!cheddar.created || !cheddar.linked || !semRow || semRow.ingredientCostCents !== 500 || cheddar.report.itemsWithoutCost !== 0) {
    throw new Error(`ingrediente nao entrou na ficha: ${JSON.stringify(cheddar)}`);
  }
  const estoqueMats = await call("listRawMaterials", { storeId: loja.id });
  if (!estoqueMats.materials.some((m) => m.name === "Cheddar")) {
    throw new Error(`insumo universal nao apareceu no cadastro: ${JSON.stringify(estoqueMats)}`);
  }
  // Mesmo nome de novo: reaproveita (sem duplicar), atualiza custo e quantidade.
  const cheddar2 = await call("addCmvIngredient", {
    storeId: loja.id, name: "cheddar", unit: "un", costCents: 300,
    itemId: semCusto.id, quantityMilli: 1000,
  });
  const mats = await call("listRawMaterials", { storeId: loja.id, origin: "cmv" });
  const semRow2 = cheddar2.report.items.find((i) => i.id === semCusto.id);
  if (cheddar2.created || mats.materials.filter((m) => m.name.toLowerCase() === "cheddar").length !== 1 || semRow2.ingredientCostCents !== 300) {
    throw new Error(`insumo repetido duplicou ou nao atualizou: ${JSON.stringify({ cheddar2, mats })}`);
  }
  // Quantidade sem produto (e produto sem quantidade) e recusada.
  // Calculadora: quantidade sem produto so calcula (nao liga em ficha):
  // bacon R$ 40/kg, 50 g no lanche = R$ 2,00.
  const baconCalc = await call("addCmvIngredient", { storeId: loja.id, name: "Bacon calculadora", unit: "kg", costCents: 4000, packageCents: 4000, packageQuantityMilli: 1000, itemId: null, quantityMilli: 50 });
  if (baconCalc.linked || baconCalc.calculation.usageCostCents !== 200) throw new Error(`calculadora sem produto errada: ${JSON.stringify(baconCalc)}`);
  // Cadastro universal: lista e uma so (origin ignorado).
  const estoqueMats2 = await call("listRawMaterials", { storeId: loja.id });
  const cmvMats2 = await call("listRawMaterials", { storeId: loja.id, origin: "cmv" });
  if (estoqueMats2.materials.length !== cmvMats2.materials.length
    || !cmvMats2.materials.some((m) => m.name === "Insumo CMV")) {
    throw new Error(`cadastro universal nao unificou: ${JSON.stringify({ estoqueMats2, cmvMats2 })}`);
  }
  // So criar, sem ligar: entra na lista de insumos da loja.
  const pao = await call("addCmvIngredient", { storeId: loja.id, name: "Pão brioche", unit: "un", costCents: 180, itemId: null, quantityMilli: 0 });
  if (!pao.created || pao.linked) throw new Error(`insumo so-criar errado: ${JSON.stringify(pao)}`);
  // So-criar tambem mostra o preco: 1 un = R$ 1,80, uso ainda nao ligado.
  if (!pao.calculation || pao.calculation.effectiveUnitCostCents !== 180 || pao.calculation.usageCostCents !== null) {
    throw new Error(`calculation pao so-criar errada: ${JSON.stringify(pao.calculation)}`);
  }
  // Desperdicio/aproveitamento: carne bruto R$ 35/kg, aproveita 90% (1 kg ->
  // 900 g limpos) => liquido R$ 38,89/kg (R$ 0,0389/g). 150 g no lanche =
  // 0,15 * 3500/0,90 = R$ 5,83 (sem desperdicio seriam R$ 5,25).
  const carne = await call("addCmvIngredient", {
    storeId: loja.id, name: "Carne", unit: "kg", costCents: 3500, yieldPercent: 90,
    itemId: item.id, quantityMilli: 150,
  });
  const itemRow = carne.report.items.find((i) => i.id === item.id);
  // Carne entra na ficha: item = insumo R$ 6,00 + carne liquida R$ 5,83.
  if (!itemRow || itemRow.ingredientCostCents !== 1183) throw new Error(`carne nao entrou na ficha: ${JSON.stringify(itemRow)}`);
  if (!carne.calculation || carne.calculation.usageCostCents !== 583) throw new Error(`custo liquido com desperdicio errado: ${JSON.stringify(carne.calculation)}`);
  const mats2 = await call("listRawMaterials", { storeId: loja.id, origin: "cmv" });
  const carneMat = mats2.materials.find((m) => m.name === "Carne");
  if (!carneMat || carneMat.costCents !== 3500 || carneMat.yieldPercent !== 90 || carneMat.effectiveCostCents !== 3889) {
    throw new Error(`bruto/aproveitamento/liquido errado: ${JSON.stringify(carneMat)}`);
  }
  const recipe = await call("getItemRecipe", { itemId: item.id, storeId: loja.id });
  if (!recipe.ingredients.some((i) => i.name === "Carne")) throw new Error(`ficha sem a carne: ${JSON.stringify(recipe)}`);
  // Aproveitamento invalido e recusado; sem informar = 100 (sem desperdicio).
  await callExpectError("addCmvIngredient", { storeId: loja.id, name: "Queijo", unit: "kg", costCents: 4000, yieldPercent: 0, itemId: null, quantityMilli: 0 });
  await callExpectError("addCmvIngredient", { storeId: loja.id, name: "Queijo", unit: "kg", costCents: 4000, yieldPercent: 101, itemId: null, quantityMilli: 0 });
  const queijo = await call("saveRawMaterial", { storeId: loja.id, name: "Queijo", unit: "kg", costCents: 4000, stockMilli: null, minStockMilli: 0 });
  const mats3 = await call("listRawMaterials", { storeId: loja.id });
  const queijoMat = mats3.materials.find((m) => m.id === queijo.id);
  if (!queijoMat || queijoMat.yieldPercent !== 100 || queijoMat.effectiveCostCents !== 4000) throw new Error(`padrao 100% errado: ${JSON.stringify(queijoMat)}`);
  // Insumo universal edita por qualquer tela (mesmo cadastro).
  await call("saveRawMaterial", { id: carneMat.id, storeId: loja.id, name: "Carne", unit: "kg", costCents: 3500, stockMilli: null, minStockMilli: 0 });
  // Editar insumo do Estoque sem mandar aproveitamento mantem o que estava.
  await call("saveRawMaterial", { id: queijo.id, storeId: loja.id, name: "Queijo", unit: "kg", costCents: 4000, yieldPercent: 90, stockMilli: null, minStockMilli: 0 });
  await call("saveRawMaterial", { id: queijo.id, storeId: loja.id, name: "Queijo", unit: "kg", costCents: 3600, stockMilli: null, minStockMilli: 0 });
  const mats4 = await call("listRawMaterials", { storeId: loja.id });
  const queijoMat2 = mats4.materials.find((m) => m.id === queijo.id);
  if (!queijoMat2 || queijoMat2.yieldPercent !== 90 || queijoMat2.effectiveCostCents !== 4000) throw new Error(`editar sem aproveitamento resetou: ${JSON.stringify(queijoMat2)}`);
  // Planilha do pacote: cheddar R$ 72,00 com 120 fatias = R$ 0,60/fatia;
  // usando 2 fatias no produto, custo final da linha = R$ 1,20 e o pacote
  // rende 60 produtos.
  const cheddarPkg = await call("addCmvIngredient", {
    storeId: loja.id, name: "Cheddar", unit: "fatia", costCents: 60,
    packageCents: 7200, packageQuantityMilli: 120000,
    itemId: semCusto.id, quantityMilli: 2000,
  });
  // Conta pronta logo depois de adicionar (cartao na tela): pacote / custo
  // por unidade / custo no uso, sem esconder.
  const calc = cheddarPkg.calculation;
  if (!calc || calc.name !== "Cheddar" || calc.packageCents !== 7200 || calc.packageQuantityMilli !== 120000
    || calc.unitCostCents !== 60 || calc.effectiveUnitCostCents !== 60
    || calc.usageQuantityMilli !== 2000 || calc.usageCostCents !== 120 || calc.servingsPerPackage !== 60) {
    throw new Error(`calculation cheddar errada: ${JSON.stringify(calc)}`);
  }
  const semPkgRow = cheddarPkg.report.items.find((i) => i.id === semCusto.id);
  if (!semPkgRow || semPkgRow.ingredientCostCents !== 120 || semPkgRow.ingredients.length !== 1) {
    throw new Error(`cheddar nao entrou na ficha: ${JSON.stringify(semPkgRow)}`);
  }
  // Carne pelo pacote: R$ 35,00 o pacote de 1 kg, 90 g por hamburguer,
  // aproveitamento 90% => 0,09 * 3500/0,90 = R$ 3,50; rende 10 hamburgueres
  // (900 g aproveitados / 90 g).
  const carnePkg = await call("addCmvIngredient", {
    storeId: loja.id, name: "Carne", unit: "kg", costCents: 3500, yieldPercent: 90,
    packageCents: 3500, packageQuantityMilli: 1000,
    itemId: item.id, quantityMilli: 90,
  });
  const carneCalc = carnePkg.calculation;
  if (!carneCalc || carneCalc.effectiveUnitCostCents !== 3888.89 || carneCalc.usageCostCents !== 350 || carneCalc.servingsPerPackage !== 10) {
    throw new Error(`calculation carne errada: ${JSON.stringify(carneCalc)}`);
  }
  const itemPkgRow = carnePkg.report.items.find((i) => i.id === item.id);
  if (!itemPkgRow || itemPkgRow.ingredientCostCents !== 950 || !itemPkgRow.ingredients.some((g) => g.name === "Carne")) {
    throw new Error(`carne pacote nao entrou na ficha: ${JSON.stringify(itemPkgRow)}`);
  }
  const mats5 = await call("listRawMaterials", { storeId: loja.id, origin: "cmv" });
  const cheddarMat = mats5.materials.find((m) => m.name === "Cheddar");
  if (!cheddarMat || cheddarMat.packageCents !== 7200 || cheddarMat.packageQuantityMilli !== 120000 || cheddarMat.unitCostCents !== 60) {
    throw new Error(`pacote nao persistiu na lista: ${JSON.stringify(cheddarMat)}`);
  }
  // Pacote incompleto (valor sem quantidade, ou quantidade sem valor) recusa.
  await callExpectError("addCmvIngredient", { storeId: loja.id, name: "Bacon", unit: "kg", costCents: 0, packageCents: 4000, packageQuantityMilli: 0, itemId: null, quantityMilli: 0 });
  await callExpectError("addCmvIngredient", { storeId: loja.id, name: "Bacon", unit: "kg", costCents: 0, packageCents: 0, packageQuantityMilli: 1000, itemId: null, quantityMilli: 0 });
  // Guia CMV (PDF): carne 1 kg por R$ 45,00 = R$ 0,045/g; 90 g no lanche
  // = R$ 4,05. Sem perda (yield 100), ligado na ficha do item sem custo.
  const carnePdf = await call("addCmvIngredient", {
    storeId: loja.id, name: "Carne guia", unit: "kg", costCents: 4500,
    packageCents: 4500, packageQuantityMilli: 1000,
    itemId: semCusto.id, quantityMilli: 90,
  });
  if (!carnePdf.calculation || carnePdf.calculation.unitCostCents !== 4500
    || carnePdf.calculation.usageCostCents !== 405) {
    throw new Error(`exemplo guia carne 90g errado: ${JSON.stringify(carnePdf.calculation)}`);
  }
  // Print do Eduardo: carne R$ 150,00 a compra de 5 kg, 90 g no lanche:
  // 150/5 = R$ 30,00/kg = R$ 0,03/g; 90 g = R$ 2,70 (nao R$ 150/kg).
  const carne150 = await call("addCmvIngredient", {
    storeId: loja.id, name: "Carne bovina", unit: "kg", costCents: 3000,
    packageCents: 15000, packageQuantityMilli: 5000,
    itemId: null, quantityMilli: 90,
  });
  if (!carne150.calculation || carne150.calculation.unitCostCents !== 3000
    || carne150.calculation.usageCostCents !== 270 || carne150.calculation.servingsPerPackage !== 55) {
    throw new Error(`carne R$150/5kg 90g errada: ${JSON.stringify(carne150.calculation)}`);
  }
  const mats6 = await call("listRawMaterials", { storeId: loja.id, origin: "cmv" });
  const carne150Mat = mats6.materials.find((m) => m.name === "Carne bovina");
  if (!carne150Mat || carne150Mat.packageCents !== 15000 || carne150Mat.packageQuantityMilli !== 5000
    || carne150Mat.unitCostCents !== 3000) {
    throw new Error(`pacote carne 150/5kg nao persistiu: ${JSON.stringify(carne150Mat)}`);
  }
  // Editar da lista: mesmo ingrediente (rawMaterialId), nome e preco novos,
  // sem duplicar: carne R$ 160/5kg = R$ 32/kg; 100 g = R$ 3,20 no produto.
  const carneEditada = await call("addCmvIngredient", {
    storeId: loja.id, rawMaterialId: carne150Mat.id, name: "Carne bovina editada", unit: "kg",
    costCents: 3200, packageCents: 16000, packageQuantityMilli: 5000,
    itemId: semCusto.id, quantityMilli: 100,
  });
  const mats7 = await call("listRawMaterials", { storeId: loja.id, origin: "cmv" });
  const editadas = mats7.materials.filter((m) => m.name.startsWith("Carne bovina"));
  if (!carneEditada || carneEditada.rawMaterialId !== carne150Mat.id || carneEditada.created
    || carneEditada.calculation.usageCostCents !== 320
    || editadas.length !== 1 || editadas[0].name !== "Carne bovina editada" || editadas[0].packageCents !== 16000) {
    throw new Error(`editar ingrediente duplicou/nao salvou: ${JSON.stringify({ carneEditada, editadas })}`);
  }
  // MULTISSEGMENTO: pizzaria isolada, insumo universal c/ categoria/
  // fornecedor/data, receita rende 4 porcoes, embalagem por produto,
  // venda no PDV grava custo e baixa estoque, historico e desperdicio.
  const pizza = await call("createStore", {
    name: "Pizzaria CMV Teste", email: `pizza-${stamp}@exemplo.com`, taxId: `8${String(Date.now() % 10000000000).padStart(10, "0")}`,
    whatsapp: `43987${String(Date.now() % 1000000).padStart(6, "0")}`, password: "segredo123", segment: "Pizza",
  });
  const catP = await call("saveCategory", { storeId: pizza.id, name: "Pizzas" });
  const pizzaItem = await call("saveItem", { storeId: pizza.id, categoryId: catP.id, name: "Pizza Calabresa", priceCents: 5000 });
  const massa = await call("addCmvIngredient", { storeId: pizza.id, name: "Massa", unit: "kg", category: "Massas", supplier: "Fornecedor X",
    costCents: 1000, packageCents: 5000, packageQuantityMilli: 5000, stockMilli: 10000, minStockMilli: 1000, itemId: null, quantityMilli: 0 });
  const queijoP = await call("addCmvIngredient", { storeId: pizza.id, name: "Mussarela", unit: "kg", category: "Queijos", supplier: "Laticinio Y",
    costCents: 4000, packageCents: 40000, packageQuantityMilli: 10000, stockMilli: 10000, itemId: null, quantityMilli: 0 });
  // Receita: 1 kg massa (R$10) + 1 kg mussarela (R$40) = R$50, rende 4
  // pizzas => R$12,50/porcao + embalagem R$2 = custo venda R$14,50.
  const ficha = await call("saveItemRecipe", { itemId: pizzaItem.id, storeId: pizza.id, portions: 4, packagingCents: 200,
    ingredients: [{ rawMaterialId: massa.rawMaterialId, quantityMilli: 1000 }, { rawMaterialId: queijoP.rawMaterialId, quantityMilli: 1000 }] });
  if (ficha.recipeCostCents !== 5000 || ficha.totalCostCents !== 1250 || ficha.portions !== 4) throw new Error(`ficha porcoes errada: ${JSON.stringify(ficha)}`);
  // Terceiro painel (calculo de produtos): salvar so os insumos nao apaga
  // rendimento/embalagem ja salvos; custo final = insumos + embalagem +
  // rateio dos custos fixos (R$400/mes / 100 produtos = R$4/produto).
  const fichaSimples = await call("saveItemRecipe", { itemId: pizzaItem.id, storeId: pizza.id,
    ingredients: [{ rawMaterialId: massa.rawMaterialId, quantityMilli: 1000 }, { rawMaterialId: queijoP.rawMaterialId, quantityMilli: 1000 }] });
  const receitaPizza = await call("getItemRecipe", { itemId: pizzaItem.id, storeId: pizza.id });
  if (fichaSimples.portions !== 4 || receitaPizza.packagingCents !== 200) {
    throw new Error(`salvar calculo simples apagou rendimento/embalagem: ${JSON.stringify({ fichaSimples, receitaPizza })}`);
  }
  const repPizza0 = await call("getCmv", { storeId: pizza.id });
  const repPizzaFixo = await call("saveCmv", { storeId: pizza.id, settings: { ...repPizza0.settings, produtosMes: 100,
    custosExtras: [{ grupo: "Outros", nome: "Aluguel", valorCents: 40000, observacao: "", ativo: true }] } });
  const pizzaFinal = repPizzaFixo.items.find((i) => i.id === pizzaItem.id);
  if (repPizzaFixo.overheadPerUnitCents !== 400 || !pizzaFinal || pizzaFinal.ingredientCostCents !== 1250
    || pizzaFinal.packagingCents !== 200 || pizzaFinal.totalCostCents !== 1850 || pizzaFinal.profitCents !== 3150) {
    throw new Error(`custo final do produto (insumos+fixo) errado: ${JSON.stringify(pizzaFinal)}`);
  }
  const matsP = await call("listRawMaterials", { storeId: pizza.id });
  const massaMat = matsP.materials.find((m) => m.name === "Massa");
  if (!massaMat || massaMat.category !== "Massas" || massaMat.supplier !== "Fornecedor X" || !massaMat.priceUpdatedAt) {
    throw new Error(`cadastro universal incompleto: ${JSON.stringify(massaMat)}`);
  }
  // Isolamento multilojista: pizzaria nao ve insumos da outra loja e vice-versa.
  if (matsP.materials.some((m) => m.name === "Cheddar")) throw new Error("insumo vazou entre lojas");
  const matsLoja = await call("listRawMaterials", { storeId: loja.id });
  if (matsLoja.materials.some((m) => m.name === "Mussarela")) throw new Error("insumo vazou entre lojas (2)");
  // Venda PDV 2 pizzas: baixa 0,5 kg de cada insumo e grava custo R$14,50/un.
  await call("createManualOrder", { storeId: pizza.id, customerName: "Cliente Pizza", paymentMethod: "Pix", orderType: "retirada", lines: [{ itemId: pizzaItem.id, qty: 2 }] });
  const matsP2 = await call("listRawMaterials", { storeId: pizza.id });
  const massa2 = matsP2.materials.find((m) => m.name === "Massa");
  if (!massa2 || massa2.stockMilli !== 9500) throw new Error(`baixa PDV errada: ${JSON.stringify(massa2)}`);
  const repP = await call("getCmv", { storeId: pizza.id });
  if (repP.period.salesCost30Cents !== 2900 || repP.period.salesCostUnits30 !== 2) throw new Error(`custo da venda PDV errado: ${JSON.stringify(repP.period)}`);
  const consMassa = repP.consumption.find((c) => c.name === "Massa");
  if (!consMassa || consMassa.consumedMilli !== 500) throw new Error(`consumo errado: ${JSON.stringify(repP.consumption)}`);
  // Preco do insumo muda: historico + custo do produto recalcula sozinho.
  await call("addCmvIngredient", { storeId: pizza.id, rawMaterialId: queijoP.rawMaterialId, name: "Mussarela", unit: "kg",
    category: "Queijos", supplier: "Laticinio Y", costCents: 4800, packageCents: 48000, packageQuantityMilli: 10000, itemId: null, quantityMilli: 0 });
  const repP2 = await call("getCmv", { storeId: pizza.id });
  const pizzaRow = repP2.items.find((i) => i.id === pizzaItem.id);
  // Receita nova: 10 + 48 = 58 / 4 = R$14,50 ingredientes/porcao.
  if (!pizzaRow || pizzaRow.ingredientCostCents !== 1450) throw new Error(`custo nao recalculou com preco novo: ${JSON.stringify(pizzaRow)}`);
  if (!repP2.costHistory.some((h) => h.name === "Mussarela" && h.oldUnitCostCents === 4000 && h.newUnitCostCents === 4800)) {
    throw new Error(`historico de custo errado: ${JSON.stringify(repP2.costHistory)}`);
  }
  // Descarte = desperdicio no relatorio.
  await call("adjustRawStock", { storeId: pizza.id, rawMaterialId: massa.rawMaterialId, type: "descarte", quantityMilli: 500, note: "massa vencida" });
  const repP3 = await call("getCmv", { storeId: pizza.id });
  const cons2 = repP3.consumption.find((c) => c.name === "Massa");
  if (!cons2 || cons2.wasteMilli !== 500 || cons2.wasteCents !== 500) throw new Error(`desperdicio errado: ${JSON.stringify(cons2)}`);
  // Lojista novo (outro segmento) nasce com painel CMV ZERADO: sem fixo,
  // sem insumo e sem produto de outra loja; ele cria os dele. A loja ja
  // montada (tipo Brangus) continua intacta.
  const nova = await call("createStore", {
    name: "Pastelaria Nova CMV", email: `nova-${stamp}@exemplo.com`, taxId: `7${String(Date.now() % 10000000000).padStart(10, "0")}`,
    whatsapp: `43986${String(Date.now() % 1000000).padStart(6, "0")}`, password: "segredo123", segment: "Pastelaria",
  });
  const repNova = await call("getCmv", { storeId: nova.id });
  const matsNova = await call("listRawMaterials", { storeId: nova.id });
  if (repNova.settings.custosExtras.length !== 0 || repNova.settings.produtosMes !== 0
    || repNova.fixedTotalCents !== 0 || repNova.items.length !== 0 || matsNova.materials.length !== 0) {
    throw new Error(`lojista novo nao nasceu zerado: ${JSON.stringify({ s: repNova.settings, items: repNova.items.length, mats: matsNova.materials.length })}`);
  }
  await call("saveCmv", { storeId: nova.id, settings: { ...repNova.settings, produtosMes: 500,
    custosExtras: [{ grupo: "Outros", nome: "Gas", valorCents: 30000, observacao: "", ativo: true }] } });
  await call("addCmvIngredient", { storeId: nova.id, name: "Queijo pastel", unit: "kg", costCents: 3500, packageCents: 17500, packageQuantityMilli: 5000 });
  const catNova = (await call("getCmv", { storeId: nova.id })).categories[0];
  const pastel = await call("saveItem", { storeId: nova.id, categoryId: catNova.id, name: "Pastel de queijo", priceCents: 1500 });
  await call("setItemAvailable", { id: pastel.id, storeId: nova.id, available: false });
  const repNova2 = await call("getCmv", { storeId: nova.id });
  if (repNova2.settings.custosExtras.length !== 1 || repNova2.items.length !== 1 || repNova2.items[0].available !== false) {
    throw new Error(`lojista novo nao criou os dele: ${JSON.stringify(repNova2.items)}`);
  }
  const repLojaMontada = await call("getCmv", { storeId: loja.id });
  if (!repLojaMontada.items.some((i) => i.name === "Lanche CMV")) throw new Error("loja montada foi alterada");
  return "lojista novo zerado cria fixo/insumo/produto dele, loja montada intacta; insumos R$6 (CMV 30%) + rateio R$6 = R$12, sobra R$8, sugerido R$17,15; modulo integrado ficha/estoque/PDV multissegmento; carne bruto R$35/kg 90% = liquido R$38,89/kg, 150g=R$5,83; planilha cheddar R$72/120 fatias=R$0,60, 2 fatias=R$1,20 rende 60; carne pacote 1kg 90g/hamburguer=R$3,50 rende 10; guia PDF carne R$45/kg=R$0,045/g, 90g=R$4,05; carne R$150/5kg=R$30/kg, 90g=R$2,70";
});


await check("esqueci a senha + backup/restauracao/exportacao", async () => {
  const email = `reset-${stamp}@exemplo.com`;
  const lojaReset = await call("createStore", {
    name: "Loja Reset Teste", email, taxId: `6${String(Date.now() % 10000000000).padStart(10, "0")}`,
    whatsapp: `43985${String(Date.now() % 1000000).padStart(6, "0")}`, password: "senha-antiga-123", segment: "Lanches / Hamburgueria",
  });
  // Resposta generica: loja inexistente nao e revelada e nao cria pedido.
  const desconhecido = await call("requestPasswordReset", { identifier: `ninguem-${stamp}@exemplo.com` });
  if (!desconhecido.ok || !desconhecido.publicRef || /encontrad|nao existe|não existe/i.test(desconhecido.message)) {
    throw new Error(`resposta de recuperacao vazou existencia: ${JSON.stringify(desconhecido)}`);
  }
  const pedido = await call("requestPasswordReset", { identifier: email });
  const pedido2 = await call("requestPasswordReset", { identifier: email });
  if (pedido.publicRef !== pedido2.publicRef) throw new Error("pedido repetido duplicou protocolo");
  const lista = await call("listPasswordResetRequests", { adminToken });
  const req = lista.requests.find((r) => r.publicRef === pedido.publicRef);
  if (!req || !req.storeNames.includes("Loja Reset Teste")) throw new Error(`pedido nao apareceu p/ dono: ${JSON.stringify(lista.requests.slice(0, 3))}`);
  // Sem sessao do dono nao lista/libera.
  await callExpectError("listPasswordResetRequests", {});
  await callExpectError("approvePasswordResetRequest", { id: req.id });
  const liberado = await call("approvePasswordResetRequest", { id: req.id, adminToken });
  if (!/^[A-Z2-9]{4}-[A-Z2-9]{4}$/.test(liberado.code)) throw new Error(`codigo inesperado: ${liberado.code}`);
  const errado = await callExpectError("resetPasswordWithCode", {
    identifier: email, code: "AAAA-AAAA", password: "senha-nova-456", publicRef: pedido.publicRef,
  });
  if (!/Código não confere/.test(errado)) throw new Error(`codigo errado aceito/erro inesperado: ${errado}`);
  const trocou = await call("resetPasswordWithCode", {
    identifier: email, code: liberado.code, password: "senha-nova-456", publicRef: pedido.publicRef,
  });
  if (!trocou.stores.some((store) => store.id === lojaReset.id)) throw new Error("reset nao devolveu a loja");
  await callExpectError("loginStore", { identifier: email, password: "senha-antiga-123" });
  const loginNovo = await call("loginStore", { identifier: email, password: "senha-nova-456" });
  if (!loginNovo.stores.some((store) => store.id === lojaReset.id)) throw new Error("login com senha nova falhou");
  // Uso unico: mesmo codigo nao troca de novo.
  await callExpectError("resetPasswordWithCode", {
    identifier: email, code: liberado.code, password: "outra-senha-789", publicRef: pedido.publicRef,
  });

  // Backup: rota exige dono; cria, exporta, restaura e importa o exportado.
  const semDono = await fetch(`${BASE}/admin/backups`);
  if (semDono.status !== 401) throw new Error(`backup sem dono HTTP ${semDono.status}`);
  const auth = { "x-maia-owner-token": adminToken };
  const criadoRes = await fetch(`${BASE}/admin/backups`, { method: "POST", headers: auth });
  const criado = await criadoRes.json();
  if (!criadoRes.ok || !criado.backup?.id || criado.backup.sizeBytes <= 0) throw new Error(`criar backup falhou: ${JSON.stringify(criado)}`);
  const statusRes = await fetch(`${BASE}/admin/backups`, { headers: auth });
  const status = await statusRes.json();
  if (!status.ok || !status.backups.some((b) => b.id === criado.backup.id)) throw new Error("backup criado nao listou");
  const exportRes = await fetch(`${BASE}/admin/backups/${criado.backup.id}/export`, { headers: auth });
  const archive = Buffer.from(await exportRes.arrayBuffer());
  if (!exportRes.ok || archive.length < 100 || archive[0] !== 0x1f || archive[1] !== 0x8b) throw new Error("exportacao nao e gzip");
  const marcador = await call("createStore", {
    name: "Loja Marcador Restore", email: `marcador-${stamp}@exemplo.com`, taxId: `5${String(Date.now() % 10000000000).padStart(10, "0")}`,
    whatsapp: `43984${String(Date.now() % 1000000).padStart(6, "0")}`, password: "segredo123", segment: "Outro",
  });
  const restoreRes = await fetch(`${BASE}/admin/backups/${criado.backup.id}/restore`, { method: "POST", headers: auth });
  const restore = await restoreRes.json();
  if (!restoreRes.ok || restore.restored.id !== criado.backup.id || !restore.safetyBackup?.id) throw new Error(`restaurar falhou: ${JSON.stringify(restore)}`);
  const depois = await call("listStores", {});
  if (depois.stores.some((store) => store.id === marcador.id)) throw new Error("restauracao nao voltou ao estado do backup");
  if (!depois.stores.some((store) => store.id === lojaReset.id)) throw new Error("restauracao perdeu loja que estava no backup");
  const form = new FormData();
  form.append("backup", new Blob([archive], { type: "application/gzip" }), `maiafood-backup-${criado.backup.id}.tar.gz`);
  const importRes = await fetch(`${BASE}/admin/backups/import-restore`, { method: "POST", headers: auth, body: form });
  const imported = await importRes.json();
  if (!importRes.ok || !imported.restored?.id || !imported.safetyBackup?.id) throw new Error(`importar/restaurar falhou: ${JSON.stringify(imported)}`);
  const loginDepoisImport = await call("loginStore", { identifier: email, password: "senha-nova-456" });
  if (!loginDepoisImport.stores.some((store) => store.id === lojaReset.id)) throw new Error("login quebrou depois de importar backup");
  return `protocolo ${pedido.publicRef}, codigo uso unico, backup ${criado.backup.id} exportado/restaurado/importado`;
});


await check("segurança por loja: sem token e token de outra loja não abrem painel; público não vaza dado interno", async () => {
  const mk = async (label) => callRaw("createStore", {
    name: `Loja Seguranca ${label}`, email: `seg-${label}-${stamp}@exemplo.com`,
    taxId: label === "a" ? "10120230345" : "50560670789",
    whatsapp: label === "a" ? "43988001111" : "43988002222",
    password: "segredo123", segment: "Lanches",
  }, {});
  const a = await mk("a");
  const b = await mk("b");
  if (!a.accessToken || !b.accessToken) throw new Error("cadastro não emitiu token do dono lojista");
  const authA = { storeToken: a.accessToken };
  const authB = { storeToken: b.accessToken };
  const cat = await callRaw("saveCategory", { storeId: a.id, name: "Segurança" }, authA);
  const item = await callRaw("saveItem", { storeId: a.id, categoryId: cat.id, name: "Item Segurança", priceCents: 2500, costCents: 900 }, authA);
  // Sem token: nada do painel.
  for (const [action, args] of [
    ["listOrders", { storeId: a.id }],
    ["updateStoreSettings", { storeId: a.id, name: "Invadida", deliveryFeeCents: 0, minOrderCents: 0, isOpen: true }],
    ["getReports", { storeId: a.id }],
    ["listInvoices", { storeId: a.id }],
    ["getMercadoPagoStatus", { storeId: a.id }],
    ["rememberStoreSession", { deviceKey: `dev-seg-${stamp}`, storeId: a.id }],
    ["saveCategory", { storeId: a.id, name: "Invadida" }],
    ["deleteItem", { id: item.id, storeId: a.id }],
  ]) {
    await callRawExpectError(action, args, {});
  }
  // Token da loja B não age na loja A (nem por storeId, nem pelo id do item).
  await callRawExpectError("listOrders", { storeId: a.id }, authB);
  await callRawExpectError("setItemAvailable", { id: item.id, storeId: a.id, available: false }, authB);
  await callRawExpectError("listMyStores", { storeId: a.id }, authB);
  // Público: cardápio abre, mas sem e-mail/CPF/vendas/custo.
  const publicStores = await callRaw("listStores", {}, {});
  const publicA = publicStores.stores.find((s) => s.id === a.id);
  if (!publicA || publicA.email || publicA.taxId || publicA.monthSalesCents !== 0 || publicA.pendingOrders !== 0) {
    throw new Error(`listStores público vazou dado interno: ${JSON.stringify(publicA)}`);
  }
  const publicMenu = await callRaw("getMenu", { storeId: a.id }, {});
  const publicItem = publicMenu.categories.flatMap((c) => c.items).find((i) => i.id === item.id);
  if (!publicItem || publicItem.costCents !== null) throw new Error("cardápio público vazou custo do item");
  if (publicMenu.store.email || publicMenu.store.taxId) throw new Error("cardápio público vazou e-mail/CPF da loja");
  // Pedido público + acompanhamento só com o telefone do pedido.
  const placed = await callRaw("placeOrder", {
    storeId: a.id, customerName: "Cliente Segurança", customerPhone: "43999998888",
    address: "Rua Teste, 1", paymentMethod: "Dinheiro", lines: [{ itemId: item.id, qty: 1 }],
  }, {});
  await callRawExpectError("getOrderStatus", { orderId: placed.orderId, phone: "" }, {});
  await callRawExpectError("getOrderStatus", { orderId: placed.orderId, phone: "43911112222" }, {});
  const tracking = await callRaw("getOrderStatus", { orderId: placed.orderId, phone: "43999998888" }, {});
  if (tracking.id !== placed.orderId || tracking.trackingExpired) throw new Error("acompanhamento com telefone certo não abriu");
  // Sessão do aparelho só nasce com token do dono; resume devolve token novo.
  const remembered = await callRaw("rememberStoreSession", { deviceKey: `dev-seg-${stamp}`, storeId: a.id }, authA);
  if (!remembered.token) throw new Error("remember com token do dono não guardou sessão");
  const resumed = await callRaw("resumeStoreSession", { deviceKey: `dev-seg-${stamp}`, token: remembered.token }, {});
  if (resumed.storeId !== a.id || !resumed.accessToken) throw new Error("resume não devolveu loja + token");
  await callRaw("listOrders", { storeId: a.id }, { storeToken: resumed.accessToken });
  globalThis.__segA = { id: a.id, token: a.accessToken, itemId: item.id, categoryId: cat.id };
  return "sem token negado, outra loja negada, público limpo, telefone confere, sessão só com dono";
});

await check("segurança equipe: gerente pausa produto, mas financeiro/Pix/taxa/apagar/senha são só do dono", async () => {
  const a = globalThis.__segA;
  const authA = { storeToken: a.token };
  const saved = await callRaw("saveStoreStaff", {
    storeId: a.id, ownerPassword: "segredo123", name: "Gerente Segurança",
    email: `gerente-seg-${stamp}@exemplo.com`, phone: "43988003333", role: "gerente",
    permissions: ["pedidos", "pdv", "mesas", "caixa", "cardapio", "estoque", "marketing", "configuracoes", "financeiro", "relatorios", "mensalidade", "equipe"],
    password: "gerente123", active: true,
  }, authA);
  const login = await callRaw("loginStaff", { identifier: `gerente-seg-${stamp}@exemplo.com`, password: "gerente123" }, {});
  const staffAuth = { staffId: login.access.id, staffToken: login.token };
  if (login.access.permissions.includes("financeiro")) throw new Error("financeiro liberou para gerente");
  // Pode trabalhar e pausar o que acabou.
  await callRaw("listOrders", { storeId: a.id }, staffAuth);
  await callRaw("setItemAvailable", { id: a.itemId, storeId: a.id, available: false }, staffAuth);
  await callRaw("setItemAvailable", { id: a.itemId, storeId: a.id, available: true }, staffAuth);
  // Não pode, mesmo com permissão marcada.
  for (const [action, args] of [
    ["getReports", { storeId: a.id }],
    ["getAnnualReport", { storeId: a.id }],
    ["listBills", { storeId: a.id }],
    ["listInvoices", { storeId: a.id }],
    ["getMensalidadeNotice", { storeId: a.id }],
    ["getMercadoPagoStatus", { storeId: a.id }],
    ["updateDeliveryFee", { storeId: a.id, deliveryFeeCents: 999 }],
    ["deleteItem", { id: a.itemId, storeId: a.id }],
    ["trashItem", { id: a.itemId, storeId: a.id }],
    ["deleteCategory", { id: a.categoryId }],
    ["setStorePassword", { storeId: a.id, password: "invadida123", currentPassword: "segredo123" }],
    ["saveStoreStaff", { storeId: a.id, ownerPassword: "segredo123", name: "X", email: `x-${stamp}@exemplo.com`, role: "gerente", password: "gerente123", active: true }],
  ]) {
    await callRawExpectError(action, args, staffAuth);
  }
  // Taxa de entrega continua a do dono (gerente não mudou).
  const menu = await callRaw("getMenu", { storeId: a.id }, authA);
  if (menu.store.deliveryFeeCents === 999) throw new Error("gerente mudou a taxa de entrega");
  return `gerente ${saved.staff.id} pausa ok; financeiro/relatórios/mensalidade/Pix/taxa/apagar/senha negados`;
});

await check("segurança senha: trocar a senha principal revoga token antigo", async () => {
  const a = globalThis.__segA;
  const login = await callRaw("loginStore", { identifier: `seg-a-${stamp}@exemplo.com`, password: "segredo123" }, {});
  const changed = await callRaw("setStorePassword", {
    storeId: a.id, password: "segredo456", currentPassword: "segredo123",
  }, { storeToken: login.accessToken });
  if (!changed.accessToken) throw new Error("troca de senha não emitiu token novo");
  await callRawExpectError("listOrders", { storeId: a.id }, { storeToken: login.accessToken });
  await callRawExpectError("listOrders", { storeId: a.id }, { storeToken: a.token });
  await callRaw("listOrders", { storeId: a.id }, { storeToken: changed.accessToken });
  await callRawExpectError("loginStore", { identifier: `seg-a-${stamp}@exemplo.com`, password: "segredo123" }, {});
  return "token antigo revogado, novo vale, senha antiga não entra";
});

await check("mensalidade webhook seguro (stub, sem cobrança real): valor/referência errados não baixam, duplicado é idempotente, segredo antigo assina", async () => {
  const health = await (await fetch(`${BASE}/healthz`)).json();
  if (health.paymentProvider !== "stub") return `pulado (provedor=${health.paymentProvider}; rode com PAYMENT_PROVIDER=stub)`;
  const secret = process.env.PAYMENT_WEBHOOK_SECRET ?? "teste-webhook";
  const oldSecret = process.env.PAYMENT_WEBHOOK_SECRET_OLD ?? "";
  const store = await callRaw("createStore", {
    name: "Loja Mensalidade Segura", email: `mens-seg-${stamp}@exemplo.com`, taxId: "90980870766",
    whatsapp: "43988004444", password: "segredo123", segment: "Lanches",
  }, {});
  const auth = { storeToken: store.accessToken };
  const cat = await callRaw("saveCategory", { storeId: store.id, name: "Teste" }, auth);
  const item = await callRaw("saveItem", { storeId: store.id, categoryId: cat.id, name: "Item Mensalidade", priceCents: 20000 }, auth);
  await callRaw("createManualOrder", {
    storeId: store.id, customerName: "Cliente Mensalidade", paymentMethod: "Dinheiro",
    source: "balcao", orderType: "retirada", lines: [{ itemId: item.id, qty: 30 }],
  }, auth);
  const now = new Date();
  const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  let gen = await callRaw("generateMonthlyInvoice", { storeId: store.id, referenceMonth: monthKey }, auth);
  if (!gen.invoice?.providerChargeId) throw new Error(`fatura stub sem cobrança: ${JSON.stringify(gen)}`);
  const invoiceId = gen.invoice.id;
  const regenerate = async () => {
    await callRaw("paymentWebhook", { provider: "stub", chargeId: gen.invoice.providerChargeId, status: "expired", secret }, {});
    gen = await callRaw("generateMonthlyInvoice", { storeId: store.id, referenceMonth: monthKey }, auth);
    if (gen.invoice.id !== invoiceId || !gen.invoice.providerChargeId) throw new Error("regeneração trocou/duplicou a fatura");
  };
  // Valor divergente: não baixa.
  let wh = await callRaw("paymentWebhook", { provider: "stub", chargeId: gen.invoice.providerChargeId, status: "paid_wrong_amount", secret }, {});
  if (wh.paid) throw new Error("valor divergente baixou a fatura");
  await regenerate();
  // Referência divergente: não baixa.
  wh = await callRaw("paymentWebhook", { provider: "stub", chargeId: gen.invoice.providerChargeId, status: "paid_wrong_ref", secret }, {});
  if (wh.paid) throw new Error("referência divergente baixou a fatura");
  await regenerate();
  // Assinatura com o segredo ANTIGO (aplicação antiga da mensalidade) vale
  // quando PAYMENT_WEBHOOK_SECRET_OLD está configurado no servidor de teste.
  if (oldSecret) {
    const { createHmac, randomUUID } = await import("node:crypto");
    const ts = String(Math.floor(Date.now() / 1000));
    const requestId = randomUUID();
    const manifest = `id:${gen.invoice.providerChargeId.toLowerCase()};request-id:${requestId};ts:${ts};`;
    const v1 = createHmac("sha256", oldSecret).update(manifest).digest("hex");
    const res = await fetch(`${BASE}/webhooks/pagamento?data.id=${encodeURIComponent(gen.invoice.providerChargeId)}&type=order`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-signature": `ts=${ts},v1=${v1}`, "x-request-id": requestId },
      body: JSON.stringify({ type: "order", action: "order.updated", data: { id: gen.invoice.providerChargeId }, status: "processed" }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.paid) throw new Error(`segredo antigo não liberou: HTTP ${res.status} ${JSON.stringify(body)}`);
  } else {
    wh = await callRaw("paymentWebhook", { provider: "stub", chargeId: gen.invoice.providerChargeId, status: "paid", secret }, {});
    if (!wh.paid) throw new Error("webhook pago correto não baixou");
  }
  // Duplicado: continua pago, sem erro e sem mudar a fatura.
  wh = await callRaw("paymentWebhook", { provider: "stub", chargeId: gen.invoice.providerChargeId, status: "paid", secret }, {});
  if (!wh.paid || wh.invoiceId !== invoiceId) throw new Error("webhook duplicado não foi idempotente");
  const list = await callRaw("listInvoices", { storeId: store.id }, auth);
  if (list.invoices.find((i) => i.id === invoiceId)?.status !== "pago") throw new Error("fatura não ficou paga");
  // Estorno depois de pago: alerta (paid=false), sem fingir que segue pago.
  wh = await callRaw("paymentWebhook", { provider: "stub", chargeId: gen.invoice.providerChargeId, status: "refunded", secret }, {});
  if (wh.paid) throw new Error("estorno foi respondido como pago");
  return `valor/referência divergentes recusados, ${oldSecret ? "segredo antigo assinou, " : ""}duplicado idempotente, estorno alertado`;
});

await check("bloquear cliente: telefone bloqueado não pede online, desbloqueio libera", async () => {
  const phone = "43977771111";
  const blocked = await call("blockCustomer", { storeId, name: "Cliente Bloqueado Teste", phone: "(43) 97777-1111", reason: "teste" });
  if (blocked.phone !== phone || blocked.alreadyBlocked) throw new Error(`bloqueio: ${JSON.stringify(blocked)}`);
  const again = await call("blockCustomer", { storeId, phone: "+55 43 97777-1111" });
  if (!again.alreadyBlocked || again.id !== blocked.id) throw new Error("bloquear de novo duplicou");
  const list = await call("listBlockedCustomers", { storeId });
  if (!list.blocked.some((b) => b.id === blocked.id && b.phone === phone)) throw new Error("bloqueado não apareceu na lista");
  const err = await callExpectError("placeOrder", { storeId, customerName: "Cliente Bloqueado Teste", customerPhone: "+55 (43) 97777-1111", address: "Rua Teste, 1", paymentMethod: "Pix", lines: [{ itemId, qty: 1 }] });
  if (!/não está recebendo pedidos deste número/.test(err)) throw new Error(`pedido bloqueado erro inesperado: ${err}`);
  await call("unblockCustomer", { id: blocked.id });
  const ok = await call("placeOrder", { storeId, customerName: "Cliente Desbloqueado Teste", customerPhone: phone, address: "Rua Teste, 1", paymentMethod: "Pix", lines: [{ itemId, qty: 1 }] });
  if (!ok.orderId) throw new Error("desbloqueado não conseguiu pedir");
  return "bloqueia com/sem 55 e máscara, sem duplicar, lista, recusa online e desbloqueia";
});


await check("atendimento IA: cada mensagem some 7 dias depois dela, conversa vencida sai da lista", async () => {
  const dbPath = process.env.MAIA_TEST_DB_PATH;
  if (!dbPath) return "sem MAIA_TEST_DB_PATH (rodar contra banco descartável para exercitar)";
  const day = 24 * 60 * 60 * 1000;
  // Conversa A: boas-vindas de hoje + mensagem de 6 dias (fica) + de 8 dias (some).
  const a = await call("getAiChat", { storeId, deviceKey: `teste-ia-a-${stamp}`, customerName: "Cliente IA Sete Dias", customerPhone: "43988887777" });
  if (!a.chatId || a.messages.length !== 1) throw new Error(`abrir conversa A: ${JSON.stringify(a)}`);
  // Conversa B: só conversa antiga, sem atividade há 8 dias (some inteira).
  const b = await call("getAiChat", { storeId, deviceKey: `teste-ia-b-${stamp}`, customerName: "Cliente IA Vencido", customerPhone: "43988886666" });
  if (!b.chatId) throw new Error("abrir conversa B falhou");
  const { Database } = await import("bun:sqlite");
  const sqlite = new Database(dbPath);
  sqlite.query("INSERT INTO ai_chat_messages (chat_id, role, text, created_at) VALUES (?, 'cliente', 'mensagem de seis dias', ?)").run(a.chatId, Date.now() - 6 * day);
  sqlite.query("INSERT INTO ai_chat_messages (chat_id, role, text, created_at) VALUES (?, 'cliente', 'mensagem de oito dias', ?)").run(a.chatId, Date.now() - 8 * day);
  sqlite.query("UPDATE ai_chat_messages SET created_at = ? WHERE chat_id = ?").run(Date.now() - 8 * day, b.chatId);
  sqlite.query("UPDATE ai_chats SET updated_at = ?, needs_human = 1 WHERE id = ?").run(Date.now() - 8 * day, b.chatId);
  sqlite.close();
  const list = await call("listAiChats", { storeId });
  const listedA = list.chats.find((c) => c.id === a.chatId);
  if (!listedA) throw new Error("conversa com mensagem de 6 dias sumiu da lista");
  if (listedA.messageCount !== 2) throw new Error(`mensagem de 8 dias não sumiu (count=${listedA.messageCount})`);
  if (list.chats.some((c) => c.id === b.chatId)) throw new Error("conversa vencida há 8 dias continua na lista do lojista");
  const detail = await call("getAiChatMessages", { storeId, chatId: a.chatId });
  if (detail.messages.some((m) => m.text.includes("oito dias"))) throw new Error("mensagem vencida continua na conversa");
  if (!detail.messages.some((m) => m.text.includes("seis dias"))) throw new Error("mensagem de 6 dias sumiu antes dos 7");
  // Cliente B volta depois de vencida: conversa nova, só boas-vindas, sem chamado antigo.
  const b2 = await call("getAiChat", { storeId, deviceKey: `teste-ia-b-${stamp}`, customerName: "Cliente IA Vencido", customerPhone: "43988886666" });
  if (b2.chatId === b.chatId || b2.messages.length !== 1 || b2.needsHuman) throw new Error(`volta após vencer não recomeçou limpa: ${JSON.stringify(b2)}`);
  return "8 dias some, 6 dias fica na mesma conversa; conversa vencida sai da lista e recomeça limpa";
});

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} PASS`);
if (failed.length) {
  console.log("Falhas:", failed.map((f) => f.name).join(", "));
  process.exit(1);
}
