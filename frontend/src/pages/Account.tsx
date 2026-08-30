import { Moon, Sun, LogOut, Shield, Clock, Info } from 'lucide-react';
import { Badge, Button, Card } from '../components/ui';
import { PageHeader } from '../components/layout/AppShell';
import { useAuth } from '../lib/auth';
import { useTheme } from '../lib/theme';
import { initials } from '../lib/format';

export default function Account() {
  const { user, logout } = useAuth();
  const { theme, toggle } = useTheme();

  return (
    <>
      <PageHeader title="Conta" description="Seus dados e preferências." />

      <div className="grid lg:grid-cols-3 gap-4">
        <Card className="p-5 lg:col-span-2">
          <div className="flex items-center gap-4">
            <span className="w-14 h-14 rounded-full bg-royal-500 text-white grid place-items-center
                             text-base font-semibold shrink-0">{initials(user?.name)}</span>
            <div className="min-w-0">
              <p className="font-semibold truncate">{user?.name}</p>
              <p className="text-[13px] muted truncate">{user?.email}</p>
              <Badge tone="royal" className="mt-2">
                {user?.role === 'admin' ? 'Administrador' : 'Atendente'}
              </Badge>
            </div>
          </div>

          <div className="mt-5 pt-5 border-t divider space-y-3 text-[13px]">
            <p className="muted">
              {user?.role === 'admin'
                ? 'Você pode criar e editar produtos, alterar preços, registrar estornos e reativar contatos bloqueados.'
                : 'Você atende conversas, monta carrinho e acompanha pedidos. Estorno e alteração de preço ficam com um administrador.'}
            </p>
          </div>
        </Card>

        <Card className="p-5">
          <h2 className="text-sm font-semibold mb-4">Aparência</h2>
          <button onClick={toggle}
            className="w-full flex items-center gap-3 surface-2 rounded-lg p-3 text-left
                       hover:bg-black/[.03] dark:hover:bg-white/[.05] transition-colors">
            <span className="w-9 h-9 rounded-lg bg-royal-500/10 text-royal-500 dark:text-royal-300
                             grid place-items-center shrink-0">
              {theme === 'dark' ? <Moon size={16} /> : <Sun size={16} />}
            </span>
            <div className="min-w-0">
              <p className="text-[13px] font-medium">{theme === 'dark' ? 'Tema escuro' : 'Tema claro'}</p>
              <p className="text-[11.5px] muted">Toque para alternar</p>
            </div>
          </button>
        </Card>
      </div>

      <Card className="p-5 mt-4">
        <h2 className="text-sm font-semibold mb-4">Sessão</h2>
        <ul className="space-y-3.5">
          <li className="flex gap-3">
            <Shield size={16} className="muted shrink-0 mt-0.5" />
            <div>
              <p className="text-[13px] font-medium">Token guardado só na memória</p>
              <p className="text-[12.5px] muted mt-0.5 leading-snug">
                O token de acesso não fica salvo no navegador. Fechar a aba encerra o acesso
                imediato — a sessão é retomada pelo token de renovação.
              </p>
            </div>
          </li>
          <li className="flex gap-3">
            <Clock size={16} className="muted shrink-0 mt-0.5" />
            <div>
              <p className="text-[13px] font-medium">Encerramento por inatividade</p>
              <p className="text-[12.5px] muted mt-0.5 leading-snug">
                Trinta minutos sem uso e o painel desconecta sozinho.
              </p>
            </div>
          </li>
        </ul>

        <div className="mt-5 pt-5 border-t divider">
          <Button variant="danger" size="sm" icon={<LogOut size={14} />} onClick={() => void logout()}>
            Sair desta conta
          </Button>
        </div>
      </Card>

      <Card className="p-4 mt-4">
        <div className="flex gap-3">
          <Info size={16} className="muted shrink-0 mt-0.5" />
          <p className="text-[12.5px] muted leading-relaxed">
            Autenticação em duas etapas, listagem de dispositivos e revogação de sessões ainda não
            existem no servidor. Quando essas rotas forem criadas, os controles aparecem nesta tela —
            mostrá-los antes disso daria uma sensação de proteção que não existe.
          </p>
        </div>
      </Card>
    </>
  );
}
