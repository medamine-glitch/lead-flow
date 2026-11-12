/**
 * WhatsApp click tracking. A click is NOT a lead: nothing is written to Sheets.
 * One KV write per click: `click:<CODE>` (TTL 48 h) whose metadata {d: day, c: campaign} lets the
 * cron count clicks per day/campaign with KV list (no separate counter writes, KV free tier = 1k writes/day).
 */
import { randomCode } from '../../shared/ids';
import { NO_CAMPAIGN, statId } from '../../shared/metrics';
import type { Tracking } from '../../shared/schemas';
import { dayKey } from '../../shared/time';

export const CLICK_TTL_SECONDS = 48 * 3600;

export interface ClickRecord extends Partial<Tracking> {
  code: string;
  country: string;
  ts: string;
}

export async function createClick(kv: KVNamespace, tracking: Partial<Tracking>, country: string, now: Date, tz: string): Promise<ClickRecord> {
  let code = '';
  for (let i = 0; i < 5; i++) {
    const c = randomCode(5);
    if (!(await kv.get(`click:${c}`))) {
      code = c;
      break;
    }
  }
  if (!code) throw new Error('could not allocate click code');
  const rec: ClickRecord = { ...tracking, code, country, ts: now.toISOString() };
  const campaign = tracking.campaign || tracking.utm_campaign || '';
  await kv.put(`click:${code}`, JSON.stringify(rec), { expirationTtl: CLICK_TTL_SECONDS, metadata: { d: dayKey(now, tz), c: campaign, t: Math.floor(now.getTime() / 1000) } });
  return rec;
}

export async function getClick(kv: KVNamespace, code: string): Promise<ClickRecord | null> {
  return (await kv.get(`click:${code}`, 'json')) as ClickRecord | null;
}

/** Click counts per statId(day, campaign), from KV list metadata. Pages of 1000 keys. */
export async function countClicks(kv: KVNamespace): Promise<{ counts: Record<string, number>; days: Set<string> }> {
  const counts: Record<string, number> = {};
  const days = new Set<string>();
  let cursor: string | undefined;
  do {
    const page = await kv.list<{ d: string; c: string; t?: number }>({ prefix: 'click:', cursor });
    for (const k of page.keys) {
      if (!k.metadata) continue;
      const id = statId(k.metadata.d, k.metadata.c || NO_CAMPAIGN);
      counts[id] = (counts[id] ?? 0) + 1;
      days.add(k.metadata.d);
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return { counts, days };
}

/**
 * Best-effort attribution when a message arrives WITHOUT a code (visitor deleted it): if every click
 * of the last `windowMin` minutes belongs to the same campaign, return the most recent one (flagged
 * "guessed" by the caller). Ambiguous => null.
 */
export async function guessRecentClick(kv: KVNamespace, now: Date, windowMin = 10): Promise<ClickRecord | null> {
  const since = Math.floor(now.getTime() / 1000) - windowMin * 60;
  const page = await kv.list<{ d: string; c: string; t?: number }>({ prefix: 'click:' });
  const recent = page.keys.filter((k) => (k.metadata?.t ?? 0) >= since);
  if (recent.length === 0) return null;
  const campaigns = new Set(recent.map((k) => k.metadata?.c ?? ''));
  if (campaigns.size !== 1 || [...campaigns][0] === '') return null;
  recent.sort((a, b) => (b.metadata?.t ?? 0) - (a.metadata?.t ?? 0));
  return getClick(kv, recent[0].name.slice(6));
}

export function buildWhatsappUrl(number: string, prefill: string, code: string | null): string {
  const digits = number.replace(/\D/g, '');
  const text = code ? (prefill.includes('[#CODE]') ? prefill.replace('[#CODE]', `[#${code}]`) : `${prefill} [#${code}]`) : prefill.replace(/\s*\[#CODE\]/, '');
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
}
