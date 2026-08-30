import { Controller, Get, Post, Patch, Body, Param, Req, UseGuards } from '@nestjs/common';
import { CartService } from './cart.service';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';

@Controller('conversations/:conversationId/cart')
@UseGuards(AuthGuard, RolesGuard)
@Roles('admin', 'atendente')
export class CartController {
  constructor(private readonly cartService: CartService) {}

  @Get()
  async getCart(@Param('conversationId') conversationId: string, @Req() req: any) {
    return this.cartService.getCart({ tenantId: req.user.tenantId, conversationId });
  }

  @Post('items')
  async addItem(@Param('conversationId') conversationId: string, @Body() body: { productId: string; quantity?: number }, @Req() req: any) {
    return this.cartService.addItem({ tenantId: req.user.tenantId, conversationId, productId: body.productId, quantity: body.quantity });
  }

  @Patch('items/:productId')
  async updateItem(@Param('conversationId') conversationId: string, @Param('productId') productId: string, @Body() body: { quantity: number }, @Req() req: any) {
    const cart = await this.cartService.getCart({ tenantId: req.user.tenantId, conversationId });
    if (!cart.cartId) throw new Error('Carrinho não encontrado');
    return this.cartService.updateItemQuantity({ tenantId: req.user.tenantId, cartId: cart.cartId, productId, quantity: body.quantity });
  }

  @Post('checkout')
  async checkout(@Param('conversationId') conversationId: string, @Req() req: any) {
    return this.cartService.createOrderAndPayment({ tenantId: req.user.tenantId, conversationId, actor: req.user.role, actorUserId: req.user.id });
  }
}
