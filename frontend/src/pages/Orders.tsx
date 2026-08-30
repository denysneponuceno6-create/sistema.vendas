import { useEffect, useMemo, useState } from 'react';
import { Search, RefreshCw, Ban, Undo2, RotateCw, ShoppingBag, ExternalLink } from 'lucide-react';
import { get, post } from '../lib/api';
import { centsToBRL, formatDateTime, phoneBR } from '../lib/format';
import { ORDER_STATUS, PAYMENT_STATUS, DELIVERY_STATUS, describe, AUDIT_LABEL } from '../lib/status';
import { Badge, Button, Card, EmptyState, Input, Modal, Select, Skeleton } from '../components/ui';
import { PageHeader } from '../components/layout/AppShell';
import { useToast } from '../lib/toast';
import { useAuth } from '../lib/auth';

export default function Orders() {
  const { can } = useAuth();
  const { push } = useToast();
  const [rows, setRows] = useState<any[] | null>(null);
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);

  const load = async () => {
    const params = new URLSearchParams();
    if (status) params.set('status', status);
    if (q.trim()) params.set('q', q.trim());
    const d = await get<{ items: any[] }>(`/api/orders?${params}`);
    setRows(d.items);
  };

  useEffect(() => { setRows(null); const t = setTimeout(() => void load(), 250); return () => clearTimeout(t); }, [status, q]);

  return (
    <>
      <PageHeader title="Pedidos" description="Tudo que foi comprado, e em que pé está."
        actions={<Button size="sm" icon={<RefreshCw size={14} />} onClick={() => void load()}>Atualizar</Button>} />

      <Card className="p-3 mb-4 flex flex-col sm:flex-row gap-2.5">
        <Input placeholder="Número do pedido ou nome do cliente" icon={<Search size={15} />}
               value={q} onChange={(e) => setQ(e.target.value)} className="sm:max-w-sm" />
        <Select value={status} onChange={(e) => setStatus(e.target.value)} className="sm:w-56">
          <option value="">Todos os estados</option>
          {Object.entries(ORDER_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
        </Select>
      </Card>

      <Card className="overflow-hidden">
        {!rows ? (
          <div className="p-4 space-y-2.5">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-12" />)}</div>
        ) : rows.length === 0 ? (
          <EmptyState icon={<ShoppingBag size={20} />} title="Nenhum pedido por aqui"
            hint={q || status ? 'Tente outro filtro ou limpe a busca.' : 'Assim que um cliente fechar uma compra pelo WhatsApp, ela aparece nesta lista.'} />
        ) : (
          <>
            {/* Tabela no desktop */}
            <table className="w-full hidden md:table">
              <thead>
                <tr className="text-left text-[11px] uppercase tracking-wider text-steel-500 border-b divider">
                  <th className="px-4 py-2.5 font-semibold">Pedido</th>
                  <th className="px-4 py-2.5 font-semibold">Cliente</th>
                  <th className="px-4 py-2.5 font-semibold">Estado</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Valor</th>
                  <th className="px-4 py-2.5 font-semibold">Criado</th>
                  <th className="w-10" />
                </tr>
              </thead>
              <tbody>
                {rows.map((o) => {
                  const s = describe(ORDER_STATUS, o.status);
                  return (
                    <tr key={o.id} onClick={() => setOpenId(o.id)}
                        className="border-b divider last:border-0 hover:bg-black/[.02] dark:hover:bg-white/[.03] cursor-pointer">
                      <td className="px-4 py-3 font-semibold tabular text-[13px]">#{o.order_number}</td>
                      <td className="px-4 py-3">
                        <p className="text-[13px] truncate max-w-[16rem]">{o.customer_name || 'Sem nome'}</p>
                        <p className="text-[11.5px] muted tabular">{phoneBR(o.phone_e164)}</p>
                      </td>
                      <td className="px-4 py-3"><Badge tone={s.tone}>{s.label}</Badge></td>
                      <td className="px-4 py-3 text-right font-semibold tabular text-[13px]">{centsToBRL(o.total_cents)}</td>
                      <td className="px-4 py-3 text-[12.5px] muted tabular">{formatDateTime(o.created_at)}</td>
                      <td className="px-2"><ExternalLink size={14} className="muted" /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {/* Cartões no celular: tabela de 6 colunas não cabe em 380px */}
            <ul className="md:hidden divide-y divider">
              {rows.map((o) => {
                const s = describe(ORDER_STATUS, o.status);
                return (
                  <li key={o.id}>
                    <button onClick={() => setOpenId(o.id)} className="w-full text-left p-4 active:bg-black/[.03]">
                      <div className="flex items-center justify-between gap-3">
                        <span className="font-semibold tabular text-[13px]">#{o.order_number}</span>
                        <Badge tone={s.tone}>{s.label}</Badge>
                      </div>
                      <p className="text-[13px] mt-1.5 truncate">{o.customer_name || 'Sem nome'}</p>
                      <div className="flex items-center justify-between mt-1">
                        <span className="text-[11.5px] muted tabular">{formatDateTime(o.created_at)}</span>
                        <span className="font-semibold tabular text-[13px]">{centsToBRL(o.total_cents)}</span>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </Card>

      {openId && <OrderDetail id={openId} onClose={() => setOpenId(null)} onChanged={() => void load()}
                              canRefund={can(['admin'])} push={push} />}
    </>
  );
}

function OrderDetail({ id, onClose, onChanged, canRefund, push }: any) {
  const [data, setData] = useState<any>(null);
  const [audit, setAudit] = useState<any[]>([]);
  const [busy, setBusy] = useState('');
  const [confirm, setConfirm] = useState<{ action: string; label: string; danger?: boolean } | null>(null);
  const [reason, setReason] = useState('');

  const load = async () => {
    const d = await get<any>(`/api/orders/${id}`);
    setData(d);
    get<{ items: any[] }>(`/api/orders/${id}/audit`).then((a) => setAudit(a.items)).catch(() => setAudit([]));
  };
  useEffect(() => { void load(); }, [id]);

  async function run(action: string) {
    setBusy(action);
    try {
      await post(`/api/orders/${id}/${action}`, reason ? { reason } : {});
      push({ kind: 'success', title: 'Pronto', detail: 'O pedido foi atualizado.' });
      setConfirm(null); setReason('');
      await load(); onChanged();
    } catch (e: any) {
      push({ kind: 'error', title: 'Não deu para concluir', detail: e.message });
    } finally { setBusy(''); }
  }

  const o = data?.order;
  const s = describe(ORDER_STATUS, o?.status);

  // Ações refletem a máquina de estados do backend. Botão que o servidor
  // recusaria não deve aparecer — evita ensinar o operador a errar.
  const canCancel = o && ['awaiting_payment', 'payment_failed', 'payment_expired'].includes(o.status);
  const canRefundNow = o && canRefund && ['paid', 'delivering', 'delivered', 'completed', 'delivery_failed'].includes(o.status);
  const canRetry = o && o.status === 'delivery_failed';

  return (
    <Modal open wide onClose={onClose}
      title={o ? `Pedido #${o.order_number}` : 'Carregando…'}
      subtitle={o ? `${data.customer?.name || 'Sem nome'} · ${phoneBR(data.customer?.phone_e164)}` : undefined}
      footer={o && (
        <>
          {canRetry && <Button size="sm" icon={<RotateCw size={14} />} loading={busy === 'retry-delivery'}
                               onClick={() => run('retry-delivery')}>Tentar entregar de novo</Button>}
          {canCancel && <Button size="sm" icon={<Ban size={14} />}
                                onClick={() => setConfirm({ action: 'cancel', label: 'Cancelar pedido' })}>Cancelar</Button>}
          {canRefundNow && <Button size="sm" variant="danger" icon={<Undo2 size={14} />}
                                   onClick={() => setConfirm({ action: 'refund', label: 'Registrar estorno', danger: true })}>Estorno</Button>}
          <Button size="sm" variant="ghost" onClick={onClose}>Fechar</Button>
        </>
      )}>
      {!data ? (
        <div className="space-y-3">{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-16" />)}</div>
      ) : (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={s.tone}>{s.label}</Badge>
            <span className="text-[12.5px] muted">Criado em {formatDateTime(o.created_at)}</span>
            {o.paid_at && <span className="text-[12.5px] muted">· Pago em {formatDateTime(o.paid_at)}</span>}
          </div>

          <section>
            <h3 className="text-[12px] font-semibold uppercase tracking-wider text-steel-500 mb-2">Itens</h3>
            <div className="surface-2 rounded-lg divide-y divider">
              {data.items.map((it: any) => (
                <div key={it.id} className="flex items-center gap-3 p-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-medium truncate">{it.product_name}</p>
                    <p className="text-[11.5px] muted">{it.product_sku || 'sem SKU'} · {it.quantity}× {centsToBRL(it.unit_price_cents)}</p>
                  </div>
                  <span className="text-[13px] font-semibold tabular">{centsToBRL(it.total_cents)}</span>
                </div>
              ))}
              <div className="p-3 flex justify-between text-sm font-semibold">
                <span>Total</span><span className="tabular">{centsToBRL(o.total_cents)}</span>
              </div>
            </div>
          </section>

          <div className="grid sm:grid-cols-2 gap-5">
            <section>
              <h3 className="text-[12px] font-semibold uppercase tracking-wider text-steel-500 mb-2">Pagamento</h3>
              {data.payments.length === 0 ? <p className="text-[13px] muted">Nenhuma cobrança gerada.</p> : (
                <ul className="space-y-2">
                  {data.payments.map((p: any) => {
                    const ps = describe(PAYMENT_STATUS, p.status);
                    return (
                      <li key={p.id} className="surface-2 rounded-lg p-3">
                        <div className="flex items-center justify-between gap-2">
                          <Badge tone={ps.tone}>{ps.label}</Badge>
                          <span className="text-[13px] font-semibold tabular">{centsToBRL(p.amount_cents)}</span>
                        </div>
                        <p className="text-[11.5px] muted mt-1.5 uppercase">{p.method}</p>
                        {p.failed_reason && <p className="text-[11.5px] text-danger mt-1">{p.failed_reason}</p>}
                        {p.checkout_url && (
                          <a href={p.checkout_url} target="_blank" rel="noreferrer"
                             className="text-[12px] text-royal-500 hover:underline mt-1.5 inline-flex items-center gap-1">
                            Abrir cobrança <ExternalLink size={11} />
                          </a>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section>
              <h3 className="text-[12px] font-semibold uppercase tracking-wider text-steel-500 mb-2">Entrega</h3>
              {data.deliveries.length === 0 ? <p className="text-[13px] muted">Nada a entregar ainda.</p> : (
                <ul className="space-y-2">
                  {data.deliveries.map((d: any) => {
                    const ds = describe(DELIVERY_STATUS, d.status);
                    return (
                      <li key={d.id} className="surface-2 rounded-lg p-3">
                        <div className="flex items-center justify-between gap-2">
                          <Badge tone={ds.tone}>{ds.label}</Badge>
                          <span className="text-[11.5px] muted">{d.attempts} tentativa(s)</span>
                        </div>
                        {d.failed_reason && <p className="text-[11.5px] text-danger mt-1.5">{d.failed_reason}</p>}
                        {d.completed_at && <p className="text-[11.5px] muted mt-1.5">Concluída em {formatDateTime(d.completed_at)}</p>}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          </div>

          {audit.length > 0 && (
            <section>
              <h3 className="text-[12px] font-semibold uppercase tracking-wider text-steel-500 mb-2">Histórico</h3>
              <ol className="relative pl-5 space-y-3 before:absolute before:left-1.5 before:top-1.5
                             before:bottom-1.5 before:w-px before:bg-black/10 dark:before:bg-white/10">
                {audit.map((a) => (
                  <li key={a.id} className="relative">
                    <span className="absolute -left-[14px] top-1.5 w-2 h-2 rounded-full bg-royal-500 ring-4
                                     ring-white dark:ring-ink-900" />
                    <p className="text-[13px]">
                      <span className="font-medium">{a.actor_label ?? (a.actor_type === 'system' ? 'Sistema' : 'Operador')}</span>{' '}
                      {AUDIT_LABEL[a.action] ?? a.action}
                    </p>
                    <p className="text-[11.5px] muted">{formatDateTime(a.created_at)}</p>
                    {a.after?.reason && <p className="text-[12px] muted mt-0.5">Motivo: {a.after.reason}</p>}
                  </li>
                ))}
              </ol>
            </section>
          )}
        </div>
      )}

      {confirm && (
        <Modal open onClose={() => setConfirm(null)} title={confirm.label}
          footer={
            <>
              <Button size="sm" variant="ghost" onClick={() => setConfirm(null)}>Voltar</Button>
              <Button size="sm" variant={confirm.danger ? 'danger' : 'primary'} loading={!!busy}
                disabled={confirm.action === 'refund' && !reason.trim()}
                onClick={() => run(confirm.action)}>{confirm.label}</Button>
            </>
          }>
          {confirm.action === 'refund' ? (
            <>
              <p className="text-[13px] muted mb-4">
                Isto registra no sistema um estorno que você já fez na InfinitePay — não devolve o dinheiro
                sozinho. A ação fica no histórico com seu nome.
              </p>
              <Input label="Motivo" required placeholder="Ex.: cliente desistiu após a compra"
                     value={reason} onChange={(e) => setReason(e.target.value)}
                     hint="Obrigatório. Aparece na auditoria." />
            </>
          ) : (
            <>
              <p className="text-[13px] muted mb-4">O pedido será encerrado e o PIX em aberto deixa de valer.</p>
              <Input label="Motivo (opcional)" placeholder="Ex.: cliente pediu para cancelar"
                     value={reason} onChange={(e) => setReason(e.target.value)} />
            </>
          )}
        </Modal>
      )}
    </Modal>
  );
}
