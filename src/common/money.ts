/**
 * Formatação de dinheiro em pt-BR.
 *
 * `(cents/100).toFixed(2)` produz "49.90" — separador decimal errado para o
 * Brasil. O cliente lê essa string dentro da mensagem do WhatsApp, então o
 * ponto no lugar da vírgula aparece direto para quem está comprando.
 *
 * Intl também resolve o agrupamento de milhar: 1234567 centavos vira
 * "R$ 12.345,67", não "R$ 12345.67".
 */
const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });

export function formatBRL(cents: bigint | number | string): string {
  return BRL.format(Number(cents) / 100);
}
