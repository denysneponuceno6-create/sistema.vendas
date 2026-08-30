import { Controller, Get, Post, Patch, Delete, Param, Query, Body, UseGuards, Req, NotFoundException, BadRequestException } from '@nestjs/common';
import { Kysely } from 'kysely';
import { v7 as uuidv7 } from 'uuid';
import type { DB } from '../db/types';
import { InjectKysely } from '../db/kysely.decorator';
import { withTenant } from '../db/tenant';
import { AuthGuard } from '../auth/auth.guard';
import { RolesGuard } from '../auth/roles.guard';
import { Roles } from '../auth/roles.decorator';

interface ProductInput {
  name: string; description?: string; sku?: string;
  priceCents: number; promoPriceCents?: number | null;
  kind: 'digital' | 'physical' | 'service';
  deliveryType: 'digital_auto' | 'manual' | 'external';
  categoryId?: string | null;
  trackStock?: boolean; stockQuantity?: number;
  status?: 'active' | 'inactive';
  deliveryConfig?: Record<string, unknown>;
}

@Controller('products')
@UseGuards(AuthGuard, RolesGuard)
export class ProductsController {
  constructor(@InjectKysely() private readonly db: Kysely<DB>) {}

  @Get()
  @Roles('admin', 'atendente')
  async list(@Req() req: any, @Query('q') q?: string, @Query('status') status?: string) {
    return withTenant(this.db, req.user.tenantId, async (trx) => {
      let query = trx.selectFrom('products').selectAll()
        .where('tenant_id', '=', req.user.tenantId)
        .where('deleted_at', 'is', null)
        .orderBy('name', 'asc');
      if (status) query = query.where('status', '=', status);
      if (q) query = query.where('name', 'ilike', `%${q}%`);
      return { items: await query.execute() };
    });
  }

  @Get(':id')
  @Roles('admin', 'atendente')
  async detail(@Req() req: any, @Param('id') id: string) {
    return withTenant(this.db, req.user.tenantId, async (trx) => {
      const product = await trx.selectFrom('products').selectAll()
        .where('id', '=', id).where('deleted_at', 'is', null).executeTakeFirst();
      if (!product) throw new NotFoundException('Produto não encontrado');
      const images = await trx.selectFrom('product_images').selectAll()
        .where('product_id', '=', id).orderBy('position', 'asc').execute();
      // Quantos códigos ainda há em estoque para entrega digital automática.
      const assets = await trx.selectFrom('delivery_assets')
        .select((eb) => eb.fn.countAll().as('available'))
        .where('product_id', '=', id).where('status', '=', 'available').executeTakeFirst();
      return { product, images, availableAssets: Number(assets?.available ?? 0) };
    });
  }

  @Post()
  @Roles('admin')
  async create(@Req() req: any, @Body() body: ProductInput) {
    this.validate(body);
    const tenantId = req.user.tenantId;
    const id = uuidv7();
    await withTenant(this.db, tenantId, async (trx) => {
      await trx.insertInto('products').values({
        id, tenant_id: tenantId, category_id: body.categoryId ?? null,
        name: body.name, description: body.description ?? null, sku: body.sku ?? null,
        price_cents: BigInt(body.priceCents),
        promo_price_cents: body.promoPriceCents != null ? BigInt(body.promoPriceCents) : null,
        currency: 'BRL', kind: body.kind, delivery_type: body.deliveryType,
        delivery_config: JSON.stringify(body.deliveryConfig ?? {}),
        track_stock: body.trackStock ?? false, stock_quantity: body.stockQuantity ?? 0,
        status: body.status ?? 'inactive', created_at: new Date(), updated_at: new Date(),
      }).execute();
      await trx.insertInto('audit_logs').values({
        tenant_id: tenantId, actor_type: 'user', actor_user_id: req.user.id,
        action: 'product.created', entity_type: 'product', entity_id: id,
        before: null, after: JSON.stringify({ name: body.name, price_cents: body.priceCents }),
      }).execute();
    });
    return { id };
  }

  @Patch(':id')
  @Roles('admin')
  async update(@Req() req: any, @Param('id') id: string, @Body() body: Partial<ProductInput>) {
    const tenantId = req.user.tenantId;
    await withTenant(this.db, tenantId, async (trx) => {
      const before = await trx.selectFrom('products').selectAll()
        .where('id', '=', id).where('deleted_at', 'is', null).executeTakeFirst();
      if (!before) throw new NotFoundException('Produto não encontrado');

      const patch: Record<string, unknown> = { updated_at: new Date() };
      if (body.name !== undefined) patch.name = body.name;
      if (body.description !== undefined) patch.description = body.description;
      if (body.sku !== undefined) patch.sku = body.sku;
      if (body.priceCents !== undefined) patch.price_cents = BigInt(body.priceCents);
      if (body.promoPriceCents !== undefined) {
        patch.promo_price_cents = body.promoPriceCents != null ? BigInt(body.promoPriceCents) : null;
      }
      if (body.categoryId !== undefined) patch.category_id = body.categoryId;
      if (body.trackStock !== undefined) patch.track_stock = body.trackStock;
      if (body.stockQuantity !== undefined) patch.stock_quantity = body.stockQuantity;
      if (body.status !== undefined) patch.status = body.status;
      if (body.deliveryType !== undefined) patch.delivery_type = body.deliveryType;

      await trx.updateTable('products').set(patch).where('id', '=', id).execute();

      // Alteração de preço é evento auditável por exigência da seção 32.
      const priceChanged = body.priceCents !== undefined && BigInt(body.priceCents) !== BigInt(before.price_cents);
      await trx.insertInto('audit_logs').values({
        tenant_id: tenantId, actor_type: 'user', actor_user_id: req.user.id,
        action: priceChanged ? 'product.price_changed' : 'product.updated',
        entity_type: 'product', entity_id: id,
        before: JSON.stringify({ price_cents: String(before.price_cents), name: before.name }),
        after: JSON.stringify({ price_cents: String(patch.price_cents ?? before.price_cents), name: patch.name ?? before.name }),
      }).execute();
    });
    return { ok: true };
  }

  /** Soft delete: order_items referenciam o produto e não podem ficar órfãos. */
  @Delete(':id')
  @Roles('admin')
  async remove(@Req() req: any, @Param('id') id: string) {
    const tenantId = req.user.tenantId;
    await withTenant(this.db, tenantId, async (trx) => {
      await trx.updateTable('products')
        .set({ deleted_at: new Date(), status: 'inactive', updated_at: new Date() })
        .where('id', '=', id).execute();
      await trx.insertInto('audit_logs').values({
        tenant_id: tenantId, actor_type: 'user', actor_user_id: req.user.id,
        action: 'product.deleted', entity_type: 'product', entity_id: id, before: null, after: null,
      }).execute();
    });
    return { ok: true };
  }

  private validate(body: ProductInput) {
    if (!body?.name?.trim()) throw new BadRequestException('Nome obrigatório');
    if (!Number.isInteger(body.priceCents) || body.priceCents < 0) {
      throw new BadRequestException('priceCents deve ser inteiro em centavos, >= 0');
    }
    if (body.promoPriceCents != null && body.promoPriceCents > body.priceCents) {
      throw new BadRequestException('Preço promocional não pode superar o preço');
    }
  }
}
