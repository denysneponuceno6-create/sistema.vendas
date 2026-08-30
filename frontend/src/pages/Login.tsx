import { useState, useMemo } from 'react';
import { Eye, EyeOff, Lock, Mail, MessageSquare, ShieldCheck, Zap, ArrowRight } from 'lucide-react';
import { Button, Input } from '../components/ui';
import { useAuth } from '../lib/auth';
import { ApiError } from '../lib/api';

/** Força da senha — indicador, não trava. Só aparece ao digitar. */
function strength(pw: string) {
  let score = 0;
  if (pw.length >= 8) score++;
  if (pw.length >= 12) score++;
  if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score++;
  if (/\d/.test(pw)) score++;
  if (/[^\w\s]/.test(pw)) score++;
  const level = Math.min(score, 4);
  return {
    level,
    label: ['Muito fraca', 'Fraca', 'Razoável', 'Boa', 'Forte'][level],
    tone: ['bg-danger', 'bg-danger', 'bg-caution', 'bg-royal-500', 'bg-positive'][level],
  };
}

export default function Login() {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [remember, setRemember] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [attempts, setAttempts] = useState(0);

  const pw = useMemo(() => strength(password), [password]);
  const locked = attempts >= 5;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (locked) return;
    setBusy(true); setError('');
    try {
      await login(email.trim(), password);
    } catch (err) {
      // Mensagem genérica de propósito: distinguir "e-mail não existe" de
      // "senha errada" entrega ao atacante uma lista de e-mails válidos.
      const status = err instanceof ApiError ? err.status : 0;
      setError(status === 429
        ? 'Muitas tentativas. Aguarde um instante antes de tentar de novo.'
        : 'E-mail ou senha incorretos.');
      setAttempts((a) => a + 1);
    } finally { setBusy(false); }
  }

  return (
    <div className="min-h-screen grid lg:grid-cols-[1.05fr_1fr] bg-white dark:bg-ink-950">
      {/* ── Apresentação. Escondida no celular: ninguém entra pelo marketing. */}
      <aside className="relative hidden lg:flex flex-col justify-between p-12 overflow-hidden
                        bg-ink-950 text-white">
        <div aria-hidden className="absolute -top-32 -right-24 w-[30rem] h-[30rem] rounded-full
                                    bg-royal-600/25 blur-3xl" />
        <div aria-hidden className="absolute -bottom-40 -left-20 w-[26rem] h-[26rem] rounded-full
                                    bg-royal-800/30 blur-3xl" />

        <div className="relative flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-royal-500 grid place-items-center shadow-glow">
            <MessageSquare size={19} className="text-white" />
          </div>
          <div className="leading-tight">
            <p className="font-semibold">Painel de Vendas</p>
            <p className="text-xs text-steel-400">WhatsApp Commerce</p>
          </div>
        </div>

        <div className="relative max-w-lg">
          <h1 className="text-[2.6rem] leading-[1.1] font-bold tracking-tight">
            Do primeiro "oi" à<br />entrega confirmada.
          </h1>
          <p className="mt-5 text-steel-300 leading-relaxed">
            Atendimento, catálogo, pedido, PIX e entrega em um lugar só. A IA conduz
            a conversa, e você entra quando faz diferença.
          </p>

          <ul className="mt-9 space-y-3.5">
            {[
              [Zap,         'A IA sugere, você aprova',    'Nada é enviado ao cliente sem passar por alguém.'],
              [ShieldCheck, 'Pagamento confirmado na fonte','O pedido só avança com a confirmação do gateway.'],
              [MessageSquare,'Entrega uma única vez',       'Webhook repetido não libera produto duas vezes.'],
            ].map(([Icon, title, desc]: any, i) => (
              <li key={i} className="flex gap-3.5">
                <span className="w-8 h-8 rounded-lg bg-white/[.06] grid place-items-center shrink-0 mt-0.5">
                  <Icon size={15} className="text-royal-300" />
                </span>
                <div>
                  <p className="text-sm font-medium">{title}</p>
                  <p className="text-[13px] text-steel-400 leading-snug">{desc}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <p className="relative text-xs text-steel-500">
          Dados tratados conforme a LGPD · Sessões expiram por inatividade
        </p>
      </aside>

      {/* ── Formulário */}
      <main className="flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-sm animate-fade-up">
          <div className="lg:hidden flex items-center gap-3 mb-8">
            <div className="w-10 h-10 rounded-xl bg-royal-500 grid place-items-center">
              <MessageSquare size={19} className="text-white" />
            </div>
            <p className="font-semibold">Painel de Vendas</p>
          </div>

          <h2 className="text-2xl font-bold tracking-tight">Entrar</h2>
          <p className="text-sm muted mt-1.5">Use as credenciais da sua conta.</p>

          <form onSubmit={submit} className="mt-7 space-y-4" noValidate>
            <Input label="E-mail" name="email" type="email" autoComplete="username" required
              placeholder="voce@empresa.com" icon={<Mail size={15} />}
              value={email} onChange={(e) => setEmail(e.target.value)} disabled={busy || locked} />

            <div>
              <Input label="Senha" name="password" type={show ? 'text' : 'password'}
                autoComplete="current-password" required placeholder="••••••••"
                icon={<Lock size={15} />} value={password}
                onChange={(e) => setPassword(e.target.value)} disabled={busy || locked}
                trailing={
                  <button type="button" onClick={() => setShow((s) => !s)}
                    className="p-1.5 muted hover:text-ink-950 dark:hover:text-white rounded"
                    aria-label={show ? 'Ocultar senha' : 'Mostrar senha'}>
                    {show ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                } />
              {password && (
                <div className="mt-2 flex items-center gap-2">
                  <div className="flex-1 h-1 rounded-full bg-black/[.08] dark:bg-white/[.08] overflow-hidden">
                    <div className={`h-full rounded-full transition-all duration-300 ${pw.tone}`}
                         style={{ width: `${((pw.level + 1) / 5) * 100}%` }} />
                  </div>
                  <span className="text-[11px] muted w-20 text-right">{pw.label}</span>
                </div>
              )}
            </div>

            {error && (
              <p role="alert" className="text-[13px] text-danger bg-danger/[.08] ring-1 ring-danger/20
                                         rounded-lg px-3 py-2.5">{error}</p>
            )}
            {locked && (
              <p role="alert" className="text-[13px] text-caution bg-caution/[.08] ring-1 ring-caution/20
                                         rounded-lg px-3 py-2.5">
                Muitas tentativas seguidas. Recarregue a página para tentar novamente.
              </p>
            )}

            <div className="flex items-center justify-between pt-1">
              <label className="flex items-center gap-2 text-[13px] cursor-pointer select-none">
                <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)}
                  className="w-4 h-4 rounded border-steel-400 text-royal-500 focus:ring-royal-500" />
                Manter conectado
              </label>
              <button type="button" className="text-[13px] text-royal-500 hover:text-royal-400 font-medium"
                onClick={() => alert('Recuperação de senha ainda não está disponível. Peça a um administrador para redefinir.')}>
                Esqueci a senha
              </button>
            </div>

            <Button type="submit" variant="primary" loading={busy} disabled={locked}
              className="w-full" icon={!busy ? <ArrowRight size={16} /> : undefined}>
              Entrar
            </Button>
          </form>

          <p className="text-xs muted mt-8 text-center leading-relaxed max-w-xs mx-auto">
            Contas são criadas por um administrador. Se você ainda não tem acesso,
            fale com quem cuida do painel.
          </p>
        </div>
      </main>
    </div>
  );
}
