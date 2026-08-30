/**
 * Tipos mínimos do banco para o Kysely.
 * Em produção, gere a partir do schema (kysely-codegen ou similar).
 * Aqui está um subconjunto suficiente para o código do MVP compilar.
 */
export interface DB {
  tenants: any;
  users: any;
  user_sessions: any;
  channels: any;
  customers: any;
  tags: any;
  customer_tags: any;
  conversations: any;
  messages: any;
  message_attachments: any;
  product_categories: any;
  products: any;
  product_images: any;
  delivery_assets: any;
  carts: any;
  cart_items: any;
  orders: any;
  order_items: any;
  payments: any;
  payment_events: any;
  deliveries: any;
  delivery_attempts: any;
  outbox_messages: any;
  idempotency_keys: any;
  knowledge_base: any;
  ai_interactions: any;
  audit_logs: any;
  tenant_counters: any;
}
