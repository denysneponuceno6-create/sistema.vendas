import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { useAuth } from './lib/auth';
import { subscribeRealtime } from './lib/api';
import AppShell from './components/layout/AppShell';
import Login from './pages/Login';
// Carregada sob demanda: arrasta a biblioteca de gráficos junto.
const Dashboard = lazy(() => import('./pages/Dashboard'));
import Inbox from './pages/Inbox';
import Orders from './pages/Orders';
import Customers from './pages/Customers';
import Products from './pages/Products';
import Audit from './pages/Audit';
import System from './pages/System';
import Account from './pages/Account';
import { useToast } from './lib/toast';

export default function App() {
  const { user, loading, can } = useAuth();
  const { push } = useToast();
  const [bump, setBump] = useState(0);      // muda a cada evento: telas recarregam
  const [unread, setUnread] = useState(0);
  const [online, setOnline] = useState(false);
  const lastPing = useRef(0);

  // Tempo real. Uma assinatura só para o app inteiro — cada tela abrir a sua
  // multiplicaria conexões SSE e o navegador limita seis por origem.
  useEffect(() => {
    if (!user) return;
    setOnline(false);
    const stop = subscribeRealtime((e) => {
      if (e.type === 'ping') { lastPing.current = Date.now(); setOnline(true); return; }
      setOnline(true);
      setBump((b) => b + 1);
      if (e.type === 'message.received') setUnread((u) => u + 1);
      if (e.type === 'payment.approved') push({ kind: 'success', title: 'Pagamento confirmado', detail: 'Um pedido acabou de ser pago.' });
      if (e.type === 'delivery.failed')  push({ kind: 'error',   title: 'Falha na entrega', detail: 'Um pedido precisa de atenção.' });
    }, setOnline);
    return () => { stop(); setOnline(false); };
  }, [user, push]);

  if (loading) {
    return (
      <div className="min-h-screen grid place-items-center bg-[#F5F6F8] dark:bg-ink-950">
        <div className="flex flex-col items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-royal-500 animate-pulse" />
          <p className="text-[13px] muted">Carregando o painel…</p>
        </div>
      </div>
    );
  }

  if (!user) return <Login />;

  return (
    <AppShell unread={unread} online={online}>
      <Suspense fallback={<div className="h-64 grid place-items-center text-[13px] muted">Carregando…</div>}>
      <Routes>
        <Route path="/"          element={<Dashboard />} />
        <Route path="/conversas" element={<Inbox bump={bump} />} />
        <Route path="/pedidos"   element={<Orders />} />
        <Route path="/clientes"  element={<Customers />} />
        <Route path="/produtos"  element={<Products />} />
        <Route path="/auditoria" element={can(['admin']) ? <Audit /> : <Navigate to="/" replace />} />
        <Route path="/sistema"   element={<System />} />
        <Route path="/conta"     element={<Account />} />
        <Route path="*"          element={<Navigate to="/" replace />} />
      </Routes>
      </Suspense>
    </AppShell>
  );
}
