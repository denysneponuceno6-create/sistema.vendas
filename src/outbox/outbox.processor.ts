import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { Logger } from '@nestjs/common';
import { Kysely } from 'kysely';
import { v7 as uuidv7 } from 'uuid';
import type { DB } from '../db/types';
import { InjectSystemKysely } from '../db/kysely.decorator';
import { WhatsAppProvider } from '../whatsapp/whatsapp.provider';
import { CryptoService } from '../common/crypto.service';
import { RealtimeService } from '../realtime/realtime.service';

/**
 * Despacho de mensagens de saída, em TRÊS FASES.
 *
 * A versão anterior mantinha a transação aberta durante o POST à Meta. Dois
 * problemas, ambos graves:
 *
 *   1. Lock segurado por toda a latência da Meta. Um pico de 8s trava tudo
 *      que toca aquela conversa, inclusive o atendente no painel.
 *   2. Se o envio desse certo mas a transação sofresse rollback depois, a
 *      mensagem já tinha ido ao cliente e o status voltava para 'pending'.
 *      Resultado: cliente recebe a mesma mensagem duas vezes.
 *
 * Fase 1 (TX curta) — reivindica a linha, resolve destino, marca 'sending'.
 * Fase 2 (sem TX)   — POST à Meta.
 * Fase 3 (TX curta) — grava resultado.
 *
 * A janela entre 2 e 3 é irredutível: se o processo morrer ali, não há como
 * saber se a Meta recebeu. A linha fica em 'sending' e o janitor a manda para
 * revisão humana. Reenviar às cegas trocaria uma incerteza por uma duplicata
 * garantida.
 */
@Processor('outbox')
export class OutboxProcessor extends WorkerHost {
  private readonly logger = new Logger(OutboxProcessor.name);

  constructor(
    @InjectSystemKysely() private readonly db: Kysely<DB>,
    private readonly whatsapp: WhatsAppProvider,
    private readonly crypto: CryptoService,
    private readonly realtime: RealtimeService,
  ) {
    super();
  }

  async process(job: Job<{ outboxId: string }>): Promise<void> {
    const { outboxId } = job.data;

    // ---------------------------------------------------------------- FASE 1
    const claim = await this.db.transaction().execute(async (trx) => {
      const outbox = await trx
        .selectFrom('outbox_messages')
        .selectAll()
        .where('id', '=', outboxId)
        .forUpdate()
        .executeTakeFirst();

      if (!outbox) return null;
      // 'sending' aqui significa que outro worker pegou, ou que um processo
      // morreu no meio. Nos dois casos, não é nossa.
      if (outbox.status !== 'pending' && outbox.status !== 'failed') return null;

      if (outbox.attempts >= (outbox.max_attempts ?? 5)) {
        await trx.updateTable('outbox_messages')
          .set({ status: 'failed', last_error: 'max_attempts atingido', updated_at: new Date() })
          .where('id', '=', outboxId).execute();
        return null;
      }

      const conversation = await trx
        .selectFrom('conversations')
        .select(['id', 'service_window_expires_at', 'channel_id', 'customer_id'])
        .where('id', '=', outbox.conversation_id)
        .executeTakeFirst();

      if (!conversation) {
        await trx.updateTable('outbox_messages')
          .set({ status: 'discarded', last_error: 'conversa não encontrada', updated_at: new Date() })
          .where('id', '=', outboxId).execute();
        return null;
      }

      const customer = await trx
        .selectFrom('customers')
        .select(['id', 'wa_id', 'phone_e164', 'opted_out_at'])
        .where('id', '=', conversation.customer_id)
        .executeTakeFirstOrThrow();

      const windowOpen =
        !!conversation.service_window_expires_at &&
        new Date(conversation.service_window_expires_at) > new Date();

      // Opt-out bloqueia mensagem proativa, nunca resposta dentro da janela
      // que o próprio cliente abriu.
      if (customer.opted_out_at && !windowOpen) {
        await trx.updateTable('outbox_messages')
          .set({ status: 'discarded', last_error: 'cliente em opt-out', updated_at: new Date() })
          .where('id', '=', outboxId).execute();
        return null;
      }

      // A janela é conferida AQUI, no despacho — não no enfileiramento.
      // PIX pago 30h depois da conversa já nasce fora dela.
      let kind = outbox.kind as 'free_text' | 'template' | 'media' | 'interactive';
      const payload: Record<string, any> = { ...(outbox.payload as Record<string, any>) };

      if (outbox.requires_service_window && !windowOpen) {
        const fallback = payload.fallbackTemplateName ?? outbox.fallback_template_name;
        if (!fallback) {
          await trx.updateTable('outbox_messages')
            .set({ status: 'discarded', last_error: 'janela de 24h fechada e sem template de fallback', updated_at: new Date() })
            .where('id', '=', outboxId).execute();
          return null;
        }
        kind = 'template';
        payload.templateName = fallback;
        if (outbox.fallback_payload) Object.assign(payload, outbox.fallback_payload as object);
      }

      const channel = await trx
        .selectFrom('channels')
        .selectAll()
        .where('id', '=', outbox.channel_id)
        .executeTakeFirstOrThrow();

      await trx.updateTable('outbox_messages')
        .set({ status: 'sending', attempts: outbox.attempts + 1, updated_at: new Date() })
        .where('id', '=', outboxId).execute();

      return {
        tenantId: outbox.tenant_id as string,
        conversationId: outbox.conversation_id as string,
        messageId: (outbox.message_id ?? null) as string | null,
        attempts: (outbox.attempts + 1) as number,
        maxAttempts: (outbox.max_attempts ?? 5) as number,
        to: (customer.wa_id || customer.phone_e164) as string,
        phoneNumberId: channel.phone_number_id as string,
        // AAD amarra o ciphertext à linha: mover credencial entre channels
        // faz a decifragem falhar em vez de entregar token de outro tenant.
        accessToken: this.crypto.decrypt(
          channel.credentials_ciphertext as Buffer,
          `${channel.tenant_id}|channels|${channel.id}`,
        ),
        kind,
        payload,
      };
    });

    if (!claim) return;

    // ---------------------------------------------------------------- FASE 2
    let channelMessageId: string | null = null;
    let sendError: Error | null = null;
    try {
      const result =
        claim.kind === 'template'
          ? await this.whatsapp.sendTemplate({
              phoneNumberId: claim.phoneNumberId,
              accessToken: claim.accessToken,
              to: claim.to,
              templateName: claim.payload.templateName ?? claim.payload.templateKey,
              languageCode: claim.payload.languageCode ?? 'pt_BR',
              components: claim.payload.components,
            })
          : await this.whatsapp.sendText({
              phoneNumberId: claim.phoneNumberId,
              accessToken: claim.accessToken,
              to: claim.to,
              body: claim.payload.body ?? claim.payload.text ?? '',
            });
      channelMessageId = result.messageId ?? null;
    } catch (err) {
      sendError = err instanceof Error ? err : new Error(String(err));
    }

    // ---------------------------------------------------------------- FASE 3
    await this.db.transaction().execute(async (trx) => {
      if (sendError) {
        const exhausted = claim.attempts >= claim.maxAttempts;
        await trx.updateTable('outbox_messages')
          .set(
            exhausted
              ? { status: 'failed', last_error: sendError.message, updated_at: new Date() }
              : {
                  status: 'pending',
                  last_error: sendError.message,
                  next_attempt_at: new Date(Date.now() + Math.min(1000 * 2 ** claim.attempts, 15 * 60_000)),
                  updated_at: new Date(),
                },
          )
          .where('id', '=', outboxId).execute();
        return;
      }

      const messageId = claim.messageId ?? uuidv7();
      if (claim.messageId) {
        await trx.updateTable('messages')
          .set({ status: 'sent', channel_message_id: channelMessageId, sent_at: new Date() })
          .where('id', '=', messageId).execute();
      } else {
        await trx.insertInto('messages').values({
          id: messageId,
          tenant_id: claim.tenantId,
          conversation_id: claim.conversationId,
          direction: 'outbound',
          sender_type: 'system',
          type: claim.kind === 'template' ? 'template' : 'text',
          body: claim.payload.body ?? claim.payload.text ?? null,
          channel_message_id: channelMessageId,
          status: 'sent',
          template_name: claim.kind === 'template' ? claim.payload.templateName : null,
          sent_at: new Date(),
          created_at: new Date(),
        }).execute();
      }

      await trx.updateTable('outbox_messages')
        .set({ status: 'sent', message_id: messageId, last_error: null, updated_at: new Date() })
        .where('id', '=', outboxId).execute();

      await trx.updateTable('conversations')
        .set({ last_message_at: new Date(), updated_at: new Date() })
        .where('id', '=', claim.conversationId).execute();
    });

    if (sendError) throw sendError;

    await this.realtime.publish(claim.tenantId, {
      type: 'message.sent',
      conversationId: claim.conversationId,
    });
  }
}
