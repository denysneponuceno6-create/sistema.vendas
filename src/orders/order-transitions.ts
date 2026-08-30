import type { Kysely, Transaction } from 'kysely';
import { sql } from 'kysely';
import { v7 as uuidv7 } from 'uuid';
import type { DB } from '../db/types';

export type OrderStatus =
  | 'awaiting_payment' | 'payment_processing' | 'paid' | 'delivering' | 'delivered'
  | 'completed' | 'payment_failed' | 'payment_expired' | 'delivery_failed' | 'cancelled' | 'refunded';

export type Actor = 'system' | 'bot' | 'atendente' | 'admin';
export type LockStrategy = 'order_for_update' | 'order_and_deliveries_for_update';
export type GuardName =
  | 'payment_check_confirmed' | 'amount_matches_order_total' | 'no_approved_payment_exists'
  | 'no_live_payment_exists' | 'all_deliveries_completed' | 'delivery_attempts_exhausted' | 'payment_window_elapsed';

export interface PaymentCheckResult {
  success: boolean; paid: boolean; amount: number; paid_amount: number;
  installments: number; capture_method: 'pix' | 'credit_card';
}

export interface TransitionContext {
  tenantId: string; orderId: string;
  order: { id: string; status: OrderStatus; totalCents: bigint; conversationId: string | null; customerId: string; cartId: string | null };
  actor: Actor; actorUserId: string | null; reason?: string;
  payment?: { id: string; amountCents: bigint }; paymentCheck?: PaymentCheckResult; deliveryId?: string;
}

export interface OutboxEffect {
  dedupKey: (ctx: TransitionContext) => string;
  kind: 'free_text' | 'template'; templateKey: string; fallbackTemplateName?: string;
}

export interface TransitionSpec {
  from: readonly OrderStatus[]; to: OrderStatus; actors: readonly Actor[];
  lock: LockStrategy; guards: readonly GuardName[]; outbox: OutboxEffect | null; audit: boolean;
}

export const TRANSITIONS = {
  webhook_received: { from: ['awaiting_payment'] as const, to: 'payment_processing' as const, actors: ['system'] as const, lock: 'order_for_update' as const, guards: [] as const, outbox: null, audit: false },
  payment_confirmed: { from: ['payment_processing'] as const, to: 'paid' as const, actors: ['system'] as const, lock: 'order_for_update' as const, guards: ['payment_check_confirmed', 'amount_matches_order_total'] as const, outbox: { dedupKey: (c: TransitionContext) => `order:${c.orderId}:payment_approved`, kind: 'free_text' as const, templateKey: 'payment_approved', fallbackTemplateName: 'pagamento_confirmado' }, audit: true },
  payment_verification_failed: { from: ['payment_processing'] as const, to: 'awaiting_payment' as const, actors: ['system'] as const, lock: 'order_for_update' as const, guards: [] as const, outbox: null, audit: true },
  payment_expired: { from: ['awaiting_payment'] as const, to: 'payment_expired' as const, actors: ['system'] as const, lock: 'order_for_update' as const, guards: ['payment_window_elapsed', 'no_approved_payment_exists'] as const, outbox: { dedupKey: (c: TransitionContext) => `order:${c.orderId}:payment_expired`, kind: 'template' as const, templateKey: 'payment_expired', fallbackTemplateName: 'pagamento_expirado' }, audit: true },
  payment_failed: { from: ['awaiting_payment', 'payment_processing'] as const, to: 'payment_failed' as const, actors: ['system'] as const, lock: 'order_for_update' as const, guards: ['no_approved_payment_exists'] as const, outbox: null, audit: true },
  payment_retry: { from: ['payment_failed', 'payment_expired'] as const, to: 'awaiting_payment' as const, actors: ['system', 'bot', 'atendente', 'admin'] as const, lock: 'order_for_update' as const, guards: ['no_live_payment_exists', 'no_approved_payment_exists'] as const, outbox: { dedupKey: (c: TransitionContext) => `order:${c.orderId}:payment:${c.payment!.id}:link`, kind: 'free_text' as const, templateKey: 'payment_link' }, audit: true },
  delivery_started: { from: ['paid'] as const, to: 'delivering' as const, actors: ['system'] as const, lock: 'order_and_deliveries_for_update' as const, guards: [] as const, outbox: null, audit: false },
  delivery_completed: { from: ['delivering'] as const, to: 'delivered' as const, actors: ['system'] as const, lock: 'order_and_deliveries_for_update' as const, guards: ['all_deliveries_completed'] as const, outbox: null, audit: true },
  delivery_failed: { from: ['delivering'] as const, to: 'delivery_failed' as const, actors: ['system'] as const, lock: 'order_and_deliveries_for_update' as const, guards: ['delivery_attempts_exhausted'] as const, outbox: { dedupKey: (c: TransitionContext) => `order:${c.orderId}:delivery_delayed`, kind: 'free_text' as const, templateKey: 'delivery_delayed', fallbackTemplateName: 'pedido_em_processamento' }, audit: true },
  delivery_retry: { from: ['delivery_failed'] as const, to: 'delivering' as const, actors: ['admin', 'atendente'] as const, lock: 'order_and_deliveries_for_update' as const, guards: [] as const, outbox: null, audit: true },
  order_completed: { from: ['delivered'] as const, to: 'completed' as const, actors: ['system', 'admin'] as const, lock: 'order_for_update' as const, guards: [] as const, outbox: { dedupKey: (c: TransitionContext) => `order:${c.orderId}:post_sale`, kind: 'template' as const, templateKey: 'post_sale', fallbackTemplateName: 'pos_venda' }, audit: true },
  order_cancelled: { from: ['awaiting_payment', 'payment_failed', 'payment_expired'] as const, to: 'cancelled' as const, actors: ['system', 'atendente', 'admin'] as const, lock: 'order_and_deliveries_for_update' as const, guards: ['no_approved_payment_exists'] as const, outbox: { dedupKey: (c: TransitionContext) => `order:${c.orderId}:cancelled`, kind: 'free_text' as const, templateKey: 'order_cancelled', fallbackTemplateName: 'pedido_cancelado' }, audit: true },
  order_refunded: { from: ['paid', 'delivering', 'delivered', 'completed', 'delivery_failed'] as const, to: 'refunded' as const, actors: ['admin'] as const, lock: 'order_and_deliveries_for_update' as const, guards: [] as const, outbox: { dedupKey: (c: TransitionContext) => `order:${c.orderId}:refunded`, kind: 'free_text' as const, templateKey: 'order_refunded', fallbackTemplateName: 'pedido_estornado' }, audit: true },
} as const satisfies Record<string, TransitionSpec>;

export type TransitionName = keyof typeof TRANSITIONS;

export const GUARDS: Record<GuardName, (ctx: TransitionContext, trx: Transaction<DB>) => Promise<boolean>> = {
  payment_check_confirmed: async (ctx) => ctx.paymentCheck?.success === true && ctx.paymentCheck?.paid === true,
  amount_matches_order_total: async (ctx) => ctx.paymentCheck !== undefined && BigInt(ctx.paymentCheck.amount) === ctx.order.totalCents,
  no_approved_payment_exists: async (ctx, trx) => {
    const row = await trx.selectFrom('payments').select('id').where('order_id', '=', ctx.orderId).where('status', 'in', ['approved', 'refunded']).executeTakeFirst();
    return row === undefined;
  },
  no_live_payment_exists: async (ctx, trx) => {
    const row = await trx.selectFrom('payments').select('id').where('order_id', '=', ctx.orderId).where('status', 'in', ['created', 'pending', 'processing']).executeTakeFirst();
    return row === undefined;
  },
  all_deliveries_completed: async (ctx, trx) => {
    const row = await trx.selectFrom('deliveries').select('id').where('order_id', '=', ctx.orderId).where('status', '!=', 'completed').executeTakeFirst();
    return row === undefined;
  },
  delivery_attempts_exhausted: async (ctx, trx) => {
    const row = await trx.selectFrom('deliveries').select('id').where('order_id', '=', ctx.orderId).where('status', '=', 'failed').where('attempts', '>=', 5).executeTakeFirst();
    return row !== undefined;
  },
  payment_window_elapsed: async (ctx, trx) => {
    const row = await trx.selectFrom('payments').select('id').where('order_id', '=', ctx.orderId).where('status', 'in', ['created', 'pending']).where('expires_at', '<', new Date()).executeTakeFirst();
    return row !== undefined;
  },
};

export class InvalidTransitionError extends Error { constructor(m: string) { super(m); this.name = 'InvalidTransitionError'; } }
export class GuardFailedError extends Error { constructor(m: string) { super(m); this.name = 'GuardFailedError'; } }
export class ForbiddenActorError extends Error { constructor(m: string) { super(m); this.name = 'ForbiddenActorError'; } }

async function resolveChannelId(trx: Transaction<DB>, ctx: TransitionContext): Promise<string> {
  if (!ctx.order.conversationId) throw new Error('conversationId obrigatório para outbox');
  const conv = await trx.selectFrom('conversations').select('channel_id').where('id', '=', ctx.order.conversationId).executeTakeFirstOrThrow();
  return conv.channel_id;
}

export async function transitionOrder(
  db: Kysely<DB>, name: TransitionName, ctx: TransitionContext,
  writes?: (trx: Transaction<DB>, ctx: TransitionContext) => Promise<void>,
): Promise<void> {
  const spec = TRANSITIONS[name] as TransitionSpec;
  if (!spec.actors.includes(ctx.actor)) throw new ForbiddenActorError(`${ctx.actor} não pode executar ${name}`);

  await db.transaction().execute(async (trx) => {
    await sql`SELECT set_config('app.tenant_id', ${ctx.tenantId}, true)`.execute(trx);
    const order = await trx.selectFrom('orders').selectAll().where('id', '=', ctx.orderId).forUpdate().executeTakeFirstOrThrow();
    if (!spec.from.includes(order.status as OrderStatus)) throw new InvalidTransitionError(`${order.status} -> ${spec.to} (${name})`);
    if (spec.lock === 'order_and_deliveries_for_update') {
      await trx.selectFrom('deliveries').select('id').where('order_id', '=', ctx.orderId).forUpdate().execute();
    }
    const fresh: TransitionContext = { ...ctx, order: { ...ctx.order, status: order.status as OrderStatus } };
    for (const g of spec.guards) {
      if (!(await GUARDS[g](fresh, trx))) throw new GuardFailedError(`guard ${g} reprovou em ${name}`);
    }
    await trx.updateTable('orders').set({
      status: spec.to, updated_at: new Date(),
      ...(spec.to === 'paid' ? { paid_at: new Date() } : {}),
      ...(spec.to === 'delivered' ? { delivered_at: new Date() } : {}),
      ...(spec.to === 'completed' ? { completed_at: new Date() } : {}),
      ...(spec.to === 'cancelled' ? { cancelled_at: new Date(), cancel_reason: ctx.reason ?? null } : {}),
    }).where('id', '=', ctx.orderId).execute();
    if (writes) await writes(trx, fresh);
    if (spec.outbox && ctx.order.conversationId) {
      await trx.insertInto('outbox_messages').values({
        id: uuidv7(), tenant_id: ctx.tenantId, conversation_id: ctx.order.conversationId,
        channel_id: await resolveChannelId(trx, ctx), dedup_key: spec.outbox.dedupKey(fresh),
        kind: spec.outbox.kind, payload: JSON.stringify({ templateKey: spec.outbox.templateKey, orderId: ctx.orderId, fallbackTemplateName: spec.outbox.fallbackTemplateName ?? null }),
        requires_service_window: spec.outbox.kind === 'free_text', status: 'pending', attempts: 0, max_attempts: 5, next_attempt_at: new Date(),
      }).onConflict((oc) => oc.columns(['tenant_id', 'dedup_key']).doNothing()).execute();
    }
    if (spec.audit) {
      await trx.insertInto('audit_logs').values({
        tenant_id: ctx.tenantId,
        actor_type: ctx.actor === 'system' ? 'system' : ctx.actor === 'bot' ? 'bot' : 'user',
        actor_user_id: ctx.actorUserId, action: `order.${name}`, entity_type: 'order', entity_id: ctx.orderId,
        before: JSON.stringify({ status: order.status }), after: JSON.stringify({ status: spec.to, reason: ctx.reason ?? null }),
      }).execute();
    }
  });
}

export interface PaymentProvider {
  paymentCheck(args: { order_nsu: string; transaction_nsu: string; slug: string }): Promise<PaymentCheckResult>;
}

export async function confirmPaymentJob(db: Kysely<DB>, provider: PaymentProvider, paymentEventId: string): Promise<void> {
  const evt = await db.selectFrom('payment_events').selectAll().where('id', '=', paymentEventId).executeTakeFirst();
  if (!evt || evt.status === 'processed' || evt.status === 'ignored') return;
  const payload = evt.payload as { transaction_nsu?: string; invoice_slug?: string };
  if (!payload.transaction_nsu || !payload.invoice_slug) {
    await db.updateTable('payment_events').set({ status: 'failed', last_error: 'payload incompleto' }).where('id', '=', paymentEventId).execute();
    return;
  }
  const payment = await db.selectFrom('payments').selectAll().where('provider_payment_id', '=', payload.transaction_nsu).executeTakeFirst()
    ?? await db.selectFrom('payments').selectAll().where('provider_invoice_slug', '=', payload.invoice_slug).executeTakeFirst();
  if (!payment) return;
  const order = await db.selectFrom('orders').selectAll().where('id', '=', payment.order_id).executeTakeFirstOrThrow();
  const check = await provider.paymentCheck({ order_nsu: order.id, transaction_nsu: payload.transaction_nsu, slug: payload.invoice_slug });
  const ctx: TransitionContext = {
    tenantId: order.tenant_id, orderId: order.id,
    order: { id: order.id, status: order.status as OrderStatus, totalCents: order.total_cents, conversationId: order.conversation_id, customerId: order.customer_id, cartId: order.cart_id },
    actor: 'system', actorUserId: null, payment: { id: payment.id, amountCents: payment.amount_cents }, paymentCheck: check,
  };
  const ok = check.success && check.paid && BigInt(check.amount) === order.total_cents;
  try {
    if (!ok) {
      await transitionOrder(db, 'payment_verification_failed', ctx, async (trx) => {
        await trx.updateTable('payments').set({ status: 'failed', failed_reason: check.paid ? `divergência de valor` : 'paid=false', updated_at: new Date() }).where('id', '=', payment.id).execute();
        await trx.updateTable('payment_events').set({ status: 'processed', processed_at: new Date(), verification_method: 'payment_check' }).where('id', '=', paymentEventId).execute();
      });
      return;
    }
    await transitionOrder(db, 'payment_confirmed', ctx, async (trx) => {
      await trx.updateTable('payments').set({ status: 'approved', approved_at: new Date(), paid_amount_cents: BigInt(check.paid_amount), provider_invoice_slug: payload.invoice_slug, updated_at: new Date() }).where('id', '=', payment.id).execute();
      const items = await trx.selectFrom('order_items').selectAll().where('order_id', '=', order.id).execute();
      if (items.length > 0) {
        await trx.insertInto('deliveries').values(items.map((it: any) => ({ id: uuidv7(), tenant_id: order.tenant_id, order_id: order.id, order_item_id: it.id, type: it.delivery_type, status: 'pending', attempts: 0 }))).execute();
      }
      await trx.updateTable('customers').set((eb: any) => ({ orders_count: eb('orders_count', '+', 1), total_spent_cents: eb('total_spent_cents', '+', order.total_cents), last_order_at: new Date(), updated_at: new Date() })).where('id', '=', order.customer_id).execute();
      if (order.cart_id) await trx.updateTable('carts').set({ status: 'converted', converted_order_id: order.id, updated_at: new Date() }).where('id', '=', order.cart_id).execute();
      await trx.updateTable('payment_events').set({ status: 'processed', processed_at: new Date(), verification_method: 'payment_check' }).where('id', '=', paymentEventId).execute();
    });
  } catch (err) {
    if (err instanceof InvalidTransitionError) {
      await db.updateTable('payment_events').set({ status: 'ignored', processed_at: new Date() }).where('id', '=', paymentEventId).execute();
      return;
    }
    throw err;
  }
}
