import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Kysely } from 'kysely';
import { createHash } from 'crypto';
import { v7 as uuidv7 } from 'uuid';
import type { DB } from '../db/types';
import { InjectSystemKysely } from '../db/kysely.decorator';
import { InfinitePayProvider } from './infinitepay.provider';
import { transitionOrder, InvalidTransitionError } from '../orders/order-transitions';

/**
 * A InfinitePay só manda webhook de SUCESSO, e sem assinatura. Não há evento
 * de falha nem de expiração. Isso tira a reconciliação do papel de rede de
 * segurança e a coloca no caminho crítico:
 *
 *   - reconcile()       descobre pagamento aprovado cujo webhook se perdeu
 *   - expirePayments()  é a ÚNICA origem de 'payment_expired'
 *   - sweepStuckOutbox() manda para revisão humana o que ficou indeterminado
 *
 * Usa a conexão de sistema porque varre todos os tenants.
 */
@Injectable()
export class PaymentReconciliationScheduler {
  private readonly logger = new Logger(PaymentReconciliationScheduler.name);

  constructor(
    @InjectSystemKysely() private readonly db: Kysely<DB>,
    private readonly infinitePay: InfinitePayProvider,
    @InjectQueue('payments') private readonly paymentsQueue: Queue,
  ) {}

  @Cron(CronExpression.EVERY_5_MINUTES)
  async reconcile() {
    const payments = await this.db
      .selectFrom('payments')
      .selectAll()
      .where('status', 'in', ['created', 'pending', 'processing'])
      .where('provider', '=', 'infinitepay')
      .orderBy('last_reconciled_at', 'asc')
      .limit(30)
      .execute();

    for (const p of payments) {
      if (!p.provider_invoice_slug || !p.provider_payment_id) continue;
      try {
        const check = await this.infinitePay.paymentCheck({
          order_nsu: p.order_id,
          transaction_nsu: p.provider_payment_id,
          slug: p.provider_invoice_slug,
        });

        await this.db.updateTable('payments')
          .set({ last_reconciled_at: new Date(), reconcile_attempts: (p.reconcile_attempts ?? 0) + 1 })
          .where('id', '=', p.id).execute();

        if (!check.success || !check.paid) continue;

        // Fecha o loop pelo MESMO caminho do webhook: cria um evento sintético
        // e enfileira. Aprovar aqui direto significaria dois códigos capazes de
        // aprovar pagamento, e eles divergem com o tempo.
        // Sem ':' — o BullMQ recusa jobId com dois-pontos, e este valor entra no jobId.
        const providerEventId = `reconcile-${p.provider_payment_id}`;
        const payload = {
          transaction_nsu: p.provider_payment_id,
          invoice_slug: p.provider_invoice_slug,
          amount: check.amount,
          paid_amount: check.paid_amount,
          capture_method: check.capture_method,
          installments: check.installments,
          order_nsu: p.order_id,
        };

        const inserted = await this.db.insertInto('payment_events').values({
          id: uuidv7(), tenant_id: p.tenant_id, payment_id: p.id, provider: 'infinitepay',
          provider_event_id: providerEventId, event_type: 'payment.paid.reconciled',
          signature_valid: null, verification_method: 'payment_check',
          payload, payload_hash: createHash('sha256').update(JSON.stringify(payload)).digest('hex'),
          status: 'received', attempts: 0, received_at: new Date(),
        })
          .onConflict((oc) => oc.columns(['provider', 'provider_event_id']).doNothing())
          .returning('id')
          .executeTakeFirst();

        if (!inserted) continue;

        await this.paymentsQueue.add('verify', { paymentEventId: inserted.id }, {
          jobId: `payment-verify-${providerEventId}`,
        });
        this.logger.warn(`Pagamento ${p.id} recuperado pela reconciliação — webhook não chegou`);
      } catch (err) {
        this.logger.warn(`Reconcile falhou para ${p.id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  @Cron(CronExpression.EVERY_MINUTE)
  async expirePayments() {
    const expired = await this.db
      .selectFrom('payments')
      .innerJoin('orders', 'orders.id', 'payments.order_id')
      .select([
        'payments.id as payment_id', 'payments.order_id', 'orders.tenant_id',
        'orders.status as order_status', 'orders.total_cents', 'orders.conversation_id',
        'orders.customer_id', 'orders.cart_id',
      ])
      .where('payments.status', 'in', ['created', 'pending'])
      .where('payments.expires_at', '<', new Date())
      .limit(50)
      .execute();

    for (const row of expired) {
      try {
        await transitionOrder(this.db, 'payment_expired', {
          tenantId: row.tenant_id,
          orderId: row.order_id,
          order: {
            id: row.order_id, status: row.order_status as any,
            totalCents: BigInt(row.total_cents), conversationId: row.conversation_id,
            customerId: row.customer_id, cartId: row.cart_id,
          },
          actor: 'system', actorUserId: null,
        }, async (trx) => {
          await trx.updateTable('payments')
            .set({ status: 'expired', updated_at: new Date() })
            .where('id', '=', row.payment_id).execute();
        });
      } catch (err) {
        // InvalidTransitionError é esperado: o webhook chegou primeiro.
        if (!(err instanceof InvalidTransitionError)) {
          this.logger.warn(`Expiração falhou para ${row.payment_id}: ${String(err)}`);
        }
      }
    }
  }

  /**
   * Linhas presas em 'sending' são a janela irredutível entre a fase 2 e a
   * fase 3 do outbox: o processo morreu depois do POST à Meta e antes de
   * gravar. Não dá para saber se a mensagem saiu. Reenviar seria trocar
   * incerteza por duplicata garantida — vai para revisão humana.
   */
  @Cron(CronExpression.EVERY_5_MINUTES)
  async sweepStuckOutbox() {
    const result = await this.db.updateTable('outbox_messages')
      .set({ status: 'failed', last_error: 'estado indeterminado: processo caiu durante o envio — revisar manualmente', updated_at: new Date() })
      .where('status', '=', 'sending')
      .where('updated_at', '<', new Date(Date.now() - 10 * 60_000))
      .executeTakeFirst();

    const n = Number(result?.numUpdatedRows ?? 0);
    if (n > 0) this.logger.error(`${n} mensagem(ns) de outbox em estado indeterminado — revisão manual necessária`);
  }
}
