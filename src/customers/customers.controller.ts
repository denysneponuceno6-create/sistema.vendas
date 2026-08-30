import { Controller, Get, Post, Patch, Param, Query, Body, UseGuards, Req, NotFoundException } from '@nestjs/common';
import { Kysely } from 'kysely';
import type { DB } from '../db/types';
import { InjectKysely } from '../db/kysely.decorator';
import { withTenant } from '../db/tenant';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';

@Controller('customers')
@UseGuards(AuthGuard, RolesGuard)
@Roles('admin', 'atendente')
export class CustomersController {
  constructor(@InjectKysely() private readonly db: Kysely<DB>) {}

  @Get()
  async list(@Req() req: any, @Query('q') q?: string, @Query('limit') limit = '30') {
    return withTenant(this.db, req.user.tenantId, async (trx) => {
      let query = trx.selectFrom('customers').selectAll()
        .where('tenant_id', '=', req.user.tenantId)
        .where('deleted_at', 'is', null)
        .orderBy('last_interaction_at', 'desc')
        .limit(Math.min(Number(limit) || 30, 100));
      if (q) {
        const like = `%${q}%`;
        query = query.where((eb) => eb.or([eb('name', 'ilike', like), eb('phone_e164', 'ilike', like)]));
      }
      return { items: await query.execute() };
    });
  }

  @Get(':id')
  async detail(@Req() req: any, @Param('id') id: string) {
    return withTenant(this.db, req.user.tenantId, async (trx) => {
      const customer = await trx.selectFrom('customers').selectAll().where('id', '=', id).executeTakeFirst();
      if (!customer) throw new NotFoundException('Cliente não encontrado');
      const orders = await trx.selectFrom('orders')
        .select(['id', 'order_number', 'status', 'total_cents', 'created_at'])
        .where('customer_id', '=', id).orderBy('created_at', 'desc').limit(20).execute();
      return { customer, orders };
    });
  }

  @Patch(':id')
  async update(@Req() req: any, @Param('id') id: string, @Body() body: { name?: string; email?: string; document?: string; notes?: string }) {
    await withTenant(this.db, req.user.tenantId, async (trx) => {
      await trx.updateTable('customers').set({
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.email !== undefined ? { email: body.email } : {}),
        ...(body.document !== undefined ? { document: body.document?.replace(/\D/g, '') } : {}),
        ...(body.notes !== undefined ? { notes: body.notes } : {}),
        updated_at: new Date(),
      }).where('id', '=', id).execute();
    });
    return { ok: true };
  }

  /**
   * Opt-out bloqueia campanha e mensagem proativa — nunca resposta dentro da
   * janela que o próprio cliente abriu. O bloqueio efetivo está no
   * OutboxProcessor, fase 1. Exigência de LGPD e da política da Meta.
   */
  @Post(':id/opt-out')
  async optOut(@Req() req: any, @Param('id') id: string, @Body() body: { reason?: string }) {
    const tenantId = req.user.tenantId;
    await withTenant(this.db, tenantId, async (trx) => {
      await trx.updateTable('customers')
        .set({ opted_out_at: new Date(), opt_out_reason: body.reason ?? 'solicitação do cliente', updated_at: new Date() })
        .where('id', '=', id).execute();
      await trx.insertInto('audit_logs').values({
        tenant_id: tenantId, actor_type: 'user', actor_user_id: req.user.id,
        action: 'customer.opted_out', entity_type: 'customer', entity_id: id,
        before: null, after: JSON.stringify({ reason: body.reason ?? null }),
      }).execute();
    });
    return { ok: true };
  }

  @Post(':id/opt-in')
  @Roles('admin')
  async optIn(@Req() req: any, @Param('id') id: string) {
    const tenantId = req.user.tenantId;
    await withTenant(this.db, tenantId, async (trx) => {
      await trx.updateTable('customers')
        .set({ opted_out_at: null, opt_out_reason: null, updated_at: new Date() })
        .where('id', '=', id).execute();
      await trx.insertInto('audit_logs').values({
        tenant_id: tenantId, actor_type: 'user', actor_user_id: req.user.id,
        action: 'customer.opted_in', entity_type: 'customer', entity_id: id, before: null, after: null,
      }).execute();
    });
    return { ok: true };
  }
}
