import { Injectable, OnModuleDestroy, OnModuleInit, Logger } from '@nestjs/common';
import Redis from 'ioredis';
import { Observable, Subject, filter, map } from 'rxjs';

export interface RealtimeEvent {
  type:
    | 'message.received'
    | 'message.sent'
    | 'conversation.updated'
    | 'suggestion.ready'
    | 'order.updated'
    | 'payment.approved'
    | 'delivery.completed'
    | 'delivery.failed';
  conversationId?: string;
  orderId?: string;
  payload?: Record<string, unknown>;
}

interface Envelope extends RealtimeEvent {
  tenantId: string;
  at: string;
}

/**
 * Barramento de eventos para o painel, via SSE.
 *
 * Vai por Redis pub/sub, não por Subject local: o worker que confirma o
 * pagamento e a instância de API que segura a conexão SSE do atendente são
 * processos diferentes. Com Subject em memória, o atendente só veria eventos
 * originados na instância à qual ele calhou de se conectar.
 */
@Injectable()
export class RealtimeService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RealtimeService.name);
  private readonly channel = 'realtime';
  private readonly stream$ = new Subject<Envelope>();
  private pub!: Redis;
  private sub!: Redis;

  async onModuleInit() {
    const opts = {
      host: process.env.REDIS_HOST || 'localhost',
      port: Number(process.env.REDIS_PORT || 6379),
      maxRetriesPerRequest: null,
    };
    this.pub = new Redis(opts);
    this.sub = new Redis(opts);
    await this.sub.subscribe(this.channel);
    this.sub.on('message', (_ch, raw) => {
      try {
        this.stream$.next(JSON.parse(raw) as Envelope);
      } catch (err) {
        this.logger.warn(`Evento realtime inválido: ${String(err)}`);
      }
    });
  }

  async onModuleDestroy() {
    this.stream$.complete();
    await this.sub?.quit().catch(() => undefined);
    await this.pub?.quit().catch(() => undefined);
  }

  async publish(tenantId: string, event: RealtimeEvent): Promise<void> {
    const envelope: Envelope = { ...event, tenantId, at: new Date().toISOString() };
    // Falha de publicação nunca derruba a operação de negócio que a originou.
    await this.pub.publish(this.channel, JSON.stringify(envelope)).catch((err) => {
      this.logger.warn(`Falha ao publicar evento realtime: ${String(err)}`);
    });
  }

  /** Stream filtrado por tenant. O filtro é a fronteira de isolamento do SSE. */
  stream(tenantId: string): Observable<{ data: Envelope }> {
    return this.stream$.pipe(
      filter((e) => e.tenantId === tenantId),
      map((data) => ({ data })),
    );
  }
}
