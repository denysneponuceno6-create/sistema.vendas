import { forwardRef, useEffect } from 'react';
import { Loader2, X, Inbox as InboxIcon } from 'lucide-react';

/* ─────────────────────────────────────────────── Button */
type BtnVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
const btn: Record<BtnVariant, string> = {
  primary:   'bg-royal-500 text-white hover:bg-royal-600 active:bg-royal-700 shadow-soft',
  secondary: 'surface hover:bg-black/[.03] dark:hover:bg-white/[.05]',
  ghost:     'hover:bg-black/[.05] dark:hover:bg-white/[.07] muted hover:text-ink-950 dark:hover:text-white',
  danger:    'bg-danger text-white hover:brightness-110 shadow-soft',
};

export const Button = forwardRef<HTMLButtonElement, React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: BtnVariant; size?: 'sm' | 'md'; loading?: boolean; icon?: React.ReactNode;
}>(({ variant = 'secondary', size = 'md', loading, icon, children, className = '', disabled, ...p }, ref) => (
  <button ref={ref} disabled={disabled || loading}
    className={`inline-flex items-center justify-center gap-2 rounded-lg font-medium
      transition-colors disabled:opacity-50 disabled:pointer-events-none whitespace-nowrap
      ${size === 'sm' ? 'h-8 px-3 text-[13px]' : 'h-10 px-4 text-sm'} ${btn[variant]} ${className}`} {...p}>
    {loading ? <Loader2 size={15} className="animate-spin" /> : icon}
    {children}
  </button>
));
Button.displayName = 'Button';

/* ─────────────────────────────────────────────── Card */
export const Card = ({ className = '', children, ...p }: React.HTMLAttributes<HTMLDivElement>) => (
  <div className={`surface rounded-xl shadow-soft ${className}`} {...p}>{children}</div>
);

/* ─────────────────────────────────────────────── Badge
   Verde só em confirmação real. Cinza para neutro, âmbar para espera,
   vermelho para falha. A cor é o dado — não a decoração. */
export type Tone = 'neutral' | 'positive' | 'caution' | 'danger' | 'royal';
const tones: Record<Tone, string> = {
  neutral:  'bg-black/[.05] dark:bg-white/[.07] muted',
  positive: 'bg-positive/10 text-positive ring-1 ring-inset ring-positive/25',
  caution:  'bg-caution/10 text-caution ring-1 ring-inset ring-caution/25',
  danger:   'bg-danger/10 text-danger ring-1 ring-inset ring-danger/25',
  royal:    'bg-royal-500/10 text-royal-400 ring-1 ring-inset ring-royal-500/25',
};
export const Badge = ({ tone = 'neutral', children, className = '' }: { tone?: Tone; children: React.ReactNode; className?: string }) => (
  <span className={`inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-[11.5px] font-semibold ${tones[tone]} ${className}`}>
    {children}
  </span>
);

export const Dot = ({ tone = 'neutral', pulse }: { tone?: Tone; pulse?: boolean }) => {
  const c = { neutral: 'bg-steel-400', positive: 'bg-positive', caution: 'bg-caution', danger: 'bg-danger', royal: 'bg-royal-500' }[tone];
  return (
    <span className="relative flex h-2 w-2 shrink-0">
      {pulse && <span className={`absolute inline-flex h-full w-full rounded-full ${c} opacity-60 animate-ping`} />}
      <span className={`relative inline-flex h-2 w-2 rounded-full ${c}`} />
    </span>
  );
};

/* ─────────────────────────────────────────────── Input */
export const Input = forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement> & {
  label?: string; hint?: string; error?: string; icon?: React.ReactNode; trailing?: React.ReactNode;
}>(({ label, hint, error, icon, trailing, className = '', id, ...p }, ref) => {
  const inputId = id || p.name || label?.replace(/\s+/g, '-').toLowerCase();
  return (
    <div className="w-full">
      {label && <label htmlFor={inputId} className="block text-[13px] font-medium mb-1.5">{label}</label>}
      <div className="relative">
        {icon && <span className="absolute left-3 top-1/2 -translate-y-1/2 muted pointer-events-none">{icon}</span>}
        <input ref={ref} id={inputId}
          aria-invalid={!!error} aria-describedby={error ? `${inputId}-err` : undefined}
          className={`w-full h-10 rounded-lg surface-2 px-3 text-sm transition-shadow
            placeholder:text-steel-400 ${icon ? 'pl-9' : ''} ${trailing ? 'pr-10' : ''}
            focus:ring-2 focus:ring-royal-500 focus:border-royal-500 outline-none
            ${error ? 'ring-1 ring-danger' : ''} ${className}`} {...p} />
        {trailing && <span className="absolute right-2 top-1/2 -translate-y-1/2">{trailing}</span>}
      </div>
      {error   && <p id={`${inputId}-err`} className="text-xs text-danger mt-1.5">{error}</p>}
      {!error && hint && <p className="text-xs muted mt-1.5">{hint}</p>}
    </div>
  );
});
Input.displayName = 'Input';

export const Select = forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement> & { label?: string }>(
  ({ label, className = '', id, children, ...p }, ref) => (
    <div className="w-full">
      {label && <label htmlFor={id} className="block text-[13px] font-medium mb-1.5">{label}</label>}
      <select ref={ref} id={id}
        className={`w-full h-10 rounded-lg surface-2 px-3 text-sm outline-none
          focus:ring-2 focus:ring-royal-500 ${className}`} {...p}>{children}</select>
    </div>
  ),
);
Select.displayName = 'Select';

/* ─────────────────────────────────────────────── Modal */
export function Modal({ open, onClose, title, subtitle, children, footer, wide }: {
  open: boolean; onClose: () => void; title: string; subtitle?: string;
  children: React.ReactNode; footer?: React.ReactNode; wide?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="absolute inset-0 bg-ink-950/60 backdrop-blur-sm" onClick={onClose} />
      <div role="dialog" aria-modal="true" aria-label={title}
        className={`relative surface rounded-t-2xl sm:rounded-2xl shadow-lift w-full animate-fade-up
          ${wide ? 'max-w-4xl' : 'max-w-lg'} max-h-[92vh] flex flex-col`}>
        <header className="flex items-start justify-between gap-4 p-5 border-b divider shrink-0">
          <div className="min-w-0">
            <h2 className="text-base font-semibold truncate">{title}</h2>
            {subtitle && <p className="text-[13px] muted mt-0.5 truncate">{subtitle}</p>}
          </div>
          <Button variant="ghost" size="sm" onClick={onClose} aria-label="Fechar" className="!px-2 shrink-0">
            <X size={16} />
          </Button>
        </header>
        <div className="p-5 overflow-y-auto flex-1">{children}</div>
        {footer && <footer className="p-4 border-t divider flex justify-end gap-2 shrink-0">{footer}</footer>}
      </div>
    </div>
  );
}

/* ─────────────────────────────────────────────── Skeleton */
export const Skeleton = ({ className = '' }: { className?: string }) => (
  <div className={`relative overflow-hidden rounded-md bg-black/[.06] dark:bg-white/[.06] ${className}`}>
    <div className="absolute inset-0 -translate-x-full animate-shimmer
                    bg-gradient-to-r from-transparent via-white/25 dark:via-white/[.07] to-transparent" />
  </div>
);

/* ─────────────────────────────────────────────── EmptyState
   Tela vazia é convite para agir, não recado de erro. */
export const EmptyState = ({ icon, title, hint, action }: {
  icon?: React.ReactNode; title: string; hint?: string; action?: React.ReactNode;
}) => (
  <div className="flex flex-col items-center justify-center text-center py-16 px-6">
    <div className="w-12 h-12 rounded-xl surface-2 flex items-center justify-center muted mb-4">
      {icon ?? <InboxIcon size={20} />}
    </div>
    <p className="font-semibold">{title}</p>
    {hint && <p className="text-[13px] muted mt-1 max-w-sm">{hint}</p>}
    {action && <div className="mt-4">{action}</div>}
  </div>
);
