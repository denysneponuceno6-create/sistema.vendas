import { formatBRL } from '../common/money';
import { Injectable, BadRequestException, NotFoundException } from '@nestjs/common';
import { Kysely, sql } from 'kysely';
import { v7 as uuidv7 } from 'uuid';
import type { DB } from '../db/types';
import { InjectKysely } from '../db/kysely.decorator';
import { createOrderFromCart } from '../orders/create-order-from-cart';
import { InfinitePayProvider } from '../payments/infinitepay.provider';

@Injectable()
export class CartService {
  constructor(@InjectKysely() private readonly db: Kysely<DB>, private readonly infinitePay: InfinitePayProvider) {}

  async getOrCreateActiveCart(params: { tenantId: string; conversationId: string; customerId: string }) {
    const { tenantId, conversationId, customerId } = params;
    return this.db.transaction().execute(async (trx) => {
      await sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`.execute(trx);
      let cart = await trx.selectFrom('carts').selectAll().where('tenant_id', '=', tenantId).where('conversation_id', '=', conversationId).where('status', '=', 'active').forUpdate().executeTakeFirst();
      if (cart) return cart;
      const id = uuidv7();
      await trx.insertInto('carts').values({ id, tenant_id: tenantId, customer_id: customerId, conversation_id: conversationId, status: 'active', subtotal_cents: 0n, discount_cents: 0n, total_cents: 0n, created_at: new Date(), updated_at: new Date() }).execute();
      return trx.selectFrom('carts').selectAll().where('id', '=', id).executeTakeFirstOrThrow();
    });
  }

  async addItem(params: { tenantId: string; conversationId: string; productId: string; quantity?: number }) {
    const { tenantId, conversationId, productId } = params;
    const quantity = params.quantity ?? 1;
    if (quantity <= 0) throw new BadRequestException('quantity deve ser > 0');
    return this.db.transaction().execute(async (trx) => {
      await sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`.execute(trx);
      const conv = await trx.selectFrom('conversations').select(['id', 'customer_id']).where('id', '=', conversationId).where('tenant_id', '=', tenantId).executeTakeFirstOrThrow();
      const product = await trx.selectFrom('products').selectAll().where('id', '=', productId).where('tenant_id', '=', tenantId).where('deleted_at', 'is', null).executeTakeFirst();
      if (!product || product.status !== 'active') throw new NotFoundException('Produto não encontrado ou inativo');
      const unitPrice = product.promo_price_cents != null && product.promo_price_cents < product.price_cents ? product.promo_price_cents : product.price_cents;
      let cart = await trx.selectFrom('carts').selectAll().where('tenant_id', '=', tenantId).where('conversation_id', '=', conversationId).where('status', '=', 'active').forUpdate().executeTakeFirst();
      if (!cart) {
        const cartId = uuidv7();
        await trx.insertInto('carts').values({ id: cartId, tenant_id: tenantId, customer_id: conv.customer_id, conversation_id: conversationId, status: 'active', subtotal_cents: 0n, discount_cents: 0n, total_cents: 0n, created_at: new Date(), updated_at: new Date() }).execute();
        cart = await trx.selectFrom('carts').selectAll().where('id', '=', cartId).executeTakeFirstOrThrow();
      }
      const existing = await trx.selectFrom('cart_items').selectAll().where('cart_id', '=', cart.id).where('product_id', '=', productId).executeTakeFirst();
      if (existing) {
        const newQty = existing.quantity + quantity;
        await trx.updateTable('cart_items').set({ quantity: newQty, unit_price_cents: unitPrice, total_cents: unitPrice * BigInt(newQty), updated_at: new Date() }).where('id', '=', existing.id).execute();
      } else {
        await trx.insertInto('cart_items').values({ id: uuidv7(), tenant_id: tenantId, cart_id: cart.id, product_id: productId, quantity, unit_price_cents: unitPrice, total_cents: unitPrice * BigInt(quantity), created_at: new Date(), updated_at: new Date() }).execute();
      }
      await this.recalculateCart(trx, cart.id);
      return this.getCartView(trx, cart.id);
    });
  }

  async updateItemQuantity(params: { tenantId: string; cartId: string; productId: string; quantity: number }) {
    const { tenantId, cartId, productId, quantity } = params;
    return this.db.transaction().execute(async (trx) => {
      await sql`SELECT set_config('app.tenant_id', ${tenantId}, true)`.execute(trx);
      if (quantity <= 0) {
        await trx.deleteFrom('cart_items').where('cart_id', '=', cartId).where('product_id', '=', productId).execute();
      } else {
        const item = await trx.selectFrom('cart_items').selectAll().where('cart_id', '=', cartId).where('product_id', '=', productId).executeTakeFirstOrThrow();
        await trx.updateTable('cart_items').set({ quantity, total_cents: item.unit_price_cents * BigInt(quantity), updated_at: new Date() }).where('id', '=', item.id).execute();
      }
      await this.recalculateCart(trx, cartId);
      return this.getCartView(trx, cartId);
    });
  }

  async getCart(params: { tenantId: string; conversationId: string }) {
    const cart = await this.db.selectFrom('carts').selectAll().where('tenant_id', '=', params.tenantId).where('conversation_id', '=', params.conversationId).where('status', '=', 'active').executeTakeFirst();
    if (!cart) return { items: [], subtotalCents: 0, discountCents: 0, totalCents: 0, cartId: null, totalFormatted: formatBRL(0) };
    return this.db.transaction().execute(async (trx) => {
      await sql`SELECT set_config('app.tenant_id', ${params.tenantId}, true)`.execute(trx);
      return this.getCartView(trx, cart.id);
    });
  }

  async createOrderAndPayment(params: { tenantId: string; conversationId: string; actor: 'bot' | 'atendente' | 'admin' | 'system'; actorUserId: string | null; paymentExpiresInMinutes?: number }) {
    const cart = await this.db.selectFrom('carts').select(['id']).where('tenant_id', '=', params.tenantId).where('conversation_id', '=', params.conversationId).where('status', '=', 'active').executeTakeFirst();
    if (!cart) throw new BadRequestException('Nenhum carrinho ativo nesta conversa');
    const items = await this.db.selectFrom('cart_items').select('id').where('cart_id', '=', cart.id).execute();
    if (items.length === 0) throw new BadRequestException('Carrinho vazio');
    return createOrderFromCart(this.db, this.infinitePay, { tenantId: params.tenantId, cartId: cart.id, actor: params.actor, actorUserId: params.actorUserId, paymentExpiresInMinutes: params.paymentExpiresInMinutes ?? 30 });
  }

  private async recalculateCart(trx: any, cartId: string) {
    const items = await trx.selectFrom('cart_items').select(['total_cents']).where('cart_id', '=', cartId).execute();
    const subtotal = items.reduce((acc: bigint, i: any) => acc + BigInt(i.total_cents), 0n);
    await trx.updateTable('carts').set({ subtotal_cents: subtotal, discount_cents: 0n, total_cents: subtotal, updated_at: new Date() }).where('id', '=', cartId).execute();
  }

  private async getCartView(trx: any, cartId: string) {
    const cart = await trx.selectFrom('carts').selectAll().where('id', '=', cartId).executeTakeFirstOrThrow();
    const items = await trx.selectFrom('cart_items').innerJoin('products', 'products.id', 'cart_items.product_id')
      .select(['cart_items.id', 'cart_items.product_id', 'cart_items.quantity', 'cart_items.unit_price_cents', 'cart_items.total_cents', 'products.name as product_name', 'products.sku'])
      .where('cart_items.cart_id', '=', cartId).execute();
    return {
      cartId: cart.id,
      items: items.map((i: any) => ({ productId: i.product_id, name: i.product_name, sku: i.sku, quantity: i.quantity, unitPriceCents: Number(i.unit_price_cents), totalCents: Number(i.total_cents), unitPriceFormatted: formatBRL(i.unit_price_cents), totalFormatted: formatBRL(i.total_cents) })),
      subtotalCents: Number(cart.subtotal_cents), discountCents: Number(cart.discount_cents), totalCents: Number(cart.total_cents),
      totalFormatted: formatBRL(cart.total_cents),
    };
  }
}
