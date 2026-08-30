import { useEffect, useState } from 'react';
import { ShieldCheck, Search } from 'lucide-react';
import { get } from '../lib/api';
import { formatDateTime } from '../lib/format';
import { AUDIT_LABEL } from '../lib/status';
import { Badge, Card, EmptyState, Input, Skeleton } from '../components/ui';
import { PageHeader } from '../components/layout/AppShell';

/**
 * Auditoria só de leitura. Mostra o que o backend registra de fato:
 * autor, ação, antes e depois. Nada aqui é editável — um log que se pode
 * alterar pelo painel não serve como prova de nada.
 */
export default function Audit() {
  const [rows, setRows] = useState<any[] | null>(null);
  const [q, setQ] = useState('');

  useEffect(() => { get<{ items: any[] }>('/api/dashboard/audit?limit=200').then((d) => setRows(d.items)).catch(() => setRows([])); }, []);

  const filtered = rows?.filter((r) =>
    !q.trim() || `${r.action} ${r.actor_label ?? ''} ${r.entity_type}`.toLowerCase().includes(q.toLowerCase()));

  return (
    <>
      <PageHeader title="Auditoria" description="Quem fez o quê, e quando." />

      <Card className="p-3 mb-4">
        <Input placeholder="Filtrar por ação ou pessoa" icon={<Search size={15} />}
               value={q} onChange={(e) => setQ(e.target.value)} className="sm:max-w-sm" />
      </Card>

      <Card className="overflow-hidden">
        {!rows ? <div className="p-4 space-y-2.5">{Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-14" />)}</div>
        : !filtered?.length ? <EmptyState icon={<ShieldCheck size={20} />} title="Nada registrado"
            hint="Alterações de preço, cancelamentos, estornos e mudanças de atendimento aparecem aqui." />
        : (
          <ul className="divide-y divider">
            {filtered.map((a) => {
              const priceChange = a.action === 'product.price_changed';
              return (
                <li key={a.id} className="p-3.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                  <span className="w-8 h-8 rounded-lg surface-2 grid place-items-center muted shrink-0">
                    <ShieldCheck size={14} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px]">
                      <span className="font-medium">
                        {a.actor_label ?? (a.actor_type === 'system' ? 'Sistema' : a.actor_type === 'bot' ? 'IA' : 'Operador')}
                      </span>{' '}
                      {AUDIT_LABEL[a.action] ?? a.action}
                    </p>
                    <p className="text-[11.5px] muted">{a.entity_type} · {formatDateTime(a.created_at)}</p>
                  </div>
                  {priceChange && a.before?.price_cents != null && (
                    <div className="flex items-center gap-2 text-[12.5px] tabular shrink-0">
                      <span className="muted line-through">
                        {(Number(a.before.price_cents) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                      </span>
                      <span className="muted">→</span>
                      <span className="font-semibold">
                        {(Number(a.after?.price_cents) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}
                      </span>
                    </div>
                  )}
                  {a.after?.reason && <Badge tone="neutral" className="shrink-0">{a.after.reason}</Badge>}
                  {a.ip && <span className="text-[11px] muted tabular shrink-0 hidden sm:inline">{a.ip}</span>}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </>
  );
}
