import type { Tone } from '../components/ui';

/**
 * Tradução dos estados do backend.
 *
 * Verde é reservado a confirmação real de dinheiro ou entrega. Um pedido
 * "aguardando pagamento" é âmbar, nunca verde — pintar espera de verde é
 * exatamente o erro que faz alguém liberar produto sem receber.
 */
export const ORDER_STATUS: Record<string, { label: string; tone: Tone }> = {
  awaiting_payment:   { label: 'Aguardando pagamento', tone: 'caution' },
  payment_processing: { label: 'Verificando pagamento', tone: 'royal' },
  paid:               { label: 'Pago',            tone: 'positive' },
  delivering:         { label: 'Entregando',      tone: 'royal' },
  delivered:          { label: 'Entregue',        tone: 'positive' },
  completed:          { label: 'Concluído',       tone: 'positive' },
  payment_failed:     { label: 'Pagamento recusado', tone: 'danger' },
  payment_expired:    { label: 'Pagamento expirado', tone: 'neutral' },
  delivery_failed:    { label: 'Falha na entrega', tone: 'danger' },
  cancelled:          { label: 'Cancelado',       tone: 'neutral' },
  refunded:           { label: 'Estornado',       tone: 'danger' },
};

export const PAYMENT_STATUS: Record<string, { label: string; tone: Tone }> = {
  created:    { label: 'Criado',      tone: 'neutral' },
  pending:    { label: 'Aguardando',  tone: 'caution' },
  processing: { label: 'Verificando', tone: 'royal' },
  approved:   { label: 'Aprovado',    tone: 'positive' },
  failed:     { label: 'Recusado',    tone: 'danger' },
  expired:    { label: 'Expirado',    tone: 'neutral' },
  refunded:   { label: 'Estornado',   tone: 'danger' },
  chargeback: { label: 'Chargeback',  tone: 'danger' },
};

export const DELIVERY_STATUS: Record<string, { label: string; tone: Tone }> = {
  pending:    { label: 'Na fila',    tone: 'caution' },
  processing: { label: 'Em curso',   tone: 'royal' },
  completed:  { label: 'Entregue',   tone: 'positive' },
  failed:     { label: 'Falhou',     tone: 'danger' },
  cancelled:  { label: 'Cancelada',  tone: 'neutral' },
};

export const CONVERSATION_MODE: Record<string, { label: string; tone: Tone; hint: string }> = {
  manual:  { label: 'Manual',     tone: 'neutral', hint: 'Você responde. O bot fica pausado.' },
  copilot: { label: 'Copiloto',   tone: 'royal',   hint: 'A IA sugere, você aprova antes de enviar.' },
  auto:    { label: 'Automático', tone: 'caution', hint: 'A IA responde sozinha.' },
};

export const AUDIT_LABEL: Record<string, string> = {
  'product.created': 'criou o produto',
  'product.updated': 'editou o produto',
  'product.price_changed': 'alterou o preço',
  'product.deleted': 'removeu o produto',
  'order.payment_confirmed': 'confirmou o pagamento',
  'order.order_cancelled': 'cancelou o pedido',
  'order.order_refunded': 'registrou estorno',
  'order.delivery_retry': 'reenviou a entrega',
  'order.payment_expired': 'expirou o pagamento',
  'conversation.assigned': 'assumiu a conversa',
  'conversation.mode_changed': 'trocou o modo de atendimento',
  'customer.opted_out': 'registrou opt-out',
  'customer.opted_in': 'reativou o contato',
};

export const describe = (map: Record<string, { label: string; tone: Tone }>, key?: string | null) =>
  (key && map[key]) || { label: key ?? '—', tone: 'neutral' as Tone };
