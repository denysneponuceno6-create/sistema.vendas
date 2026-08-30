import { formatBRL } from '../../common/money';
import { CartService } from '../../cart/cart.service';

export function buildCartTools(cartService: CartService, ctx: { tenantId: string; conversationId: string }) {
  return {
    get_cart: {
      description: 'Retorna o conteúdo atual do carrinho do cliente nesta conversa.',
      parameters: { type: 'object', properties: {}, required: [] },
      execute: async () => cartService.getCart({ tenantId: ctx.tenantId, conversationId: ctx.conversationId }),
    },
    add_to_cart: {
      description: 'Adiciona um produto ao carrinho. Se já existir, soma a quantidade.',
      parameters: { type: 'object', properties: { product_id: { type: 'string' }, quantity: { type: 'number', minimum: 1 } }, required: ['product_id'] },
      execute: async (args: { product_id: string; quantity?: number }) =>
        cartService.addItem({ tenantId: ctx.tenantId, conversationId: ctx.conversationId, productId: args.product_id, quantity: args.quantity ?? 1 }),
    },
    update_cart_item: {
      description: 'Altera quantidade de um item. 0 remove.',
      parameters: { type: 'object', properties: { product_id: { type: 'string' }, quantity: { type: 'number', minimum: 0 } }, required: ['product_id', 'quantity'] },
      execute: async (args: { product_id: string; quantity: number }) => {
        const cart = await cartService.getCart({ tenantId: ctx.tenantId, conversationId: ctx.conversationId });
        if (!cart.cartId) throw new Error('Carrinho vazio');
        return cartService.updateItemQuantity({ tenantId: ctx.tenantId, cartId: cart.cartId, productId: args.product_id, quantity: args.quantity });
      },
    },
    create_order: {
      description: 'Gera pedido + link PIX. Só use quando o cliente confirmar que quer pagar.',
      parameters: { type: 'object', properties: {}, required: [] },
      execute: async () => {
        const result = await cartService.createOrderAndPayment({ tenantId: ctx.tenantId, conversationId: ctx.conversationId, actor: 'bot', actorUserId: null });
        return { orderId: result.orderId, orderNumber: result.orderNumber, total: formatBRL(result.totalCents), checkoutUrl: result.checkoutUrl, message: 'Pedido gerado. Link será enviado automaticamente.' };
      },
    },
  };
}
