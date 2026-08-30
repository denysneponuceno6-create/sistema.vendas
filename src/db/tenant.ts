import { Kysely, Transaction, sql } from 'kysely';
import type { DB } from './types';

/**
 * Abre transação e escopa o tenant nela.
 *
 * SET LOCAL não aceita parâmetro (é comando utilitário) — interpolar o tenant
 * ali seria injeção de SQL. set_config com o terceiro argumento `true` faz
 * exatamente o que SET LOCAL faria, e aceita bind.
 */
export async function withTenant<T>(
  db: Kysely<DB>,
  tenantId: string,
  fn: (trx: Transaction<DB>) => Promise<T>,
): Promise<T> {
  return db.transaction().execute(async (trx) => {
    await sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`.execute(trx);
    return fn(trx);
  });
}
