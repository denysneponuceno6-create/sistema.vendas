# WhatsApp Commerce MVP

Backend NestJS + Fastify, Kysely sobre PostgreSQL, filas BullMQ.
Pedidos, PIX via InfinitePay, copiloto de IA, multi-tenant desde a primeira migration.

## Subir

```bash
cp .env.example .env          # ajuste JWT_SECRET e ENCRYPTION_KEK (32+ chars)
docker compose up -d postgres redis minio minio-init

npm ci
npm run migration:up          # 0001 schema + 0002 roles + 0003 fix da policy RLS
npm run seed:admin            # cria tenant + admin, imprime as credenciais

npm run start:dev
```

`GET /health/ready` deve responder `{"status":"ok"}` com database, redis e outbox verdes.

## As duas conexões de banco

Este é o ponto que mais confunde quem chega no projeto.

O `0001` liga `FORCE ROW LEVEL SECURITY` em 26 tabelas. Isso vale **inclusive
para o dono da tabela**. Sem `app.tenant_id` setado na transação, toda query
volta vazia — não dá erro, volta vazia.

| Token | Role | RLS | Usado por |
|---|---|---|---|
| `KYSELY` | `app_rw` | ativa | painel e domínio, sempre via `withTenant()` |
| `KYSELY_SYSTEM` | `app_system` | BYPASSRLS | login, webhooks, schedulers |

Os três usos da conexão de sistema são os casos em que o tenant genuinamente
ainda não é conhecido: o login busca o usuário pelo e-mail antes de saber o
tenant; Meta e InfinitePay não mandam `tenant_id`; schedulers varrem todos os
tenants.

Não afrouxe a policy para "permitir quando NULL". Isso transforma esquecer o
`set_config` em vazamento entre tenants.

`SET LOCAL` não aceita parâmetro — é comando utilitário. Use
`SELECT set_config('app.tenant_id', $1, true)`, que é o que `withTenant()` faz.

## Pagamento: o webhook é gatilho, não prova

A InfinitePay **não assina** o webhook. Quem descobrir a URL consegue POSTar um
"pagamento aprovado" falso. O fluxo é:

1. Webhook chega → grava em `payment_events` com `ON CONFLICT DO NOTHING` → responde 200
2. Worker chama `POST /payment_check` no gateway
3. Só com confirmação positiva o pedido transita para `paid`

A URL do webhook carrega um token secreto no path (`INFINITEPAY_WEBHOOK_SECRET`),
que é o que substitui a assinatura ausente.

Valide sempre contra `amount`, **nunca** contra `paid_amount` — o segundo inclui
juros de parcelamento e recusaria venda boa.

Como não existe webhook de falha nem de expiração, `payment_expired` só nasce do
`PaymentReconciliationScheduler`. Ele não é rede de segurança: é caminho crítico.

## Garantias verificadas contra Postgres real

| Constraint | O que impede |
|---|---|
| `payments_order_open_uq` | dois PIX vivos no mesmo pedido |
| `deliveries_order_item_uq` | entrega dupla quando o webhook repete |
| `payment_events_provider_event_uq` | processar o mesmo evento duas vezes |
| `outbox_dedup_uq` | a mesma mensagem sair duas vezes |
| `conversations_open_uq` | conversa duplicada em mensagens simultâneas |
| `orders_total_math` | divergência de arredondamento em desconto |

Nenhuma depende de código correto para funcionar.

## Outbox em três fases

`OutboxProcessor` nunca segura transação durante o POST à Meta:

1. TX curta reivindica a linha, resolve destino, marca `sending`
2. Sem transação: POST à Meta
3. TX curta grava o resultado

A janela entre 2 e 3 é irredutível. Se o processo morrer ali, a linha fica em
`sending` e `sweepStuckOutbox()` a manda para revisão humana depois de 10 min.
Reenviar às cegas trocaria incerteza por duplicata garantida.

A janela de 24h é conferida na **fase 1, no despacho** — não no enfileiramento.
PIX pago 30h depois da conversa já nasce fora dela e cai no
`fallback_template_name`.

## Painel (frontend/)

React + TypeScript + Vite, Tailwind, Inter e ícones Lucide. Tema claro e escuro,
responsivo até 390px.

```bash
cd frontend
npm ci
npm run dev          # http://localhost:5173, com proxy para a API em :3000
npm run build        # gera frontend/dist para servir por Nginx
```

Telas: visão geral, conversas, pedidos, clientes, produtos, auditoria, sistema e conta.

**O menu lista só o que a API atende.** Financeiro, marketing, campanhas, cupons e
relatórios não têm rota no backend; um item de menu que abre tela vazia ensina o
operador a desconfiar do painel inteiro. Quando o endpoint existir, a entrada
entra em `src/components/layout/AppShell.tsx`.

Pelo mesmo motivo a tela de Conta diz, em texto, que 2FA, listagem de dispositivos
e revogação de sessão ainda não existem no servidor — mostrar esses controles sem
nada atrás daria uma sensação de proteção que não existe.

Duas rotas somente-leitura foram adicionadas ao backend para o painel:
`GET /api/dashboard/summary` e `GET /api/dashboard/audit`. Nenhuma regra de
negócio mudou.

### Decisões que valem saber antes de mexer

- **O access token vive só em memória**, nunca em `localStorage`. Um XSS ali viraria
  sequestro permanente de sessão. O refresh token está em `localStorage` e as duas
  linhas para trocá-lo por cookie HttpOnly estão marcadas em `src/lib/api.ts`.
- **SSE por leitura de stream, não `EventSource`.** `EventSource` não aceita header,
  o que obrigaria o token na query string — e query string vaza em log de proxy.
- **Verde é reservado.** Só aparece em confirmação real de dinheiro ou entrega.
  "Aguardando pagamento" é âmbar. Pintar espera de verde é o erro que faz alguém
  liberar produto sem receber.
- **Dinheiro chega como string.** O backend serializa BIGINT como texto; a conversão
  fica em `src/lib/format.ts`, num lugar só.
- **Gráficos medem a largura com `ResizeObserver`.** O `ResponsiveContainer` do
  Recharts mede uma vez na montagem e, dentro de um grid do CSS, erra a escala:
  o eixo ocupa a largura toda e os dados ficam espremidos num canto.

## Estrutura

```
src/
  auth/           JWT + refresh rotativo, argon2id, RBAC (admin | atendente)
  conversations/  inbox do painel: lista, mensagens, assumir, modo, envio manual
  orders/         máquina de estados (13 transições), controller com auditoria
  products/       CRUD, alteração de preço auditada, soft delete
  customers/      cadastro, opt-in/opt-out
  cart/           carrinho por conversa
  payments/       InfinitePay, webhook, reconciliação, expiração
  deliveries/     entrega digital com lock e pool de credenciais
  outbox/         despacho em três fases, janela de 24h, opt-out
  whatsapp/       webhook (HMAC + upsert + debounce), provider, mídia → S3
  ai/             copiloto, ferramentas internas, LLM provider
  realtime/       SSE via Redis pub/sub
  common/         crypto (AES-256-GCM + AAD), health, filtro de exceções
  db/             duas conexões Kysely, helper withTenant
```

## Modo automático

Sobe desligado (`ENABLE_AUTO_MODE=false`). Conversas nascem em `copilot`.

`messages.ai_original_body` e `messages.ai_was_edited` guardam a sugestão original
e se o atendente editou. A diferença entre as duas é o sinal que diz quando o
modo automático está calibrado o bastante para ser ligado.

## Bugs encontrados rodando de verdade

O projeto compilava com zero erros e passava na validação de schema. Estes cinco
só apareceram com o sistema no ar, e todos estão corrigidos:

1. **RLS derrubava o login.** `set_config` não era chamado no login nem nos
   webhooks. Sem tenant, a query volta vazia — não dá erro. Resolvido com as
   duas roles de banco do `0002`.
2. **Policy quebrava em conexão reciclada.** Depois de um `set_config`, o GUC
   volta a string vazia, não a indefinido, e `''::uuid` levanta exceção. Em
   produção derrubaria requisições ao acaso. Resolvido com `NULLIF` no `0003`.
3. **BullMQ recusa `:` em jobId.** Todos os IDs determinísticos usavam
   dois-pontos, então a barreira de idempotência na fila nunca funcionou.
4. **`ON CONFLICT` em índice parcial.** `customers_tenant_phone_uq` tem
   `WHERE deleted_at IS NULL`; sem repetir o predicado o Postgres não reconhece
   a constraint.
5. **BIGINT chegava como string.** O driver `pg` devolve int8 como texto. Toda
   conta de dinheiro estourava — e com `+` faria concatenação silenciosa.
   Resolvido em `src/db/pg-types.ts`, que precisa ser importado antes de
   qualquer `Pool`.

## O que ainda falta

- Transcrição de áudio: a fila `media` enfileira `transcribe`, o handler é stub
- Templates da Meta precisam ser cadastrados e aprovados antes de qualquer
  mensagem fora da janela funcionar
- Frontend
- Testes automatizados
