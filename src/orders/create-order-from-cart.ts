import type { Kysely, Transaction } from 'kysely';
import { sql } from 'kysely';
import { v7 as uuidv7 } from 'uuid';
import type { DB } from '../db/types';
import type { InfinitePayProvider } from '../payments/infinitepay.provider';

export interface CreateOrderFromCartInput {
  tenantId: string; cartId: string; actor: 'system' | 'bot' | 'atendente' | 'admin';
  actorUserId: string | null; paymentExpiresInMinutes?: number;
}

export interface CreateOrderFromCartResult {
  orderId: string; orderNumber: number; paymentId: string; checkoutUrl: string; totalCents: bigint;
}

export async function createOrderFromCart(
  db: Kysely<DB>, infinitePay: InfinitePayProvider, input: CreateOrderFromCartInput,
): Promise<CreateOrderFromCartResult> {
  const { tenantId, cartId, actor, actorUserId, paymentExpiresInMinutes = 30 } = input;

  const prepared = await db.transaction().execute(async (trx) => {
    await sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`.execute(trx);
    const cart = await trx.selectFrom('carts').selectAll().where('id', '=', cartId).where('tenant_id', '=', tenantId).forUpdate().executeTakeFirstOrThrow();
    if (cart.status !== 'active') throw new Error(`Carrinho não está ativo (status=${cart.status})`);
    const cartItems = await trx.selectFrom('cart_items').selectAll().where('cart_id', '=', cartId).execute();
    if (cartItems.length === 0) throw new Error('Carrinho vazio');
    const productIds = cartItems.map((i: any) => i.product_id);
    const products = await trx.selectFrom('products').selectAll().where('id', 'in', productIds).where('tenant_id', '=', tenantId).where('deleted_at', 'is', null).execute();
    const productMap = new Map(products.map((p: any) => [p.id, p]));
    let subtotalCents = 0n;
    const orderItemsData: any[] = [];
    for (const item of cartItems) {
      const product = productMap.get(item.product_id);
      if (!product) throw new Error(`Produto ${item.product_id} não encontrado`);
      if (product.status !== 'active') throw new Error(`Produto "${product.name}" está inativo`);
      const unitPrice = product.promo_price_cents != null && product.promo_price_cents < product.price_cents ? product.promo_price_cents : product.price_cents;
      const lineTotal = unitPrice * BigInt(item.quantity);
      subtotalCents += lineTotal;
      orderItemsData.push({ productId: product.id, productName: product.name, productSku: product.sku, deliveryType: product.delivery_type, quantity: item.quantity, unitPriceCents: unitPrice, totalCents: lineTotal });
    }
    const discountCents = cart.discount_cents ?? 0n;
    const totalCents = subtotalCents - discountCents;
    if (totalCents <= 0n) throw new Error('Total do pedido deve ser maior que zero');
    const orderNumberResult = await sql<{ next_counter: bigint }>`SELECT next_counter(${tenantId}::uuid, 'order') AS next_counter`.execute(trx);
    const orderNumber = orderNumberResult.rows[0].next_counter;
    const orderId = uuidv7();
    const now = new Date();
    await trx.insertInto('orders').values({
      id: orderId, tenant_id: tenantId, order_number: orderNumber, customer_id: cart.customer_id,
      conversation_id: cart.conversation_id, cart_id: cartId, status: 'awaiting_payment',
      subtotal_cents: subtotalCents, discount_cents: discountCents, fee_cents: 0n, total_cents: totalCents,
      currency: 'BRL', created_by_user_id: actorUserId, placed_at: now, created_at: now, updated_at: now,
    }).execute();
    for (const item of orderItemsData) {
      await trx.insertInto('order_items').values({
        id: uuidv7(), tenant_id: tenantId, order_id: orderId, product_id: item.productId,
        product_name: item.productName, product_sku: item.productSku, delivery_type: item.deliveryType,
        quantity: item.quantity, unit_price_cents: item.unitPriceCents, total_cents: item.totalCents, created_at: now,
      }).execute();
    }
    await trx.updateTable('carts').set({ status: 'converted', converted_order_id: orderId, updated_at: now }).where('id', '=', cartId).execute();
    const customer = await trx.selectFrom('customers').select(['name', 'email', 'phone_e164', 'wa_id']).where('id', '=', cart.customer_id).executeTakeFirstOrThrow();
    return { orderId, orderNumber, totalCents, customerId: cart.customer_id, conversationId: cart.conversation_id, customer };
  });

  let checkoutUrl: string; let invoiceSlug: string;
  try {
    const link = await infinitePay.createCheckoutLink({
      orderId: prepared.orderId, amountCents: Number(prepared.totalCents),
      description: `Pedido #${prepared.orderNumber}`,
      customerName: prepared.customer.name ?? undefined,
      customerEmail: prepared.customer.email ?? undefined,
      customerPhone: prepared.customer.phone_e164 ?? undefined,
    });
    checkoutUrl = link.checkoutUrl; invoiceSlug = link.invoiceSlug;
  } catch (err) {
    await db.updateTable('orders').set({ status: 'payment_failed', updated_at: new Date() }).where('id', '=', prepared.orderId).execute();
    throw err;
  }

  const paymentId = uuidv7();
  const expiresAt = new Date(Date.now() + paymentExpiresInMinutes * 60 * 1000);
  await db.transaction().execute(async (trx) => {
    await sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`.execute(trx);
    await trx.insertInto('payments').values({
      id: paymentId, tenant_id: tenantId, order_id: prepared.orderId, provider: 'infinitepay',
      provider_invoice_slug: invoiceSlug, method: 'pix', status: 'pending', amount_cents: prepared.totalCents,
      currency: 'BRL', checkout_url: checkoutUrl, expires_at: expiresAt, created_at: new Date(), updated_at: new Date(),
    }).execute();
    if (prepared.conversationId) {
      const conv = await trx.selectFrom('conversations').select('channel_id').where('id', '=', prepared.conversationId).executeTakeFirstOrThrow();
      const body = `Pedido #${prepared.orderNumber} gerado!\n\nValor: R$ ${(Number(prepared.totalCents) / 100).toFixed(2)}\n\nPague pelo link (válido por ${paymentExpiresInMinutes} min):\n${checkoutUrl}`;
      await trx.insertInto('outbox_messages').values({
        id: uuidv7(), tenant_id: tenantId, channel_id: conv.channel_id, conversation_id: prepared.conversationId,
        dedup_key: `order:${prepared.orderId}:payment:${paymentId}:link`, kind: 'free_text',
        payload: JSON.stringify({ templateKey: 'payment_link', body, orderId: prepared.orderId, paymentId, checkoutUrl }),
        requires_service_window: true, status: 'pending', attempts: 0, max_attempts: 5, next_attempt_at: new Date(),
      }).onConflict((oc) => oc.columns(['tenant_id', 'dedup_key']).doNothing()).execute();
    }
    await trx.insertInto('audit_logs').values({
      tenant_id: tenantId, actor_type: actor === 'system' ? 'system' : actor === 'bot' ? 'bot' : 'user',
      actor_user_id: actorUserId, action: 'order.created', entity_type: 'order', entity_id: prepared.orderId,
      before: null, after: JSON.stringify({ orderNumber: prepared.orderNumber, totalCents: prepared.totalCents.toString(), paymentId, checkoutUrl }),
    }).execute();
  });

  return { orderId: prepared.orderId, orderNumber: Number(prepared.orderNumber), paymentId, checkoutUrl, totalCents: prepared.totalCents };
}
