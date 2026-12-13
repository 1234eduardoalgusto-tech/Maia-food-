# Maia Food — checklist de deploy na Railway

Nada aqui foi feito ainda. Cada item precisa ser marcado na hora, com
aprovação do Eduardo antes de qualquer gasto.

## 1. Conta Railway (não criada)

- [ ] Criar conta na Railway (Hobby, ~US$ 5/mês + disco ~US$ 0,15/GB).
- [ ] Criar projeto novo e conectar este pacote (upload do diretório ou
      repositório Git com o conteúdo de `maia-food-deploy/`).

## 2. Volume persistente (obrigatório)

- [ ] Criar volume na Railway e montar em `/data`.
- [ ] Definir variável `DATA_DIR=/data` no serviço.
- [ ] Sem isso o banco some a cada deploy — não subir sem volume.

## 3. Dados do Eduardo (na hora, com backup)

- [ ] Backup do `app.db` original da Muse.
- [ ] Copiar `app.db` para o volume (`/data/app.db`).
- [ ] Copiar fotos enviadas para `/data/blobs/` (se houver — hoje as fotos
      da Brangus são `demo:*`, embutidas no cliente).
- [ ] Subir o serviço e conferir no log: `database ready` + 18 migrações.

## 3b. Senha do dono da plataforma (OBRIGATÓRIO)

- [ ] Definir a variável `MAIA_OWNER_PASSWORD` no serviço (Railway >
      serviço > Variáveis > Nova variável) com a senha que SÓ o dono do
      MaiaFood conhece, e implantar. Nunca commitar, nunca mandar no chat.
- Sem essa variável, o Painel do dono fica trancado para todo mundo
  (inclusive o dono) e as ações administrativas são recusadas no servidor.
- Depois de definir: abrir maiafood.com.br > Painel do dono (só aparece na
  página inicial, nunca no link da loja do cliente) > digitar a senha.
  A sessão dura 30 dias neste aparelho; trocar a variável invalida as
  sessões antigas.

## 3c. Automação WhatsApp (API oficial da Meta, por loja)

- Cada loja conecta o próprio número em Configurações > Automação
  WhatsApp: Phone Number ID + token da conta Business verificada na Meta.
  O token fica só no servidor (banco da loja) e nunca volta para a tela.
- Com interruptor ligado e credenciais salvas, aceitar o pedido e
  despachar enviam o aviso automático ao cliente (Graph API
  `/{phone-number-id}/messages`). Sem conexão, nada é fingido: vale o
  botão manual de WhatsApp no pedido. Falha de envio é registrada na
  tela da automação e na Saúde do Sistema, sem travar o pedido.
- Custo das mensagens é da Meta (~R$ 0,035/msg de utilidade no Brasil),
  cobrado na conta Business da loja. Fora da janela de 24h a Meta pode
  exigir template de utilidade aprovado — se o envio for recusado, o
  motivo aparece no último evento da tela.
- `WHATSAPP_API_STUB=1` existe só para teste local (simula a Graph API);
  nunca definir em produção.

## 4. IA externa (opcional — decidir antes ou depois)

- [ ] Decidir: publicar com Atendimento IA em fallback (sem custo) ou
      contratar chave de LLM (custo por uso, à parte).
- [ ] Se contratar: definir `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL`
      como variáveis do serviço. Nunca commitar a chave.

## 4b. Mensalidade automática PIX (opcional — ativar quando tiver provedor)

- [ ] Conta do provedor (Mercado Pago ou Asaas) no CNPJ do dono do MaiaFood,
      para o dinheiro cair direto na conta/PJ dele.
- [ ] Definir como variáveis do serviço (nunca commitar, nunca no painel):
      `PAYMENT_PROVIDER=mercadopago` ou `asaas`,
      `PAYMENT_API_KEY` = chave do provedor (Mercado Pago: Access Token
      de produção), `PAYMENT_WEBHOOK_SECRET` = segredo do webhook (ver
      abaixo), `PUBLIC_BASE_URL=https://maiafood.com.br` e, no Asaas de
      teste, `PAYMENT_ENV=sandbox`.
- [ ] Mercado Pago (Checkout Transparente / **API de Orders** — a API de
      Payments será descontinuada): aplicação no painel de
      desenvolvedores com Tipo de API = API de Orders e ambiente de
      produção ativado. Cobrança via `POST /v1/orders` (`type=online`,
      Pix `bank_transfer`); confirmação via `GET /v1/orders/{id}`.
- [ ] Webhook do Mercado Pago: painel de desenvolvedores > aplicação >
      **Webhooks > Configurar notificações**, modo Produção, URL
      `https://maiafood.com.br/webhooks/pagamento`, evento **Order
      (Mercado Pago)** (tópico `order`). Ao salvar, o painel gera a
      **chave secreta** da assinatura — é ela que vai em
      `PAYMENT_WEBHOOK_SECRET` (valida o header `x-signature`); sem ela
      o webhook é recusado. Asaas: webhook para a mesma URL com token
      de autenticação igual a `PAYMENT_WEBHOOK_SECRET`.
- [ ] Sem provedor: a fatura usa PIX manual (chave PIX da plataforma no
      Painel do Dono) e a tela avisa que a cobrança automática não está ativa.
      Regra: vence dia 10, tolerância dias 11 e 12, bloqueio 00:00 do dia 13,
      pagamento confirmado desbloqueia na hora.

## 5. Teste de fumaça (antes do DNS)

- [ ] Abrir a URL da Railway no Chrome do celular e no computador.
- [ ] Login da Brangus, criar item com foto da galeria (o teste que
      destrava a publicação), fazer pedido, PDV, motoboy.
- [ ] Rodar `bun run test` contra a URL pública (ver `scripts/flow-test.mjs`).
- [ ] Só passar para o DNS se o teste de fumaça passar.

## 6. DNS no Registro.br (só depois do teste)

- [ ] No painel da Railway, anotar o domínio/IP do serviço.
- [ ] No Registro.br, no domínio `maiafood.com.br`: criar registro A para o
      IP do serviço + CNAME `www` para `maiafood.com.br` (ou trocar os
      servidores DNS pelos da Railway, conforme o painel indicar).
- [ ] Ativar HTTPS (gratuito e automático na Railway).
- [ ] Esperar propagação (até 24h) e testar
      `https://maiafood.com.br/brangus-burguer` no WhatsApp, fora do app.

## 7. Depois do site no ar

- [ ] Google: cadastrar no Search Console e pedir indexação.
- [ ] Play Store (US$ 25, uma vez): só depois do site, como decidido.
- [ ] iFood: só depois da publicação, como decidido.
- [ ] Trocar a senha do Registro.br que apareceu num print (pendente desde
      10/12/2026 — fazer ao entrar no Registro.br para o DNS).
