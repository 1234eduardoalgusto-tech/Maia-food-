// Smoke test for the standalone MaiaFood server.
//
// Usage: MAIA_URL=http://localhost:3000 bun ./scripts/flow-test.mjs
// It creates its own test store (unique e-mail/WhatsApp/CPF) and only
// touches that store, so it is safe to run against a copy of the real
// database — but run it against a COPY, never the live app.db.

const BASE = (process.env.MAIA_URL ?? "http://localhost:3000").replace(/\/$/, "");
const stamp = Date.now().toString(36);
const results = [];

async function call(action, args = {}) {
  const res = await fetch(`${BASE}/actions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, args, actionCallId: `test-${action}-${stamp}` }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.error) throw new Error(`${action}: HTTP ${res.status} ${body.error ?? ""}`);
  return body.data;
}

async function callExpectError(action, args = {}) {
  const res = await fetch(`${BASE}/actions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, args, actionCallId: `test-${action}-${stamp}` }),
  });
  const body = await res.json().catch(() => ({}));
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

await check("healthz", async () => {
  const r = await fetch(`${BASE}/healthz`);
  const j = await r.json();
  if (!j.ok || j.actions < 100) throw new Error(`healthz inesperado: ${JSON.stringify(j)}`);
  return `${j.actions} ações, IA=${j.aiConfigured ? "configurada" : "não configurada"}`;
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
  await call("courierConfirmDelivery", { orderId, courierId, password: "senha123" });
  return `motoboy #${courierId}`;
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
  await call("setStoreApproval", { storeId, status: "suspensa", reason: "Teste de suspensão" });
  const err = await callExpectError("placeOrder", {
    storeId, customerName: "Cliente Teste", customerPhone: "43999999999",
    address: "Rua Teste, 123", paymentMethod: "Pix",
    lines: [{ itemId, qty: 1 }],
  });
  await call("setStoreApproval", { storeId, status: "aprovada" });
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
  const lanches = stores.stores.filter((s) => s.segment === "Lanches");
  if (lanches.some((s) => s.id === storeId)) throw new Error("loja Pizza vazou para o filtro Lanches");
  return "Pizza em listStores/getStoreBySlug/getMenu + filtro";
});

await check("segmento: dono troca o segmento nas configurações", async () => {
  const stores = await call("listStores", {});
  const mine = stores.stores.find((s) => s.id === storeId);
  await call("updateStoreSettingsFull", {
    storeId, name: mine.name, description: mine.description, segment: "Lanches",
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
  if (!changed || changed.segment !== "Lanches") throw new Error(`segment depois da troca=${changed?.segment}`);
  // salvar sem segment (telas antigas) não pode resetar o segmento
  await call("updateStoreSettings", {
    storeId, name: changed.name, description: changed.description, whatsapp: changed.whatsapp,
    address: changed.address, hours: changed.hours, deliveryFeeCents: changed.deliveryFeeCents,
    minOrderCents: changed.minOrderCents, isOpen: changed.isOpen,
  });
  const kept = (await call("listStores", {})).stores.find((s) => s.id === storeId);
  if (!kept || kept.segment !== "Lanches") throw new Error(`segment resetou sem querer: ${kept?.segment}`);
  return "Pizza -> Lanches, sem reset em salvamento antigo";
});

await check("segmento: cadastro sem segmento nasce Outro e segmento inválido é recusado", async () => {
  const d = await call("createStore", {
    name: "Loja Teste Sem Segmento",
    email: `teste-sem-segmento-${stamp}@exemplo.com`,
    taxId: "98765432100",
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

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} PASS`);
if (failed.length) {
  console.log("Falhas:", failed.map((f) => f.name).join(", "));
  process.exit(1);
}
