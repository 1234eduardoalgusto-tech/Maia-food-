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

## 4c. Pix automático do cliente (Mercado Pago por loja)

- Só Pix automático no checkout — cartão online NÃO entra, continua na
  maquininha na entrega/retirada. Cada lojista conecta a PRÓPRIA conta
  pelo botão **Conectar Mercado Pago** em Configurações > Formas de
  Pagamento (OAuth: ele entra na conta dele e autoriza sozinho, sem
  colar chave e sem o dono da plataforma confirmar). O dinheiro cai
  direto na conta do lojista; a mensalidade continua separada (4b).
- Uma vez só, na aplicação do Mercado Pago da plataforma (a mesma de
  Checkout Transparente/API de Orders): cadastrar em **Redirect URLs**
  a URL `https://maiafood.com.br/oauth/mercadopago/callback`, deixar o
  PKCE em **Não** e definir no serviço `MERCADOPAGO_CLIENT_ID` (Client ID
  das **Credenciais de produção** — não é o "N.º da aplicação" dos dados
  básicos) e `MERCADOPAGO_CLIENT_SECRET` (Client Secret, o par dele).
  Opcional: `MERCADOPAGO_REDIRECT_URI` se a URL pública for outra (sem
  ela, usa `PUBLIC_BASE_URL` + `/oauth/mercadopago/callback`, com volta
  para `maiafood.com.br` se `PUBLIC_BASE_URL` ainda for o endereço
  interno da Railway — redirect diferente do cadastrado faz o Mercado
  Pago recusar com "não foi possível conectar o aplicativo à sua conta").
  Conferir também `PUBLIC_BASE_URL=https://maiafood.com.br`.
- O webhook é o mesmo da mensalidade (tópico `order` ->
  `/webhooks/pagamento`, `PAYMENT_WEBHOOK_SECRET`): pedido Pix pago
  libera sozinho para o painel; a tela de acompanhamento do cliente
  também confirma consultando o Mercado Pago, se o webhook atrasar.
- Pedido Pix nasce aguardando pagamento (fora do painel, sem sirene,
  sem imprimir, sem contar como venda) e expira em 15 minutos: não
  pagou, cancela e devolve estoque/cupom/cashback. Loja sem conectar
  segue com Pix manual/cartão/dinheiro na entrega, sem fingir automação.
- Tokens do lojista ficam só no servidor e renovam sozinhos (access
  token ~180 dias, refresh token rotaciona). Sem as variáveis acima, a
  tela do lojista avisa que falta liberar na plataforma.

## 4d. iFood — pedidos no painel, já aceitos (base pronta, falta homologar)

Estado honesto: o código está pronto e testado com iFood falso local
(`scripts/ifood-flow-test.mjs`, 11/11), mas **nenhuma loja está conectada
de verdade** até o aplicativo do MaiaFood ser aprovado na homologação do
iFood e cada lojista autorizar a própria loja. Sem credencial no servidor,
a tela Integrações/iFood avisa que falta liberar na plataforma.

Modelo: **aplicativo distribuído, categoria PDV** — um app só do MaiaFood,
cada lojista autoriza a loja dele sozinho pelo painel (código do Portal do
Parceiro, sem token/senha). Pedido chega **já aceito (Em preparação)** com
etiqueta iFood; confirmar/pronto/despachado/cancelado sincroniza de volta.

Passos externos (dono do MaiaFood, conta profissional **CNPJ** — CPF,
pessoal e estudante são recusados na homologação):

1. Criar conta no Portal do Desenvolvedor iFood
   (https://developer.ifood.com.br) com o CNPJ e criar o aplicativo de
   produção na categoria **PDV**, módulos **Order + Events** (Catalog e
   Review são opcionais e homologam depois, por chamado).
2. No app de teste, vincular a loja de teste e conferir o fluxo inteiro
   (conectar, pedido caindo já aceito, pronto, despachar, cancelar,
   concluir) antes de pedir homologação — app incompleto é recusado.
3. Guardar no servidor (Railway > serviço > Variáveis, nunca no chat/print):
   `IFOOD_CLIENT_ID` e `IFOOD_CLIENT_SECRET` do aplicativo (também aceitos
   em português: `ID_DO_CLIENTE_IFOOD` e `SEGREDO_DO_CLIENTE_IFOOD`). Cadastrar no
   app a URL de webhook `https://maiafood.com.br/webhooks/ifood`
   (assinatura `X-IFood-Signature` validada no servidor). O polling de
   eventos roda a cada 30s (`IFOOD_POLLING=0` desliga, se a homologação
   for só por webhook). Conferir `PUBLIC_BASE_URL=https://maiafood.com.br`.
4. Homologação: Portal do Desenvolvedor > **Homologation > New
   homologation** (só o dono do app inicia; 1 por app a cada 4 horas).
   Escolher UM método de eventos (Polling **ou** Webhook) e passar as
   etapas: conectividade/presença da loja, receber e confirmar pedidos
   (acknowledgment de todos os eventos), cancelar usando os motivos da
   API, despachar e concluir — com prints como prova quando pedir.
5. Aprovado: cada lojista conecta em **Integrações / iFood > Conectar meu
   iFood**, aprova no Portal do Parceiro com a conta da loja dele e cola o
   código de autorização no painel. Só então o pedido real cai no painel;
   conferir com um pedido de verdade antes de divulgar.

Limites: cardápio do iFood não sincroniza ainda (módulo Catalog depois);
cancelar no painel pede o cancelamento ao iFood com motivo válido da API —
se o iFood recusar, o aviso fica na tela Integrações/iFood e o lojista
cancela também no Portal do Parceiro.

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
