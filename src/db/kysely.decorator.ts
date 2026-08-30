import { Inject } from '@nestjs/common';

/** Conexão da aplicação. RLS ativa — exige set_config('app.tenant_id'). */
export const KYSELY = Symbol('KYSELY');
/** Conexão de sistema (BYPASSRLS). Só para login, webhooks e schedulers. */
export const KYSELY_SYSTEM = Symbol('KYSELY_SYSTEM');

export const InjectKysely = () => Inject(KYSELY);
export const InjectSystemKysely = () => Inject(KYSELY_SYSTEM);
