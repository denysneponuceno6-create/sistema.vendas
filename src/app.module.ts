import './db/pg-types';
import { Module, Global, Logger } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { ScheduleModule } from '@nestjs/schedule';
import { BullModule } from '@nestjs/bullmq';
import { Pool } from 'pg';
import { Kysely, PostgresDialect } from 'kysely';
import type { DB } from './db/types';
import { KYSELY, KYSELY_SYSTEM } from './db/kysely.decorator';

import { AuthModule } from './auth/auth.module';
import { AuthGuard } from './auth/auth.guard';
import { RolesGuard } from './auth/roles.guard';

import { CryptoService } from './common/crypto.service';
import { HealthController } from './common/health.controller';
import { AllExceptionsFilter } from './common/all-exceptions.filter';

import { RealtimeService } from './realtime/realtime.service';
import { RealtimeController } from './realtime/realtime.controller';

import { CartService } from './cart/cart.service';
import { CartController } from './cart/cart.controller';

import { DashboardController } from './dashboard/dashboard.controller';
import { OrdersController } from './orders/orders.controller';
import { ProductsController } from './products/products.controller';
import { CustomersController } from './customers/customers.controller';
import { ConversationsController } from './conversations/conversations.controller';

import { InfinitePayProvider } from './payments/infinitepay.provider';
import { InfinitePayWebhookController } from './payments/infinitepay-webhook.controller';
import { PaymentProcessor } from './payments/payment.processor';
import { PaymentReconciliationScheduler } from './payments/payment-reconciliation.scheduler';

import { DeliveryProcessor } from './deliveries/delivery.processor';

import { OutboxProcessor } from './outbox/outbox.processor';
import { OutboxScheduler } from './outbox/outbox.scheduler';

import { WhatsAppProvider } from './whatsapp/whatsapp.provider';
import { WhatsAppWebhookController } from './whatsapp/whatsapp-webhook.controller';
import { MediaProcessor } from './whatsapp/media.processor';

import { AiService } from './ai/ai.service';
import { AiProcessor } from './ai/ai.processor';
import { LlmProvider } from './ai/llm.provider';
import { CopilotController } from './ai/copilot.controller';

/**
 * DUAS CONEXÕES, E A DIFERENÇA IMPORTA.
 *
 * O 0001 liga FORCE ROW LEVEL SECURITY em 26 tabelas. Sem `app.tenant_id`
 * setado, toda query volta vazia — inclusive para o dono da tabela.
 *
 *   KYSELY        → role app_rw, RLS ativa. Todo acesso do painel e do
 *                   domínio passa por aqui, sempre via withTenant().
 *
 *   KYSELY_SYSTEM → role app_system, BYPASSRLS. Exatamente três usos, todos
 *                   legítimos porque o tenant ainda não é conhecido:
 *                     - login (busca o usuário pelo e-mail)
 *                     - webhooks (Meta e InfinitePay não mandam tenant_id)
 *                     - schedulers (varrem todos os tenants)
 *
 * Se DATABASE_SYSTEM_URL não estiver definida, a app sobe com a mesma
 * conexão nos dois tokens e avisa. Funciona em desenvolvimento; em produção
 * significa que o isolamento por RLS está desligado na prática.
 */
function buildPool(url: string | undefined, label: string): Pool {
  if (!url) throw new Error(`${label} não configurada`);
  return new Pool({
    connectionString: url,
    max: Number(process.env.PG_POOL_MAX || 10),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
}

@Global()
@Module({
  imports: [
    ScheduleModule.forRoot(),
    BullModule.forRoot({
      connection: {
        host: process.env.REDIS_HOST || 'localhost',
        port: Number(process.env.REDIS_PORT || 6379),
        maxRetriesPerRequest: null,
      },
      defaultJobOptions: {
        attempts: 5,
        backoff: { type: 'exponential', delay: 2000 },
        // Reter concluídos por 1h é o que faz jobId determinístico funcionar
        // como barreira de idempotência: sem retenção, o BullMQ aceita de novo
        // um job com o mesmo id assim que o anterior é removido.
        removeOnComplete: { age: 3600, count: 5000 },
        removeOnFail: { age: 86400 },
      },
    }),
    BullModule.registerQueue(
      { name: 'payments' },
      { name: 'outbox' },
      { name: 'inbound' },
      { name: 'deliveries' },
      { name: 'media' },
    ),
    AuthModule,
  ],
  controllers: [
    HealthController,
    DashboardController,
    RealtimeController,
    ConversationsController,
    CartController,
    OrdersController,
    ProductsController,
    CustomersController,
    CopilotController,
    InfinitePayWebhookController,
    WhatsAppWebhookController,
  ],
  providers: [
    {
      provide: KYSELY,
      useFactory: () =>
        new Kysely<DB>({
          dialect: new PostgresDialect({ pool: buildPool(process.env.DATABASE_URL, 'DATABASE_URL') }),
        }),
    },
    {
      provide: KYSELY_SYSTEM,
      useFactory: () => {
        const url = process.env.DATABASE_SYSTEM_URL;
        if (!url) {
          new Logger('AppModule').warn(
            'DATABASE_SYSTEM_URL ausente — usando DATABASE_URL. Em produção isso desliga o isolamento por RLS.',
          );
        }
        return new Kysely<DB>({
          dialect: new PostgresDialect({
            pool: buildPool(url ?? process.env.DATABASE_URL, 'DATABASE_SYSTEM_URL'),
          }),
        });
      },
    },

    { provide: APP_FILTER, useClass: AllExceptionsFilter },

    AuthGuard,
    RolesGuard,

    CryptoService,
    RealtimeService,

    CartService,
    InfinitePayProvider,
    WhatsAppProvider,
    LlmProvider,
    AiService,

    // Workers
    PaymentProcessor,
    DeliveryProcessor,
    OutboxProcessor,
    MediaProcessor,
    AiProcessor,

    // Schedulers
    PaymentReconciliationScheduler,
    OutboxScheduler,
  ],
  exports: [KYSELY, KYSELY_SYSTEM, CryptoService, RealtimeService, CartService, InfinitePayProvider, WhatsAppProvider],
})
export class AppModule {}
