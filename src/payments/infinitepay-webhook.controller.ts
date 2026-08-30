import { Controller, Post, Body, Param, HttpCode, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Kysely } from 'kysely';
import { v7 as uuidv7 } from 'uuid';
import { createHash } from 'crypto';
import type { DB } from '../db/types';
import { InjectSystemKysely } from '../db/kysely.decorator';

@Controller('webhooks/infinitepay')
export class InfinitePayWebhookController {
  private readonly logger = new Logger(InfinitePayWebhookController.name);
  constructor(@InjectSystemKysely() private readonly db: Kysely<DB>, @InjectQueue('payments') private readonly paymentsQueue: Queue) {}

  @Post(':secretToken')
  @HttpCode(200)
  async handle(@Param('secretToken') secretToken: string, @Body() body: Record<string, any>) {
    if (secretToken !== process.env.INFINITEPAY_WEBHOOK_SECRET) {
      this.logger.warn(`Webhook token inválido`);
      return { ok: true };
    }
    const transactionNsu = body?.transaction_nsu;
    const invoiceSlug = body?.invoice_slug;
    if (!transactionNsu || !invoiceSlug) {
      this.logger.warn('Webhook InfinitePay com payload incompleto', body);
      return { ok: true };
    }
    const providerEventId = String(transactionNsu);
    const payloadHash = createHash('sha256').update(JSON.stringify(body)).digest('hex');
    const insertResult = await this.db.insertInto('payment_events').values({
      id: uuidv7(), tenant_id: null, payment_id: null, provider: 'infinitepay', provider_event_id: providerEventId,
      event_type: 'payment.paid', signature_valid: null, verification_method: 'none', payload: body, payload_hash: payloadHash,
      status: 'received', attempts: 0, received_at: new Date(),
    }).onConflict((oc) => oc.columns(['provider', 'provider_event_id']).doNothing()).returning('id').executeTakeFirst();
    if (!insertResult) return { ok: true };
    await this.paymentsQueue.add('verify', { paymentEventId: insertResult.id }, {
      jobId: `payment-verify-${providerEventId}`, removeOnComplete: 1000, removeOnFail: 5000, attempts: 8, backoff: { type: 'exponential', delay: 2000 },
    });
    return { ok: true };
  }
}
