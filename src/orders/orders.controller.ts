import { Controller, Get, Post, Param, Query, Body, UseGuards, Req, NotFoundException, ConflictException, BadRequestException } from '@nestjs/common';
import { Kysely } from 'kysely';
import type { DB } from '../db/types';
import { InjectKysely } from '../db/kysely.decorator';
import { withTenant } from '../db/tenant';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { transitionOrder, InvalidTransitionError, GuardFailedError, ForbiddenActorError, TransitionContext } from './order-transitions';
import { RealtimeService } from '../realtime/realtime.service';

@Controller('orders')
@UseGuards(AuthGuard, RolesGuard)
export class OrdersController {
  constructor(
    @InjectKysely() private readonly db: Kysely<DB>,
    private readonly realtime: RealtimeService,
  ) {}

  @Get()
  @Roles('admin', 'atendente')
  async list(
    @Req() req: any,
    @Query('status') status?: string,
    @Query('q') q?: string,
    @Query('limit') limit = '30',
  ) {
    const tenantId = req.user.tenantId;
    return withTenant(this.db, tenantId, async (trx) => {
      let query = trx
        .selectFrom('orders as o')
        .innerJoin('customers as c', 'c.id', 'o.customer_id')
        .select([
          'o.id', 'o.order_number', 'o.status', 'o.total_cents', 'o.currency',
          'o.created_at', 'o.paid_at', 'o.conversation_id',
          'c.name as customer_name', 'c.phone_e164',
        ])
        .where('o.tenant_id', '=', tenantId)
        .orderBy('o.created_at', 'desc')
        .limit(Math.min(Number(limit) || 30, 100));
      if (status) query = query.where('o.status', '=', status);
      if (q) {
        const n = Number(q.replace(/\D/g, ''));
        query = Number.isFinite(n) && n > 0
          ? query.where('o.order_number', '=', n)
          : query.where('c.name', 'ilike', `%${q}%`);
      }
      return { items: await query.execute() };
    });
  }

  @Get(':id')
  @Roles('admin', 'atendente')
  async detail(@Req() req: any, @Param('id') id: string) {
    return withTenant(this.db, req.user.tenantId, async (trx) => {
      const order = await trx.selectFrom('orders').selectAll().where('id', '=', id).executeTakeFirst();
      if (!order) throw new NotFoundException('Pedido não encontrado');
      const [items, payments, deliveries, customer] = await Promise.all([
        trx.selectFrom('order_items').selectAll().where('order_id', '=', id).execute(),
        trx.selectFrom('payments').selectAll().where('order_id', '=', id).orderBy('created_at', 'desc').execute(),
        trx.selectFrom('deliveries').selectAll().where('order_id', '=', id).execute(),
        trx.selectFrom('customers').selectAll().where('id', '=', order.customer_id).executeTakeFirst(),
      ]);
      return { order, items, payments, deliveries, customer };
    });
  }

  @Get(':id/audit')
  @Roles('admin')
  async audit(@Req() req: any, @Param('id') id: string) {
    return withTenant(this.db, req.user.tenantId, async (trx) => ({
      items: await trx.selectFrom('audit_logs').selectAll()
        .where('entity_type', '=', 'order').where('entity_id', '=', id)
        .orderBy('created_at', 'desc').execute(),
    }));
  }

  @Post(':id/cancel')
  @Roles('admin', 'atendente')
  async cancel(@Req() req: any, @Param('id') id: string, @Body() body: { reason?: string }) {
    return this.run(req, id, 'order_cancelled', body.reason);
  }

  /**
   * A InfinitePay não expõe API de estorno. Isto REGISTRA um estorno feito
   * fora do sistema — não o executa. Por isso só admin e motivo obrigatório.
   */
  @Post(':id/refund')
  @Roles('admin')
  async refund(@Req() req: any, @Param('id') id: string, @Body() body: { reason?: string }) {
    if (!body?.reason?.trim()) throw new BadRequestException('Motivo obrigatório para estorno');
    return this.run(req, id, 'order_refunded', body.reason);
  }

  @Post(':id/retry-delivery')
  @Roles('admin', 'atendente')
  async retryDelivery(@Req() req: any, @Param('id') id: string) {
    return this.run(req, id, 'delivery_retry');
  }

  private async run(req: any, orderId: string, name: any, reason?: string) {
    const tenantId = req.user.tenantId;
    const order = await withTenant(this.db, tenantId, (trx) =>
      trx.selectFrom('orders').selectAll().where('id', '=', orderId).executeTakeFirst(),
    );
    if (!order) throw new NotFoundException('Pedido não encontrado');

    const ctx: TransitionContext = {
      tenantId,
      orderId,
      order: {
        id: order.id,
        status: order.status,
        totalCents: BigInt(order.total_cents),
        conversationId: order.conversation_id,
        customerId: order.customer_id,
        cartId: order.cart_id,
      },
      actor: req.user.role,
      actorUserId: req.user.id,
      reason,
    };

    try {
      await transitionOrder(this.db, name, ctx);
    } catch (err) {
      // InvalidTransitionError não é falha: é concorrência resolvida.
      if (err instanceof InvalidTransitionError) throw new ConflictException(err.message);
      if (err instanceof GuardFailedError) throw new ConflictException(err.message);
      if (err instanceof ForbiddenActorError) throw new BadRequestException(err.message);
      throw err;
    }

    await this.realtime.publish(tenantId, { type: 'order.updated', orderId });
    return { ok: true };
  }
}
