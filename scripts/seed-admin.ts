/**
 * Seed mínimo: 1 tenant + 1 admin. Idempotente — rodar de novo não quebra.
 *
 * Usa DATABASE_SYSTEM_URL (app_system, BYPASSRLS): no bootstrap ainda não
 * existe tenant para escopar, então a conexão com RLS não conseguiria inserir.
 */
import '../src/db/pg-types';
import { Pool } from 'pg';
import { Kysely, PostgresDialect } from 'kysely';
import * as argon2 from 'argon2';
import { v7 as uuidv7 } from 'uuid';
import type { DB } from '../src/db/types';

async function main() {
  const url = process.env.DATABASE_SYSTEM_URL || process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_SYSTEM_URL ou DATABASE_URL obrigatória');
  const pool = new Pool({ connectionString: url });
  const db = new Kysely<DB>({ dialect: new PostgresDialect({ pool }) });

  const slug = process.env.SEED_TENANT_SLUG || 'loja-demo';
  const email = (process.env.SEED_ADMIN_EMAIL || 'admin@loja.com').toLowerCase();
  const password = process.env.SEED_ADMIN_PASSWORD || 'admin12345';

  const tenant =
    (await db.selectFrom('tenants').select(['id']).where('slug', '=', slug).executeTakeFirst()) ??
    (await db.insertInto('tenants').values({
      id: uuidv7(), name: process.env.SEED_TENANT_NAME || 'Loja Demo', slug,
      status: 'active', timezone: 'America/Araguaina', currency: 'BRL',
    }).returning('id').executeTakeFirstOrThrow());

  const existing = await db.selectFrom('users').select('id')
    .where('tenant_id', '=', tenant.id).where('email', '=', email).executeTakeFirst();

  if (existing) {
    console.log('Tenant :', tenant.id);
    console.log('Admin  :', email, '(já existia — senha inalterada)');
  } else {
    const passwordHash = await argon2.hash(password, {
      type: argon2.argon2id, memoryCost: 65536, timeCost: 3, parallelism: 4,
    });
    await db.insertInto('users').values({
      id: uuidv7(), tenant_id: tenant.id, name: 'Admin', email,
      password_hash: passwordHash, role: 'admin', status: 'active',
    }).execute();
    console.log('Tenant :', tenant.id);
    console.log('Admin  :', email, '/', password);
  }

  await db.destroy();
}

main().catch((e) => { console.error(e.message ?? e); process.exit(1); });
