import { inRange, safeDiv } from '../../shared/metrics';
import { dayKey } from '../../shared/time';
import { loadSettings, type AppCtx } from '../context';
import { notFound } from '../lib/http';

/** Outcomes that mean nobody was reached (same rule as the dashboard leaderboard). */
const NOT_CONTACTED = ['no_answer', 'wrong_number'];
const MAX_CALLS = 1000;

/**
 * One agent's work for the admin (Team › agent): calls and their outcomes in the period, the leads
 * assigned to them by stage, deals won, follow-ups still open, and the detailed call log.
 */
export async function agentStats(ctx: AppCtx, userId: string, from: string, to: string) {
  const settings = await loadSettings(ctx);
  const tz = settings.timezone;
  const t = await ctx.store.listMany(['users', 'leads', 'call_logs', 'deals', 'reminders', 'notes'] as const);
  const user = t.users.find((u) => u.id === userId);
  if (!user) throw notFound('user not found');

  const leadByCode = new Map(t.leads.map((l) => [l.code, l]));
  const calls = t.call_logs
    .filter((c) => c.user_id === userId && inRange(dayKey(c.created_at, tz), from, to))
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  const contacts = calls.filter((c) => !NOT_CONTACTED.includes(c.outcome)).length;

  const outcomes = new Map<string, number>();
  for (const c of calls) outcomes.set(c.outcome || 'none', (outcomes.get(c.outcome || 'none') ?? 0) + 1);

  const days: { date: string; calls: number; contacts: number }[] = [];
  const span = (Date.parse(to + 'T12:00:00Z') - Date.parse(from + 'T12:00:00Z')) / 86_400_000;
  if (span <= 120) {
    const byDay = new Map<string, { calls: number; contacts: number }>();
    for (const c of calls) {
      const d = dayKey(c.created_at, tz);
      const v = byDay.get(d) ?? { calls: 0, contacts: 0 };
      v.calls++;
      if (!NOT_CONTACTED.includes(c.outcome)) v.contacts++;
      byDay.set(d, v);
    }
    for (let d = new Date(from + 'T12:00:00Z'); d <= new Date(to + 'T12:00:00Z'); d = new Date(d.getTime() + 86_400_000)) {
      const k = d.toISOString().slice(0, 10);
      days.push({ date: k, ...(byDay.get(k) ?? { calls: 0, contacts: 0 }) });
    }
  }

  const assigned = t.leads.filter((l) => l.assigned_to === userId && !l.archived);
  const byStage = new Map<string, number>();
  for (const l of assigned) byStage.set(l.stage, (byStage.get(l.stage) ?? 0) + 1);

  const won = t.deals.filter((d) => d.user_id === userId && d.status === 'won' && d.won_at && inRange(dayKey(d.won_at, tz), from, to));
  const now = ctx.now().toISOString();
  const openReminders = t.reminders.filter((r) => r.user_id === userId && r.status === 'open');
  const leadsCalled = new Set(calls.map((c) => c.lead_code)).size;

  return {
    user: { id: user.id, name: user.name, email: user.email, role: user.role, active: user.active, created_at: user.created_at },
    range: { from, to },
    totals: {
      calls: calls.length,
      contacts,
      contactRate: safeDiv(contacts, calls.length),
      leadsCalled,
      assigned: assigned.length,
      won: won.length,
      booked: won.reduce((a, d) => a + d.amount, 0),
      notes: t.notes.filter((n) => n.user_id === userId && inRange(dayKey(n.created_at, tz), from, to)).length,
      followupsOpen: openReminders.length,
      followupsOverdue: openReminders.filter((r) => r.due_at && r.due_at < now).length,
      lastCallAt: calls[0]?.created_at ?? '',
    },
    outcomes: [...outcomes.entries()].map(([outcome, count]) => ({ outcome, count })).sort((a, b) => b.count - a.count),
    stages: [...byStage.entries()].map(([stage, count]) => ({ stage, count })),
    days,
    calls: calls.slice(0, MAX_CALLS).map((c) => {
      const l = leadByCode.get(c.lead_code);
      return {
        id: c.id,
        lead_code: c.lead_code,
        lead_name: l?.full_name || '',
        lead_phone: l?.phone_e164 || '',
        lead_stage: l?.stage || '',
        outcome: c.outcome,
        note: c.note,
        next_followup_at: c.next_followup_at,
        created_at: c.created_at,
      };
    }),
    callsTruncated: calls.length > MAX_CALLS,
  };
}
