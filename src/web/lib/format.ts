let currentTz = 'Africa/Casablanca';
let currentCurrency = 'MAD';
let currentLocale = 'en';

export function configureFormat(opts: { tz?: string; currency?: string; locale?: string }) {
  if (opts.tz) currentTz = opts.tz;
  if (opts.currency) currentCurrency = opts.currency;
  if (opts.locale) currentLocale = opts.locale === 'ar' ? 'ar-MA' : opts.locale === 'fr' ? 'fr-MA' : 'en-GB';
}

export function money(n: number | null | undefined, opts: { compact?: boolean } = {}): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '–';
  return new Intl.NumberFormat(currentLocale, {
    style: 'currency',
    currency: currentCurrency,
    maximumFractionDigits: opts.compact || Math.abs(n) >= 1000 ? 0 : 2,
    notation: opts.compact && Math.abs(n) >= 10000 ? 'compact' : 'standard',
  }).format(n);
}

export function num(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '–';
  return new Intl.NumberFormat(currentLocale, { maximumFractionDigits: 1 }).format(n);
}

export function pct(n: number | null | undefined, digits = 1): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '–';
  return `${(n * 100).toFixed(digits)}%`;
}

export function ratio(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '–';
  return `${n.toFixed(2)}×`;
}

export function dateTime(iso: string | null | undefined): string {
  if (!iso) return '–';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '–';
  return new Intl.DateTimeFormat(currentLocale, { timeZone: currentTz, day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(d);
}

export function dateOnly(iso: string | null | undefined): string {
  if (!iso) return '–';
  const d = new Date(iso.length === 10 ? iso + 'T12:00:00Z' : iso);
  if (Number.isNaN(d.getTime())) return '–';
  return new Intl.DateTimeFormat(currentLocale, { timeZone: currentTz, day: '2-digit', month: 'short', year: 'numeric' }).format(d);
}

export function timeOnly(iso: string): string {
  return new Intl.DateTimeFormat(currentLocale, { timeZone: currentTz, hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}

/** "in 2 h", "3 d ago" */
export function relative(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return '–';
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '–';
  const diff = t - now;
  const abs = Math.abs(diff);
  const rtf = new Intl.RelativeTimeFormat(currentLocale, { numeric: 'auto', style: 'short' });
  if (abs < 60_000) return rtf.format(0, 'minute');
  if (abs < 3_600_000) return rtf.format(Math.round(diff / 60_000), 'minute');
  if (abs < 86_400_000) return rtf.format(Math.round(diff / 3_600_000), 'hour');
  if (abs < 30 * 86_400_000) return rtf.format(Math.round(diff / 86_400_000), 'day');
  return dateOnly(iso);
}

/** Value for <input type="datetime-local"> in the org timezone. */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: currentTz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const p: Record<string, string> = {};
  for (const x of parts) p[x.type] = x.value;
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** <input type="datetime-local"> value (org timezone) -> ISO UTC */
export function fromLocalInput(v: string): string | null {
  if (!v) return null;
  const [date, time] = v.split('T');
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = (time ?? '00:00').split(':').map(Number);
  const guess = Date.UTC(y, m - 1, d, hh, mm);
  const off = tzOffset(new Date(guess));
  return new Date(guess - off).toISOString();
}

function tzOffset(date: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: currentTz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(date);
  const p: Record<string, number> = {};
  for (const x of parts) p[x.type] = Number(x.value);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second) - Math.floor(date.getTime() / 1000) * 1000;
}

export function todayKey(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: currentTz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

export function getTz(): string {
  return currentTz;
}
