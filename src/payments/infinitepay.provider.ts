import { Injectable, Logger } from '@nestjs/common';
import type { PaymentCheckResult, PaymentProvider } from '../orders/order-transitions';

@Injectable()
export class InfinitePayProvider implements PaymentProvider {
  private readonly logger = new Logger(InfinitePayProvider.name);
  private readonly baseUrl = 'https://api.checkout.infinitepay.io';

  async paymentCheck(args: { order_nsu: string; transaction_nsu: string; slug: string }): Promise<PaymentCheckResult> {
    const handle = process.env.INFINITEPAY_HANDLE;
    if (!handle) throw new Error('INFINITEPAY_HANDLE não configurado');
    const res = await fetch(`${this.baseUrl}/payment_check`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ handle, order_nsu: args.order_nsu, transaction_nsu: args.transaction_nsu, slug: args.slug }),
    });
    if (!res.ok) {
      const text = await res.text();
      this.logger.error(`payment_check falhou: ${res.status} ${text}`);
      throw new Error(`InfinitePay payment_check HTTP ${res.status}`);
    }
    const data = await res.json();
    return { success: Boolean(data.success), paid: Boolean(data.paid), amount: Number(data.amount), paid_amount: Number(data.paid_amount), installments: Number(data.installments ?? 1), capture_method: data.capture_method === 'credit_card' ? 'credit_card' : 'pix' };
  }

  async createCheckoutLink(params: { orderId: string; amountCents: number; description: string; customerName?: string; customerEmail?: string; customerPhone?: string }): Promise<{ checkoutUrl: string; invoiceSlug: string }> {
    const handle = process.env.INFINITEPAY_HANDLE;
    const webhookUrl = `${process.env.APP_URL}/webhooks/infinitepay/${process.env.INFINITEPAY_WEBHOOK_SECRET}`;
    const res = await fetch(`${this.baseUrl}/links`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ handle, order_nsu: params.orderId, amount: params.amountCents, description: params.description, webhook_url: webhookUrl, items: [{ quantity: 1, price: params.amountCents, description: params.description }] }),
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`InfinitePay create link failed: ${res.status} ${text}`);
    }
    const data = await res.json();
    return { checkoutUrl: data.url ?? data.checkout_url, invoiceSlug: data.slug ?? data.invoice_slug };
  }
}
