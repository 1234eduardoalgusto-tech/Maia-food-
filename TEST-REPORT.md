# Maia Food — relatório de testes do pacote de produção

Data: 11/12/2026. Testes feitos em cópias locais, sem tocar no `app.db`
real (md5 `3891386ac523839d6f5711ad37936db0` verificado antes e depois) e
sem contratar, pagar ou publicar nada.

## 1. Instalação limpa (simulando fora da VM)

- Cópia do pacote para `/tmp/maia-deploy-test`, `bun install`: **110
  pacotes em ~30s**, com `@hatch/space-sdk` vendado
  (`file:./vendor/space-sdk.tgz`). OK.
- `bun.lock` gerado e incluído no pacote.

## 2. Builds

| Build | Resultado |
|---|---|
| `build:server` | OK — `server/dist/actions.js`, 440.900 bytes, 119 ações |
| `build:client` (`scripts/build-client.mjs`) | OK — bundle JS com **exatamente 686.216 bytes**, igual ao build canônico da Muse. O hash do arquivo difere (`index-jvzs8rq1.js` vs `index-tgsjv72t.js`) porque o minificador atribuiu os nomes curtos em ordem diferente (88 bytes de renomeação de identificadores, ex.: `chevron-left`/`chevron-right`); o CSS tem hash idêntico (`index-twr2zp5x.css`). Código funcionalmente idêntico. |

## 3. Migração

- Banco zerado: 18 migrações aplicadas, 34 tabelas, 0 lojas. OK.
- Cópia do banco real: migrações já aplicadas ignoradas, dados intactos.

## 4. Teste de fluxos (`scripts/flow-test.mjs`, 15/15 PASS)

Banco zerado, servidor em `http://localhost:3101`:

| # | Teste | Resultado |
|---|---|---|
| 1 | `GET /healthz` — 119 ações, IA não configurada | PASS |
| 2 | Página inicial serve 200 com título Maia Food | PASS |
| 3 | `listStores` | PASS |
| 4 | Criar loja (teste) | PASS |
| 5 | Login da loja por e-mail/senha | PASS |
| 6 | Criar categoria + item | PASS |
| 7 | Upload de foto + blob serve 200 | PASS |
| 8 | Cardápio mostra o item | PASS |
| 9 | Pedido online 2× R$ 32,00 = R$ 64,00 | PASS |
| 10 | Pedido avança para pronto | PASS |
| 11 | PDV cria pedido manual | PASS |
| 12 | Motoboy: cadastro → login → despacho → entrega | PASS |
| 13 | `getViewerSession` vazio fora da Muse (esperado) | PASS |
| 14 | `generateItemDescription` sem LLM devolve erro honesto ("IA externa não configurada") | PASS |
| 15 | `runHealthCheck` roda | PASS |

Duas falhas encontradas durante o teste eram bugs do próprio script de
teste (WhatsApp com letras; `listCourierDeliveries` sem senha) — corrigidas
no script, não no servidor — e o teste passou 15/15 depois.

## 5. Cópia do banco real (Brangus Burguer)

Servidor contra cópia do `app.db` real:

- `listStores`: Brangus Burguer (id 3, `/brangus-burguer`). OK.
- `getMenu`: Lanches com 3 itens (Burguer R$ 35, Bacon R$ 45, Egg R$
  50); Bebidas vazia. OK.
- `listOrders`: pedido #2 pronto (R$ 70), #1 em preparação (R$ 35). OK.
- Biblioteca de fotos: 1 foto. OK.
- `getViewerSession`: vazio, como documentado. OK.
- `runHealthCheck`: 2 achados abertos — os dois pedidos de teste de
  10/12 parados há horas (um em preparação, um pronto sem despacho).
  Comportamento esperado do monitor, não defeito do pacote.

## 6. Não testado aqui (honesto)

- **`docker build`**: não há Docker nesta VM, então o `Dockerfile` foi
  revisado mas não executado. O primeiro build na Railway vai validá-lo.
- **Renderização no navegador**: o Chrome da VM não inicia fora do
  harness da Muse. Provado: `/`, JS, CSS e imagens servem 200 e o bundle
  é o mesmo da Muse. Fazer o teste de fumaça no navegador ao subir.
- **Adaptador de LLM com chave real**: sem chave configurada, só foi
  testado o caminho de erro honesto. Testar com chave real antes de
  prometer Atendimento IA no ar.
- **Deploy na Railway, volume e DNS**: não feitos (dependem de aprovação).
