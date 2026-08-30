import { Controller, Get, Post, Patch, Param, Query, Body, UseGuards, Req, BadRequestException, NotFoundException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Kysely } from 'kysely';
import { v7 as uuidv7 } from 'uuid';
import type { DB } from '../db/types';
import { InjectKysely } from '../db/kysely.decorator';
import { withTenant } from '../db/tenant';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';
import { RealtimeService } from '../realtime/realtime.service';

@Controller('conversations')
@UseGuards(AuthGuard, RolesGuard)
@Roles('admin', 'atendente')
export class ConversationsController {
  constructor(
    @InjectKysely() private readonly db: Kysely<DB>,
    @InjectQueue('outbox') private readonly outboxQueue: Queue,
    private readonly realtime: RealtimeService,
  ) {}

  @Get()
  async list(
    @Req() req: any,
    @Query('status') status?: string,
    @Query('assigned') assigned?: string,
    @Query('q') q?: string,
    @Query('limit') limit = '30',
    @Query('cursor') cursor?: string,
  ) {
    const tenantId = req.user.tenantId;
    return withTenant(this.db, tenantId, async (trx) => {
      let query = trx
        .selectFrom('conversations as c')
        .innerJoin('customers as cu', 'cu.id', 'c.customer_id')
        .select([
          'c.id', 'c.status', 'c.mode', 'c.assigned_user_id', 'c.unread_count',
          'c.last_message_at', 'c.service_window_expires_at',
          'cu.id as customer_id', 'cu.name as customer_name',
          'cu.profile_name', 'cu.phone_e164',
        ])
        .where('c.tenant_id', '=', tenantId)
        .orderBy('c.last_message_at', 'desc')
        .limit(Math.min(Number(limit) || 30, 100));

      if (status) query = query.where('c.status', '=', status);
      if (assigned === 'me') query = query.where('c.assigned_user_id', '=', req.user.id);
      if (assigned === 'none') query = query.where('c.assigned_user_id', 'is', null);
      if (cursor) query = query.where('c.last_message_at', '<', new Date(cursor));
      if (q) {
        const like = `%${q}%`;
        query = query.where((eb) =>
          eb.or([eb('cu.name', 'ilike', like), eb('cu.phone_e164', 'ilike', like), eb('cu.profile_name', 'ilike', like)]),
        );
      }

      const rows = await query.execute();
      return {
        items: rows,
        nextCursor: rows.length ? rows[rows.length - 1].last_message_at : null,
      };
    });
  }

  @Get(':id')
  async detail(@Req() req: any, @Param('id') id: string) {
    const tenantId = req.user.tenantId;
    return withTenant(this.db, tenantId, async (trx) => {
      const conversation = await trx.selectFrom('conversations').selectAll().where('id', '=', id).executeTakeFirst();
      if (!conversation) throw new NotFoundException('Conversa não encontrada');
      const customer = await trx.selectFrom('customers').selectAll().where('id', '=', conversation.customer_id).executeTakeFirst();
      const orders = await trx
        .selectFrom('orders')
        .select(['id', 'order_number', 'status', 'total_cents', 'created_at'])
        .where('customer_id', '=', conversation.customer_id)
        .orderBy('created_at', 'desc').limit(10).execute();
      return { conversation, customer, orders };
    });
  }

  @Get(':id/messages')
  async messages(@Req() req: any, @Param('id') id: string, @Query('limit') limit = '50', @Query('before') before?: string) {
    const tenantId = req.user.tenantId;
    return withTenant(this.db, tenantId, async (trx) => {
      let query = trx
        .selectFrom('messages')
        .selectAll()
        .where('conversation_id', '=', id)
        .orderBy('created_at', 'desc')
        .limit(Math.min(Number(limit) || 50, 200));
      if (before) query = query.where('created_at', '<', new Date(before));
      const rows = await query.execute();
      const ids = rows.map((r: any) => r.id);
      const attachments = ids.length
        ? await trx.selectFrom('message_attachments').selectAll().where('message_id', 'in', ids).execute()
        : [];
      return { items: rows.reverse(), attachments };
    });
  }

  /** Assumir a conversa pausa o bot para ela. Seção 6 da spec. */
  @Post(':id/assign')
  async assign(@Req() req: any, @Param('id') id: string, @Body() body: { userId?: string; pauseBotMinutes?: number }) {
    const tenantId = req.user.tenantId;
    const target = body.userId ?? req.user.id;
    if (body.userId && req.user.role !== 'admin') {
      throw new BadRequestException('Somente admin atribui conversa a outro usuário');
    }
    await withTenant(this.db, tenantId, async (trx) => {
      await trx.updateTable('conversations').set({
        assigned_user_id: target,
        assigned_at: new Date(),
        status: 'in_progress',
        mode: 'manual',
        bot_paused_until: new Date(Date.now() + (body.pauseBotMinutes ?? 60) * 60_000),
        updated_at: new Date(),
      }).where('id', '=', id).execute();
      await trx.insertInto('audit_logs').values({
        tenant_id: tenantId, actor_type: 'user', actor_user_id: req.user.id,
        action: 'conversation.assigned', entity_type: 'conversation', entity_id: id,
        before: null, after: JSON.stringify({ assigned_user_id: target }),
      }).execute();
    });
    await this.realtime.publish(tenantId, { type: 'conversation.updated', conversationId: id });
    return { ok: true };
  }

  @Patch(':id/mode')
  async setMode(@Req() req: any, @Param('id') id: string, @Body() body: { mode: 'auto' | 'copilot' | 'manual' }) {
    if (!['auto', 'copilot', 'manual'].includes(body.mode)) throw new BadRequestException('Modo inválido');
    // Modo automático fica atrás de feature flag até a taxa de aprovação do
    // copiloto estabilizar. Ver ai_was_edited em messages.
    if (body.mode === 'auto' && process.env.ENABLE_AUTO_MODE !== 'true') {
      throw new BadRequestException('Modo automático desabilitado (ENABLE_AUTO_MODE)');
    }
    const tenantId = req.user.tenantId;
    await withTenant(this.db, tenantId, async (trx) => {
      await trx.updateTable('conversations').set({ mode: body.mode, updated_at: new Date() }).where('id', '=', id).execute();
      await trx.insertInto('audit_logs').values({
        tenant_id: tenantId, actor_type: 'user', actor_user_id: req.user.id,
        action: 'conversation.mode_changed', entity_type: 'conversation', entity_id: id,
        before: null, after: JSON.stringify({ mode: body.mode }),
      }).execute();
    });
    return { ok: true };
  }

  @Post(':id/read')
  async markRead(@Req() req: any, @Param('id') id: string) {
    await withTenant(this.db, req.user.tenantId, async (trx) => {
      await trx.updateTable('conversations').set({ unread_count: 0, updated_at: new Date() }).where('id', '=', id).execute();
    });
    return { ok: true };
  }

  /** Envio manual pelo atendente. Passa pelo outbox como todo o resto. */
  @Post(':id/messages')
  async send(@Req() req: any, @Param('id') id: string, @Body() body: { body: string }) {
    if (!body?.body?.trim()) throw new BadRequestException('Mensagem vazia');
    const tenantId = req.user.tenantId;

    const outboxId = await withTenant(this.db, tenantId, async (trx) => {
      const conversation = await trx.selectFrom('conversations').selectAll().where('id', '=', id).executeTakeFirst();
      if (!conversation) throw new NotFoundException('Conversa não encontrada');

      const windowOpen =
        !!conversation.service_window_expires_at &&
        new Date(conversation.service_window_expires_at) > new Date();
      if (!windowOpen) {
        throw new BadRequestException('Janela de 24h fechada — use um template aprovado');
      }

      const messageId = uuidv7();
      await trx.insertInto('messages').values({
        id: messageId, tenant_id: tenantId, conversation_id: id,
        direction: 'outbound', sender_type: 'agent', sender_user_id: req.user.id,
        type: 'text', body: body.body, status: 'queued', created_at: new Date(),
      }).execute();

      const oid = uuidv7();
      await trx.insertInto('outbox_messages').values({
        id: oid, tenant_id: tenantId, channel_id: conversation.channel_id, conversation_id: id,
        // Envio manual é sempre novo: a chave carrega o id da mensagem.
        dedup_key: `manual:${messageId}`,
        kind: 'free_text', payload: JSON.stringify({ body: body.body }),
        requires_service_window: true, status: 'pending',
        attempts: 0, max_attempts: 5, next_attempt_at: new Date(), message_id: messageId,
      }).execute();
      return oid;
    });

    await this.outboxQueue.add('dispatch', { outboxId }, { jobId: `outbox-${outboxId}` });
    return { ok: true, outboxId };
  }
}
