import { createContext, useCallback, useContext, useState } from 'react';
import { CheckCircle2, AlertTriangle, XCircle, Info, X } from 'lucide-react';

type Kind = 'success' | 'error' | 'warning' | 'info';
interface Toast { id: number; kind: Kind; title: string; detail?: string; }

const Ctx = createContext<{ push: (t: Omit<Toast, 'id'>) => void }>(null!);
export const useToast = () => useContext(Ctx);

const style: Record<Kind, { icon: any; ring: string; tint: string }> = {
  success: { icon: CheckCircle2,    ring: 'ring-positive/30', tint: 'text-positive' },
  error:   { icon: XCircle,         ring: 'ring-danger/30',   tint: 'text-danger' },
  warning: { icon: AlertTriangle,   ring: 'ring-caution/30',  tint: 'text-caution' },
  info:    { icon: Info,            ring: 'ring-royal-500/30',tint: 'text-royal-400' },
};

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);

  const push = useCallback((t: Omit<Toast, 'id'>) => {
    const id = Date.now() + Math.random();
    setItems((prev) => [...prev, { ...t, id }]);
    setTimeout(() => setItems((prev) => prev.filter((i) => i.id !== id)), 5200);
  }, []);

  return (
    <Ctx.Provider value={{ push }}>
      {children}
      <div className="fixed bottom-4 right-4 z-[100] flex flex-col gap-2 w-[min(24rem,calc(100vw-2rem))]"
           role="status" aria-live="polite">
        {items.map((t) => {
          const s = style[t.kind]; const Icon = s.icon;
          return (
            <div key={t.id}
                 className={`animate-slide-in surface shadow-lift rounded-xl p-3.5 flex gap-3 ring-1 ${s.ring}`}>
              <Icon size={18} className={`${s.tint} shrink-0 mt-0.5`} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold leading-snug">{t.title}</p>
                {t.detail && <p className="text-xs muted mt-0.5 break-words">{t.detail}</p>}
              </div>
              <button onClick={() => setItems((p) => p.filter((i) => i.id !== t.id))}
                      className="muted hover:text-ink-950 dark:hover:text-white shrink-0"
                      aria-label="Fechar aviso">
                <X size={15} />
              </button>
            </div>
          );
        })}
      </div>
    </Ctx.Provider>
  );
}
