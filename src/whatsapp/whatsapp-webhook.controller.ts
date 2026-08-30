import { Controller, Get, Post, Query, Body, Headers, HttpCode, Logger, ForbiddenException } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { Kysely } from 'kysely';
import { createHmac, timingSafeEqual } from 'crypto';
import { v7 as uuidv7 } from 'uuid';
import type { DB } from '../db/types';
import { InjectSystemKysely } from '../db/kysely.decorator';
import { RealtimeService } from '../realtime/realtime.service';

const OPT_OUT_WORDS = ['parar', 'sair', 'cancelar inscricao', 'cancelar inscrição', 'descadastrar', 'stop'];
const DEBOUNCE_MS = 8_000;

/**
 * Ingestão do WhatsApp. Usa a conexão de sistema porque a Meta não manda
 * tenant_id — ele só é descoberto depois de resolver o phone_number_id.
 */
@Controller('webhooks/whatsapp')
export class WhatsAppWebhookController {
  private readonly logger = new Logger(WhatsAppWebhookController.name);

  constructor(
    @InjectSystemKysely() private readonly db: Kysely<DB>,
    @InjectQueue('inbound') private readonly inboundQueue: Queue,
    @InjectQueue('media') private readonly mediaQueue: Queue,
    private readonly realtime: RealtimeService,
  ) {}

  @Get()
  verify(
    @Query('hub.mode') mode: string,
    @Query('hub.verify_token') token: string,
    @Query('hub.challenge') challenge: string,
  ) {
    if (mode === 'subscribe' && token === process.env.WHATSAPP_VERIFY_TOKEN) return challenge;
    throw new ForbiddenException();
  }

  /**
   * A Meta reenvia se não receber 200 rápido. Responde já e processa depois.
   * Diferente da InfinitePay, aqui existe assinatura de verdade: valide.
   */
  @Post()
  @HttpCode(200)
  async handle(@Body() body: any, @Headers('x-hub-signature-256') signature?: string) {
    if (!this.verifySignature(body, signature)) {
      this.logger.warn('Assinatura do webhook Meta inválida');
      throw new ForbiddenException();
    }
    setImmediate(() => this.processPayload(body));
    return { ok: true };
  }

  private verifySignature(body: any, signature?: string): boolean {
    const secret = process.env.WHATSAPP_APP_SECRET;
    if (!secret) return true; // sem segredo configurado, não bloqueia o MVP local
    if (!signature?.startsWith('sha256=')) return false;
    const expected = 'sha256=' + createHmac('sha256', secret).update(JSON.stringify(body)).digest('hex');
    const a = Buffer.from(signature);
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  private async processPayload(body: any) {
    try {
      for (const entry of body?.entry ?? []) {
        for (const change of entry.changes ?? []) {
          if (change.field !== 'messages') continue;
          const value = change.value;
          for (const st of value.statuses ?? []) await this.handleStatus(st);
          for (const msg of value.messages ?? []) await this.handleInboundMessage(value, msg);
        }
      }
    } catch (err) {
      this.logger.error('Erro no webhook WhatsApp', err instanceof Error ? err.stack : String(err));
    }
  }

  private async handleStatus(st: any) {
    if (!st.id) return;
    await this.db.updateTable('messages').set({
      status: st.status,
      ...(st.status === 'delivered' ? { delivered_at: new Date() } : {}),
      ...(st.status === 'read' ? { read_at: new Date() } : {}),
      ...(st.status === 'failed' ? { failed_reason: st.errors?.[0]?.title ?? 'falha no envio' } : {}),
    }).where('channel_message_id', '=', st.id).execute();
  }

  private async handleInboundMessage(value: any, msg: any) {
    const phoneNumberId = value.metadata?.phone_number_id;
    const waId: string = msg.from;
    const wamid: string = msg.id;

    const channel = await this.db.selectFrom('channels').selectAll()
      .where('phone_number_id', '=', phoneNumberId).executeTakeFirst();
    if (!channel) {
      this.logger.warn(`Channel não encontrado para phone_number_id=${phoneNumberId}`);
      return;
    }
    const tenantId: string = channel.tenant_id;

    // A Meta reenvia o mesmo wamid. O índice único cobre a corrida; esta
    // checagem só evita trabalho inútil no caminho comum.
    const exists = await this.db.selectFrom('messages').select('id')
      .where('tenant_id', '=', tenantId).where('channel_message_id', '=', wamid).executeTakeFirst();
    if (exists) return;

    const phoneE164 = this.normalizeBrazilianPhone(waId);
    const profileName = value.contacts?.[0]?.profile?.name ?? null;

    // Upsert em vez de select-then-insert: duas mensagens simultâneas do mesmo
    // cliente novo criariam dois cadastros e partiriam o histórico ao meio.
    const customerId = await this.upsertCustomer(tenantId, phoneE164, waId, profileName);
    const conversationId = await this.upsertConversation(tenantId, channel.id, customerId);

    const bodyText: string | null = msg.text?.body ?? msg.caption ?? null;

    const messageId = uuidv7();
    await this.db.insertInto('messages').values({
      id: messageId, tenant_id: tenantId, conversation_id: conversationId,
      direction: 'inbound', sender_type: 'customer', type: msg.type,
      body: bodyText, channel_message_id: wamid, status: 'received', created_at: new Date(),
    }).onConflict((oc) => oc.doNothing()).execute();

    // Opt-out precede qualquer outro processamento: se o cliente pediu para
    // parar, não se dispara IA nem se enfileira mais nada proativo.
    if (bodyText && OPT_OUT_WORDS.includes(bodyText.trim().toLowerCase())) {
      await this.db.updateTable('customers')
        .set({ opted_out_at: new Date(), opt_out_reason: 'palavra-chave no WhatsApp', updated_at: new Date() })
        .where('id', '=', customerId).execute();
      await this.db.insertInto('audit_logs').values({
        tenant_id: tenantId, actor_type: 'system', actor_user_id: null,
        action: 'customer.opted_out', entity_type: 'customer', entity_id: customerId,
        before: null, after: JSON.stringify({ source: 'whatsapp_keyword' }),
      }).execute();
      await this.realtime.publish(tenantId, { type: 'conversation.updated', conversationId });
      return;
    }

    const mediaId = msg.image?.id || msg.audio?.id || msg.video?.id || msg.document?.id || msg.sticker?.id;
    if (mediaId) {
      await this.mediaQueue.add(
        'download',
        { messageId, mediaId, kind: msg.type, tenantId, channelId: channel.id },
        { jobId: `media-${mediaId}` },
      );
    }

    await this.realtime.publish(tenantId, { type: 'message.received', conversationId });

    // Debounce: jobId FIXO por conversa. Cinco mensagens em rajada devem gerar
    // uma execução de IA, não cinco. Com Date.now() no id, o BullMQ trata cada
    // uma como job novo e o debounce não existe na prática.
    await this.inboundQueue.add(
      'process-conversation',
      { conversationId, tenantId },
      { jobId: `conv-${conversationId}`, delay: DEBOUNCE_MS },
    ).catch(() => undefined); // já existe job pendente para esta conversa
  }

  private async upsertCustomer(tenantId: string, phoneE164: string, waId: string, profileName: string | null): Promise<string> {
    const id = uuidv7();
    const row = await this.db.insertInto('customers').values({
      id, tenant_id: tenantId, phone_e164: phoneE164, wa_id: waId,
      profile_name: profileName, first_contact_at: new Date(), last_interaction_at: new Date(),
      created_at: new Date(), updated_at: new Date(),
    })
      // O índice customers_tenant_phone_uq é PARCIAL (WHERE deleted_at IS NULL).
      // Sem repetir o predicado aqui, o Postgres responde
      // "no unique or exclusion constraint matching the ON CONFLICT specification".
      .onConflict((oc) => oc.columns(['tenant_id', 'phone_e164']).where('deleted_at', 'is', null).doUpdateSet({
        wa_id: waId, last_interaction_at: new Date(), updated_at: new Date(),
      }))
      .returning('id')
      .executeTakeFirst();

    if (row?.id) return row.id;
    const existing = await this.db.selectFrom('customers').select('id')
      .where('tenant_id', '=', tenantId).where('phone_e164', '=', phoneE164).executeTakeFirstOrThrow();
    return existing.id;
  }

  private async upsertConversation(tenantId: string, channelId: string, customerId: string): Promise<string> {
    const windowExpiry = new Date(Date.now() + 24 * 60 * 60 * 1000);

    const existing = await this.db.selectFrom('conversations').select(['id', 'unread_count'])
      .where('tenant_id', '=', tenantId).where('channel_id', '=', channelId)
      .where('customer_id', '=', customerId).where('status', '!=', 'resolved')
      .executeTakeFirst();

    if (existing) {
      await this.db.updateTable('conversations').set({
        last_message_at: new Date(), last_inbound_at: new Date(),
        service_window_expires_at: windowExpiry,
        unread_count: (existing.unread_count ?? 0) + 1,
        ai_debounce_until: new Date(Date.now() + DEBOUNCE_MS),
        updated_at: new Date(),
      }).where('id', '=', existing.id).execute();
      return existing.id;
    }

    const id = uuidv7();
    const inserted = await this.db.insertInto('conversations').values({
      id, tenant_id: tenantId, channel_id: channelId, customer_id: customerId,
      status: 'open', mode: 'copilot', unread_count: 1,
      last_message_at: new Date(), last_inbound_at: new Date(),
      service_window_expires_at: windowExpiry,
      ai_debounce_until: new Date(Date.now() + DEBOUNCE_MS),
      created_at: new Date(), updated_at: new Date(),
    })
      // conversations_open_uq: perde a corrida quem chegar segundo.
      .onConflict((oc) => oc.doNothing())
      .returning('id')
      .executeTakeFirst();

    if (inserted?.id) return inserted.id;
    const row = await this.db.selectFrom('conversations').select('id')
      .where('tenant_id', '=', tenantId).where('channel_id', '=', channelId)
      .where('customer_id', '=', customerId).where('status', '!=', 'resolved')
      .executeTakeFirstOrThrow();
    return row.id;
  }

  /**
   * O nono dígito. A Meta devolve wa_id sem o 9 para muitos celulares
   * brasileiros antigos: 556399998888 em vez de 5563999998888. Casar por
   * string crua transforma o mesmo cliente em dois cadastros.
   * phone_e164 guarda a forma canônica; wa_id guarda o que veio, e é por ele
   * que se responde.
   */
  private normalizeBrazilianPhone(waId: string): string {
    let digits = waId.replace(/\D/g, '');
    if (digits.startsWith('55') && digits.length === 12) {
      const ddd = digits.slice(2, 4);
      const number = digits.slice(4);
      if (number.length === 8 && /^[6-9]/.test(number)) digits = `55${ddd}9${number}`;
    }
    return `+${digits}`;
  }
}
