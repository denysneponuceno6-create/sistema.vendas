-- =============================================================================
-- 0001_init.sql — Schema do MVP
-- PostgreSQL 15+
-- =============================================================================
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE OR REPLACE FUNCTION set_updated_at() RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TABLE tenant_counters (
  tenant_id  UUID   NOT NULL,
  name       TEXT   NOT NULL,
  value      BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (tenant_id, name)
);

CREATE OR REPLACE FUNCTION next_counter(p_tenant UUID, p_name TEXT)
RETURNS BIGINT AS $$
DECLARE v BIGINT;
BEGIN
  INSERT INTO tenant_counters (tenant_id, name, value)
  VALUES (p_tenant, p_name, 1)
  ON CONFLICT (tenant_id, name)
  DO UPDATE SET value = tenant_counters.value + 1
  RETURNING value INTO v;
  RETURN v;
END;
$$ LANGUAGE plpgsql;

-- TENANT E ACESSO
CREATE TABLE tenants (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name        TEXT   NOT NULL,
  slug        CITEXT NOT NULL UNIQUE,
  status      TEXT   NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  timezone    TEXT   NOT NULL DEFAULT 'America/Sao_Paulo',
  currency    CHAR(3) NOT NULL DEFAULT 'BRL',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  name           TEXT   NOT NULL,
  email          CITEXT NOT NULL,
  password_hash  TEXT   NOT NULL,
  role           TEXT   NOT NULL CHECK (role IN ('admin','atendente')),
  status         TEXT   NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  last_login_at  TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at     TIMESTAMPTZ
);
CREATE UNIQUE INDEX users_tenant_email_uq ON users (tenant_id, email) WHERE deleted_at IS NULL;
CREATE INDEX users_tenant_role_idx ON users (tenant_id, role) WHERE deleted_at IS NULL;

CREATE TABLE user_sessions (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id             UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  refresh_token_hash  TEXT NOT NULL UNIQUE,
  ip                  INET,
  user_agent          TEXT,
  expires_at          TIMESTAMPTZ NOT NULL,
  revoked_at          TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX user_sessions_user_idx ON user_sessions (tenant_id, user_id) WHERE revoked_at IS NULL;

-- CANAL WHATSAPP
CREATE TABLE channels (
  id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id               UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  provider                TEXT NOT NULL DEFAULT 'meta_cloud_api' CHECK (provider IN ('meta_cloud_api')),
  phone_number_id         TEXT NOT NULL,
  waba_id                 TEXT,
  display_phone_number    TEXT NOT NULL,
  credentials_ciphertext  BYTEA NOT NULL,
  credentials_key_id      TEXT  NOT NULL,
  webhook_verify_token_hash TEXT,
  status                  TEXT NOT NULL DEFAULT 'disconnected' CHECK (status IN ('connected','disconnected','error')),
  last_error              TEXT,
  last_health_check_at    TIMESTAMPTZ,
  created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX channels_provider_phone_uq ON channels (provider, phone_number_id);

-- CLIENTES
CREATE TABLE customers (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  phone_e164           TEXT NOT NULL,
  wa_id                TEXT,
  name                 TEXT,
  profile_name         TEXT,
  email                CITEXT,
  document             TEXT,
  opted_out_at         TIMESTAMPTZ,
  opt_out_reason       TEXT,
  notes                TEXT,
  first_contact_at     TIMESTAMPTZ,
  last_interaction_at  TIMESTAMPTZ,
  last_order_at        TIMESTAMPTZ,
  orders_count         INT    NOT NULL DEFAULT 0,
  total_spent_cents    BIGINT NOT NULL DEFAULT 0,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at           TIMESTAMPTZ,
  CONSTRAINT customers_phone_e164_fmt CHECK (phone_e164 ~ '^\+[1-9][0-9]{7,14}$')
);
CREATE UNIQUE INDEX customers_tenant_phone_uq ON customers (tenant_id, phone_e164) WHERE deleted_at IS NULL;
CREATE INDEX customers_tenant_waid_idx ON customers (tenant_id, wa_id) WHERE wa_id IS NOT NULL;
CREATE INDEX customers_name_trgm_idx ON customers USING gin (name gin_trgm_ops);
CREATE INDEX customers_tenant_lastint_idx ON customers (tenant_id, last_interaction_at DESC);

CREATE TABLE tags (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name        CITEXT NOT NULL,
  color       TEXT,
  is_system   BOOLEAN NOT NULL DEFAULT false,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX tags_tenant_name_uq ON tags (tenant_id, name);

CREATE TABLE customer_tags (
  tenant_id    UUID NOT NULL,
  customer_id  UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  tag_id       UUID NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  applied_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (customer_id, tag_id)
);
CREATE INDEX customer_tags_tag_idx ON customer_tags (tenant_id, tag_id);

-- CONVERSAS E MENSAGENS
CREATE TABLE conversations (
  id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id                 UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  channel_id                UUID NOT NULL REFERENCES channels(id) ON DELETE RESTRICT,
  customer_id               UUID NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  status                    TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','pending','in_progress','resolved')),
  mode                      TEXT NOT NULL DEFAULT 'copilot' CHECK (mode IN ('auto','copilot','manual')),
  assigned_user_id          UUID REFERENCES users(id) ON DELETE SET NULL,
  assigned_at               TIMESTAMPTZ,
  bot_paused_until          TIMESTAMPTZ,
  unread_count              INT NOT NULL DEFAULT 0,
  last_message_at           TIMESTAMPTZ,
  last_inbound_at           TIMESTAMPTZ,
  service_window_expires_at TIMESTAMPTZ,
  ai_debounce_until         TIMESTAMPTZ,
  ai_summary                TEXT,
  ai_summary_through_message_id UUID,
  ai_tokens_used            BIGINT NOT NULL DEFAULT 0,
  created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX conversations_open_uq ON conversations (tenant_id, channel_id, customer_id) WHERE status <> 'resolved';
CREATE INDEX conversations_inbox_idx ON conversations (tenant_id, status, last_message_at DESC);
CREATE INDEX conversations_assigned_idx ON conversations (tenant_id, assigned_user_id, status) WHERE assigned_user_id IS NOT NULL;

CREATE TABLE messages (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id              UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  conversation_id        UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  direction              TEXT NOT NULL CHECK (direction IN ('inbound','outbound')),
  sender_type            TEXT NOT NULL CHECK (sender_type IN ('customer','agent','bot','system')),
  sender_user_id         UUID REFERENCES users(id) ON DELETE SET NULL,
  type                   TEXT NOT NULL CHECK (type IN
                           ('text','image','audio','video','document','sticker',
                            'location','contacts','template','interactive','system')),
  body                   TEXT,
  channel_message_id     TEXT,
  status                 TEXT NOT NULL DEFAULT 'received'
                         CHECK (status IN ('queued','sent','delivered','read','failed','received')),
  failed_reason          TEXT,
  template_name          TEXT,
  replied_to_message_id  UUID REFERENCES messages(id) ON DELETE SET NULL,
  ai_generated           BOOLEAN NOT NULL DEFAULT false,
  ai_original_body       TEXT,
  ai_approved_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  ai_was_edited          BOOLEAN,
  sent_at                TIMESTAMPTZ,
  delivered_at           TIMESTAMPTZ,
  read_at                TIMESTAMPTZ,
  created_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX messages_channel_msg_uq ON messages (tenant_id, channel_message_id) WHERE channel_message_id IS NOT NULL;
CREATE INDEX messages_conv_idx ON messages (tenant_id, conversation_id, created_at DESC);
CREATE INDEX messages_body_trgm_idx ON messages USING gin (body gin_trgm_ops);

CREATE TABLE message_attachments (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  message_id           UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  kind                 TEXT NOT NULL CHECK (kind IN ('image','audio','video','document','sticker')),
  mime_type            TEXT,
  storage_key          TEXT,
  channel_media_id     TEXT,
  file_name            TEXT,
  file_size_bytes      BIGINT,
  duration_seconds     INT,
  width                INT,
  height               INT,
  transcription        TEXT,
  transcription_status TEXT NOT NULL DEFAULT 'skipped'
                       CHECK (transcription_status IN ('skipped','pending','done','failed')),
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX message_attachments_msg_idx ON message_attachments (tenant_id, message_id);
CREATE INDEX message_attachments_pending_transcription_idx ON message_attachments (transcription_status) WHERE transcription_status = 'pending';

-- CATÁLOGO
CREATE TABLE product_categories (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  name        TEXT NOT NULL,
  slug        CITEXT NOT NULL,
  position    INT NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX product_categories_tenant_slug_uq ON product_categories (tenant_id, slug);

CREATE TABLE products (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  category_id        UUID REFERENCES product_categories(id) ON DELETE SET NULL,
  name               TEXT NOT NULL,
  description        TEXT,
  sku                TEXT,
  price_cents        BIGINT NOT NULL CHECK (price_cents >= 0),
  promo_price_cents  BIGINT CHECK (promo_price_cents >= 0),
  currency           CHAR(3) NOT NULL DEFAULT 'BRL',
  kind               TEXT NOT NULL CHECK (kind IN ('digital','physical','service')),
  delivery_type      TEXT NOT NULL CHECK (delivery_type IN ('digital_auto','manual','external')),
  delivery_config    JSONB NOT NULL DEFAULT '{}'::jsonb,
  track_stock        BOOLEAN NOT NULL DEFAULT false,
  stock_quantity     INT NOT NULL DEFAULT 0 CHECK (stock_quantity >= 0),
  status             TEXT NOT NULL DEFAULT 'inactive' CHECK (status IN ('active','inactive')),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at         TIMESTAMPTZ,
  CONSTRAINT products_promo_lte_price CHECK (promo_price_cents IS NULL OR promo_price_cents <= price_cents)
);
CREATE UNIQUE INDEX products_tenant_sku_uq ON products (tenant_id, sku) WHERE sku IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX products_tenant_status_idx ON products (tenant_id, status) WHERE deleted_at IS NULL;
CREATE INDEX products_name_trgm_idx ON products USING gin (name gin_trgm_ops);

CREATE TABLE product_images (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  product_id  UUID NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  storage_key TEXT NOT NULL,
  position    INT NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX product_images_product_idx ON product_images (tenant_id, product_id, position);

CREATE TABLE delivery_assets (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  product_id          UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  content_ciphertext  BYTEA NOT NULL,
  content_key_id      TEXT  NOT NULL,
  status              TEXT NOT NULL DEFAULT 'available' CHECK (status IN ('available','reserved','delivered','revoked')),
  reserved_order_item_id UUID,
  reserved_at         TIMESTAMPTZ,
  delivered_at        TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX delivery_assets_available_idx ON delivery_assets (tenant_id, product_id, created_at) WHERE status = 'available';
CREATE UNIQUE INDEX delivery_assets_reserved_uq ON delivery_assets (reserved_order_item_id) WHERE reserved_order_item_id IS NOT NULL;

-- CARRINHO
CREATE TABLE carts (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  customer_id        UUID NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  conversation_id    UUID REFERENCES conversations(id) ON DELETE SET NULL,
  status             TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','abandoned','converted','expired')),
  subtotal_cents     BIGINT NOT NULL DEFAULT 0 CHECK (subtotal_cents >= 0),
  discount_cents     BIGINT NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
  total_cents        BIGINT NOT NULL DEFAULT 0 CHECK (total_cents >= 0),
  expires_at         TIMESTAMPTZ,
  converted_order_id UUID,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX carts_active_uq ON carts (tenant_id, conversation_id) WHERE status = 'active' AND conversation_id IS NOT NULL;
CREATE INDEX carts_abandoned_idx ON carts (tenant_id, status, updated_at) WHERE status = 'active';

CREATE TABLE cart_items (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  cart_id           UUID NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
  product_id        UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  quantity          INT    NOT NULL CHECK (quantity > 0),
  unit_price_cents  BIGINT NOT NULL CHECK (unit_price_cents >= 0),
  total_cents       BIGINT NOT NULL CHECK (total_cents >= 0),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX cart_items_uq ON cart_items (cart_id, product_id);

-- PEDIDOS
CREATE TABLE orders (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  order_number       BIGINT NOT NULL,
  customer_id        UUID NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
  conversation_id    UUID REFERENCES conversations(id) ON DELETE SET NULL,
  cart_id            UUID REFERENCES carts(id) ON DELETE SET NULL,
  status             TEXT NOT NULL DEFAULT 'awaiting_payment' CHECK (status IN (
                       'awaiting_payment','payment_processing','paid',
                       'delivering','delivered','completed',
                       'payment_failed','payment_expired','delivery_failed',
                       'cancelled','refunded')),
  subtotal_cents     BIGINT NOT NULL CHECK (subtotal_cents >= 0),
  discount_cents     BIGINT NOT NULL DEFAULT 0 CHECK (discount_cents >= 0),
  fee_cents          BIGINT NOT NULL DEFAULT 0 CHECK (fee_cents >= 0),
  total_cents        BIGINT NOT NULL CHECK (total_cents >= 0),
  currency           CHAR(3) NOT NULL DEFAULT 'BRL',
  created_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  placed_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  paid_at            TIMESTAMPTZ,
  delivered_at       TIMESTAMPTZ,
  completed_at       TIMESTAMPTZ,
  cancelled_at       TIMESTAMPTZ,
  cancel_reason      TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT orders_total_math CHECK (total_cents = subtotal_cents - discount_cents + fee_cents)
);
CREATE UNIQUE INDEX orders_tenant_number_uq ON orders (tenant_id, order_number);
CREATE INDEX orders_tenant_status_idx ON orders (tenant_id, status, created_at DESC);
CREATE INDEX orders_customer_idx ON orders (tenant_id, customer_id, created_at DESC);
ALTER TABLE carts ADD CONSTRAINT carts_converted_order_fk FOREIGN KEY (converted_order_id) REFERENCES orders(id) ON DELETE SET NULL;

CREATE TABLE order_items (
  id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id         UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  order_id          UUID NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  product_id        UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
  product_name      TEXT NOT NULL,
  product_sku       TEXT,
  delivery_type     TEXT NOT NULL CHECK (delivery_type IN ('digital_auto','manual','external')),
  quantity          INT    NOT NULL CHECK (quantity > 0),
  unit_price_cents  BIGINT NOT NULL CHECK (unit_price_cents >= 0),
  total_cents       BIGINT NOT NULL CHECK (total_cents >= 0),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX order_items_order_idx ON order_items (tenant_id, order_id);
ALTER TABLE delivery_assets ADD CONSTRAINT delivery_assets_order_item_fk FOREIGN KEY (reserved_order_item_id) REFERENCES order_items(id) ON DELETE SET NULL;

-- PAGAMENTOS
CREATE TABLE payments (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id            UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  order_id             UUID NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  provider             TEXT NOT NULL,
  provider_payment_id  TEXT,
  provider_invoice_slug TEXT,
  method               TEXT NOT NULL CHECK (method IN ('pix','credit_card','boleto')),
  status               TEXT NOT NULL DEFAULT 'created' CHECK (status IN (
                         'created','pending','processing','approved',
                         'failed','expired','refunded','chargeback')),
  amount_cents         BIGINT NOT NULL CHECK (amount_cents > 0),
  paid_amount_cents    BIGINT,
  currency             CHAR(3) NOT NULL DEFAULT 'BRL',
  checkout_url         TEXT,
  pix_qr_code          TEXT,
  pix_copy_paste       TEXT,
  expires_at           TIMESTAMPTZ,
  approved_at          TIMESTAMPTZ,
  failed_reason        TEXT,
  last_reconciled_at   TIMESTAMPTZ,
  reconcile_attempts   INT NOT NULL DEFAULT 0,
  provider_snapshot    JSONB,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX payments_provider_id_uq ON payments (provider, provider_payment_id) WHERE provider_payment_id IS NOT NULL;
CREATE UNIQUE INDEX payments_order_open_uq ON payments (order_id) WHERE status IN ('created','pending','processing');
CREATE INDEX payments_reconcile_idx ON payments (last_reconciled_at NULLS FIRST) WHERE status IN ('created','pending','processing');

CREATE TABLE payment_events (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          UUID REFERENCES tenants(id) ON DELETE SET NULL,
  payment_id         UUID REFERENCES payments(id) ON DELETE SET NULL,
  provider           TEXT NOT NULL,
  provider_event_id  TEXT NOT NULL,
  event_type         TEXT NOT NULL,
  signature_valid    BOOLEAN,
  verification_method TEXT CHECK (verification_method IN ('signature','payment_check','none')),
  payload            JSONB NOT NULL,
  payload_hash       TEXT,
  status             TEXT NOT NULL DEFAULT 'received' CHECK (status IN ('received','processed','ignored','failed')),
  attempts           INT NOT NULL DEFAULT 0,
  last_error         TEXT,
  processed_at       TIMESTAMPTZ,
  received_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX payment_events_provider_event_uq ON payment_events (provider, provider_event_id);
CREATE INDEX payment_events_pending_idx ON payment_events (status, received_at) WHERE status IN ('received','failed');

-- ENTREGAS
CREATE TABLE deliveries (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id           UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  order_id            UUID NOT NULL REFERENCES orders(id) ON DELETE RESTRICT,
  order_item_id       UUID NOT NULL REFERENCES order_items(id) ON DELETE RESTRICT,
  type                TEXT NOT NULL CHECK (type IN ('digital_auto','manual','external')),
  status              TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','completed','failed','cancelled')),
  delivery_asset_id   UUID REFERENCES delivery_assets(id) ON DELETE SET NULL,
  content_ciphertext  BYTEA,
  content_key_id      TEXT,
  assigned_user_id    UUID REFERENCES users(id) ON DELETE SET NULL,
  attempts            INT NOT NULL DEFAULT 0,
  next_attempt_at     TIMESTAMPTZ,
  failed_reason       TEXT,
  completed_at        TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX deliveries_order_item_uq ON deliveries (order_item_id);
CREATE INDEX deliveries_retry_idx ON deliveries (status, next_attempt_at) WHERE status IN ('pending','failed');
CREATE INDEX deliveries_manual_queue_idx ON deliveries (tenant_id, status, created_at) WHERE type = 'manual' AND status IN ('pending','processing');

CREATE TABLE delivery_attempts (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  delivery_id     UUID NOT NULL REFERENCES deliveries(id) ON DELETE CASCADE,
  attempt_number  INT NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('success','failure')),
  request_payload  JSONB,
  response_payload JSONB,
  error           TEXT,
  duration_ms     INT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX delivery_attempts_uq ON delivery_attempts (delivery_id, attempt_number);

-- OUTBOX
CREATE TABLE outbox_messages (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id        UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  channel_id       UUID NOT NULL REFERENCES channels(id) ON DELETE RESTRICT,
  conversation_id  UUID NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  dedup_key        TEXT NOT NULL,
  kind             TEXT NOT NULL CHECK (kind IN ('free_text','template','media','interactive')),
  payload          JSONB NOT NULL,
  requires_service_window BOOLEAN NOT NULL DEFAULT true,
  fallback_template_name TEXT,
  fallback_payload JSONB,
  status           TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','sent','failed','discarded')),
  attempts         INT NOT NULL DEFAULT 0,
  max_attempts     INT NOT NULL DEFAULT 5,
  next_attempt_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  message_id       UUID REFERENCES messages(id) ON DELETE SET NULL,
  last_error       TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX outbox_dedup_uq ON outbox_messages (tenant_id, dedup_key);
CREATE INDEX outbox_dispatch_idx ON outbox_messages (status, next_attempt_at) WHERE status IN ('pending','failed');

-- IDEMPOTÊNCIA
CREATE TABLE idempotency_keys (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id      UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  key            TEXT NOT NULL,
  endpoint       TEXT NOT NULL,
  request_hash   TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress','completed')),
  response_status INT,
  response_body  JSONB,
  locked_at      TIMESTAMPTZ,
  expires_at     TIMESTAMPTZ NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX idempotency_keys_uq ON idempotency_keys (tenant_id, endpoint, key);
CREATE INDEX idempotency_keys_expiry_idx ON idempotency_keys (expires_at);

-- IA
CREATE TABLE knowledge_base (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  title       TEXT NOT NULL,
  content     TEXT NOT NULL,
  category    TEXT,
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX kb_search_idx ON knowledge_base USING gin (content gin_trgm_ops);

CREATE TABLE ai_interactions (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id          UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id    UUID REFERENCES conversations(id) ON DELETE SET NULL,
  message_id         UUID REFERENCES messages(id) ON DELETE SET NULL,
  provider           TEXT NOT NULL,
  model              TEXT NOT NULL,
  prompt_tokens      INT NOT NULL DEFAULT 0,
  completion_tokens  INT NOT NULL DEFAULT 0,
  cost_cents         BIGINT NOT NULL DEFAULT 0,
  latency_ms         INT,
  tools_called       JSONB,
  status             TEXT NOT NULL CHECK (status IN ('success','error','timeout','budget_exceeded')),
  error              TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ai_interactions_conv_idx ON ai_interactions (tenant_id, conversation_id, created_at DESC);
CREATE INDEX ai_interactions_cost_idx ON ai_interactions (tenant_id, created_at DESC);

-- AUDITORIA
CREATE TABLE audit_logs (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE RESTRICT,
  actor_type    TEXT NOT NULL CHECK (actor_type IN ('user','system','bot')),
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_label   TEXT,
  action        TEXT NOT NULL,
  entity_type   TEXT NOT NULL,
  entity_id     UUID,
  before        JSONB,
  after         JSONB,
  ip            INET,
  user_agent    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_entity_idx ON audit_logs (tenant_id, entity_type, entity_id, created_at DESC);
CREATE INDEX audit_logs_recent_idx ON audit_logs (tenant_id, created_at DESC);
CREATE INDEX audit_logs_actor_idx ON audit_logs (tenant_id, actor_user_id, created_at DESC);

-- TRIGGERS updated_at
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'tenants','users','channels','customers','conversations','product_categories',
    'products','carts','cart_items','orders','payments','deliveries',
    'outbox_messages','knowledge_base'
  ] LOOP
    EXECUTE format(
      'CREATE TRIGGER %I_set_updated_at BEFORE UPDATE ON %I
       FOR EACH ROW EXECUTE FUNCTION set_updated_at()', t, t);
  END LOOP;
END $$;

-- RLS
DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'users','user_sessions','channels','customers','tags','customer_tags',
    'conversations','messages','message_attachments','product_categories',
    'products','product_images','delivery_assets','carts','cart_items',
    'orders','order_items','payments','deliveries','delivery_attempts',
    'outbox_messages','idempotency_keys','knowledge_base','ai_interactions',
    'audit_logs','tenant_counters'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I
       USING (tenant_id = current_setting(''app.tenant_id'', true)::uuid)
       WITH CHECK (tenant_id = current_setting(''app.tenant_id'', true)::uuid)', t);
  END LOOP;
END $$;
