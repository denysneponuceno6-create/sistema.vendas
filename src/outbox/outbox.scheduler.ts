import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Kysely } from 'kysely';
import type { DB } from '../db/types';
import { InjectSystemKysely } from '../db/kysely.decorator';

@Injectable()
export class OutboxScheduler {
  private readonly logger = new Logger(OutboxScheduler.name);
  constructor(@InjectSystemKysely() private readonly db: Kysely<DB>, @InjectQueue('outbox') private readonly outboxQueue: Queue) {}

  @Cron(CronExpression.EVERY_5_SECONDS)
  async dispatchPending() {
    const rows = await this.db.selectFrom('outbox_messages').select(['id']).where('status', 'in', ['pending', 'failed']).where('next_attempt_at', '<=', new Date()).where('attempts', '<', 5).orderBy('next_attempt_at', 'asc').limit(50).execute();
    for (const row of rows) {
      await this.outboxQueue.add('send', { outboxId: row.id }, { jobId: `outbox-send-${row.id}`, removeOnComplete: true, attempts: 3, backoff: { type: 'exponential', delay: 2000 } });
    }
    if (rows.length > 0) this.logger.debug(`Enfileirados ${rows.length} outbox`);
  }
}
