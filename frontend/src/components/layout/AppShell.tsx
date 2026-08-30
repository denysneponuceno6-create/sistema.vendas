import { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import {
  LayoutDashboard, ShoppingBag, MessageSquare, Users, Package, ShieldCheck,
  Settings, Menu, X, Sun, Moon, LogOut, Search, Activity, ChevronDown, Lock,
} from 'lucide-react';
import { useAuth } from '../../lib/auth';
import { useTheme } from '../../lib/theme';
import { Badge, Button, Dot } from '../ui';
import { initials } from '../../lib/format';
import type { User } from '../../lib/auth';

interface Item { to: string; label: string; icon: any; roles?: Array<User['role']>; }

/**
 * O menu lista só o que o backend atende hoje.
 *
 * Itens sem rota atrás (Financeiro, Marketing, Campanhas, Relatórios) ficam
 * fora de propósito: menu que abre tela vazia treina o operador a desconfiar do
 * painel inteiro. Quando o endpoint existir, a entrada aparece aqui.
 */
const NAV: { section: string; items: Item[] }[] = [
  { section: 'Operação', items: [
    { to: '/',           label: 'Visão geral', icon: LayoutDashboard },
    { to: '/conversas',  label: 'Conversas',   icon: MessageSquare },
    { to: '/pedidos',    label: 'Pedidos',     icon: ShoppingBag },
  ]},
  { section: 'Cadastros', items: [
    { to: '/clientes',   label: 'Clientes',    icon: Users },
    { to: '/produtos',   label: 'Produtos',    icon: Package },
  ]},
  { section: 'Administração', items: [
    { to: '/auditoria',  label: 'Auditoria',   icon: ShieldCheck, roles: ['admin'] },
    { to: '/sistema',    label: 'Sistema',     icon: Activity },
    { to: '/conta',      label: 'Conta',       icon: Settings },
  ]},
];

/** Barra inferior no celular: as três telas que se usa o dia inteiro. */
const MOBILE = [
  { to: '/',          label: 'Início',    icon: LayoutDashboard },
  { to: '/conversas', label: 'Conversas', icon: MessageSquare },
  { to: '/pedidos',   label: 'Pedidos',   icon: ShoppingBag },
  { to: '/clientes',  label: 'Clientes',  icon: Users },
];

export default function AppShell({ children, unread = 0, online = true }:
  { children: React.ReactNode; unread?: number; online?: boolean }) {
  const { user, logout, can } = useAuth();
  const { theme, toggle } = useTheme();
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const loc = useLocation();

  useEffect(() => { setOpen(false); setMenu(false); }, [loc.pathname]);

  const greeting = (() => {
    const h = new Date().getHours();
    return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
  })();

  const sidebar = (
    <div className="flex flex-col h-full">
      <div className="h-16 flex items-center gap-2.5 px-5 border-b divider shrink-0">
        <div className="w-8 h-8 rounded-lg bg-royal-500 grid place-items-center shrink-0">
          <MessageSquare size={16} className="text-white" />
        </div>
        <div className="min-w-0 leading-tight">
          <p className="text-[13px] font-semibold truncate">Painel de Vendas</p>
          <p className="text-[11px] muted truncate">WhatsApp Commerce</p>
        </div>
        <button onClick={() => setOpen(false)} className="lg:hidden ml-auto muted p-1" aria-label="Fechar menu">
          <X size={18} />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
        {NAV.map((group) => {
          const items = group.items.filter((i) => !i.roles || can(i.roles));
          if (!items.length) return null;
          return (
            <div key={group.section}>
              <p className="px-3 mb-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-steel-500">
                {group.section}
              </p>
              <ul className="space-y-0.5">
                {items.map((it) => (
                  <li key={it.to}>
                    <NavLink to={it.to} end={it.to === '/'}
                      className={({ isActive }) =>
                        `group flex items-center gap-3 rounded-lg px-3 h-9 text-[13.5px] font-medium transition-colors
                         ${isActive
                           ? 'bg-royal-500/10 text-royal-500 dark:text-royal-300'
                           : 'muted hover:bg-black/[.04] dark:hover:bg-white/[.05] hover:text-ink-950 dark:hover:text-white'}`}>
                      <it.icon size={16.5} className="shrink-0" />
                      <span className="truncate">{it.label}</span>
                      {it.to === '/conversas' && unread > 0 && (
                        <span className="ml-auto min-w-[20px] h-5 px-1.5 rounded-full bg-royal-500 text-white
                                         text-[11px] font-semibold grid place-items-center tabular">
                          {unread > 99 ? '99+' : unread}
                        </span>
                      )}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </nav>

      <div className="p-3 border-t divider shrink-0">
        <div className="flex items-center gap-2 px-2 py-1.5 text-[11.5px] muted">
          <Dot tone={online ? 'positive' : 'caution'} pulse={online} />
          {online ? 'Tempo real conectado' : 'Reconectando…'}
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex">
      <aside className="hidden lg:flex w-64 shrink-0 surface border-y-0 border-l-0 flex-col
                        fixed inset-y-0 left-0 z-30">{sidebar}</aside>

      {open && (
        <div className="lg:hidden fixed inset-0 z-50">
          <div className="absolute inset-0 bg-ink-950/60 backdrop-blur-sm" onClick={() => setOpen(false)} />
          <aside className="relative w-72 h-full surface animate-slide-in">{sidebar}</aside>
        </div>
      )}

      <div className="flex-1 lg:ml-64 flex flex-col min-w-0">
        <header className="h-16 surface border-x-0 border-t-0 sticky top-0 z-20 flex items-center gap-3 px-4 sm:px-6">
          <button onClick={() => setOpen(true)} className="lg:hidden muted p-1.5 -ml-1" aria-label="Abrir menu">
            <Menu size={20} />
          </button>

          <div className="hidden sm:block min-w-0">
            <p className="text-[13.5px] font-semibold truncate">
              {greeting}, {user?.name?.split(' ')[0]}
            </p>
            <p className="text-[11.5px] muted truncate">
              {new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date())}
            </p>
          </div>

          <div className="flex-1" />

          <Button variant="ghost" size="sm" onClick={toggle} className="!px-2"
                  aria-label={theme === 'dark' ? 'Usar tema claro' : 'Usar tema escuro'}>
            {theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
          </Button>

          <div className="relative">
            <button onClick={() => setMenu((m) => !m)}
              className="flex items-center gap-2 rounded-lg pl-1.5 pr-2 h-9
                         hover:bg-black/[.04] dark:hover:bg-white/[.05] transition-colors"
              aria-haspopup="menu" aria-expanded={menu}>
              <span className="w-7 h-7 rounded-full bg-royal-500 text-white grid place-items-center
                               text-[11px] font-semibold shrink-0">
                {initials(user?.name)}
              </span>
              <ChevronDown size={14} className="muted" />
            </button>

            {menu && (
              <>
                <div className="fixed inset-0 z-10" onClick={() => setMenu(false)} />
                <div role="menu" className="absolute right-0 top-11 z-20 w-60 surface rounded-xl shadow-lift
                                            p-1.5 animate-fade-up">
                  <div className="px-3 py-2.5 border-b divider mb-1.5">
                    <p className="text-[13px] font-semibold truncate">{user?.name}</p>
                    <p className="text-[11.5px] muted truncate">{user?.email}</p>
                    <Badge tone="royal" className="mt-2">
                      {user?.role === 'admin' ? 'Administrador' : 'Atendente'}
                    </Badge>
                  </div>
                  <NavLink to="/conta" className="flex items-center gap-2.5 px-3 h-9 rounded-lg text-[13px]
                                                  hover:bg-black/[.04] dark:hover:bg-white/[.05]">
                    <Settings size={15} className="muted" /> Conta e preferências
                  </NavLink>
                  <button onClick={() => void logout()}
                    className="w-full flex items-center gap-2.5 px-3 h-9 rounded-lg text-[13px] text-danger
                               hover:bg-danger/10">
                    <LogOut size={15} /> Sair
                  </button>
                </div>
              </>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 pb-24 lg:pb-6 min-w-0">{children}</main>

        <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 surface border-x-0 border-b-0
                        grid grid-cols-4 pb-[env(safe-area-inset-bottom)]">
          {MOBILE.map((it) => (
            <NavLink key={it.to} to={it.to} end={it.to === '/'}
              className={({ isActive }) =>
                `flex flex-col items-center justify-center gap-1 h-16 text-[10.5px] font-medium relative
                 ${isActive ? 'text-royal-500' : 'muted'}`}>
              <it.icon size={19} />
              {it.label}
              {it.to === '/conversas' && unread > 0 && (
                <span className="absolute top-2.5 right-[22%] w-2 h-2 rounded-full bg-royal-500" />
              )}
            </NavLink>
          ))}
        </nav>
      </div>
    </div>
  );
}

/** Cabeçalho de página. Mantém título, descrição e ações sempre no mesmo lugar. */
export const PageHeader = ({ title, description, actions }:
  { title: string; description?: string; actions?: React.ReactNode }) => (
  <div className="flex flex-wrap items-start justify-between gap-4 mb-5">
    <div className="min-w-0">
      <h1 className="text-xl font-bold tracking-tight">{title}</h1>
      {description && <p className="text-[13.5px] muted mt-1">{description}</p>}
    </div>
    {actions && <div className="flex items-center gap-2 shrink-0">{actions}</div>}
  </div>
);
