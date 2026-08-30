/**
 * O backend serializa BIGINT como STRING (ver src/db/pg-types.ts) para não
 * perder precisão em JavaScript. Todo valor monetário chega como '4990'.
 * Converter aqui, num lugar só, evita repetir Number() em cada tela — e evita
 * o bug silencioso de '4990' + '1000' virar '49901000'.
 */
export const centsToBRL = (cents: string | number | null | undefined): string =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' })
    .format(Number(cents ?? 0) / 100);

export const compactBRL = (cents: string | number | null | undefined): string => {
  const v = Number(cents ?? 0) / 100;
  if (Math.abs(v) >= 1000)
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', notation: 'compact', maximumFractionDigits: 1 }).format(v);
  return centsToBRL(cents);
};

export const phoneBR = (e164: string | null | undefined): string => {
  if (!e164) return '—';
  const d = e164.replace(/\D/g, '');
  if (d.length === 13 && d.startsWith('55')) return `(${d.slice(2, 4)}) ${d.slice(4, 9)}-${d.slice(9)}`;
  if (d.length === 12 && d.startsWith('55')) return `(${d.slice(2, 4)}) ${d.slice(4, 8)}-${d.slice(8)}`;
  return e164;
};

const dt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', ...o });
export const formatDate = (v?: string | Date | null) => (v ? dt({ dateStyle: 'short' }).format(new Date(v)) : '—');
export const formatDateTime = (v?: string | Date | null) => (v ? dt({ dateStyle: 'short', timeStyle: 'short' }).format(new Date(v)) : '—');
export const formatTime = (v?: string | Date | null) => (v ? dt({ timeStyle: 'short' }).format(new Date(v)) : '');

/** "há 3 min" — em inbox, tempo relativo lê mais rápido que horário absoluto. */
export function timeAgo(v?: string | Date | null): string {
  if (!v) return '—';
  const diff = Date.now() - new Date(v).getTime();
  const min = Math.floor(diff / 60000);
  if (min < 1) return 'agora';
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.floor(h / 24);
  if (d < 7) return `há ${d} d`;
  return formatDate(v);
}

/** Quanto resta da janela de 24h da Meta. Depois dela, só template aprovado sai. */
export function serviceWindow(expiresAt?: string | null): { open: boolean; label: string; urgent: boolean } {
  if (!expiresAt) return { open: false, label: 'Janela fechada', urgent: false };
  const ms = new Date(expiresAt).getTime() - Date.now();
  if (ms <= 0) return { open: false, label: 'Janela fechada', urgent: false };
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  return { open: true, label: h > 0 ? `${h}h ${m}min restantes` : `${m}min restantes`, urgent: h < 2 };
}

export const initials = (name?: string | null, fallback = '?') =>
  (name?.trim().split(/\s+/).slice(0, 2).map((p) => p[0]).join('').toUpperCase()) || fallback;
