import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { Logger } from '@nestjs/common';
import { Kysely } from 'kysely';
import type { DB } from '../db/types';
import { InjectSystemKysely } from '../db/kysely.decorator';
import { confirmPaymentJob, InvalidTransitionError } from '../orders/order-transitions';
import { InfinitePayProvider } from './infinitepay.provider';

@Processor('payments')
export class PaymentProcessor extends WorkerHost {
  private readonly logger = new Logger(PaymentProcessor.name);
  constructor(@InjectSystemKysely() private readonly db: Kysely<DB>, private readonly infinitePay: InfinitePayProvider) { super(); }

  async process(job: Job<{ paymentEventId: string }>): Promise<void> {
    try {
      await confirmPaymentJob(this.db, this.infinitePay, job.data.paymentEventId);
    } catch (err) {
      if (err instanceof InvalidTransitionError) {
        this.logger.debug(`InvalidTransition ignorado: ${err.message}`);
        return;
      }
      this.logger.error(`Falha paymentEvent ${job.data.paymentEventId}`, err instanceof Error ? err.stack : err);
      throw err;
    }
  }
}
