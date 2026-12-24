import { byCampaign, inRange, kpis, outstandingBalance, previousRange, safeDiv } from '../../shared/metrics';
import { dayKey, zonedParts } from '../../shared/time';
import { loadSettings, type AppCtx } from '../context';

/**
 * Admin dashboard. KPIs, trends and campaign economics come from the small pre-aggregated
 * daily_stats tab; breakdowns that need raw rows (lost reasons, hours, agents, sources) use the
 * cached tabs. Everything is fetched in ONE batchGet when the cache is cold.
 */
export async function dashboard(ctx: AppCtx, from: string, to: string) {
  const settings = await loadSettings(ctx);
  const tz = settings.timezone;
  const t = await ctx.store.listMany(['daily_stats', 'leads', 'call_logs', 'deals', 'payments', 'users'] as const);
  const prev = previousRange(from, to);
  const cur = t.daily_stats.filter((r) => inRange(r.date, from, to));
  const prv = t.daily_stats.filter((r) => inRange(r.date, prev.from, prev.to));

  // daily series
  const days: string[] = [];
  for (let d = new Date(from + 'T12:00:00Z'); d <= new Date(to + 'T12:00:00Z'); d = new Date(d.getTime() + 86_400_000)) days.push(d.toISOString().slice(0, 10));
  const series = days.map((date) => {
    const rows = cur.filter((r) => r.date === date);
    const s = (f: 'wa_leads' | 'form_leads' | 'manual_leads' | 'revenue' | 'expenses' | 'clicks' | 'calls') => rows.reduce((a, r) => a + r[f], 0);
    return { date, whatsapp: s('wa_leads'), form: s('form_leads'), manual: s('manual_leads'), revenue: Math.round(s('revenue')), expenses: Math.round(s('expenses')), clicks: s('clicks'), calls: s('calls') };
  });

  const leadsInRange = t.leads.filter((l) => inRange(dayKey(l.created_at, tz), from, to));
  const callsInRange = t.call_logs.filter((c) => inRange(dayKey(c.created_at, tz), from, to));

  // funnel (cohort = leads created in range)
  const contacted = leadsInRange.filter((l) => l.last_outcome && !['no_answer', 'wrong_number'].includes(l.last_outcome)).length;
  const called = leadsInRange.filter((l) => l.call_attempts > 0).length;
  const won = leadsInRange.filter((l) => l.stage === 'won').length;
  const k = kpis(cur);
  const funnel = [
    { step: 'WhatsApp clicks', value: k.clicks },
    { step: 'Leads', value: leadsInRange.length },
    { step: 'Called', value: called },
    { step: 'Contacted', value: contacted },
    { step: 'Won', value: won },
  ];

  const lostReasons = new Map<string, number>();
  for (const l of leadsInRange) if (l.stage === 'lost') lostReasons.set(l.lost_reason || 'unknown', (lostReasons.get(l.lost_reason || 'unknown') ?? 0) + 1);

  const byHour = Array.from({ length: 24 }, (_, h) => ({ hour: h, leads: 0 }));
  const byWeekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => ({ day: d, leads: 0 }));
  for (const l of leadsInRange) {
    const z = zonedParts(new Date(l.created_at), tz);
    byHour[z.hour].leads++;
    byWeekday[z.weekday].leads++;
  }

  // per source (needs lead-level data)
  const leadSource = new Map(t.leads.map((l) => [l.code, l.source]));
  const paymentsInRange = t.payments.filter((p) => inRange(dayKey(p.paid_at || p.created_at, tz), from, to));
  const dealsWonInRange = t.deals.filter((d) => d.status === 'won' && d.won_at && inRange(dayKey(d.won_at, tz), from, to));
  const bySource = (['whatsapp', 'form', 'manual', 'revendeur'] as const).map((src) => {
    const leads = leadsInRange.filter((l) => l.source === src).length;
    const wonN = dealsWonInRange.filter((d) => leadSource.get(d.lead_code) === src).length;
    const revenue = paymentsInRange.filter((p) => leadSource.get(p.lead_code) === src).reduce((a, p) => a + p.amount, 0);
    return { source: src, leads, won: wonN, conversion: safeDiv(wonN, leads), revenue };
  });

  // agent leaderboard
  const leaderboard = t.users
    .filter((u) => u.active)
    .map((u) => {
      const calls = callsInRange.filter((c) => c.user_id === u.id);
      const deals = dealsWonInRange.filter((d) => d.user_id === u.id);
      return {
        user_id: u.id,
        name: u.name,
        calls: calls.length,
        contacts: calls.filter((c) => !['no_answer', 'wrong_number'].includes(c.outcome)).length,
        won: deals.length,
        booked: deals.reduce((a, d) => a + d.amount, 0),
        contactRate: safeDiv(calls.filter((c) => !['no_answer', 'wrong_number'].includes(c.outcome)).length, calls.length),
      };
    })
    .filter((r) => r.calls + r.won > 0)
    .sort((a, b) => b.won - a.won || b.booked - a.booked || b.calls - a.calls);

  return {
    range: { from, to, prev },
    kpis: { ...k, outstanding: outstandingBalance(t.deals, t.payments) },
    previous: kpis(prv),
    series,
    funnel,
    lostReasons: [...lostReasons.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
    byHour,
    byWeekday,
    campaigns: byCampaign(cur),
    bySource,
    leaderboard,
    statsUpdatedAt: cur.reduce((m, r) => (r.updated_at > m ? r.updated_at : m), ''),
    currency: settings.currency,
  };
}
