import { Controller, Post, Body, Param, Req, NotFoundException, BadRequestException, UseGuards } from '@nestjs/common';
import { Kysely, sql } from 'kysely';
import { v7 as uuidv7 } from 'uuid';
import type { DB } from '../db/types';
import { InjectKysely } from '../db/kysely.decorator';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';

@Controller('conversations/:conversationId/suggestions')
@UseGuards(AuthGuard, RolesGuard)
@Roles('admin', 'atendente')
export class CopilotController {
  constructor(@InjectKysely() private readonly db: Kysely<DB>, @InjectQueue('outbox') private readonly outboxQueue: Queue) {}

  @Post(':suggestionId/approve')
  async approve(@Param('conversationId') conversationId: string, @Param('suggestionId') suggestionId: string, @Body() body: { editedBody?: string }, @Req() req: any) {
    const tenantId = req.user.tenantId;
    await sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`.execute(this.db);
    const suggestion = await this.db.selectFrom('messages').selectAll().where('id', '=', suggestionId).where('conversation_id', '=', conversationId).where('ai_generated', '=', true).where('status', '=', 'queued').executeTakeFirst();
    if (!suggestion) throw new NotFoundException('Sugestão não encontrada ou já enviada');
    const finalBody = body.editedBody?.trim() || suggestion.body;
    if (!finalBody) throw new BadRequestException('Corpo vazio');
    const wasEdited = body.editedBody != null && body.editedBody.trim() !== (suggestion.ai_original_body ?? suggestion.body);
    await this.db.updateTable('messages').set({ body: finalBody, ai_approved_by_user_id: req.user.id, ai_was_edited: wasEdited, sender_type: 'agent', sender_user_id: req.user.id }).where('id', '=', suggestionId).execute();
    const conv = await this.db.selectFrom('conversations').select(['channel_id']).where('id', '=', conversationId).executeTakeFirstOrThrow();
    const outboxId = uuidv7();
    await this.db.insertInto('outbox_messages').values({
      id: outboxId, tenant_id: tenantId, channel_id: conv.channel_id, conversation_id: conversationId,
      dedup_key: `suggestion:${suggestionId}:approved`, kind: 'free_text', payload: JSON.stringify({ body: finalBody, messageId: suggestionId }),
      requires_service_window: true, status: 'pending', attempts: 0, max_attempts: 5, next_attempt_at: new Date(), message_id: suggestionId,
    }).onConflict((oc) => oc.columns(['tenant_id', 'dedup_key']).doNothing()).execute();
    await this.outboxQueue.add('send', { outboxId }, { jobId: `outbox-send-${outboxId}` });
    await this.db.updateTable('conversations').set({ unread_count: 0, updated_at: new Date() }).where('id', '=', conversationId).execute();
    return { ok: true, messageId: suggestionId, wasEdited, body: finalBody };
  }

  @Post(':suggestionId/discard')
  async discard(@Param('conversationId') conversationId: string, @Param('suggestionId') suggestionId: string, @Req() req: any) {
    await this.db.updateTable('messages').set({ status: 'failed', failed_reason: 'discarded_by_agent', ai_approved_by_user_id: req.user.id }).where('id', '=', suggestionId).where('conversation_id', '=', conversationId).where('ai_generated', '=', true).execute();
    return { ok: true };
  }
}
