import type { Kysely, Transaction } from 'kysely';
import { sql } from 'kysely';
import { v7 as uuidv7 } from 'uuid';
import type { DB } from '../db/types';

export type DeliveryStatus = 'pending' | 'processing' | 'completed' | 'failed' | 'cancelled';
export type DeliveryActor = 'system' | 'atendente' | 'admin';
export interface DeliveryContext { tenantId: string; deliveryId: string; orderId: string; orderItemId: string; actor: DeliveryActor; actorUserId: string | null; reason?: string; }

export async function transitionDelivery(
  db: Kysely<DB>, name: 'start' | 'complete' | 'fail' | 'retry' | 'cancel', ctx: DeliveryContext,
  writes?: (trx: Transaction<DB>, ctx: DeliveryContext) => Promise<void>,
): Promise<void> {
  await db.transaction().execute(async (trx) => {
    await sql`SELECT set_config('app.tenant_id', ${ctx.tenantId}, true)`.execute(trx);
    const delivery = await trx.selectFrom('deliveries').selectAll().where('id', '=', ctx.deliveryId).forUpdate().executeTakeFirstOrThrow();
    const allowed: Record<string, DeliveryStatus[]> = { start: ['pending'], complete: ['processing'], fail: ['processing'], retry: ['failed'], cancel: ['pending', 'processing', 'failed'] };
    if (!allowed[name].includes(delivery.status as DeliveryStatus)) return;
    const nextStatus: Record<string, DeliveryStatus> = { start: 'processing', complete: 'completed', fail: 'failed', retry: 'processing', cancel: 'cancelled' };
    await trx.updateTable('deliveries').set({
      status: nextStatus[name], updated_at: new Date(),
      ...(name === 'complete' ? { completed_at: new Date() } : {}),
      ...(name === 'fail' ? { failed_reason: ctx.reason ?? 'attempts exhausted' } : {}),
    }).where('id', '=', ctx.deliveryId).execute();
    if (writes) await writes(trx, ctx);
    if (name === 'complete') {
      const order = await trx.selectFrom('orders').select(['conversation_id']).where('id', '=', ctx.orderId).executeTakeFirst();
      if (order?.conversation_id) {
        const conv = await trx.selectFrom('conversations').select('channel_id').where('id', '=', order.conversation_id).executeTakeFirstOrThrow();
        await trx.insertInto('outbox_messages').values({
          id: uuidv7(), tenant_id: ctx.tenantId, channel_id: conv.channel_id, conversation_id: order.conversation_id,
          dedup_key: `delivery:${ctx.deliveryId}:completed`, kind: 'free_text',
          payload: JSON.stringify({ templateKey: 'delivery_content', deliveryId: ctx.deliveryId }),
          requires_service_window: true, status: 'pending', attempts: 0, max_attempts: 5, next_attempt_at: new Date(),
        }).onConflict((oc) => oc.columns(['tenant_id', 'dedup_key']).doNothing()).execute();
      }
    }
  });
}
