import { dayKey } from '../../shared/time';
import { loadSettings, type AppCtx } from '../context';

/** Outcomes that mean nobody was reached (same rule as the dashboard). */
const NOT_CONTACTED = ['no_answer', 'wrong_number'];
/** Notes written by the Google Sheets sync (they carry the admin's id but nobody typed them). */
const SYNC_NOTE = /^(Commande[^\n]*ligne \d+\)|Commande supprimee de la feuille|Mise a jour depuis la feuille|Formulaire site \()/;
const SYSTEM = '';

export type ActivityKind =
  | 'call'
  | 'note'
  | 'message'
  | 'lead_created'
  | 'lead_returned'
  | 'stage_changed'
  | 'assigned'
  | 'deal_created'
  | 'payment_added'
  | 'reminder_snoozed'
  | 'order_created'
  | 'order_reviewed';

export interface ActivityEvent {
  id: string;
  at: string;
  user_id: string; // '' = system (website, WhatsApp, sheet sync)
  kind: ActivityKind;
  lead_code: string;
  lead_name: string;
  lead_phone: string;
  /** Kind-specific details: outcome, note, body, from/to stage, amount, status… */
  data: Record<string, unknown>;
}

export interface ActivitySummary {
  user_id: string;
  calls: number;
  reached: number;
  notes: number;
  messages: number;
  leads_created: number;
  stage_changes: number;
  orders: number;
  first_at: string;
  last_at: string;
}

/**
 * Everything that happened on one day (in the CRM time zone), newest first: calls, notes, WhatsApp messages
 * sent, leads added, stage moves, assignments, deals, payments, snoozed follow-ups, orders submitted and
 * reviewed. Optionally for one person only. Plus a per-person summary of the day.
 */
export async function dayActivity(ctx: AppCtx, day: string, userId?: string) {
  const settings = await loadSettings(ctx);
  const tz = settings.timezone;
  const t = await ctx.store.listMany(['leads', 'call_logs', 'notes', 'messages', 'activity_log', 'orders', 'users'] as const);
  const onDay = (iso: string) => !!iso && dayKey(iso, tz) === day;
  const leads = new Map(t.leads.map((l) => [l.code, l]));
  const events: ActivityEvent[] = [];
  const push = (e: Omit<ActivityEvent, 'lead_name' | 'lead_phone'>) => {
    const l = leads.get(e.lead_code);
    events.push({ ...e, lead_name: l?.full_name ?? '', lead_phone: l?.phone_e164 ?? '' });
  };

  for (const c of t.call_logs) {
    if (!onDay(c.created_at)) continue;
    push({ id: c.id, at: c.created_at, user_id: c.user_id, kind: 'call', lead_code: c.lead_code, data: { outcome: c.outcome, note: c.note, next_followup_at: c.next_followup_at } });
  }
  for (const n of t.notes) {
    if (!onDay(n.created_at)) continue;
    const sync = SYNC_NOTE.test(n.body);
    push({ id: n.id, at: n.created_at, user_id: sync ? SYSTEM : n.user_id, kind: 'note', lead_code: n.lead_code, data: { body: n.body, sync } });
  }
  for (const m of t.messages) {
    if (m.direction !== 'out' || !onDay(m.created_at)) continue;
    push({ id: m.wa_message_id, at: m.created_at, user_id: m.sent_by || SYSTEM, kind: 'message', lead_code: m.lead_code, data: { body: m.body, type: m.type, status: m.status } });
  }
  for (const a of t.activity_log) {
    if (!onDay(a.created_at)) continue;
    const data = (a.data ?? {}) as Record<string, unknown>;
    const sync = data.source === 'sheet-sync';
    const kind: ActivityKind | null =
      a.kind === 'created' || a.kind === 'lead_created'
        ? 'lead_created'
        : a.kind === 'returned'
          ? 'lead_returned'
          : (['stage_changed', 'assigned', 'deal_created', 'payment_added', 'reminder_snoozed'] as const).find((k) => k === a.kind) ?? null;
    if (!kind) continue;
    push({ id: a.id, at: a.created_at, user_id: sync ? SYSTEM : a.user_id, kind, lead_code: a.lead_code, data: { ...data, sync } });
  }
  for (const o of t.orders) {
    const base = { lead_code: o.lead_code, data: { order_id: o.id, tiles: o.tiles, prix_final: o.prix_final, status: o.status, order_status: o.order_status, review_note: o.review_note } };
    if (onDay(o.created_at)) push({ id: `${o.id}:c`, at: o.created_at, user_id: o.created_by, kind: 'order_created', ...base });
    if (o.reviewed_by && onDay(o.reviewed_at)) push({ id: `${o.id}:r`, at: o.reviewed_at, user_id: o.reviewed_by, kind: 'order_reviewed', ...base });
  }

  const summaries = new Map<string, ActivitySummary>();
  for (const e of events) {
    const s =
      summaries.get(e.user_id) ??
      { user_id: e.user_id, calls: 0, reached: 0, notes: 0, messages: 0, leads_created: 0, stage_changes: 0, orders: 0, first_at: e.at, last_at: e.at };
    if (e.kind === 'call') {
      s.calls++;
      if (!NOT_CONTACTED.includes(String(e.data.outcome))) s.reached++;
    } else if (e.kind === 'note') s.notes++;
    else if (e.kind === 'message') s.messages++;
    else if (e.kind === 'lead_created') s.leads_created++;
    else if (e.kind === 'stage_changed') s.stage_changes++;
    else if (e.kind === 'order_created') s.orders++;
    if (e.at < s.first_at) s.first_at = e.at;
    if (e.at > s.last_at) s.last_at = e.at;
    summaries.set(e.user_id, s);
  }

  const shown = (userId !== undefined && userId !== 'all' ? events.filter((e) => e.user_id === (userId === 'system' ? SYSTEM : userId)) : events).sort((a, b) =>
    a.at < b.at ? 1 : a.at > b.at ? -1 : 0,
  );
  const names = new Map(t.users.map((u) => [u.id, u.name]));
  return {
    day,
    events: shown,
    summary: [...summaries.values()]
      .map((s) => ({ ...s, name: s.user_id ? (names.get(s.user_id) ?? s.user_id) : 'Système' }))
      .sort((a, b) => (a.user_id === SYSTEM ? 1 : b.user_id === SYSTEM ? -1 : b.calls - a.calls || a.name.localeCompare(b.name))),
  };
}
