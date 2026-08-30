import { useEffect, useState } from 'react';
import { Database, Server, Cpu, Activity, RefreshCw } from 'lucide-react';
import { get } from '../lib/api';
import { Badge, Button, Card, Dot, Skeleton } from '../components/ui';
import { PageHeader } from '../components/layout/AppShell';

const SERVICES = [
  { key: 'database', label: 'Banco de dados', icon: Database,
    hint: 'Onde ficam pedidos, clientes e o registro de auditoria.' },
  { key: 'redis',    label: 'Filas',          icon: Server,
    hint: 'Processa envio de mensagem, entrega e verificação de pagamento.' },
  { key: 'outbox',   label: 'Envio de mensagens', icon: Cpu,
    hint: 'Mensagens presas aqui significam worker parado, não banco fora.' },
];

export default function System() {
  const [health, setHealth] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try { setHealth(await get<any>('/health/ready')); }
    catch { setHealth({ status: 'down', checks: {} }); }
    finally { setLoading(false); }
  };
  useEffect(() => { void load(); const t = setInterval(load, 20000); return () => clearInterval(t); }, []);

  const ok = health?.status === 'ok';

  return (
    <>
      <PageHeader title="Sistema" description="Se algo parar, aparece aqui primeiro."
        actions={<Button size="sm" icon={<RefreshCw size={14} />} loading={loading} onClick={load}>Verificar agora</Button>} />

      <Card className={`p-5 mb-4 ${ok ? '' : 'ring-1 ring-caution/30'}`}>
        <div className="flex items-center gap-3">
          <Dot tone={ok ? 'positive' : 'caution'} pulse />
          <div>
            <p className="font-semibold">{ok ? 'Tudo funcionando' : 'Serviço degradado'}</p>
            <p className="text-[12.5px] muted mt-0.5">
              {ok ? 'Mensagens chegam, pedidos avançam e entregas saem normalmente.'
                  : 'Parte da operação pode estar parada. Confira os serviços abaixo.'}
            </p>
          </div>
        </div>
      </Card>

      <div className="grid sm:grid-cols-3 gap-4">
        {SERVICES.map((s) => {
          const c = health?.checks?.[s.key];
          return (
            <Card key={s.key} className="p-4">
              <div className="flex items-start justify-between">
                <span className="w-9 h-9 rounded-lg surface-2 grid place-items-center muted">
                  <s.icon size={17} />
                </span>
                {loading && !health ? <Skeleton className="h-5 w-16" />
                  : <Badge tone={c?.ok ? 'positive' : 'danger'}>{c?.ok ? 'No ar' : 'Fora'}</Badge>}
              </div>
              <p className="font-semibold text-[14px] mt-3">{s.label}</p>
              <p className="text-[12px] muted mt-1 leading-snug">{s.hint}</p>
              {c?.latencyMs != null && (
                <p className="text-[11.5px] muted mt-2.5 tabular">Resposta em {c.latencyMs} ms</p>
              )}
              {c?.error && <p className="text-[11.5px] text-danger mt-2 break-words">{c.error}</p>}
            </Card>
          );
        })}
      </div>

      {health?.stuckOutbox > 0 && (
        <Card className="p-4 mt-4 ring-1 ring-caution/30">
          <div className="flex items-start gap-3">
            <Activity size={17} className="text-caution shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-[14px]">
                {health.stuckOutbox} mensagem(ns) sem sair há mais de 5 minutos
              </p>
              <p className="text-[12.5px] muted mt-1 leading-snug">
                Normalmente indica worker parado ou token do WhatsApp vencido. Os clientes
                não estão recebendo confirmação de pagamento nem link de entrega.
              </p>
            </div>
          </div>
        </Card>
      )}
    </>
  );
}
