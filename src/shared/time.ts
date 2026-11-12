/** Timezone helpers without external libraries (Intl based, DST-safe). */

export interface ZonedParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
  second: number;
  weekday: number; // 0 = Sunday
}

const dtfCache = new Map<string, Intl.DateTimeFormat>();
function dtf(tz: string): Intl.DateTimeFormat {
  let f = dtfCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
    });
    dtfCache.set(tz, f);
  }
  return f;
}

const WD: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

export function zonedParts(date: Date, tz: string): ZonedParts {
  const p: Record<string, string> = {};
  for (const part of dtf(tz).formatToParts(date)) p[part.type] = part.value;
  return {
    year: Number(p.year),
    month: Number(p.month),
    day: Number(p.day),
    hour: Number(p.hour) % 24,
    minute: Number(p.minute),
    second: Number(p.second),
    weekday: WD[p.weekday] ?? 0,
  };
}

/** Offset (ms) of tz from UTC at the given instant. */
export function tzOffsetMs(date: Date, tz: string): number {
  const z = zonedParts(date, tz);
  const asUtc = Date.UTC(z.year, z.month - 1, z.day, z.hour, z.minute, z.second);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** Wall-clock time in tz -> UTC Date. */
export function zonedToUtc(year: number, month: number, day: number, hour: number, minute: number, tz: string): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  let off = tzOffsetMs(new Date(guess), tz);
  let result = guess - off;
  const off2 = tzOffsetMs(new Date(result), tz);
  if (off2 !== off) {
    off = off2;
    result = guess - off;
  }
  return new Date(result);
}

/** YYYY-MM-DD in the given timezone. */
export function dayKey(date: Date | string, tz: string): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  const z = zonedParts(d, tz);
  return `${z.year}-${String(z.month).padStart(2, '0')}-${String(z.day).padStart(2, '0')}`;
}

export function parseHM(hm: string): { h: number; m: number } {
  const [h, m] = hm.split(':').map(Number);
  return { h: h || 0, m: m || 0 };
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000);
}

export function addMinutes(date: Date, minutes: number): Date {
  return new Date(date.getTime() + minutes * 60_000);
}

/** Minutes since midnight in tz. */
export function minutesOfDay(date: Date, tz: string): number {
  const z = zonedParts(date, tz);
  return z.hour * 60 + z.minute;
}

/** Is the instant within [start, end) wall-clock window (window may wrap midnight). */
export function inWindow(date: Date, tz: string, start: string, end: string): boolean {
  const m = minutesOfDay(date, tz);
  const s = parseHM(start);
  const e = parseHM(end);
  const sm = s.h * 60 + s.m;
  const em = e.h * 60 + e.m;
  if (sm === em) return false;
  return sm < em ? m >= sm && m < em : m >= sm || m < em;
}

/** Start of the day (00:00) in tz, as UTC Date. */
export function startOfZonedDay(date: Date, tz: string): Date {
  const z = zonedParts(date, tz);
  return zonedToUtc(z.year, z.month, z.day, 0, 0, tz);
}
