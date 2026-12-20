// Drizzle schema for Maia Food — multi-store delivery menu system.
import { integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const stores = sqliteTable("stores", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  description: text("description").notNull().default(""),
  // Segmento/tipo de comida escolhido pelo dono da loja (lista fechada em actions.ts).
  segment: text("segment").notNull().default("Outro"),
  // Multicidade: cidade/UF onde a loja fica. O cliente escolhe a cidade no
  // marketplace e vê só as lojas dela; o dono com várias lojas gerencia
  // todas em Minhas lojas. Loja antiga sem cidade: dono preenche em
  // Configurações > Multi Cidades (ou Gerais/Perfil).
  city: text("city").notNull().default(""),
  state: text("state").notNull().default(""),
  // Multi Cidades (tela do print): função ligada = cliente escolhe a cidade
  // de entrega ao enviar o pedido, entre as cidades cadastradas da loja
  // (tabela store_cities), cada uma com taxa/mínimo/tempo próprios opcionais.
  multiCityEnabled: integer("multi_city_enabled", { mode: "boolean" }).notNull().default(false),
  // Indique e ganhe: código estável de indicação da loja (nasce igual ao
  // slug inicial e não muda se o dono trocar o final do link depois) e
  // vínculo com a loja que indicou esta (null = entrou sem indicação).
  referralCode: text("referral_code").notNull().default(""),
  referredByStoreId: integer("referred_by_store_id"),
  whatsapp: text("whatsapp").notNull().default(""),
  email: text("email").notNull().default(""),
  taxId: text("tax_id").notNull().default(""),
  address: text("address").notNull().default(""),
  hours: text("hours").notNull().default(""),
  deliveryFeeCents: integer("delivery_fee_cents").notNull().default(0),
  minOrderCents: integer("min_order_cents").notNull().default(0),
  isOpen: integer("is_open", { mode: "boolean" }).notNull().default(true),
  plan: text("plan", { enum: ["gratis", "essencial", "profissional", "sob_consulta", "basico", "completo"] }).notNull().default("gratis"),
  monthlyFeeCents: integer("monthly_fee_cents").notNull().default(0),
  subscriptionStatus: text("subscription_status", { enum: ["ativa", "pendente", "suspensa", "bloqueada"] }).notNull().default("ativa"),
  pixKey: text("pix_key").notNull().default(""),
  paymentMethods: text("payment_methods").notNull().default("Pix,Cartão,Dinheiro"),
  prepTimeMin: integer("prep_time_min").notNull().default(30),
  deliveryTimeMin: integer("delivery_time_min").notNull().default(45),
  deliveryRadiusKm: integer("delivery_radius_km").notNull().default(5),
  neighborhoodFees: text("neighborhood_fees").notNull().default(""),
  autoPrint: integer("auto_print", { mode: "boolean" }).notNull().default(false),
  printerName: text("printer_name").notNull().default(""),
  openingHoursJson: text("opening_hours_json").notNull().default(""),
  scheduledPause: text("scheduled_pause").notNull().default(""),
  loyaltyEnabled: integer("loyalty_enabled", { mode: "boolean" }).notNull().default(false),
  cashbackPercent: integer("cashback_percent").notNull().default(5),
  ifoodMerchantId: text("ifood_merchant_id").notNull().default(""),
  ifoodStatus: text("ifood_status", { enum: ["desconectado", "aguardando", "conectado"] }).notNull().default("desconectado"),
  ifoodAutoAccept: integer("ifood_auto_accept", { mode: "boolean" }).notNull().default(true),
  ifoodSyncMenu: integer("ifood_sync_menu", { mode: "boolean" }).notNull().default(false),
  // Integração iFood (app distribuído/PDV): credenciais da PLATAFORMA ficam
  // em variáveis de ambiente (IFOOD_CLIENT_ID/SECRET); cada lojista autoriza
  // a própria loja no Portal do Parceiro e os tokens DELE ficam só aqui no
  // servidor — nunca no storeShape nem em resposta ao cliente/painel.
  ifoodMerchantName: text("ifood_merchant_name").notNull().default(""),
  ifoodAccessToken: text("ifood_access_token").notNull().default(""),
  ifoodRefreshToken: text("ifood_refresh_token").notNull().default(""),
  ifoodTokenExpiresAt: integer("ifood_token_expires_at", { mode: "timestamp_ms" }),
  ifoodConnectedAt: integer("ifood_connected_at", { mode: "timestamp_ms" }),
  ifoodLastEventAt: integer("ifood_last_event_at", { mode: "timestamp_ms" }),
  ifoodLastError: text("ifood_last_error").notNull().default(""),
  // Verificador do fluxo userCode (vale minutos, some ao conectar).
  ifoodAuthVerifier: text("ifood_auth_verifier").notNull().default(""),
  ifoodAuthVerifierExpiresAt: integer("ifood_auth_verifier_expires_at", { mode: "timestamp_ms" }),
  loyaltyMode: text("loyalty_mode", { enum: ["desativado", "fidelidade", "cashback"] }).notNull().default("desativado"),
  couponsTextEnabled: integer("coupons_text_enabled", { mode: "boolean" }).notNull().default(true),
  showInactiveCoupons: integer("show_inactive_coupons", { mode: "boolean" }).notNull().default(true),
  deliveryOpen: integer("delivery_open", { mode: "boolean" }).notNull().default(true),
  // Canais do topo do painel (layout da referência): Fechar MaiaFood+iFood
  // fecha as plataformas sem fechar mesa/retirada; agendamento com início,
  // reabertura opcional e alcance (tudo/delivery/plataformas).
  onlineOpen: integer("online_open", { mode: "boolean" }).notNull().default(true),
  ifoodOpen: integer("ifood_open", { mode: "boolean" }).notNull().default(true),
  scheduledCloseAt: text("scheduled_close_at").notNull().default(""),
  scheduledReopenAt: text("scheduled_reopen_at").notNull().default(""),
  scheduledCloseScope: text("scheduled_close_scope", { enum: ["tudo", "delivery", "plataformas"] }).notNull().default("tudo"),
  // Tipos de pedido que a loja aceita (Configurações > Tipos de Pedido):
  // pelo menos um ligado — ex.: Brangus é só delivery, sem retirada.
  acceptsDelivery: integer("accepts_delivery", { mode: "boolean" }).notNull().default(true),
  acceptsPickup: integer("accepts_pickup", { mode: "boolean" }).notNull().default(true),
  // Funcionalidades Opcionais (interruptores por loja) em JSON; senhas de
  // cancelamento/desconto ficam como hash dentro dele e nunca voltam ao cliente.
  optionalFeaturesJson: text("optional_features_json").notNull().default(""),
  passwordHash: text("password_hash").notNull().default(""),
  approvalStatus: text("approval_status", { enum: ["aguardando", "aprovada", "recusada", "suspensa"] }).notNull().default("aprovada"),
  approvalReason: text("approval_reason").notNull().default(""),
  showCourierName: integer("show_courier_name", { mode: "boolean" }).notNull().default(true),
  aiSupportEnabled: integer("ai_support_enabled", { mode: "boolean" }).notNull().default(true),
  // Automação WhatsApp (API oficial da Meta), por loja. O token fica SÓ no
  // servidor: nunca entra no storeShape nem em nenhuma resposta ao cliente.
  waAutomationEnabled: integer("wa_automation_enabled", { mode: "boolean" }).notNull().default(false),
  waPhoneNumberId: text("wa_phone_number_id").notNull().default(""),
  waAccessToken: text("wa_access_token").notNull().default(""),
  waOutExtraText: text("wa_out_extra_text").notNull().default(""),
  waRobotMode: text("wa_robot_mode", { enum: ["maiafood", "ia"] }).notNull().default("maiafood"),
  waLastEvent: text("wa_last_event").notNull().default(""),
  // Pix automático do cliente (Mercado Pago OAuth, por loja): o lojista
  // conecta a PRÓPRIA conta pelo botão "Conectar Mercado Pago" (sem colar
  // chave, sem o dono da plataforma confirmar) e o dinheiro do cliente cai
  // direto na conta dele. Tokens ficam SÓ no servidor: nunca entram no
  // storeShape nem em nenhuma resposta ao cliente/painel.
  mpUserId: text("mp_user_id").notNull().default(""),
  mpAccessToken: text("mp_access_token").notNull().default(""),
  mpRefreshToken: text("mp_refresh_token").notNull().default(""),
  mpTokenExpiresAt: integer("mp_token_expires_at", { mode: "timestamp_ms" }),
  mpConnectedAt: integer("mp_connected_at", { mode: "timestamp_ms" }),
  mpPixEnabled: integer("mp_pix_enabled", { mode: "boolean" }).notNull().default(false),
  mpLastEvent: text("mp_last_event").notNull().default(""),
  aiWelcomeMessage: text("ai_welcome_message").notNull().default(""),
  aiHandoffRules: text("ai_handoff_rules").notNull().default(""),
  loyaltyPointsMode: text("loyalty_points_mode", { enum: ["por_real", "fixo"] }).notNull().default("por_real"),
  loyaltyPointsValue: integer("loyalty_points_value").notNull().default(1),
  loyaltyMinOrderCents: integer("loyalty_min_order_cents").notNull().default(0),
  loyaltyExpiryDays: integer("loyalty_expiry_days").notNull().default(0),
  // Configurações de Marketing (Marketing-Outros) em JSON por loja:
  // carrinho abandonado, Instagram, Google, automação, bônus, redes sociais
  // e histórico de sorteios. Ver MARKETING_DEFAULT em actions.ts.
  marketingJson: text("marketing_json").notNull().default(""),
  // CMV (Gestao): custos fixos do mes (luz, gas, agua, aluguel,
  // funcionarios, outros), produtos vendidos no mes e margem desejada,
  // em JSON por loja. Ver CMV_DEFAULT em actions.ts.
  cmvJson: text("cmv_json").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

// Cidades de entrega cadastradas pela loja (Configurações > Multi Cidades).
// Excluir é lixeira (deleted): some para o cliente, fica em "Cidades
// excluídas" para restaurar ou apagar de vez.
export const storeCities = sqliteTable("store_cities", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  name: text("name").notNull(),
  state: text("state").notNull().default(""),
  deliveryFeeCents: integer("delivery_fee_cents"),
  minOrderCents: integer("min_order_cents"),
  deliveryTimeMin: integer("delivery_time_min"),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  deleted: integer("deleted", { mode: "boolean" }).notNull().default(false),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const categories = sqliteTable("categories", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  name: text("name").notNull(),
  sortOrder: integer("sort_order").notNull().default(0),
  // Grupo desativado some do cardápio do cliente e não vende (Editar Cardápio).
  available: integer("available", { mode: "boolean" }).notNull().default(true),
});

export const items = sqliteTable("items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  categoryId: integer("category_id").notNull(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  priceCents: integer("price_cents").notNull(),
  imageKey: text("image_key"),
  available: integer("available", { mode: "boolean" }).notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
  code: text("code").notNull().default(""),
  tag: text("tag").notNull().default(""),
  stock: integer("stock"),
  isUpsell: integer("is_upsell", { mode: "boolean" }).notNull().default(false),
  isHighlight: integer("is_highlight", { mode: "boolean" }).notNull().default(false),
  complements: text("complements").notNull().default(""),
  deleted: integer("deleted", { mode: "boolean" }).notNull().default(false),
  stockControlled: integer("stock_controlled", { mode: "boolean" }).notNull().default(false),
  priceFromCents: integer("price_from_cents"),
  pdvId: text("pdv_id").notNull().default(""),
  strikePriceCents: integer("strike_price_cents"),
  costCents: integer("cost_cents"),
  activeDays: text("active_days").notNull().default(""),
  tagPromo: integer("tag_promo", { mode: "boolean" }).notNull().default(false),
  tagBestSeller: integer("tag_best_seller", { mode: "boolean" }).notNull().default(false),
  tagNew: integer("tag_new", { mode: "boolean" }).notNull().default(false),
  showDelivery: integer("show_delivery", { mode: "boolean" }).notNull().default(true),
  showTable: integer("show_table", { mode: "boolean" }).notNull().default(true),
  noLoyalty: integer("no_loyalty", { mode: "boolean" }).notNull().default(false),
  isAlcoholic: integer("is_alcoholic", { mode: "boolean" }).notNull().default(false),
  priceByKg: integer("price_by_kg", { mode: "boolean" }).notNull().default(false),
  freeShipping: integer("free_shipping", { mode: "boolean" }).notNull().default(false),
  requiresSchedule: integer("requires_schedule", { mode: "boolean" }).notNull().default(false),
  customTag1: text("custom_tag1").notNull().default(""),
  customTag2: text("custom_tag2").notNull().default(""),
  customTag3: text("custom_tag3").notNull().default(""),
  noteLabel: text("note_label").notNull().default(""),
  specificHours: integer("specific_hours", { mode: "boolean" }).notNull().default(false),
  specificStart: text("specific_start").notNull().default(""),
  specificEnd: text("specific_end").notNull().default(""),
  imageKey2: text("image_key2"),
  imageKey3: text("image_key3"),
  imageKey4: text("image_key4"),
  imageKey5: text("image_key5"),
  optionsJson: text("options_json").notNull().default(""),
  // Ficha tecnica universal (CMV multissegmento): a receita rende
  // recipePortions porcoes (ex.: massa rende 4 pizzas, panela rende 10
  // marmitas); custo/baixa por venda = receita / porcoes. packagingCents =
  // embalagem DESTE produto (0 = usa a embalagem geral do CMV).
  recipePortions: integer("recipe_portions").notNull().default(1),
  packagingCents: integer("packaging_cents").notNull().default(0),
});

// Materia-Prima: cadastro UNIVERSAL de insumos da loja (CMV + ficha
// tecnica + estoque integrados, qualquer segmento): o mesmo insumo tem
// preco de compra, entra na ficha tecnica dos produtos e baixa do
// estoque a cada venda. origin ficou so por compatibilidade (0044
// unificou as listas antigas cmv/estoque numa so).
// Quantidades em milésimos da unidade (quantityMilli/stockMilli): 1500 = 1,5.
// yieldPercent = aproveitamento: compra 1 kg, depois de limpar sobram
// 900 g = 90%. O custo REAL da parte aproveitada é costCents / (yield/100)
// (ver rawEffectiveCostCents em actions.ts). 100 = sem desperdício.
export const rawMaterials = sqliteTable("raw_materials", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  origin: text("origin", { enum: ["estoque", "cmv"] }).notNull().default("estoque"),
  name: text("name").notNull(),
  unit: text("unit").notNull().default("un"),
  costCents: integer("cost_cents").notNull().default(0),
  yieldPercent: integer("yield_percent").notNull().default(100),
  // Planilha do pacote (CMV): valor pago no pacote e quanto ele traz
  // (milésimos da unidade: cheddar 120 fatias = 120000; carne 1 kg = 1000).
  // Custo por unidade = packageCents / (packageQuantityMilli/1000), exato,
  // sem o lojista precisar dividir na mão. 0 = insumo antigo, usa costCents.
  packageCents: integer("package_cents").notNull().default(0),
  packageQuantityMilli: integer("package_quantity_milli").notNull().default(0),
  stockMilli: integer("stock_milli"),
  minStockMilli: integer("min_stock_milli").notNull().default(0),
  // Cadastro universal: categoria (ex.: Proteinas, Hortifruti, Embalagens),
  // fornecedor e quando o preco de compra foi atualizado pela ultima vez.
  category: text("category").notNull().default(""),
  supplier: text("supplier").notNull().default(""),
  priceUpdatedAt: integer("price_updated_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

// Historico de alteracao de custo do insumo: toda vez que o preco de
// compra muda, fica registrado (de quanto para quanto, fornecedor, data)
// para o painel mostrar a evolucao dos custos. Por loja (multilojista).
export const rawMaterialCostHistory = sqliteTable("raw_material_cost_history", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  rawMaterialId: integer("raw_material_id").notNull(),
  name: text("name").notNull().default(""),
  oldUnitCostCents: integer("old_unit_cost_cents").notNull().default(0),
  newUnitCostCents: integer("new_unit_cost_cents").notNull().default(0),
  packageCents: integer("package_cents").notNull().default(0),
  packageQuantityMilli: integer("package_quantity_milli").notNull().default(0),
  supplier: text("supplier").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

// Movimentacao de estoque do insumo: venda (baixa automatica pela ficha),
// entrada (compra), ajuste (contagem), descarte (desperdicio) e devolucao
// (pedido Pix nao pago). quantityMilli com sinal, na unidade do insumo.
export const stockMovements = sqliteTable("stock_movements", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  rawMaterialId: integer("raw_material_id").notNull(),
  type: text("type", { enum: ["venda", "entrada", "ajuste", "descarte", "devolucao"] }).notNull().default("ajuste"),
  quantityMilli: integer("quantity_milli").notNull().default(0),
  unitCostCents: integer("unit_cost_cents").notNull().default(0),
  orderId: integer("order_id"),
  note: text("note").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

// Ficha técnica: quanto de cada insumo entra em 1 unidade do item.
// O custo do item (costCents) é recalculado a partir da ficha.
export const itemIngredients = sqliteTable("item_ingredients", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  itemId: integer("item_id").notNull(),
  rawMaterialId: integer("raw_material_id").notNull(),
  quantityMilli: integer("quantity_milli").notNull().default(1000),
});

// Biblioteca de Fotos da Loja: toda foto já usada num item ou enviada para a
// loja fica registrada aqui (uma linha por loja + chave), para o lojista
// escolher tocando na foto dentro do MaiaFood, sem depender da galeria do
// celular abrir dentro do aplicativo.
export const storePhotos = sqliteTable(
  "store_photos",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    storeId: integer("store_id").notNull(),
    imageKey: text("image_key").notNull(),
    label: text("label").notNull().default(""),
    source: text("source", { enum: ["item", "enviada"] }).notNull().default("enviada"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  },
  (t) => [uniqueIndex("store_photos_store_key_unique").on(t.storeId, t.imageKey)],
);

export const orders = sqliteTable("orders", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  customerName: text("customer_name").notNull(),
  customerPhone: text("customer_phone").notNull().default(""),
  address: text("address").notNull().default(""),
  notes: text("notes").notNull().default(""),
  paymentMethod: text("payment_method").notNull().default("Pix"),
  changeForCents: integer("change_for_cents"),
  subtotalCents: integer("subtotal_cents").notNull(),
  deliveryFeeCents: integer("delivery_fee_cents").notNull().default(0),
  totalCents: integer("total_cents").notNull(),
  // aguardando_pagamento: pedido Pix automático criado, QR gerado, mas o
  // cliente ainda não pagou — NÃO aparece no painel, não toca sirene, não
  // imprime e não conta como venda. Pagou (webhook/consulta) -> "novo" (ou
  // "preparando" com aceite automático). Expirou/cancelou -> "cancelado".
  status: text("status", { enum: ["aguardando_pagamento", "novo", "preparando", "pronto", "saiu", "entregue", "cancelado", "recusado"] }).notNull().default("novo"),
  // Pagamento online do cliente (só Pix automático via Mercado Pago da
  // loja; cartão continua na maquininha na entrega/retirada).
  paymentStatus: text("payment_status", { enum: ["", "aguardando", "pago", "expirado", "cancelado"] }).notNull().default(""),
  paymentProvider: text("payment_provider").notNull().default(""),
  paymentChargeId: text("payment_charge_id").notNull().default(""),
  pixCode: text("pix_code").notNull().default(""),
  pixQrCode: text("pix_qr_code").notNull().default(""),
  paymentExpiresAt: integer("payment_expires_at", { mode: "timestamp_ms" }),
  paidAt: integer("paid_at", { mode: "timestamp_ms" }),
  refusalReason: text("refusal_reason").notNull().default(""),
  loyaltyPointsCredited: integer("loyalty_points_credited").notNull().default(0),
  cashbackCreditedCents: integer("cashback_credited_cents").notNull().default(0),
  cashbackUsedCents: integer("cashback_used_cents").notNull().default(0),
  source: text("source", { enum: ["online", "balcao", "mesa", "telefone", "ifood"] }).notNull().default("online"),
  // Pedido vindo de plataforma externa (iFood): id/display/status de lá,
  // para não duplicar em polling/webhook repetido e sincronizar o ciclo
  // (confirmar/pronto/despachar/cancelar) sem perder o vínculo.
  externalProvider: text("external_provider").notNull().default(""),
  externalOrderId: text("external_order_id").notNull().default(""),
  externalDisplayId: text("external_display_id").notNull().default(""),
  externalStatus: text("external_status").notNull().default(""),
  externalPayloadJson: text("external_payload_json").notNull().default(""),
  tableId: integer("table_id"),
  discountCents: integer("discount_cents").notNull().default(0),
  couponCode: text("coupon_code").notNull().default(""),
  orderType: text("order_type", { enum: ["delivery", "retirada", "express", "mesa"] }).notNull().default("delivery"),
  scheduledAt: text("scheduled_at").notNull().default(""),
  paid: integer("paid", { mode: "boolean" }).notNull().default(false),
  courier: text("courier").notNull().default(""),
  courierId: integer("courier_id"),
  readyAt: integer("ready_at", { mode: "timestamp_ms" }),
  dispatchedAt: integer("dispatched_at", { mode: "timestamp_ms" }),
  deliveredAt: integer("delivered_at", { mode: "timestamp_ms" }),
  // Carimbo da finalização (entregue/cancelado/recusado): o acompanhamento
  // do cliente mostra o pedido finalizado por ~6 horas e depois some da
  // tela dele. Nada é apagado — painel/histórico do lojista continuam.
  finishedAt: integer("finished_at", { mode: "timestamp_ms" }),
  deliveryProblem: text("delivery_problem").notNull().default(""),
  // Cidade de entrega escolhida pelo cliente (Multi Cidades), ex.: "Rolândia/PR".
  deliveryCity: text("delivery_city").notNull().default(""),
  waAcceptedNotifiedAt: integer("wa_accepted_notified_at", { mode: "timestamp_ms" }),
  waDispatchedNotifiedAt: integer("wa_dispatched_notified_at", { mode: "timestamp_ms" }),
  customerCpf: text("customer_cpf").notNull().default(""),
  pickupCode: text("pickup_code").notNull().default(""),
  surchargeCents: integer("surcharge_cents").notNull().default(0),
  serviceFeeCents: integer("service_fee_cents").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const couriers = sqliteTable("couriers", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  name: text("name").notNull(),
  phone: text("phone").notNull().default(""),
  email: text("email").notNull().default(""),
  passwordHash: text("password_hash").notNull().default(""),
  accessCodeHash: text("access_code_hash").notNull().default(""),
  sessionTokenHash: text("session_token_hash").notNull().default(""),
  feeCents: integer("fee_cents").notNull().default(0),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

// Equipe da loja (gerente/funcionário): login PRÓPRIO, amarrado a UMA loja.
// O dono entra com o acesso principal e enxerga/gerencia todas as lojas dele;
// cada gerente/funcionário só entra na loja dele, com as permissões que o
// dono liberar (financeiro e mensalidade nascem desligados). Senha e token
// de sessão ficam só como hash.
export const storeStaff = sqliteTable("store_staff", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  name: text("name").notNull(),
  email: text("email").notNull().default(""),
  phone: text("phone").notNull().default(""),
  role: text("role", { enum: ["gerente", "atendente", "garcom", "cozinha", "caixa"] }).notNull().default("atendente"),
  permissionsJson: text("permissions_json").notNull().default("[]"),
  passwordHash: text("password_hash").notNull().default(""),
  sessionTokenHash: text("session_token_hash").notNull().default(""),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  lastLoginAt: integer("last_login_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const orderItems = sqliteTable("order_items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  orderId: integer("order_id").notNull(),
  itemId: integer("item_id"),
  itemName: text("item_name").notNull(),
  unitPriceCents: integer("unit_price_cents").notNull(),
  qty: integer("qty").notNull(),
  note: text("note").notNull().default(""),
  optionsText: text("options_text").notNull().default(""),
  // Custo de producao (ficha tecnica + embalagem) gravado NO MOMENTO da
  // venda: relatorio de CMV/lucro usa este valor, mesmo se o preco do
  // insumo mudar depois. Null = venda antiga, sem custo registrado.
  unitCostCents: integer("unit_cost_cents"),
});

export const tablesStore = sqliteTable("tables_store", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  name: text("name").notNull(),
  seats: integer("seats").notNull().default(4),
  status: text("status", { enum: ["livre", "ocupada", "atendimento"] }).notNull().default("livre"),
  customerName: text("customer_name").notNull().default(""),
  openedAt: integer("opened_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const cashSessions = sqliteTable("cash_sessions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  openedAt: integer("opened_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  closedAt: integer("closed_at", { mode: "timestamp_ms" }),
  openingCents: integer("opening_cents").notNull().default(0),
  closingCents: integer("closing_cents"),
  notes: text("notes").notNull().default(""),
});

export const cashMovements = sqliteTable("cash_movements", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  sessionId: integer("session_id"),
  type: text("type", { enum: ["entrada", "saida", "sangria", "suprimento"] }).notNull().default("entrada"),
  amountCents: integer("amount_cents").notNull(),
  description: text("description").notNull().default(""),
  paymentMethod: text("payment_method").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const coupons = sqliteTable("coupons", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  code: text("code").notNull(),
  discountType: text("discount_type", { enum: ["percent", "fixo", "entrega_gratis"] }).notNull().default("percent"),
  discountValue: integer("discount_value").notNull().default(0),
  minOrderCents: integer("min_order_cents").notNull().default(0),
  expiresAt: text("expires_at").notNull().default(""),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  maxUses: integer("max_uses"),
  usedCount: integer("used_count").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const customers = sqliteTable("customers", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  name: text("name").notNull(),
  phone: text("phone").notNull().default(""),
  points: integer("points").notNull().default(0),
  cashbackCents: integer("cashback_cents").notNull().default(0),
  totalOrders: integer("total_orders").notNull().default(0),
  totalSpentCents: integer("total_spent_cents").notNull().default(0),
  email: text("email").notNull().default(""),
  birthday: text("birthday").notNull().default(""),
  neighborhood: text("neighborhood").notNull().default(""),
  street: text("street").notNull().default(""),
  number: text("number").notNull().default(""),
  complement: text("complement").notNull().default(""),
  isAmbassador: integer("is_ambassador", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

// Bloquear Cliente (Eduardo, 2026-12-20): bloqueio por telefone, isolado
// por loja. Telefone guardado só com dígitos e sem o 55 do Brasil, para
// "(43) 99999-1111", "43999991111" e "+55 43 99999-1111" serem o mesmo.
export const blockedCustomers = sqliteTable("blocked_customers", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  name: text("name").notNull().default(""),
  phone: text("phone").notNull(),
  reason: text("reason").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const customerAddresses = sqliteTable("customer_addresses", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  customerId: integer("customer_id").notNull(),
  neighborhood: text("neighborhood").notNull().default(""),
  street: text("street").notNull().default(""),
  number: text("number").notNull().default(""),
  complement: text("complement").notNull().default(""),
  isDefault: integer("is_default", { mode: "boolean" }).notNull().default(false),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const broadcasts = sqliteTable("broadcasts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  title: text("title").notNull(),
  message: text("message").notNull(),
  audience: text("audience", { enum: ["todos", "clientes", "inativos", "fieis"] }).notNull().default("todos"),
  status: text("status", { enum: ["rascunho", "pronto", "enviado"] }).notNull().default("rascunho"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const bills = sqliteTable("bills", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  kind: text("kind", { enum: ["pagar", "receber"] }).notNull().default("pagar"),
  description: text("description").notNull(),
  category: text("category").notNull().default(""),
  supplier: text("supplier").notNull().default(""),
  amountCents: integer("amount_cents").notNull(),
  dueDate: text("due_date").notNull().default(""),
  paid: integer("paid", { mode: "boolean" }).notNull().default(false),
  deleted: integer("deleted", { mode: "boolean" }).notNull().default(false),
  paymentMethod: text("payment_method").notNull().default(""),
  paidAt: text("paid_at").notNull().default(""),
  // Fiado lançado na mão (Relatórios > Fiado): nome e telefone de quem deve.
  customerName: text("customer_name").notNull().default(""),
  customerPhone: text("customer_phone").notNull().default(""),
  // Fiado automático do pedido: pedido pago no fiado lança esta conta
  // sozinho (nome/telefone/valor do pedido); baixar marca o pedido pago.
  orderId: integer("order_id"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

// Categorias e fornecedores das Contas a Pagar/Receber: cadastro próprio da
// loja (criar/renomear/excluir). A conta guarda o nome; renomear aqui
// atualiza as contas da loja que usam o nome antigo.
export const billCategories = sqliteTable("bill_categories", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  name: text("name").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const billSuppliers = sqliteTable("bill_suppliers", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  name: text("name").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const referrals = sqliteTable("referrals", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  referredName: text("referred_name").notNull(),
  referredStore: text("referred_store").notNull().default(""),
  month: text("month").notNull().default(""),
  commissionCents: integer("commission_cents").notNull().default(0),
  status: text("status").notNull().default("pendente"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const referralBank = sqliteTable("referral_bank", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull().unique(),
  pixKey: text("pix_key").notNull().default(""),
  bankName: text("bank_name").notNull().default(""),
  holderName: text("holder_name").notNull().default(""),
});

export const partners = sqliteTable("partners", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  name: text("name").notNull(),
  category: text("category").notNull().default(""),
  description: text("description").notNull().default(""),
  siteUrl: text("site_url").notNull().default(""),
  whatsapp: text("whatsapp").notNull().default(""),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const invoices = sqliteTable("invoices", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  dueDate: text("due_date").notNull().default(""),
  amountCents: integer("amount_cents").notNull(),
  // "gratis" = fatura coberta por mensalidade grátis concedida pelo dono da
  // plataforma no Painel do dono (não é pagamento: não entra em relatório
  // de mensalidade paga nem gera comissão de indicação).
  status: text("status", { enum: ["aberto", "pago", "gratis"] }).notNull().default("aberto"),
  pixCode: text("pix_code").notNull().default(""),
  // Mensalidade automática: mês de referência (YYYY-MM), provedor de
  // pagamento que gerou a cobrança PIX e confirmação do pagamento.
  referenceMonth: text("reference_month").notNull().default(""),
  provider: text("provider").notNull().default("manual"),
  providerChargeId: text("provider_charge_id").notNull().default(""),
  pixQrCode: text("pix_qr_code").notNull().default(""),
  paidAt: integer("paid_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const platformSettings = sqliteTable("platform_settings", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  key: text("key").notNull().unique(),
  value: text("value").notNull().default(""),
});

export const loyaltyHistory = sqliteTable("loyalty_history", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  customerId: integer("customer_id"),
  phone: text("phone").notNull().default(""),
  pointsDelta: integer("points_delta").notNull(),
  kind: text("kind", { enum: ["ganho", "troca", "expiracao", "ajuste", "estorno"] }).notNull().default("ganho"),
  reason: text("reason").notNull().default(""),
  orderId: integer("order_id"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const loyaltyRewards = sqliteTable("loyalty_rewards", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  name: text("name").notNull(),
  kind: text("kind", { enum: ["desconto_reais", "desconto_percent", "produto", "cupom"] }).notNull().default("desconto_reais"),
  valueCents: integer("value_cents").notNull().default(0),
  percent: integer("percent").notNull().default(0),
  itemId: integer("item_id"),
  pointsCost: integer("points_cost").notNull().default(100),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  maxUses: integer("max_uses"),
  usedCount: integer("used_count").notNull().default(0),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const socialPosts = sqliteTable("social_posts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  kind: text("kind", { enum: ["foto", "video", "promocao", "novidade"] }).notNull().default("novidade"),
  text: text("text").notNull().default(""),
  imageKey: text("image_key"),
  videoUrl: text("video_url").notNull().default(""),
  itemId: integer("item_id"),
  couponCode: text("coupon_code").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const socialLikes = sqliteTable("social_likes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  postId: integer("post_id").notNull(),
  deviceKey: text("device_key").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const socialComments = sqliteTable("social_comments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  postId: integer("post_id").notNull(),
  authorName: text("author_name").notNull().default("Cliente"),
  text: text("text").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const socialFollows = sqliteTable("social_follows", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  deviceKey: text("device_key").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const aiChats = sqliteTable("ai_chats", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  deviceKey: text("device_key").notNull(),
  customerName: text("customer_name").notNull().default(""),
  customerPhone: text("customer_phone").notNull().default(""),
  needsHuman: integer("needs_human", { mode: "boolean" }).notNull().default(false),
  handoffReason: text("handoff_reason").notNull().default(""),
  draftJson: text("draft_json").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const aiChatMessages = sqliteTable("ai_chat_messages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  chatId: integer("chat_id").notNull(),
  role: text("role", { enum: ["cliente", "ia"] }).notNull(),
  text: text("text").notNull(),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const healthEvents = sqliteTable("health_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id"),
  kind: text("kind").notNull(),
  severity: text("severity", { enum: ["info", "alerta", "critico"] }).notNull().default("alerta"),
  title: text("title").notNull(),
  detail: text("detail").notNull().default(""),
  refType: text("ref_type").notNull().default(""),
  refId: integer("ref_id"),
  actionTaken: text("action_taken").notNull().default(""),
  status: text("status", { enum: ["aberto", "corrigido", "resolvido"] }).notNull().default("aberto"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  resolvedAt: integer("resolved_at", { mode: "timestamp_ms" }),
});

export const viewerSessions = sqliteTable("viewer_sessions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  viewerKey: text("viewer_key").notNull().unique(),
  storeId: integer("store_id"),
  storeIdsJson: text("store_ids_json").notNull().default("[]"),
  courierId: integer("courier_id"),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const deviceSessions = sqliteTable("device_sessions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  deviceKey: text("device_key").notNull().unique(),
  storeId: integer("store_id"),
  storeIdsJson: text("store_ids_json").notNull().default("[]"),
  storeTokenHash: text("store_token_hash").notNull().default(""),
  courierId: integer("courier_id"),
  courierTokenHash: text("courier_token_hash").notNull().default(""),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

// Sessao de acesso do DONO lojista (seguranca por loja, 2026-12-16): token
// opaco aleatorio, guardado so como hash, revogavel e com validade. A lista
// de lojas e um retrato do login/cadastro comprovado por senha: compartilhar
// e-mail/WhatsApp/CPF com outra loja, sozinho, nao amplia o acesso depois.
export const storeAccessSessions = sqliteTable("store_access_sessions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  tokenHash: text("token_hash").notNull().unique(),
  storeIdsJson: text("store_ids_json").notNull().default("[]"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  lastUsedAt: integer("last_used_at", { mode: "timestamp_ms" }),
  revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
});

export const adminAudit = sqliteTable("admin_audit", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  action: text("action").notNull(),
  detail: text("detail").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const orderReviews = sqliteTable("order_reviews", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  orderId: integer("order_id").notNull().unique(),
  customerName: text("customer_name").notNull().default(""),
  stars: integer("stars").notNull(),
  comment: text("comment").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

// Relatórios: visitas ao cardápio público da loja (Número de Visitantes).
// Uma linha por abertura do link do cliente; deviceKey identifica o aparelho
// sem guardar dado pessoal, para contar visitantes únicos.
export const storeVisits = sqliteTable("store_visits", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  deviceKey: text("device_key").notNull().default(""),
  source: text("source").notNull().default("cardapio"),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

// Relatórios: auditoria da loja — itens editados/removidos e alterações de
// formas de pagamento. Detail é texto legível, sem segredos (nunca a chave PIX).
export const storeAudit = sqliteTable("store_audit", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  kind: text("kind", { enum: ["item", "pagamento"] }).notNull().default("item"),
  action: text("action").notNull(),
  detail: text("detail").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

// Carrinho abandonado: sacola montada no cardápio com WhatsApp informado e
// sem pedido fechado. Um registro aberto por aparelho/loja; ao fechar o
// pedido vira "convertido" e sai da lista de recuperação.
export const abandonedCarts = sqliteTable("abandoned_carts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  deviceKey: text("device_key").notNull().default(""),
  customerName: text("customer_name").notNull().default(""),
  customerPhone: text("customer_phone").notNull().default(""),
  itemsText: text("items_text").notNull().default(""),
  subtotalCents: integer("subtotal_cents").notNull().default(0),
  status: text("status", { enum: ["aberto", "recuperado", "convertido", "descartado"] }).notNull().default("aberto"),
  recoveredAt: text("recovered_at").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

// Sugestões e Atualizações: novidades datadas publicadas pelo dono da
// plataforma para todos os lojistas (tela Atualizações do painel da loja).
export const platformUpdates = sqliteTable("platform_updates", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  title: text("title").notNull(),
  body: text("body").notNull().default(""),
  // Data exibida no cartão (AAAA-MM-DD), escolhida pelo dono ao publicar.
  publishedDate: text("published_date").notNull().default(""),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

// Sugestões enviadas pelo lojista (tela Sugestões): o dono lê e responde no
// Painel do dono; a resposta aparece para a loja que enviou.
export const storeSuggestions = sqliteTable("store_suggestions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  category: text("category").notNull().default("Sugestão"),
  message: text("message").notNull(),
  status: text("status", { enum: ["nova", "lida", "respondida", "arquivada"] }).notNull().default("nova"),
  ownerReply: text("owner_reply").notNull().default(""),
  repliedAt: text("replied_at").notNull().default(""),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

// Agente local de impressão (Windows, pasta maiafood-impressora): programa
// instalado no PC da loja que imprime na impressora Bluetooth antiga (SPP,
// via porta COM) ou numa impressora instalada no Windows — o navegador não
// alcança esse Bluetooth. O pareamento é por código curto gerado no painel
// (vale 15 min, uso único); o agente guarda um token próprio e o servidor
// guarda só o hash dele. Revogar no painel corta o acesso na hora.
export const printPairingCodes = sqliteTable("print_pairing_codes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  codeHash: text("code_hash").notNull(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  usedAt: integer("used_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

export const printAgents = sqliteTable("print_agents", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id").notNull(),
  name: text("name").notNull().default("PC da loja"),
  tokenHash: text("token_hash").notNull(),
  printerLabel: text("printer_label").notNull().default(""),
  active: integer("active", { mode: "boolean" }).notNull().default(true),
  lastSeenAt: integer("last_seen_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

// Fila de impressão: cada comanda vira um trabalho. Pedido novo com
// impressão automática ligada E agente pareado entra sozinho (dedupeKey
// impede duplicar o mesmo pedido); o painel também pode mandar na mão e
// mandar comanda de teste. O agente busca (claim), imprime e confirma;
// erro fica registrado com a mensagem para o lojista tentar de novo.
export const printJobs = sqliteTable(
  "print_jobs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    storeId: integer("store_id").notNull(),
    orderId: integer("order_id"),
    agentId: integer("agent_id"),
    kind: text("kind", { enum: ["pedido", "teste", "manual"] }).notNull().default("pedido"),
    title: text("title").notNull().default(""),
    receiptText: text("receipt_text").notNull(),
    paper: text("paper", { enum: ["58", "80"] }).notNull().default("80"),
    copies: integer("copies").notNull().default(1),
    cutter: integer("cutter", { mode: "boolean" }).notNull().default(true),
    status: text("status", { enum: ["pendente", "imprimindo", "impresso", "erro", "cancelado"] }).notNull().default("pendente"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error").notNull().default(""),
    dedupeKey: text("dedupe_key"),
    claimedAt: integer("claimed_at", { mode: "timestamp_ms" }),
    printedAt: integer("printed_at", { mode: "timestamp_ms" }),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  },
  (t) => [uniqueIndex("print_jobs_dedupe_unique").on(t.dedupeKey)],
);

// Mensalidade grátis concedida pelo dono da plataforma (pedido do Eduardo,
// 2026-12-14): SÓ no Painel do dono — o lojista não vê opção de pedir, não
// pede e não gerencia; ele só deixa de ser cobrado no período. Concedida por
// e-mail/telefone/CPF-CNPJ: se a loja já existe, amarra nela (storeId); se
// ainda não existe, fica pendente pelo identificador e amarra sozinha quando
// a loja se cadastrar com aquele dado. startsOn/endsOn são dias corridos
// (YYYY-MM-DD, endsOn = último dia coberto, inclusive). Fatura com
// vencimento dentro do período não é gerada/cobrada e nunca bloqueia.
// Revogar encerra daí para frente: fatura já marcada "gratis" não volta a
// ser cobrada (sem cobrança retroativa).
export const subscriptionFreePeriods = sqliteTable("subscription_free_periods", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  storeId: integer("store_id"),
  identifierKind: text("identifier_kind", { enum: ["email", "telefone", "cpf_cnpj"] }).notNull(),
  identifierValue: text("identifier_value").notNull(),
  months: integer("months").notNull(),
  startsOn: text("starts_on").notNull(),
  endsOn: text("ends_on").notNull(),
  reason: text("reason").notNull().default(""),
  status: text("status", { enum: ["ativa", "revogada"] }).notNull().default("ativa"),
  revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

// Recuperação de senha do lojista ("Esqueci a Senha"): pedido com código
// temporário guardado SÓ como hash, uso único, expiração curta e limite de
// tentativas. Sem e-mail/WhatsApp automático conectado, o pedido fica
// aguardando o suporte/dono conferir a identidade pelo contato cadastrado e
// liberar o código no Painel do dono — ninguém troca a senha só sabendo o
// e-mail/WhatsApp/CPF da loja. storeIdsJson cobre o dono com várias lojas
// no mesmo login: a senha nova vale para todas elas.
export const passwordResetRequests = sqliteTable("password_reset_requests", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  publicRef: text("public_ref").notNull().unique(),
  storeIdsJson: text("store_ids_json").notNull().default("[]"),
  identifierHash: text("identifier_hash").notNull().default(""),
  identifierMasked: text("identifier_masked").notNull().default(""),
  channel: text("channel", { enum: ["suporte", "email"] }).notNull().default("suporte"),
  status: text("status", { enum: ["aguardando_suporte", "pronto", "usado", "expirado", "cancelado"] }).notNull().default("aguardando_suporte"),
  codeHash: text("code_hash").notNull().default(""),
  attempts: integer("attempts").notNull().default(0),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  approvedAt: integer("approved_at", { mode: "timestamp_ms" }),
  usedAt: integer("used_at", { mode: "timestamp_ms" }),
  createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

// Eventos do iFood (polling a cada 30s e/ou webhook assinado): cada evento
// fica gravado ANTES de processar, com id único — evento repetido não cria
// pedido duplicado e acknowledgment só sai depois de gravado/processado.
export const ifoodEvents = sqliteTable(
  "ifood_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    storeId: integer("store_id"),
    merchantId: text("merchant_id").notNull().default(""),
    eventId: text("event_id").notNull(),
    externalOrderId: text("external_order_id").notNull().default(""),
    code: text("code").notNull().default(""),
    fullCode: text("full_code").notNull().default(""),
    source: text("source", { enum: ["polling", "webhook"] }).notNull().default("polling"),
    payloadJson: text("payload_json").notNull().default("{}"),
    processedAt: integer("processed_at", { mode: "timestamp_ms" }),
    acknowledgedAt: integer("acknowledged_at", { mode: "timestamp_ms" }),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error").notNull().default(""),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  },
  (t) => [uniqueIndex("ifood_events_event_id_unique").on(t.eventId)],
);

// Fila de sincronização MaiaFood -> iFood (confirmar, pronto, despachar,
// cancelar): se a API falhar, tenta de novo com espera crescente em vez de
// perder a mudança de status que o lojista fez no painel.
export const ifoodOutbox = sqliteTable(
  "ifood_outbox",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    storeId: integer("store_id").notNull(),
    orderId: integer("order_id"),
    externalOrderId: text("external_order_id").notNull(),
    action: text("action", { enum: ["confirm", "startPreparation", "readyToPickup", "dispatch", "requestCancellation"] }).notNull(),
    payloadJson: text("payload_json").notNull().default("{}"),
    status: text("status", { enum: ["pendente", "feito", "erro"] }).notNull().default("pendente"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: integer("next_attempt_at", { mode: "timestamp_ms" }),
    lastError: text("last_error").notNull().default(""),
    dedupeKey: text("dedupe_key"),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
    updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
  },
  (t) => [uniqueIndex("ifood_outbox_dedupe_unique").on(t.dedupeKey)],
);
