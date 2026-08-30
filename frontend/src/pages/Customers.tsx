import { useEffect, useState } from 'react';
import { Search, Users, BellOff, BellRing } from 'lucide-react';
import { get, post, patch } from '../lib/api';
import { centsToBRL, initials, phoneBR, timeAgo, formatDate } from '../lib/format';
import { ORDER_STATUS, describe } from '../lib/status';
import { Badge, Button, Card, EmptyState, Input, Modal, Skeleton } from '../components/ui';
import { PageHeader } from '../components/layout/AppShell';
import { useToast } from '../lib/toast';
import { useAuth } from '../lib/auth';

export default function Customers() {
  const [rows, setRows] = useState<any[] | null>(null);
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);

  const load = async () => {
    const p = new URLSearchParams(); if (q.trim()) p.set('q', q.trim());
    setRows((await get<{ items: any[] }>(`/api/customers?${p}`)).items);
  };
  useEffect(() => { setRows(null); const t = setTimeout(() => void load(), 250); return () => clearTimeout(t); }, [q]);

  return (
    <>
      <PageHeader title="Clientes" description="Quem já falou com você pelo WhatsApp." />
      <Card className="p-3 mb-4">
        <Input placeholder="Buscar nome ou telefone" icon={<Search size={15} />}
               value={q} onChange={(e) => setQ(e.target.value)} className="sm:max-w-sm" />
      </Card>

      <Card className="overflow-hidden">
        {!rows ? <div className="p-4 space-y-2.5">{Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-14" />)}</div>
        : rows.length === 0 ? <EmptyState icon={<Users size={20} />} title="Nenhum cliente ainda"
            hint="O cadastro é criado sozinho na primeira mensagem que chega." />
        : (
          <ul className="divide-y divider">
            {rows.map((c) => (
              <li key={c.id}>
                <button onClick={() => setOpenId(c.id)}
                        className="w-full text-left p-3.5 flex items-center gap-3 hover:bg-black/[.02] dark:hover:bg-white/[.03]">
                  <span className="w-10 h-10 rounded-full bg-royal-500/15 text-royal-500 dark:text-royal-300
                                   grid place-items-center text-[12px] font-semibold shrink-0">
                    {initials(c.name || c.profile_name)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[13.5px] font-medium truncate">{c.name || c.profile_name || 'Sem nome'}</p>
                    <p className="text-[11.5px] muted tabular">{phoneBR(c.phone_e164)}</p>
                  </div>
                  <div className="hidden sm:block text-right shrink-0">
                    <p className="text-[13px] font-semibold tabular">{centsToBRL(c.total_spent_cents)}</p>
                    <p className="text-[11.5px] muted">{c.orders_count ?? 0} pedido(s)</p>
                  </div>
                  <div className="hidden md:block text-right shrink-0 w-28">
                    <p className="text-[11.5px] muted">{timeAgo(c.last_interaction_at)}</p>
                    {c.opted_out_at && <Badge tone="danger" className="mt-1">Opt-out</Badge>}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {openId && <CustomerDetail id={openId} onClose={() => setOpenId(null)} onChanged={() => void load()} />}
    </>
  );
}

function CustomerDetail({ id, onClose, onChanged }: any) {
  const { can } = useAuth();
  const { push } = useToast();
  const [data, setData] = useState<any>(null);
  const [form, setForm] = useState({ name: '', email: '', document: '', notes: '' });
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const d = await get<any>(`/api/customers/${id}`);
    setData(d);
    setForm({
      name: d.customer.name ?? '', email: d.customer.email ?? '',
      document: d.customer.document ?? '', notes: d.customer.notes ?? '',
    });
  };
  useEffect(() => { void load(); }, [id]);

  async function save() {
    setBusy(true);
    try { await patch(`/api/customers/${id}`, form); push({ kind: 'success', title: 'Cadastro salvo' }); await load(); onChanged(); }
    catch (e: any) { push({ kind: 'error', title: 'Não foi salvo', detail: e.message }); }
    finally { setBusy(false); }
  }

  async function toggleOptOut() {
    const out = !!data.customer.opted_out_at;
    setBusy(true);
    try {
      await post(`/api/customers/${id}/${out ? 'opt-in' : 'opt-out'}`, out ? {} : { reason: 'solicitado no painel' });
      push({ kind: 'success', title: out ? 'Contato reativado' : 'Contato bloqueado para envios',
             detail: out ? 'Volta a receber campanhas.' : 'Deixa de receber campanha e mensagem proativa.' });
      await load(); onChanged();
    } catch (e: any) { push({ kind: 'error', title: 'Não deu certo', detail: e.message }); }
    finally { setBusy(false); }
  }

  const c = data?.customer;
  const out = !!c?.opted_out_at;

  return (
    <Modal open wide onClose={onClose}
      title={c ? (c.name || c.profile_name || 'Cliente') : 'Carregando…'}
      subtitle={c ? phoneBR(c.phone_e164) : undefined}
      footer={c && (
        <>
          {(!out || can(['admin'])) && (
            <Button size="sm" variant={out ? 'secondary' : 'danger'} loading={busy}
                    icon={out ? <BellRing size={14} /> : <BellOff size={14} />} onClick={toggleOptOut}>
              {out ? 'Reativar envios' : 'Bloquear envios'}
            </Button>
          )}
          <Button size="sm" variant="primary" loading={busy} onClick={save}>Salvar alterações</Button>
        </>
      )}>
      {!data ? <div className="space-y-3">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-16" />)}</div> : (
        <div className="space-y-5">
          {out && (
            <p className="text-[12.5px] text-danger bg-danger/[.08] ring-1 ring-danger/20 rounded-lg px-3 py-2.5">
              Este cliente pediu para não receber mensagens. Campanhas e mensagens proativas ficam bloqueadas —
              respostas dentro da janela de 24h continuam saindo normalmente.
            </p>
          )}

          <div className="grid grid-cols-3 gap-3">
            <div className="surface-2 rounded-lg p-3 text-center">
              <p className="text-lg font-bold tabular">{c.orders_count ?? 0}</p>
              <p className="text-[11px] muted">pedidos</p>
            </div>
            <div className="surface-2 rounded-lg p-3 text-center">
              <p className="text-lg font-bold tabular">{centsToBRL(c.total_spent_cents)}</p>
              <p className="text-[11px] muted">total gasto</p>
            </div>
            <div className="surface-2 rounded-lg p-3 text-center">
              <p className="text-lg font-bold">{formatDate(c.first_contact_at)}</p>
              <p className="text-[11px] muted">primeiro contato</p>
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <Input label="Nome" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })}
                   placeholder={c.profile_name || 'Como o cliente se chama'} />
            <Input label="E-mail" type="email" value={form.email}
                   onChange={(e) => setForm({ ...form, email: e.target.value })} placeholder="opcional" />
            <Input label="CPF ou CNPJ" value={form.document}
                   onChange={(e) => setForm({ ...form, document: e.target.value })}
                   placeholder="só números" hint="Guardado sem pontuação." />
          </div>

          <div>
            <label className="block text-[13px] font-medium mb-1.5">Observações</label>
            <textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })}
              rows={3} placeholder="Anotações internas sobre este cliente"
              className="w-full rounded-lg surface-2 p-3 text-sm outline-none focus:ring-2 focus:ring-royal-500
                         placeholder:text-steel-400 resize-none" />
          </div>

          <div>
            <h3 className="text-[12px] font-semibold uppercase tracking-wider text-steel-500 mb-2">Pedidos</h3>
            {data.orders.length === 0 ? <p className="text-[13px] muted">Ainda não comprou nada.</p> : (
              <ul className="surface-2 rounded-lg divide-y divider">
                {data.orders.map((o: any) => {
                  const s = describe(ORDER_STATUS, o.status);
                  return (
                    <li key={o.id} className="flex items-center gap-3 p-3">
                      <span className="text-[13px] font-semibold tabular">#{o.order_number}</span>
                      <Badge tone={s.tone}>{s.label}</Badge>
                      <span className="text-[11.5px] muted ml-auto">{formatDate(o.created_at)}</span>
                      <span className="text-[13px] font-semibold tabular">{centsToBRL(o.total_cents)}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
