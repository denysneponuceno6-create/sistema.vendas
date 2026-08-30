import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { Logger } from '@nestjs/common';
import { Kysely, sql } from 'kysely';
import type { DB } from '../db/types';
import { InjectKysely } from '../db/kysely.decorator';
import { transitionDelivery } from './delivery-transitions';
import { transitionOrder } from '../orders/order-transitions';

@Processor('deliveries')
export class DeliveryProcessor extends WorkerHost {
  private readonly logger = new Logger(DeliveryProcessor.name);
  constructor(@InjectKysely() private readonly db: Kysely<DB>) { super(); }

  async process(job: Job<{ deliveryId: string }>) {
    const { deliveryId } = job.data;
    const delivery = await this.db.selectFrom('deliveries').selectAll().where('id', '=', deliveryId).executeTakeFirst();
    if (!delivery || delivery.status === 'completed' || delivery.status === 'cancelled') return;
    try {
      await transitionDelivery(this.db, 'start', { tenantId: delivery.tenant_id, deliveryId, orderId: delivery.order_id, orderItemId: delivery.order_item_id, actor: 'system', actorUserId: null });
      if (delivery.type === 'digital_auto') await this.deliverDigitalAuto(delivery);
      else if (delivery.type === 'manual') return;
      else await this.markCompleted(delivery);
    } catch (err) {
      this.logger.error(`Delivery ${deliveryId} falhou`, err);
      await transitionDelivery(this.db, 'fail', { tenantId: delivery.tenant_id, deliveryId, orderId: delivery.order_id, orderItemId: delivery.order_item_id, actor: 'system', actorUserId: null, reason: err instanceof Error ? err.message : String(err) },
        async (trx) => { await trx.updateTable('deliveries').set({ attempts: delivery.attempts + 1, next_attempt_at: new Date(Date.now() + 5 * 60 * 1000) }).where('id', '=', delivery.id).execute(); });
    }
  }

  private async deliverDigitalAuto(delivery: any) {
    await this.db.transaction().execute(async (trx) => {
      await sql`SELECT set_config('app.tenant_id', ${delivery.tenant_id}, true)`.execute(trx);
      const item = await trx.selectFrom('order_items').select('product_id').where('id', '=', delivery.order_item_id).executeTakeFirstOrThrow();
      const asset = await trx.selectFrom('delivery_assets').selectAll().where('tenant_id', '=', delivery.tenant_id).where('product_id', '=', item.product_id).where('status', '=', 'available').orderBy('created_at', 'asc').forUpdate().skipLocked().executeTakeFirst();
      if (!asset) throw new Error('Nenhum delivery_asset disponível');
      await trx.updateTable('delivery_assets').set({ status: 'reserved', reserved_order_item_id: delivery.order_item_id, reserved_at: new Date() }).where('id', '=', asset.id).execute();
      await trx.updateTable('deliveries').set({ delivery_asset_id: asset.id, content_ciphertext: asset.content_ciphertext, content_key_id: asset.content_key_id }).where('id', '=', delivery.id).execute();
      await trx.updateTable('delivery_assets').set({ status: 'delivered', delivered_at: new Date() }).where('id', '=', asset.id).execute();
    });
    await this.markCompleted(delivery);
  }

  private async markCompleted(delivery: any) {
    await transitionDelivery(this.db, 'complete', { tenantId: delivery.tenant_id, deliveryId: delivery.id, orderId: delivery.order_id, orderItemId: delivery.order_item_id, actor: 'system', actorUserId: null });
    const pending = await this.db.selectFrom('deliveries').select('id').where('order_id', '=', delivery.order_id).where('status', '!=', 'completed').executeTakeFirst();
    if (pending) return;
    const order = await this.db.selectFrom('orders').selectAll().where('id', '=', delivery.order_id).executeTakeFirstOrThrow();
    await transitionOrder(this.db, 'delivery_completed', {
      tenantId: delivery.tenant_id, orderId: order.id,
      order: { id: order.id, status: order.status as any, totalCents: order.total_cents, conversationId: order.conversation_id, customerId: order.customer_id, cartId: order.cart_id },
      actor: 'system', actorUserId: null,
    });
  }
}
