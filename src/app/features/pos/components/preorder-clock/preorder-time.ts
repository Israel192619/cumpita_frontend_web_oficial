const BOLIVIA = 'America/La_Paz';
const localClock = new Intl.DateTimeFormat('en-CA', {
  timeZone: BOLIVIA, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
const localDateLabel = new Intl.DateTimeFormat('es-BO', {
  timeZone: BOLIVIA, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
});

export const PREORDER_SHORTCUTS = [15, 20, 30] as const;
export const DEFAULT_PREORDER_DELAY = 20;
export type PreorderDelay = typeof PREORDER_SHORTCUTS[number];

export function twoDigits(value: number): string {
  return String(value).padStart(2, '0');
}

export function preorderLocalTime(date: Date): string {
  const parts = Object.fromEntries(localClock.formatToParts(date).map(part => [part.type, part.value]));
  return `${parts['year']}-${parts['month']}-${parts['day']}T${parts['hour']}:${parts['minute']}:${parts['second']}`;
}

export function normalizePreorderTime(value: string | null | undefined): string | null {
  if (!value?.trim()) return null;
  const raw = value.trim();
  const local = /^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(raw);
  if (local) {
    return `${local[1]}T${local[2].padStart(2, '0')}:${local[3]}:${local[4] ?? '00'}`;
  }
  if (!/(?:Z|[+-]\d{2}:?\d{2})$/.test(raw)) return null;
  const instant = new Date(raw);
  return Number.isNaN(instant.getTime()) ? null : preorderLocalTime(instant);
}

export function preorderInMinutes(minutes: PreorderDelay, now = new Date()): string {
  return preorderLocalTime(new Date(now.getTime() + minutes * 60_000)).slice(0, 16) + ':00';
}

export function preorderDateLabel(value: string, today = preorderLocalTime(new Date()).slice(0, 10)): string {
  const date = new Date(`${value}T12:00:00-04:00`);
  const diff = (date.getTime() - Date.parse(`${today}T12:00:00-04:00`)) / 86_400_000;
  if (diff === 0) return 'Hoy';
  if (diff === 1) return 'Mañana';
  if (diff === -1) return 'Ayer';
  return Number.isFinite(date.getTime()) ? localDateLabel.format(date) : value;
}

export function preorderTimeError(value: string, now: string): string {
  if (value <= now) return 'Elige una fecha y hora futuras.';
  if (Number(value.slice(11, 13)) < 6) return 'Elige una hora a partir de las 6:00 a. m.';
  return '';
}

export function inferPreorderHour(date: string, hour: number, minute: number, currentHour: number, now: string): number {
  const base = hour % 12;
  const candidates = [base, base + 12].filter(candidate =>
    !preorderTimeError(`${date}T${twoDigits(candidate)}:${twoDigits(minute)}:00`, now)
  );
  if (candidates.length === 1) return candidates[0];
  // Cuando ambos horarios son posibles, conserva el período que muestra el reloj.
  return base + (currentHour >= 12 ? 12 : 0);
}
