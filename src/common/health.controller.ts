import { Controller, Get } from '@nestjs/common';
import { Kysely, sql } from 'kysely';
import Redis from 'ioredis';
import type { DB } from '../db/types';
import { InjectSystemKysely } from '../db/kysely.decorator';

/**
 * Página STATUS DO SISTEMA da seção 33.
 *
 * /health/live  — o processo está de pé? Usado pelo orquestrador para reiniciar.
 * /health/ready — dá para receber tráfego? Usado pelo balanceador.
 *
 * Separar os dois importa: se o Postgres cair, o container não deve ser
 * reiniciado em loop — deve apenas sair do balanceador até o banco voltar.
 */
@Controller('health')
export class HealthController {
  private redis: Redis | null = null;

  constructor(@InjectSystemKysely() private readonly db: Kysely<DB>) {}

  @Get('live')
  live() {
    return { status: 'ok', uptime: process.uptime() };
  }

  @Get('ready')
  async ready() {
    const checks: Record<string, { ok: boolean; latencyMs?: number; error?: string }> = {};

    checks.database = await this.timed(async () => {
      await sql`SELECT 1`.execute(this.db);
    });

    checks.redis = await this.timed(async () => {
      this.redis ??= new Redis({
        host: process.env.REDIS_HOST || 'localhost',
        port: Number(process.env.REDIS_PORT || 6379),
        maxRetriesPerRequest: 1,
        lazyConnect: true,
      });
      if (this.redis.status !== 'ready') await this.redis.connect().catch(() => undefined);
      await this.redis.ping();
    });

    // Fila de saída parada é sintoma de worker morto, não de banco fora.
    const stuck = await this.db
      .selectFrom('outbox_messages')
      .select((eb) => eb.fn.countAll().as('n'))
      .where('status', 'in', ['pending', 'sending'])
      .where('next_attempt_at', '<', new Date(Date.now() - 5 * 60_000))
      .executeTakeFirst()
      .catch(() => null);

    checks.outbox = { ok: Number(stuck?.n ?? 0) === 0 };

    const ok = Object.values(checks).every((c) => c.ok);
    return { status: ok ? 'ok' : 'degraded', checks, stuckOutbox: Number(stuck?.n ?? 0) };
  }

  private async timed(fn: () => Promise<void>) {
    const t0 = Date.now();
    try {
      await fn();
      return { ok: true, latencyMs: Date.now() - t0 };
    } catch (err) {
      return { ok: false, latencyMs: Date.now() - t0, error: err instanceof Error ? err.message : String(err) };
    }
  }
}
