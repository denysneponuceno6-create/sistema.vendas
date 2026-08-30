import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Search, Send, UserPlus, Bot, Hand, Sparkles, ArrowLeft, Clock, AlertTriangle,
  MessageSquare, Check, CheckCheck, ShoppingBag,
} from 'lucide-react';
import { get, post, patch } from '../lib/api';
import { centsToBRL, initials, phoneBR, serviceWindow, timeAgo, formatTime } from '../lib/format';
import { CONVERSATION_MODE, ORDER_STATUS, describe } from '../lib/status';
import { Badge, Button, Card, Dot, EmptyState, Input, Skeleton } from '../components/ui';
import { useToast } from '../lib/toast';
import { useAuth } from '../lib/auth';

export default function Inbox({ bump }: { bump: number }) {
  const { user } = useAuth();
  const { push } = useToast();
  const [list, setList] = useState<any[] | null>(null);
  const [filter, setFilter] = useState<'all' | 'mine' | 'none'>('all');
  const [q, setQ] = useState('');
  const [activeId, setActiveId] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    const p = new URLSearchParams();
    if (filter === 'mine') p.set('assigned', 'me');
    if (filter === 'none') p.set('assigned', 'none');
    if (q.trim()) p.set('q', q.trim());
    const d = await get<{ items: any[] }>(`/api/conversations?${p}`);
    setList(d.items);
    // Só pré-seleciona no desktop, onde lista e conversa dividem a tela.
    if (window.matchMedia('(min-width: 1024px)').matches)
      setActiveId((cur) => cur ?? d.items[0]?.id ?? null);
  }, [filter, q]);

  useEffect(() => { void loadList(); }, [loadList, bump]);

  return (
    <div className="h-[calc(100dvh-8rem)] lg:h-[calc(100vh-6.5rem)] -m-4 sm:-m-6 lg:m-0 -mb-24 lg:mb-0 flex">
      {/* Coluna 1 — no celular some quando há conversa aberta */}
      <div className={`w-full lg:w-80 xl:w-96 shrink-0 surface lg:rounded-l-xl border-y-0 lg:border-y
                       flex-col ${activeId ? 'hidden lg:flex' : 'flex'}`}>
        <div className="p-3 border-b divider space-y-2.5 shrink-0">
          <Input placeholder="Buscar nome ou telefone" icon={<Search size={15} />}
                 value={q} onChange={(e) => setQ(e.target.value)} />
          <div className="flex gap-1">
            {([['all', 'Todas'], ['mine', 'Minhas'], ['none', 'Sem dono']] as const).map(([k, label]) => (
              <button key={k} onClick={() => setFilter(k)}
                className={`flex-1 h-8 rounded-lg text-[12.5px] font-medium transition-colors
                  ${filter === k ? 'bg-royal-500 text-white' : 'surface-2 muted hover:text-ink-950 dark:hover:text-white'}`}>
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto">
          {!list ? (
            <div className="p-3 space-y-2">{Array.from({ length: 7 }).map((_, i) => <Skeleton key={i} className="h-16" />)}</div>
          ) : list.length === 0 ? (
            <EmptyState icon={<MessageSquare size={20} />} title="Nenhuma conversa"
              hint="Quando alguém mandar mensagem no seu WhatsApp, ela aparece aqui." />
          ) : list.map((c) => {
            const w = serviceWindow(c.service_window_expires_at);
            const mode = describe(CONVERSATION_MODE as any, c.mode);
            return (
              <button key={c.id} onClick={() => setActiveId(c.id)}
                className={`w-full text-left p-3 border-b divider transition-colors
                  ${activeId === c.id ? 'bg-royal-500/[.07]' : 'hover:bg-black/[.02] dark:hover:bg-white/[.03]'}`}>
                <div className="flex gap-3">
                  <span className="w-10 h-10 rounded-full bg-royal-500/15 text-royal-500 dark:text-royal-300
                                   grid place-items-center text-[12px] font-semibold shrink-0">
                    {initials(c.customer_name || c.profile_name)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2">
                      <p className="text-[13.5px] font-medium truncate flex-1">
                        {c.customer_name || c.profile_name || phoneBR(c.phone_e164)}
                      </p>
                      <span className="text-[11px] muted shrink-0">{timeAgo(c.last_message_at)}</span>
                    </div>
                    <p className="text-[11.5px] muted tabular truncate">{phoneBR(c.phone_e164)}</p>
                    <div className="flex items-center gap-1.5 mt-1.5">
                      <Badge tone={mode.tone}>{mode.label}</Badge>
                      {!w.open && <Badge tone="neutral"><Clock size={10} /> Fechada</Badge>}
                      {w.open && w.urgent && <Badge tone="caution"><Clock size={10} /> {w.label}</Badge>}
                      {c.unread_count > 0 && (
                        <span className="ml-auto min-w-[18px] h-[18px] px-1.5 rounded-full bg-royal-500
                                         text-white text-[10.5px] font-semibold grid place-items-center tabular">
                          {c.unread_count}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {activeId
        ? <Thread key={activeId} id={activeId} onBack={() => setActiveId(null)} onChanged={loadList} me={user} push={push} bump={bump} />
        : <div className="hidden lg:flex flex-1 surface rounded-r-xl border-l-0 items-center justify-center">
            <EmptyState icon={<MessageSquare size={20} />} title="Escolha uma conversa"
              hint="Selecione alguém na lista ao lado para ver o histórico e responder." />
          </div>}
    </div>
  );
}

function Thread({ id, onBack, onChanged, me, push, bump }: any) {
  const [detail, setDetail] = useState<any>(null);
  const [messages, setMessages] = useState<any[] | null>(null);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const [d, m] = await Promise.all([
      get<any>(`/api/conversations/${id}`),
      get<{ items: any[] }>(`/api/conversations/${id}/messages`),
    ]);
    setDetail(d); setMessages(m.items);
    post(`/api/conversations/${id}/read`).catch(() => undefined);
  }, [id]);

  useEffect(() => { void load(); }, [load, bump]);
  useEffect(() => { bottom.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages?.length]);

  const conv = detail?.conversation;
  const cust = detail?.customer;
  const w = serviceWindow(conv?.service_window_expires_at);
  const mine = conv?.assigned_user_id === me?.id;

  async function send(e: React.FormEvent) {
    e.preventDefault();
    const body = draft.trim();
    if (!body || !w.open) return;
    setSending(true);
    try {
      await post(`/api/conversations/${id}/messages`, { body });
      setDraft('');
      await load(); onChanged();
    } catch (err: any) {
      push({ kind: 'error', title: 'Mensagem não enviada', detail: err.message });
    } finally { setSending(false); }
  }

  async function assign() {
    try { await post(`/api/conversations/${id}/assign`, {}); await load(); onChanged();
      push({ kind: 'success', title: 'Conversa assumida', detail: 'O bot ficou pausado nesta conversa.' });
    } catch (e: any) { push({ kind: 'error', title: 'Não deu para assumir', detail: e.message }); }
  }

  async function setMode(mode: string) {
    try { await patch(`/api/conversations/${id}/mode`, { mode }); await load(); onChanged(); }
    catch (e: any) { push({ kind: 'error', title: 'Modo não alterado', detail: e.message }); }
  }

  return (
    <div className="flex-1 flex min-w-0">
      {/* Coluna 2 — conversa */}
      <div className="flex-1 flex flex-col surface border-x-0 lg:border-l min-w-0">
        <header className="h-16 px-3 sm:px-4 border-b divider flex items-center gap-3 shrink-0">
          <button onClick={onBack} className="lg:hidden muted p-1 -ml-1" aria-label="Voltar"><ArrowLeft size={19} /></button>
          {!conv ? <Skeleton className="h-9 w-48" /> : (
            <>
              <span className="w-9 h-9 rounded-full bg-royal-500/15 text-royal-500 dark:text-royal-300
                               grid place-items-center text-[11.5px] font-semibold shrink-0">
                {initials(cust?.name || cust?.profile_name)}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[13.5px] font-medium truncate">{cust?.name || cust?.profile_name || 'Sem nome'}</p>
                <p className="text-[11.5px] muted tabular truncate">{phoneBR(cust?.phone_e164)}</p>
              </div>
              <div className="hidden sm:flex items-center gap-1.5 shrink-0">
                {(['manual', 'copilot'] as const).map((m) => (
                  <button key={m} onClick={() => setMode(m)}
                    className={`h-8 px-2.5 rounded-lg text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors
                      ${conv.mode === m ? 'bg-royal-500 text-white' : 'surface-2 muted'}`}
                    title={CONVERSATION_MODE[m].hint}>
                    {m === 'manual' ? <Hand size={13} /> : <Sparkles size={13} />}
                    {CONVERSATION_MODE[m].label}
                  </button>
                ))}
              </div>
              {!mine && <Button size="sm" className="shrink-0" icon={<UserPlus size={14} />} onClick={assign}>Assumir</Button>}
            </>
          )}
        </header>

        {!w.open && conv && (
          <div className="px-4 py-2.5 bg-caution/[.08] border-b border-caution/20 flex items-start gap-2.5 shrink-0">
            <AlertTriangle size={15} className="text-caution shrink-0 mt-0.5" />
            <p className="text-[12.5px] text-caution leading-snug">
              Passaram-se mais de 24 horas desde a última mensagem do cliente. O WhatsApp
              só aceita template aprovado agora — mensagem livre será recusada.
            </p>
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
          {!messages ? Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className={`h-14 max-w-[70%] ${i % 2 ? 'ml-auto' : ''}`} />
          )) : messages.length === 0 ? (
            <EmptyState icon={<MessageSquare size={20} />} title="Conversa vazia"
              hint="Nenhuma mensagem trocada ainda." />
          ) : messages.map((m) => {
            const out = m.direction === 'outbound';
            return (
              <div key={m.id} className={`flex ${out ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[80%] sm:max-w-[70%] rounded-2xl px-3.5 py-2.5 text-[13.5px] leading-relaxed
                  ${out ? 'bg-royal-500 text-white rounded-br-md' : 'surface-2 rounded-bl-md'}`}>
                  {m.ai_generated && out && (
                    <p className="text-[10.5px] opacity-75 mb-1 inline-flex items-center gap-1">
                      <Sparkles size={10} /> {m.ai_was_edited ? 'Sugestão editada' : 'Sugestão da IA'}
                    </p>
                  )}
                  <p className="whitespace-pre-wrap break-words">{m.body || <em className="opacity-70">{m.type}</em>}</p>
                  <p className={`text-[10.5px] mt-1 flex items-center gap-1 justify-end
                                 ${out ? 'text-white/70' : 'muted'}`}>
                    {formatTime(m.created_at)}
                    {out && (m.status === 'read' ? <CheckCheck size={12} />
                      : m.status === 'delivered' || m.status === 'sent' ? <Check size={12} /> : null)}
                  </p>
                </div>
              </div>
            );
          })}
          <div ref={bottom} />
        </div>

        <form onSubmit={send} className="p-3 border-t divider flex gap-2 shrink-0">
          <Input value={draft} onChange={(e) => setDraft(e.target.value)}
            placeholder={w.open ? 'Escreva uma mensagem' : 'Janela de 24h fechada'}
            disabled={!w.open || sending} className="flex-1" />
          <Button type="submit" variant="primary" loading={sending} disabled={!w.open || !draft.trim()}
                  icon={!sending ? <Send size={15} /> : undefined} className="!px-3.5"
                  aria-label="Enviar mensagem" />
        </form>
      </div>

      {/* Coluna 3 — ficha do cliente. Só a partir de xl; abaixo disso rouba espaço do chat. */}
      <aside className="hidden xl:flex w-72 shrink-0 surface rounded-r-xl border-l flex-col overflow-y-auto">
        {!cust ? <div className="p-4 space-y-3">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-16" />)}</div> : (
          <div className="p-4 space-y-5">
            <div className="text-center">
              <span className="w-16 h-16 rounded-full bg-royal-500/15 text-royal-500 dark:text-royal-300
                               grid place-items-center text-lg font-semibold mx-auto">
                {initials(cust.name || cust.profile_name)}
              </span>
              <p className="font-semibold mt-3 truncate">{cust.name || cust.profile_name || 'Sem nome'}</p>
              <p className="text-[12px] muted tabular">{phoneBR(cust.phone_e164)}</p>
              {cust.opted_out_at && <Badge tone="danger" className="mt-2">Optou por não receber</Badge>}
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div className="surface-2 rounded-lg p-2.5 text-center">
                <p className="text-base font-bold tabular">{cust.orders_count ?? 0}</p>
                <p className="text-[10.5px] muted">pedidos</p>
              </div>
              <div className="surface-2 rounded-lg p-2.5 text-center">
                <p className="text-base font-bold tabular">{centsToBRL(cust.total_spent_cents)}</p>
                <p className="text-[10.5px] muted">gasto</p>
              </div>
            </div>

            <div className="space-y-1.5 text-[12.5px]">
              <Row label="Primeiro contato" value={timeAgo(cust.first_contact_at)} />
              <Row label="Última interação" value={timeAgo(cust.last_interaction_at)} />
              <Row label="Última compra" value={timeAgo(cust.last_order_at)} />
            </div>

            <div>
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-steel-500 mb-2">Pedidos</h3>
              {detail.orders.length === 0 ? <p className="text-[12.5px] muted">Ainda não comprou.</p> : (
                <ul className="space-y-1.5">
                  {detail.orders.map((o: any) => {
                    const s = describe(ORDER_STATUS, o.status);
                    return (
                      <li key={o.id} className="surface-2 rounded-lg p-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[12.5px] font-semibold tabular">#{o.order_number}</span>
                          <span className="text-[12.5px] font-semibold tabular">{centsToBRL(o.total_cents)}</span>
                        </div>
                        <Badge tone={s.tone} className="mt-1.5">{s.label}</Badge>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {cust.notes && (
              <div>
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-steel-500 mb-1.5">Observações</h3>
                <p className="text-[12.5px] muted whitespace-pre-wrap">{cust.notes}</p>
              </div>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}

const Row = ({ label, value }: { label: string; value: string }) => (
  <div className="flex justify-between gap-2">
    <span className="muted">{label}</span>
    <span className="font-medium truncate">{value}</span>
  </div>
);
