import { Controller, Get, Query, UseGuards, Req } from '@nestjs/common';
import { Kysely, sql } from 'kysely';
import type { DB } from '../db/types';
import { InjectKysely } from '../db/kysely.decorator';
import { withTenant } from '../db/tenant';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';

/**
 * Somente leitura. Existe porque montar o dashboard no cliente exigiria seis
 * chamadas e ainda assim não daria para somar faturamento sem trazer todos os
 * pedidos para o navegador.
 *
 * Não altera nenhuma regra de negócio — apenas agrega o que já está no banco.
 */
@Controller('dashboard')
@UseGuards(AuthGuard, RolesGuard)
@Roles('admin', 'atendente')
export class DashboardController {
  constructor(@InjectKysely() private readonly db: Kysely<DB>) {}

  @Get('summary')
  async summary(@Req() req: any, @Query('range') range = '30d') {
    const tenantId = req.user.tenantId;
    const days = range === '7d' ? 7 : range === '90d' ? 90 : 30;
    const since = new Date(Date.now() - days * 86400_000);
    const todayStart = new Date(); todayStart.setHours(0, 0, 0, 0);

    return withTenant(this.db, tenantId, async (trx) => {
      const paidStatuses = ['paid', 'delivering', 'delivered', 'completed'];

      const money = async (from: Date) => {
        const r = await trx.selectFrom('orders')
          .select((eb) => [eb.fn.count<string>('id').as('n'), eb.fn.sum<string>('total_cents').as('sum')])
          .where('tenant_id', '=', tenantId)
          .where('status', 'in', paidStatuses)
          .where('paid_at', '>=', from)
          .executeTakeFirst();
        return { count: Number(r?.n ?? 0), cents: Number(r?.sum ?? 0) };
      };

      const [today, week, month, ordersToday, pendingPix, openConvs, abandoned, newCustomers, cancelled] =
        await Promise.all([
          money(todayStart),
          money(new Date(Date.now() - 7 * 86400_000)),
          money(new Date(Date.now() - 30 * 86400_000)),
          trx.selectFrom('orders').select((eb) => eb.fn.countAll<string>().as('n'))
            .where('tenant_id', '=', tenantId).where('created_at', '>=', todayStart).executeTakeFirst(),
          trx.selectFrom('payments').select((eb) => eb.fn.countAll<string>().as('n'))
            .where('tenant_id', '=', tenantId).where('status', 'in', ['created', 'pending', 'processing']).executeTakeFirst(),
          trx.selectFrom('conversations').select((eb) => eb.fn.countAll<string>().as('n'))
            .where('tenant_id', '=', tenantId).where('status', '!=', 'resolved').executeTakeFirst(),
          trx.selectFrom('carts').select((eb) => eb.fn.countAll<string>().as('n'))
            .where('tenant_id', '=', tenantId).where('status', 'in', ['active', 'abandoned'])
            .where('updated_at', '<', new Date(Date.now() - 3600_000)).executeTakeFirst(),
          trx.selectFrom('customers').select((eb) => eb.fn.countAll<string>().as('n'))
            .where('tenant_id', '=', tenantId).where('created_at', '>=', since).executeTakeFirst(),
          trx.selectFrom('orders').select((eb) => eb.fn.countAll<string>().as('n'))
            .where('tenant_id', '=', tenantId).where('status', 'in', ['cancelled', 'refunded'])
            .where('created_at', '>=', since).executeTakeFirst(),
        ]);

      const series = await sql<{ day: string; orders: string; revenue: string }>`
        SELECT to_char(d.day, 'YYYY-MM-DD') AS day,
               COALESCE(count(o.id), 0)::text AS orders,
               COALESCE(sum(o.total_cents) FILTER (WHERE o.status = ANY(${sql.lit(`{${paidStatuses.join(',')}}`)}::text[])), 0)::text AS revenue
        FROM generate_series(${since}::date, now()::date, '1 day') AS d(day)
        LEFT JOIN orders o ON o.tenant_id = ${tenantId}::uuid AND o.created_at::date = d.day
        GROUP BY d.day ORDER BY d.day
      `.execute(trx);

      const topProducts = await trx.selectFrom('order_items as oi')
        .innerJoin('orders as o', 'o.id', 'oi.order_id')
        .select((eb) => ['oi.product_name', eb.fn.sum<string>('oi.quantity').as('qty'), eb.fn.sum<string>('oi.total_cents').as('revenue')])
        .where('oi.tenant_id', '=', tenantId)
        .where('o.status', 'in', paidStatuses)
        .where('o.created_at', '>=', since)
        .groupBy('oi.product_name').orderBy('revenue', 'desc').limit(5).execute();

      const recent = await trx.selectFrom('audit_logs')
        .select(['id', 'action', 'entity_type', 'entity_id', 'actor_label', 'actor_type', 'created_at'])
        .where('tenant_id', '=', tenantId).orderBy('created_at', 'desc').limit(8).execute();

      const totalOrders = Number((await trx.selectFrom('orders').select((eb) => eb.fn.countAll<string>().as('n'))
        .where('tenant_id', '=', tenantId).where('created_at', '>=', since).executeTakeFirst())?.n ?? 0);

      return {
        revenue: { todayCents: today.cents, weekCents: week.cents, monthCents: month.cents },
        counters: {
          ordersToday: Number(ordersToday?.n ?? 0),
          paidToday: today.count,
          pendingPayments: Number(pendingPix?.n ?? 0),
          openConversations: Number(openConvs?.n ?? 0),
          abandonedCarts: Number(abandoned?.n ?? 0),
          newCustomers: Number(newCustomers?.n ?? 0),
          cancelledOrders: Number(cancelled?.n ?? 0),
        },
        metrics: {
          averageTicketCents: month.count ? Math.round(month.cents / month.count) : 0,
          conversionRate: totalOrders ? Number(((month.count / totalOrders) * 100).toFixed(1)) : 0,
        },
        series: series.rows.map((r) => ({ day: r.day, orders: Number(r.orders), revenueCents: Number(r.revenue) })),
        topProducts: topProducts.map((p: any) => ({ name: p.product_name, quantity: Number(p.qty), revenueCents: Number(p.revenue) })),
        activity: recent,
      };
    });
  }

  @Get('audit')
  @Roles('admin')
  async audit(@Req() req: any, @Query('limit') limit = '50') {
    return withTenant(this.db, req.user.tenantId, async (trx) => ({
      items: await trx.selectFrom('audit_logs').selectAll()
        .where('tenant_id', '=', req.user.tenantId)
        .orderBy('created_at', 'desc')
        .limit(Math.min(Number(limit) || 50, 200)).execute(),
    }));
  }
}
