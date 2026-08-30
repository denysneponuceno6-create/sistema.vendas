import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api, auth as tokens, post } from './api';

export interface User { id: string; tenantId: string; name: string; email: string; role: 'admin' | 'atendente'; }

interface AuthCtx {
  user: User | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  can: (roles: Array<User['role']>) => boolean;
}

const Ctx = createContext<AuthCtx>(null!);
export const useAuth = () => useContext(Ctx);

/** Encerra a sessão sozinho após inatividade. */
const IDLE_MS = 30 * 60 * 1000;

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const idleTimer = useRef<number>();

  const logout = useCallback(async () => {
    const rt = tokens.getRefreshToken();
    if (rt) await post('/api/auth/logout', { refreshToken: rt }).catch(() => undefined);
    tokens.setAccessToken(null);
    tokens.setRefreshToken(null);
    setUser(null);
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const data = await post<{ accessToken: string; refreshToken: string; user: User }>(
      '/api/auth/login', { email, password },
    );
    tokens.setAccessToken(data.accessToken);
    tokens.setRefreshToken(data.refreshToken);
    setUser(data.user);
  }, []);

  // Restaura a sessão no reload: o access token vive em memória e se perde.
  useEffect(() => {
    (async () => {
      if (!tokens.getRefreshToken()) { setLoading(false); return; }
      try {
        const me = await api<{ user: User }>('/api/auth/me', { method: 'POST' });
        setUser(me.user ?? (me as any));
      } catch { tokens.setRefreshToken(null); }
      finally { setLoading(false); }
    })();
    tokens.onUnauthorized(() => setUser(null));
  }, []);

  // Inatividade. Só arma quando há sessão, para não rodar timer na tela de login.
  useEffect(() => {
    if (!user) return;
    const reset = () => {
      window.clearTimeout(idleTimer.current);
      idleTimer.current = window.setTimeout(() => { void logout(); }, IDLE_MS);
    };
    const events = ['mousedown', 'keydown', 'touchstart', 'visibilitychange'] as const;
    events.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    reset();
    return () => {
      window.clearTimeout(idleTimer.current);
      events.forEach((e) => window.removeEventListener(e, reset));
    };
  }, [user, logout]);

  const value = useMemo<AuthCtx>(() => ({
    user, loading, login, logout,
    can: (roles) => !!user && roles.includes(user.role),
  }), [user, loading, login, logout]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
