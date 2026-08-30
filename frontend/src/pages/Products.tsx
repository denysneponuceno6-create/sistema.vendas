import { useEffect, useState } from 'react';
import { Search, Plus, Package, Trash2, AlertTriangle } from 'lucide-react';
import { get, post, patch, del } from '../lib/api';
import { centsToBRL } from '../lib/format';
import { Badge, Button, Card, EmptyState, Input, Modal, Select, Skeleton } from '../components/ui';
import { PageHeader } from '../components/layout/AppShell';
import { useToast } from '../lib/toast';
import { useAuth } from '../lib/auth';

const KIND = { digital: 'Digital', physical: 'Físico', service: 'Serviço' } as const;
const DELIVERY = {
  digital_auto: 'Automática',
  manual: 'Manual',
  external: 'Serviço externo',
} as const;

/** Aceita "49,90" ou "49.90" e devolve centavos inteiros. */
function toCents(input: string): number | null {
  const clean = input.replace(/[^\d,.-]/g, '').replace(/\.(?=\d{3}\b)/g, '').replace(',', '.');
  const v = Number(clean);
  if (!Number.isFinite(v) || v < 0) return null;
  return Math.round(v * 100);
}
const fromCents = (c: any) => (c == null ? '' : (Number(c) / 100).toFixed(2).replace('.', ','));

export default function Products() {
  const { can } = useAuth();
  const { push } = useToast();
  const [rows, setRows] = useState<any[] | null>(null);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [edit, setEdit] = useState<any>(null);

  const load = async () => {
    const p = new URLSearchParams();
    if (q.trim()) p.set('q', q.trim());
    if (status) p.set('status', status);
    setRows((await get<{ items: any[] }>(`/api/products?${p}`)).items);
  };
  useEffect(() => { setRows(null); const t = setTimeout(() => void load(), 250); return () => clearTimeout(t); }, [q, status]);

  return (
    <>
      <PageHeader title="Produtos" description="O que a IA pode oferecer nas conversas."
        actions={can(['admin']) && (
          <Button size="sm" variant="primary" icon={<Plus size={15} />} onClick={() => setEdit({})}>Novo produto</Button>
        )} />

      <Card className="p-3 mb-4 flex flex-col sm:flex-row gap-2.5">
        <Input placeholder="Buscar por nome" icon={<Search size={15} />}
               value={q} onChange={(e) => setQ(e.target.value)} className="sm:max-w-sm" />
        <Select value={status} onChange={(e) => setStatus(e.target.value)} className="sm:w-48">
          <option value="">Ativos e inativos</option>
          <option value="active">Só ativos</option>
          <option value="inactive">Só inativos</option>
        </Select>
      </Card>

      {!rows ? (
        <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-36 rounded-xl" />)}
        </div>
      ) : rows.length === 0 ? (
        <Card><EmptyState icon={<Package size={20} />} title="Catálogo vazio"
          hint="A IA só oferece o que está cadastrado aqui. Sem produto ativo, ela não fecha venda."
          action={can(['admin']) && <Button variant="primary" size="sm" icon={<Plus size={15} />}
                                            onClick={() => setEdit({})}>Cadastrar o primeiro</Button>} /></Card>
      ) : (
        <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {rows.map((p) => {
            const promo = p.promo_price_cents != null && Number(p.promo_price_cents) < Number(p.price_cents);
            return (
              <Card key={p.id} className="p-4 flex flex-col hover:shadow-lift transition-shadow">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-semibold text-[14px] truncate">{p.name}</p>
                    <p className="text-[11.5px] muted mt-0.5">{p.sku || 'sem SKU'}</p>
                  </div>
                  <Badge tone={p.status === 'active' ? 'positive' : 'neutral'}>
                    {p.status === 'active' ? 'Ativo' : 'Inativo'}
                  </Badge>
                </div>

                {p.description && <p className="text-[12.5px] muted mt-2 line-clamp-2">{p.description}</p>}

                <div className="flex items-baseline gap-2 mt-3">
                  <span className="text-lg font-bold tabular">{centsToBRL(promo ? p.promo_price_cents : p.price_cents)}</span>
                  {promo && <span className="text-[12.5px] muted line-through tabular">{centsToBRL(p.price_cents)}</span>}
                </div>

                <div className="flex flex-wrap gap-1.5 mt-3">
                  <Badge>{KIND[p.kind as keyof typeof KIND] ?? p.kind}</Badge>
                  <Badge>Entrega {DELIVERY[p.delivery_type as keyof typeof DELIVERY] ?? p.delivery_type}</Badge>
                  {p.track_stock && <Badge tone={p.stock_quantity > 0 ? 'neutral' : 'danger'}>
                    {p.stock_quantity} em estoque
                  </Badge>}
                </div>

                {can(['admin']) && (
                  <div className="mt-4 pt-3 border-t divider flex gap-2">
                    <Button size="sm" className="flex-1" onClick={() => setEdit(p)}>Editar</Button>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {edit && <ProductForm product={edit} onClose={() => setEdit(null)}
                            onSaved={() => { setEdit(null); void load(); }} push={push} />}
    </>
  );
}

function ProductForm({ product, onClose, onSaved, push }: any) {
  const isNew = !product.id;
  const [f, setF] = useState({
    name: product.name ?? '',
    description: product.description ?? '',
    sku: product.sku ?? '',
    price: fromCents(product.price_cents),
    promo: fromCents(product.promo_price_cents),
    kind: product.kind ?? 'digital',
    deliveryType: product.delivery_type ?? 'digital_auto',
    status: product.status ?? 'inactive',
    trackStock: !!product.track_stock,
    stockQuantity: String(product.stock_quantity ?? 0),
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Record<string, string>>({});
  const [confirmDelete, setConfirmDelete] = useState(false);

  const priceChanged = !isNew && toCents(f.price) !== Number(product.price_cents);

  async function save() {
    const price = toCents(f.price);
    const promo = f.promo.trim() ? toCents(f.promo) : null;
    const e: Record<string, string> = {};
    if (!f.name.trim()) e.name = 'Dê um nome ao produto.';
    if (price == null) e.price = 'Informe um valor válido, como 49,90.';
    if (promo != null && price != null && promo > price) e.promo = 'O preço promocional não pode ser maior que o normal.';
    setErr(e);
    if (Object.keys(e).length) return;

    setBusy(true);
    try {
      const body: any = {
        name: f.name.trim(), description: f.description.trim() || undefined,
        sku: f.sku.trim() || undefined, priceCents: price, promoPriceCents: promo,
        kind: f.kind, deliveryType: f.deliveryType, status: f.status,
        trackStock: f.trackStock, stockQuantity: Number(f.stockQuantity) || 0,
      };
      if (isNew) await post('/api/products', body);
      else await patch(`/api/products/${product.id}`, body);
      push({ kind: 'success', title: isNew ? 'Produto criado' : 'Produto atualizado',
             detail: priceChanged ? 'A mudança de preço ficou registrada na auditoria.' : undefined });
      onSaved();
    } catch (e: any) {
      push({ kind: 'error', title: 'Não foi salvo', detail: e.message });
    } finally { setBusy(false); }
  }

  async function remove() {
    setBusy(true);
    try { await del(`/api/products/${product.id}`); push({ kind: 'success', title: 'Produto removido do catálogo' }); onSaved(); }
    catch (e: any) { push({ kind: 'error', title: 'Não foi removido', detail: e.message }); }
    finally { setBusy(false); }
  }

  return (
    <Modal open wide onClose={onClose} title={isNew ? 'Novo produto' : 'Editar produto'}
      subtitle={isNew ? 'Fica invisível para a IA até ser ativado.' : product.name}
      footer={
        <>
          {!isNew && <Button size="sm" variant="ghost" icon={<Trash2 size={14} />}
                             onClick={() => setConfirmDelete(true)} className="mr-auto !text-danger">Remover</Button>}
          <Button size="sm" variant="ghost" onClick={onClose}>Cancelar</Button>
          <Button size="sm" variant="primary" loading={busy} onClick={save}>
            {isNew ? 'Criar produto' : 'Salvar alterações'}
          </Button>
        </>
      }>
      <div className="space-y-4">
        <Input label="Nome" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })}
               error={err.name} placeholder="Ex.: Plano Premium 12 meses" />

        <div>
          <label className="block text-[13px] font-medium mb-1.5">Descrição</label>
          <textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })}
            rows={3} placeholder="O que o cliente recebe. A IA usa este texto para explicar o produto."
            className="w-full rounded-lg surface-2 p-3 text-sm outline-none focus:ring-2 focus:ring-royal-500
                       placeholder:text-steel-400 resize-none" />
        </div>

        <div className="grid sm:grid-cols-3 gap-4">
          <Input label="Preço" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })}
                 error={err.price} placeholder="49,90" inputMode="decimal" />
          <Input label="Preço promocional" value={f.promo} onChange={(e) => setF({ ...f, promo: e.target.value })}
                 error={err.promo} placeholder="opcional" inputMode="decimal" />
          <Input label="SKU" value={f.sku} onChange={(e) => setF({ ...f, sku: e.target.value })}
                 placeholder="PREM-12" hint="Único no catálogo." />
        </div>

        {priceChanged && (
          <p className="text-[12.5px] text-caution bg-caution/[.08] ring-1 ring-caution/20 rounded-lg
                        px-3 py-2.5 flex items-start gap-2">
            <AlertTriangle size={14} className="shrink-0 mt-0.5" />
            Alterar o preço vale para pedidos novos. Pedidos já criados guardam o valor da época e não mudam.
          </p>
        )}

        <div className="grid sm:grid-cols-3 gap-4">
          <Select label="Tipo" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
            {Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
          <Select label="Entrega" value={f.deliveryType} onChange={(e) => setF({ ...f, deliveryType: e.target.value })}>
            {Object.entries(DELIVERY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </Select>
          <Select label="Situação" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
            <option value="inactive">Inativo</option>
            <option value="active">Ativo</option>
          </Select>
        </div>

        <div className="surface-2 rounded-lg p-3.5">
          <label className="flex items-center gap-2.5 cursor-pointer">
            <input type="checkbox" checked={f.trackStock}
              onChange={(e) => setF({ ...f, trackStock: e.target.checked })}
              className="w-4 h-4 rounded border-steel-400 text-royal-500 focus:ring-royal-500" />
            <span className="text-[13px] font-medium">Controlar estoque</span>
          </label>
          {f.trackStock && (
            <div className="mt-3">
              <Input label="Quantidade disponível" type="number" min={0} value={f.stockQuantity}
                     onChange={(e) => setF({ ...f, stockQuantity: e.target.value })}
                     hint="A IA consulta este número antes de oferecer. Ela não inventa disponibilidade." />
            </div>
          )}
        </div>
      </div>

      {confirmDelete && (
        <Modal open onClose={() => setConfirmDelete(false)} title="Remover do catálogo"
          footer={<>
            <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(false)}>Voltar</Button>
            <Button size="sm" variant="danger" loading={busy} onClick={remove}>Remover</Button>
          </>}>
          <p className="text-[13px] muted">
            O produto sai do catálogo e a IA deixa de oferecê-lo. Pedidos antigos continuam
            intactos, com o nome e o preço da época da compra.
          </p>
        </Modal>
      )}
    </Modal>
  );
}
