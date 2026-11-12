import { buildDailyStats, statId } from '../../shared/metrics';
import { addDays, dayKey } from '../../shared/time';
import type { DailyStat } from '../../shared/types';
import { loadSettings, type AppCtx } from '../context';
import { Batch } from '../store/Store';
import { countClicks } from './clicks';

const NUM_FIELDS = ['clicks', 'wa_leads', 'form_leads', 'manual_leads', 'calls', 'contacts', 'won', 'revenue', 'booked', 'expenses', 'ad_spend'] as const;

/**
 * Recompute daily_stats rows for the last `days` days (or everything with all=true) and write only
 * the rows that changed: one batchGet + one batchUpdate.
 * Clicks live in KV for 48 h, so only today/yesterday click counts are authoritative; older days keep
 * the value already stored in the sheet.
 */
export async function refreshDailyStats(ctx: AppCtx, opts: { days?: number; all?: boolean } = {}): Promise<number> {
  const settings = await loadSettings(ctx);
  const tz = settings.timezone;
  const now = ctx.now();
  const t = await ctx.store.listMany(['leads', 'call_logs', 'deals', 'payments', 'expenses', 'daily_stats'] as const);
  const { counts } = await countClicks(ctx.env, now);
  const today = dayKey(now, tz);
  const yesterday = dayKey(addDays(now, -1), tz);
  const clickDays = new Set([today, yesterday]);

  let only: Set<string> | undefined;
  if (!opts.all) {
    only = new Set<string>();
    for (let i = 0; i < (opts.days ?? 35); i++) only.add(dayKey(addDays(now, -i), tz));
  }
  const clicks: Record<string, number> = {};
  for (const [id, n] of Object.entries(counts)) if (clickDays.has(id.split('|')[0])) clicks[id] = n;

  const computed = buildDailyStats({ leads: t.leads, callLogs: t.call_logs, deals: t.deals, payments: t.payments, expenses: t.expenses, clicks }, tz, only);
  const existing = new Map(t.daily_stats.map((r) => [r.id, r]));
  const seen = new Set<string>();
  const nowIso = now.toISOString();
  const b = new Batch(ctx.store);

  for (const row of computed) {
    seen.add(row.id);
    const prev = existing.get(row.id);
    if (prev && !clickDays.has(row.date)) row.clicks = Math.max(row.clicks, prev.clicks); // keep frozen click counts
    if (!prev) b.append('daily_stats', { ...row, updated_at: nowIso });
    else if (NUM_FIELDS.some((f) => prev[f] !== row[f])) b.update('daily_stats', row.id, { ...pick(row), updated_at: nowIso });
  }
  // rows that no longer have data in the recomputed window (e.g. a lead moved campaign): zero them, keep clicks
  for (const prev of t.daily_stats) {
    if (seen.has(prev.id) || (only && !only.has(prev.date))) continue;
    const keepClicks = clickDays.has(prev.date) ? clicks[statId(prev.date, prev.campaign)] ?? 0 : prev.clicks;
    const zero = { clicks: keepClicks, wa_leads: 0, form_leads: 0, manual_leads: 0, calls: 0, contacts: 0, won: 0, revenue: 0, booked: 0, expenses: 0, ad_spend: 0 };
    if (NUM_FIELDS.some((f) => prev[f] !== zero[f])) b.update('daily_stats', prev.id, { ...zero, updated_at: nowIso });
  }
  const n = b.size;
  await b.commit();
  return n;
}

function pick(r: Omit<DailyStat, 'updated_at'>): Partial<DailyStat> {
  const out: Partial<DailyStat> = {};
  for (const f of NUM_FIELDS) out[f] = r[f];
  return out;
}
