import { newId } from '../../shared/ids';
import { bucketOf, isWorkingTime, snoozeUntil } from '../../shared/reminders';
import type { Lead, LeadCard, Reminder } from '../../shared/types';
import { loadSettings, type AppCtx } from '../context';
import type { SessionUser } from '../env';
import { forbidden, notFound } from '../lib/http';
import { Batch } from '../store/Store';
import { accessFilter, canAccess, getLeadForUser, isResellerLead, toCard } from './leads';

export interface TodayRow {
  lead: LeadCard;
  reminder: Pick<Reminder, 'id' | 'due_at' | 'kind' | 'note'> | null;
}

export interface TodayData {
  overdue: TodayRow[];
  due_now: TodayRow[];
  later_today: TodayRow[];
  uncalled: TodayRow[];
  awaiting: TodayRow[];
  counts: { overdue: number; due_now: number; later_today: number; uncalled: number; awaiting: number };
}

/** Agents' default page. Admins see the whole team unless mine=true. */
export async function today(ctx: AppCtx, user: SessionUser, opts: { mine?: boolean } = {}): Promise<TodayData> {
  const settings = await loadSettings(ctx);
  const now = ctx.now();
  const { leads, reminders } = await ctx.store.listMany(['leads', 'reminders'] as const);
  const mine = opts.mine || (user.role !== 'admin' && !settings.agents_see_all);
  const visible = (l: Lead) => !l.archived && !isResellerLead(l) && (mine ? l.assigned_to === user.id || (user.role !== 'admin' && l.assigned_to === '') : canAccess(user, l, settings.agents_see_all));
  const byCode = new Map(leads.map((l) => [l.code, l]));
  const out: TodayData = { overdue: [], due_now: [], later_today: [], uncalled: [], awaiting: [], counts: { overdue: 0, due_now: 0, later_today: 0, uncalled: 0, awaiting: 0 } };
  const inReminder = new Set<string>();

  const open = reminders.filter((r) => r.status === 'open' && r.kind !== 'uncalled_new').sort((a, b) => (a.due_at < b.due_at ? -1 : 1));
  for (const r of open) {
    const l = byCode.get(r.lead_code);
    if (!l || !visible(l) || ['won', 'lost'].includes(l.stage) || inReminder.has(l.code)) continue;
    const bucket = bucketOf(r.due_at, now, settings.timezone);
    if (bucket === 'upcoming') continue;
    inReminder.add(l.code);
    out[bucket].push({ lead: toCard(l), reminder: { id: r.id, due_at: r.due_at, kind: r.kind, note: r.note } });
  }
  for (const l of leads) {
    if (!visible(l)) continue;
    if (l.call_attempts === 0 && l.stage === 'new' && !inReminder.has(l.code)) {
      const r = reminders.find((x) => x.lead_code === l.code && x.status === 'open' && x.kind === 'uncalled_new');
      out.uncalled.push({ lead: toCard(l), reminder: r ? { id: r.id, due_at: r.due_at, kind: r.kind, note: r.note } : null });
    }
    if (l.last_inbound_at && (!l.last_outbound_at || l.last_outbound_at < l.last_inbound_at) && !['lost'].includes(l.stage)) {
      out.awaiting.push({ lead: toCard(l), reminder: null });
    }
  }
  out.uncalled.sort((a, b) => (a.lead.created_at < b.lead.created_at ? -1 : 1));
  out.awaiting.sort((a, b) => (a.lead.last_inbound_at < b.lead.last_inbound_at ? -1 : 1));
  for (const k of Object.keys(out.counts) as (keyof TodayData['counts'])[]) out.counts[k] = out[k].length;
  return out;
}

async function reminderForUser(ctx: AppCtx, user: SessionUser, id: string): Promise<Reminder> {
  const r = await ctx.store.get('reminders', id);
  if (!r) throw notFound('reminder not found');
  const lead = await ctx.store.get('leads', r.lead_code);
  if (user.role !== 'admin' && r.user_id !== user.id && !(lead && (await accessFilter(ctx, user))(lead))) throw forbidden();
  return r;
}

export async function snoozeReminder(ctx: AppCtx, user: SessionUser, id: string, preset: string): Promise<Reminder> {
  const r = await reminderForUser(ctx, user, id);
  const settings = await loadSettings(ctx);
  const due = snoozeUntil(preset, ctx.now(), settings);
  const nowIso = ctx.now().toISOString();
  const b = new Batch(ctx.store);
  // re-arm notifications for the new due time
  b.update('reminders', id, { due_at: due, status: 'open', notified_at: '', escalated_at: r.escalated_at, updated_at: nowIso });
  b.update('leads', r.lead_code, { next_followup_at: due, updated_at: nowIso });
  b.append('activity_log', { id: newId('a_'), lead_code: r.lead_code, user_id: user.id, kind: 'reminder_snoozed', data: { until: due }, created_at: nowIso });
  await b.commit();
  return { ...r, due_at: due };
}

export async function completeReminder(ctx: AppCtx, user: SessionUser, id: string): Promise<void> {
  const r = await reminderForUser(ctx, user, id);
  const nowIso = ctx.now().toISOString();
  const b = new Batch(ctx.store);
  b.update('reminders', id, { status: 'done', updated_at: nowIso });
  const lead = await ctx.store.get('leads', r.lead_code);
  if (lead && lead.next_followup_at === r.due_at) b.update('leads', r.lead_code, { next_followup_at: '', updated_at: nowIso });
  await b.commit();
}

export async function createReminder(ctx: AppCtx, user: SessionUser, input: { lead_code: string; due_at: string; note: string; user_id: string }): Promise<Reminder> {
  const lead = await getLeadForUser(ctx, user, input.lead_code);
  const nowIso = ctx.now().toISOString();
  const b = new Batch(ctx.store);
  const r = b.append('reminders', {
    id: newId('r_'),
    lead_code: lead.code,
    user_id: (user.role === 'admin' && input.user_id) || lead.assigned_to || user.id,
    due_at: new Date(input.due_at).toISOString(),
    kind: 'followup',
    status: 'open',
    note: input.note,
    created_at: nowIso,
    updated_at: nowIso,
  });
  if (!lead.next_followup_at || r.due_at < lead.next_followup_at) b.update('leads', lead.code, { next_followup_at: r.due_at, updated_at: nowIso });
  await b.commit();
  return r;
}

export { isWorkingTime };
