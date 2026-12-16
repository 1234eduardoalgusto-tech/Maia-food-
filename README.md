# Maia Food — pacote de produção (deploy fora da Muse)

Pacote standalone do MaiaFood para hospedar fora da Muse (alvo: Railway),
apontar `maiafood.com.br` para ele e liberar o app no navegador — onde a
galeria/câmera e o WhatsApp funcionam, diferente do quadro do aplicativo.

> **Nada aqui foi contratado, pago ou publicado.** Este pacote só prepara o
> deploy. Conta Railway, volume, DNS e qualquer custo dependem de aprovação
> do Eduardo antes.

## O que tem aqui

| Parte | O quê |
|---|---|
| `client/` | React do MaiaFood (fonte) + `client/dist/` gerado pelo build |
| `server/src/actions.ts` | As mesmas 120 ações do servidor, sem alteração |
| `server/standalone-server.ts` | **Servidor standalone (shim)**: serve o cliente, implementa `POST /actions`, SQLite local e fotos locais. É a entrada oficial (`bun run start`) |
| `server/dist/actions.js` | Build do servidor, gerado por `bun run build:server` |
| `scripts/build-client.mjs` | Build do cliente reproduzindo a configuração canônica do SDK (sem o bloqueio `HATCH_SPACES_BUILD_DRIVER`) |
| `scripts/migrate.ts` | Aplica as 18 migrações Drizzle em `DATA_DIR/app.db` |
| `scripts/flow-test.mjs` | Teste de fumaça dos fluxos principais contra um servidor rodando |
| `drizzle/` | As 18 migrações SQL do app |
| `vendor/space-sdk.tgz` | `@hatch/space-sdk` vendado (2,4 MB) — fora da Muse o `file:/opt/hatch/...` não existe |
| `Dockerfile`, `railway.json` | Imagem Bun 1.3 + deploy Railway com healthcheck em `/healthz` |
| `data/` | **Vazio de propósito** — o banco real do Eduardo NÃO vem no pacote (ver abaixo) |

## Como rodar localmente

```bash
bun install
bun run build        # servidor + cliente
bun run start        # sobe em http://localhost:3000 (cria ./data/app.db zerado)
```

Com os dados reais (só em cópia, nunca no app.db original):

```bash
cp /caminho/seguro/app.db ./data/app.db   # cópia!
bun run start                              # migrações já aplicadas são ignoradas
```

## O que foi testado (11/12/2026, em cópia — ver `TEST-REPORT.md`)

- Instalação limpa com o SDK vendado, build do servidor e do cliente
  (bundle do cliente com o mesmo tamanho do build da Muse: 686.216 bytes).
- Migração do zero (18 migrações → 35 tabelas) e com cópia do banco real.
- Fluxos principais via HTTP: login, criar loja, cardápio com foto,
  pedido, PDV, motoboy (cadastro → login → despacho → entrega).

## Ressalvas honestas — o que muda fora da Muse

1. **Atendimento IA e "Gerar descrição com IA" precisam de IA externa.**
   Dentro da Muse eles usam `ctx.inference` (gerenciado). Fora da Muse, o
   shim usa um adaptador compatível com OpenAI (`LLM_API_KEY`,
   `LLM_BASE_URL`, `LLM_MODEL`). **Sem a chave, não há IA de verdade:**
   o Atendimento IA responde com a mensagem de fallback que já existe no
   app, e "Gerar descrição" mostra o erro "IA externa não configurada".
   Nada aqui finge IA real. Custo da chave: à parte, por uso, conforme o
   provedor escolhido.
2. **A sessão amarrada à conta some fora da Muse.** Dentro da Muse o
   runtime entrega `ctx.viewer` identificado e a sessão fica gravada no
   servidor amarrada à conta — é o que faz reabrir direto mesmo com o
   armazenamento do celular zerado. Fora da Muse não há conta da Muse, então
   `getViewerSession` devolve vazio e o login volta a depender só do token
   do aparelho (localStorage/cookie/IndexedDB), como era antes dessa
   correção. Login por e-mail/senha continua funcionando igual.
3. **Volume persistente é obrigatório.** Sem disco persistente no host, o
   SQLite e as fotos somem a cada deploy/reinício. Na Railway: volume
   montado em `/data` com `DATA_DIR=/data`.
4. **Renderização no navegador não foi confirmada neste ambiente** (o
   Chrome da VM não inicia fora do harness da Muse). O que está provado:
   `/`, JS, CSS e imagens servem 200 e o bundle é byte-idêntico ao da
   Muse. Fazer o teste de fumaça no navegador ao subir na Railway.

## Dados do Eduardo — como migram (na hora do deploy, não agora)

O banco real (`app.db`, ~200 KB, 1 loja — Brangus Burguer) e as fotos
enviadas (`blobs/`) **não estão neste pacote**. Na hora de subir:

1. Fazer backup do `app.db` original.
2. Copiar o `app.db` para o volume da Railway (`/data/app.db`) e as fotos
   para `/data/blobs/` — o servidor aplica as migrações que faltarem e
   segue com os dados intactos.
3. Testar login da Brangus e um pedido antes de apontar o DNS.

## Custo estimado (a confirmar na contratação)

- Railway Hobby: ~US$ 5/mês + disco ~US$ 0,15/GB/mês.
- Domínio `maiafood.com.br`: já pago (R$ 40,00 por 1 ano em 11/12/2026).
- Chave de LLM: à parte, por uso (só se quiser IA real fora da Muse).
- Play Store (US$ 25, uma vez) e App Store (US$ 99/ano): depois do site,
  como o Eduardo já decidiu.

Ver o passo a passo de deploy em `DEPLOY.md`.


## Backup e Esqueci a Senha (16/12/2026)

- **Backup automático:** a cada 24h (configurável), o servidor guarda em
  `$DATA_DIR/backups` uma cópia consistente do SQLite (`VACUUM INTO`) junto
  das fotos, mantendo os 14 mais recentes. Não há custo novo: usa o mesmo
  volume. No **Painel do dono > Backup, restauração e exportação** dá para
  criar agora, exportar `.tar.gz` para guardar fora do servidor, importar um
  arquivo exportado e restaurar. Antes de restaurar, o sistema valida a
  integridade e cria um backup de segurança do estado atual.
- **Esqueci a Senha:** o lojista pede o código na tela de entrada e recebe um
  protocolo. O código é temporário (30 min), de uso único, com limite de
  tentativas e guardado só como hash. Se `SMTP_*` estiver configurado com uma
  caixa de e-mail já existente, o código vai sozinho ao e-mail cadastrado.
  Sem SMTP, o pedido aparece no Painel do dono: o suporte confere a identidade
  pelo WhatsApp/e-mail cadastrado e libera o código para enviar ao lojista.
  Saber o e-mail/WhatsApp/CPF da loja, sozinho, nunca troca a senha.
