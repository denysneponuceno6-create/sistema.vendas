import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AreaChart, Area, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip } from 'recharts';
import {
  ShoppingBag, MessageSquare, Clock, TrendingUp, Users, ShoppingCart,
  XCircle, ArrowUpRight, Database, Server, Cpu,
} from 'lucide-react';
import { get } from '../lib/api';
import { centsToBRL, compactBRL, timeAgo } from '../lib/format';
import { AUDIT_LABEL } from '../lib/status';
import { Card, Skeleton, Badge, Dot, EmptyState } from '../components/ui';
import { PageHeader } from '../components/layout/AppShell';
import { useTheme } from '../lib/theme';
import { useWidth } from '../lib/useWidth';

interface Summary {
  revenue: { todayCents: number; weekCents: number; monthCents: number };
  counters: Record<string, number>;
  metrics: { averageTicketCents: number; conversionRate: number };
  series: { day: string; orders: number; revenueCents: number }[];
  topProducts: { name: string; quantity: number; revenueCents: number }[];
  activity: any[];
}

const Stat = ({ icon: Icon, label, value, sub, tone = 'neutral', to }: any) => (
  <Card className="p-4 hover:shadow-lift transition-shadow">
    <Link to={to ?? '#'} className="block">
      <div className="flex items-start justify-between">
        <span className={`w-9 h-9 rounded-lg grid place-items-center shrink-0
          ${tone === 'positive' ? 'bg-positive/10 text-positive'
            : tone === 'caution' ? 'bg-caution/10 text-caution'
            : tone === 'danger'  ? 'bg-danger/10 text-danger'
            : 'bg-royal-500/10 text-royal-500 dark:text-royal-300'}`}>
          <Icon size={17} />
        </span>
        {to && <ArrowUpRight size={14} className="muted" />}
      </div>
      <p className="text-2xl font-bold tracking-tight mt-3 tabular">{value}</p>
      <p className="text-[12.5px] muted mt-0.5">{label}</p>
      {sub && <p className="text-[11.5px] muted mt-1.5">{sub}</p>}
    </Link>
  </Card>
);

export default function Dashboard() {
  const { theme } = useTheme();
  const [areaRef, areaW] = useWidth<HTMLDivElement>();
  const [barRef, barW] = useWidth<HTMLDivElement>();
  const [data, setData] = useState<Summary | null>(null);
  const [health, setHealth] = useState<any>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    const load = async () => {
      try {
        const [s, h] = await Promise.all([
          get<Summary>('/api/dashboard/summary'),
          get<any>('/health/ready').catch(() => null),
        ]);
        if (alive) { setData(s); setHealth(h); setError(''); }
      } catch (e: any) { if (alive) setError(e.message ?? 'Não foi possível carregar'); }
    };
    void load();
    const t = setInterval(load, 30000); // painel de operação envelhece rápido
    return () => { alive = false; clearInterval(t); };
  }, []);

  const axis = theme === 'dark' ? '#6B7383' : '#8B93A5';
  const grid = theme === 'dark' ? 'rgba(255,255,255,.06)' : 'rgba(8,9,11,.07)';

  if (error) return (
    <>
      <PageHeader title="Visão geral" />
      <Card><EmptyState title="Não foi possível carregar os números" hint={error} /></Card>
    </>
  );

  if (!data) return (
    <>
      <PageHeader title="Visão geral" description="Como está a operação hoje." />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        {Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-32 rounded-xl" />)}
      </div>
      <Skeleton className="h-72 rounded-xl mt-4" />
    </>
  );

  const c = data.counters;
  const chart = data.series.map((d) => ({
    ...d,
    revenue: d.revenueCents / 100,
    label: new Date(d.day + 'T12:00:00').toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }),
  }));

  const services = [
    { key: 'database', label: 'Banco de dados', icon: Database },
    { key: 'redis',    label: 'Filas',          icon: Server },
    { key: 'outbox',   label: 'Envio',          icon: Cpu },
  ];

  return (
    <>
      <PageHeader
        title="Visão geral"
        description="Como está a operação hoje."
        actions={
          <div className="flex items-center gap-2 text-[12px] muted">
            <Dot tone={health?.status === 'ok' ? 'positive' : 'caution'} pulse />
            {health?.status === 'ok' ? 'Tudo no ar' : 'Serviço degradado'}
          </div>
        }
      />

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <Stat icon={TrendingUp} label="Faturado hoje" tone="positive" to="/pedidos"
              value={compactBRL(data.revenue.todayCents)}
              sub={`Semana ${compactBRL(data.revenue.weekCents)} · Mês ${compactBRL(data.revenue.monthCents)}`} />
        <Stat icon={ShoppingBag} label="Pedidos hoje" to="/pedidos"
              value={c.ordersToday} sub={`${c.paidToday} já pagos`} />
        <Stat icon={Clock} label="Pagamentos aguardando" tone="caution" to="/pedidos"
              value={c.pendingPayments} sub="PIX gerado, ainda não confirmado" />
        <Stat icon={MessageSquare} label="Conversas abertas" to="/conversas"
              value={c.openConversations} sub="Aguardando resposta ou em atendimento" />
        <Stat icon={ShoppingCart} label="Carrinhos parados" tone="caution"
              value={c.abandonedCarts} sub="Sem movimento há mais de 1 hora" />
        <Stat icon={Users} label="Clientes novos" to="/clientes"
              value={c.newCustomers} sub="Nos últimos 30 dias" />
        <Stat icon={TrendingUp} label="Ticket médio"
              value={centsToBRL(data.metrics.averageTicketCents)} sub="Média dos pedidos pagos" />
        <Stat icon={XCircle} label="Cancelados" tone="danger"
              value={c.cancelledOrders} sub="Cancelamentos e estornos no período" />
      </div>

      <div className="grid lg:grid-cols-3 gap-4 mt-4">
        <Card className="lg:col-span-2 p-5">
          <div className="flex items-baseline justify-between mb-5">
            <div>
              <h2 className="text-sm font-semibold">Faturamento e pedidos</h2>
              <p className="text-[12px] muted mt-0.5">Últimos 30 dias</p>
            </div>
            <p className="text-lg font-bold tabular">{centsToBRL(data.revenue.monthCents)}</p>
          </div>
          <div ref={areaRef} className="h-64">
            {areaW > 0 && (
              <AreaChart width={areaW} height={256} data={chart} margin={{ top: 4, right: 4, left: -18, bottom: 0 }}>
                <defs>
                  <linearGradient id="rev" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#2B50E2" stopOpacity={0.32} />
                    <stop offset="100%" stopColor="#2B50E2" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke={grid} vertical={false} />
                <XAxis dataKey="label" tick={{ fill: axis, fontSize: 11 }} tickLine={false} axisLine={false} minTickGap={24} />
                <YAxis tick={{ fill: axis, fontSize: 11 }} tickLine={false} axisLine={false}
                       tickFormatter={(v) => (v >= 1000 ? `${(v / 1000).toFixed(0)}k` : v)} />
                <Tooltip
                  contentStyle={{
                    background: theme === 'dark' ? '#12151B' : '#fff',
                    border: `1px solid ${grid}`, borderRadius: 10, fontSize: 12,
                    boxShadow: '0 16px 40px -12px rgba(8,9,11,.25)',
                  }}
                  labelStyle={{ color: axis, marginBottom: 4 }}
                  formatter={(v: any) => [new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v), 'Faturamento']} />
                <Area type="monotone" dataKey="revenue" stroke="#2B50E2" strokeWidth={2} fill="url(#rev)" />
              </AreaChart>
            )}
          </div>
        </Card>

        <Card className="p-5">
          <h2 className="text-sm font-semibold mb-1">Serviços</h2>
          <p className="text-[12px] muted mb-4">Estado agora</p>
          <ul className="space-y-2.5">
            {services.map((s) => {
              const ok = health?.checks?.[s.key]?.ok;
              const ms = health?.checks?.[s.key]?.latencyMs;
              return (
                <li key={s.key} className="flex items-center gap-3">
                  <span className="w-8 h-8 rounded-lg surface-2 grid place-items-center muted shrink-0">
                    <s.icon size={15} />
                  </span>
                  <span className="text-[13px] flex-1 truncate">{s.label}</span>
                  {ms != null && <span className="text-[11px] muted tabular">{ms} ms</span>}
                  <Badge tone={ok ? 'positive' : health ? 'danger' : 'neutral'}>
                    {ok ? 'No ar' : health ? 'Fora' : '—'}
                  </Badge>
                </li>
              );
            })}
          </ul>

          <h2 className="text-sm font-semibold mt-6 mb-3">Mais vendidos</h2>
          {data.topProducts.length === 0
            ? <p className="text-[12.5px] muted">Nenhuma venda no período.</p>
            : (
              <ul className="space-y-2.5">
                {data.topProducts.map((p) => (
                  <li key={p.name} className="flex items-center gap-3">
                    <span className="text-[13px] flex-1 truncate">{p.name}</span>
                    <span className="text-[11.5px] muted tabular shrink-0">{p.quantity}×</span>
                    <span className="text-[12.5px] font-semibold tabular shrink-0">{compactBRL(p.revenueCents)}</span>
                  </li>
                ))}
              </ul>
            )}
        </Card>
      </div>

      <div className="grid lg:grid-cols-3 gap-4 mt-4">
        <Card className="lg:col-span-2 p-5">
          <h2 className="text-sm font-semibold mb-1">Pedidos por dia</h2>
          <p className="text-[12px] muted mb-4">Volume, independente de pagamento</p>
          <div ref={barRef} className="h-52">
            {barW > 0 && (
              <BarChart width={barW} height={208} data={chart} margin={{ top: 4, right: 4, left: -22, bottom: 0 }}>
                <CartesianGrid stroke={grid} vertical={false} />
                <XAxis dataKey="label" tick={{ fill: axis, fontSize: 11 }} tickLine={false} axisLine={false} minTickGap={24} />
                <YAxis tick={{ fill: axis, fontSize: 11 }} tickLine={false} axisLine={false} allowDecimals={false} />
                <Tooltip cursor={{ fill: grid }}
                  contentStyle={{ background: theme === 'dark' ? '#12151B' : '#fff', border: `1px solid ${grid}`,
                                  borderRadius: 10, fontSize: 12 }}
                  formatter={(v: any) => [v, 'Pedidos']} />
                <Bar dataKey="orders" fill="#2B50E2" radius={[4, 4, 0, 0]} maxBarSize={22} />
              </BarChart>
            )}
          </div>
        </Card>

        <Card className="p-5">
          <h2 className="text-sm font-semibold mb-1">Últimas ações</h2>
          <p className="text-[12px] muted mb-4">Registro de auditoria</p>
          {data.activity.length === 0
            ? <p className="text-[12.5px] muted">Nada registrado ainda.</p>
            : (
              <ul className="space-y-3">
                {data.activity.map((a) => (
                  <li key={a.id} className="flex gap-3">
                    <span className="w-1.5 h-1.5 rounded-full bg-royal-500 mt-1.5 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-[12.5px] leading-snug">
                        <span className="font-medium">{a.actor_label ?? (a.actor_type === 'system' ? 'Sistema' : 'Alguém')}</span>{' '}
                        {AUDIT_LABEL[a.action] ?? a.action}
                      </p>
                      <p className="text-[11px] muted mt-0.5">{timeAgo(a.created_at)}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
        </Card>
      </div>
    </>
  );
}
