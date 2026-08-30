/**
 * Cliente HTTP.
 *
 * O access token vive só em memória — não em localStorage. Token em
 * localStorage é legível por qualquer script injetado na página, e um XSS vira
 * sequestro de sessão permanente. O refresh token fica em localStorage porque
 * precisa sobreviver ao reload; se o backend passar a emiti-lo em cookie
 * HttpOnly, basta apagar as duas linhas marcadas abaixo.
 */

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public correlationId?: string,
    public payload?: unknown,
  ) { super(message); }
}

const REFRESH_KEY = 'wc.refresh';

let accessToken: string | null = null;
let refreshing: Promise<string | null> | null = null;
let onUnauthorized: (() => void) | null = null;

export const auth = {
  setAccessToken: (t: string | null) => { accessToken = t; },
  getAccessToken: () => accessToken,
  setRefreshToken: (t: string | null) =>
    t ? localStorage.setItem(REFRESH_KEY, t) : localStorage.removeItem(REFRESH_KEY), // ← cookie HttpOnly
  getRefreshToken: () => localStorage.getItem(REFRESH_KEY),                          // ← cookie HttpOnly
  onUnauthorized: (fn: () => void) => { onUnauthorized = fn; },
};

async function parse(res: Response) {
  const text = await res.text();
  if (!text) return null;
  try { return JSON.parse(text); } catch { return text; }
}

async function refreshAccessToken(): Promise<string | null> {
  // Uma renovação por vez: cinco requisições que tomam 401 juntas não devem
  // disparar cinco refreshes e invalidar umas às outras na rotação de token.
  if (refreshing) return refreshing;
  const token = auth.getRefreshToken();
  if (!token) return null;

  refreshing = (async () => {
    try {
      const res = await fetch('/api/auth/refresh', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: token }),
      });
      if (!res.ok) { auth.setRefreshToken(null); return null; }
      const data = await parse(res);
      accessToken = data?.accessToken ?? null;
      if (data?.refreshToken) auth.setRefreshToken(data.refreshToken);
      return accessToken;
    } catch { return null; }
    finally { refreshing = null; }
  })();

  return refreshing;
}

export async function api<T = any>(
  path: string,
  init: RequestInit & { retry?: boolean } = {},
): Promise<T> {
  const { retry = true, ...rest } = init;
  const headers = new Headers(rest.headers);
  if (!headers.has('Content-Type') && rest.body) headers.set('Content-Type', 'application/json');
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);

  const res = await fetch(path.startsWith('/') ? path : `/api/${path}`, { ...rest, headers });

  if (res.status === 401 && retry) {
    const fresh = await refreshAccessToken();
    if (fresh) return api<T>(path, { ...init, retry: false });
    onUnauthorized?.();
    throw new ApiError(401, 'Sessão expirada. Entre novamente.');
  }

  const data = await parse(res);
  if (!res.ok) {
    const msg = (data && typeof data === 'object' && 'message' in data && (data as any).message) || `Erro ${res.status}`;
    throw new ApiError(res.status, Array.isArray(msg) ? msg.join(', ') : String(msg), (data as any)?.correlationId, data);
  }
  return data as T;
}

export const get  = <T,>(p: string) => api<T>(p);
export const post = <T,>(p: string, body?: unknown) => api<T>(p, { method: 'POST', body: body ? JSON.stringify(body) : undefined });
export const patch= <T,>(p: string, body?: unknown) => api<T>(p, { method: 'PATCH', body: body ? JSON.stringify(body) : undefined });
export const del  = <T,>(p: string) => api<T>(p, { method: 'DELETE' });

/**
 * SSE com header de autorização.
 *
 * EventSource não permite headers customizados, então mandar o token viraria
 * query string — e query string vaza em log de proxy e histórico. Ler o corpo
 * como stream resolve sem afrouxar o guard do backend.
 */
export function subscribeRealtime(
  onEvent: (e: any) => void,
  onOpen?: (open: boolean) => void,
): () => void {
  const ctrl = new AbortController();
  let stopped = false;

  (async function loop(backoff = 1000) {
    while (!stopped) {
      try {
        const res = await fetch('/api/realtime', {
          headers: { Authorization: `Bearer ${accessToken ?? ''}`, Accept: 'text/event-stream' },
          signal: ctrl.signal,
        });
        if (res.status === 401) { await refreshAccessToken(); throw new Error('reauth'); }
        if (!res.body) throw new Error('sem corpo');
        // Conectado assim que o stream abre. Esperar o primeiro heartbeat
        // deixaria "Reconectando…" na tela por 25 segundos após cada login.
        onOpen?.(true);

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        backoff = 1000;

        while (!stopped) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() ?? '';
          for (const frame of frames) {
            const line = frame.split('\n').find((l) => l.startsWith('data:'));
            if (!line) continue;
            try { onEvent(JSON.parse(line.slice(5).trim())); } catch { /* frame parcial */ }
          }
        }
      } catch {
        onOpen?.(false);
        if (stopped) return;
        await new Promise((r) => setTimeout(r, backoff));
        backoff = Math.min(backoff * 2, 30000);
      }
    }
  })();

  return () => { stopped = true; ctrl.abort(); };
}
