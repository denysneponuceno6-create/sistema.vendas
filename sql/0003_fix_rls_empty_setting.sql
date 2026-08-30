-- =============================================================================
-- 0003_fix_rls_empty_setting.sql
--
-- BUG ENCONTRADO EM EXECUÇÃO REAL.
--
-- A policy do 0001 era:
--     tenant_id = current_setting('app.tenant_id', true)::uuid
--
-- Parece correta: com o parâmetro nunca definido, current_setting devolve NULL,
-- NULL::uuid é NULL, e a comparação simplesmente não casa. Nenhuma linha passa,
-- que é o comportamento desejado.
--
-- O problema aparece com POOL DE CONEXÕES. Depois que set_config roda uma vez
-- naquele backend, o fim da transação não devolve o GUC ao estado "indefinido" —
-- devolve à STRING VAZIA. E ''::uuid não é NULL: levanta
--
--     ERROR: invalid input syntax for type uuid: ""
--
-- Ou seja: qualquer query que caia numa conexão já reciclada, fora de uma
-- transação com set_config, quebra. Em produção isso derruba requisições
-- aparentemente ao acaso, e o rastro no log não aponta para a policy.
--
-- NULLIF resolve: string vazia volta a ser NULL antes do cast.
-- =============================================================================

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
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I
       USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid)
       WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::uuid)', t);
  END LOOP;
END $$;
