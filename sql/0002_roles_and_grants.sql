-- =============================================================================
-- 0002_roles_and_grants.sql
--
-- O 0001 ligou FORCE ROW LEVEL SECURITY em 26 tabelas. Isso vale inclusive
-- para o dono da tabela. Sem `app.tenant_id` setado, toda query volta vazia.
--
-- Existem três acessos que legitimamente NÃO conhecem o tenant ainda:
--   - login: busca o usuário pelo e-mail antes de saber de que tenant ele é
--   - webhooks: Meta e InfinitePay não mandam tenant_id
--   - schedulers: varrem outbox/pagamentos de todos os tenants
--
-- Duas roles resolvem. Não afrouxe a policy para "permitir quando NULL" —
-- isso transforma esquecer o set_config em vazamento entre tenants.
-- =============================================================================

DO $$
BEGIN
  -- Role da aplicação. RLS se aplica normalmente.
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_rw') THEN
    CREATE ROLE app_rw LOGIN PASSWORD 'trocar_em_producao';
  END IF;

  -- Role de sistema. BYPASSRLS. Usada por um punhado de caminhos explícitos.
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_system') THEN
    CREATE ROLE app_system LOGIN PASSWORD 'trocar_em_producao' BYPASSRLS;
  END IF;
END $$;

GRANT USAGE ON SCHEMA public TO app_rw, app_system;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_rw, app_system;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO app_rw, app_system;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO app_rw, app_system;

ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_rw, app_system;
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO app_rw, app_system;

-- app_rw não pode desligar RLS nem alterar policy.
REVOKE CREATE ON SCHEMA public FROM app_rw;

-- Índice que o login usa antes de conhecer o tenant.
CREATE INDEX IF NOT EXISTS users_email_global_idx
  ON users (email) WHERE deleted_at IS NULL;
