import { newId, randomCode } from '../../shared/ids';
import { normalizePhone } from '../../shared/phone';
import { addMinutes } from '../../shared/time';
import { LEAD_CARD_FIELDS, type Attribution, type Lead, type LeadCard, type LeadSource, type Settings, type UserRow } from '../../shared/types';
import type { Tracking } from '../../shared/schemas';
import { loadSettings, type AppCtx } from '../context';
import type { SessionUser } from '../env';
import { HttpError, badRequest, forbidden, notFound } from '../lib/http';
import { Batch } from '../store/Store';
import { notify, type PushJob } from './notify';

export function toCard(l: Lead): LeadCard {
  const c = {} as Record<string, unknown>;
  for (const f of LEAD_CARD_FIELDS) c[f] = l[f];
  return c as LeadCard;
}

/** Agents see leads assigned to them plus unassigned ones (or everything when agents_see_all); admins see everything. */
export function canAccess(user: Pick<SessionUser, 'id' | 'role'>, lead: Pick<Lead, 'assigned_to'> & { source?: string; stage?: string }, seeAll = false): boolean {
  if (isResellerLead(lead)) return user.role === 'admin'; // revendeurs / poseurs: the admin's own prospection only
  // clients already won: an agent sees only the ones she handles (her sales, her revenue), never the old clients
  if (lead.stage === 'won' && user.role !== 'admin') return lead.assigned_to === user.id;
  return user.role === 'admin' || seeAll || lead.assigned_to === user.id || lead.assigned_to === '';
}

/** Revendeur / poseur contacts (SIB…) live only in the Revendeurs page, never in the agents' Board, List or Today. */
export const isResellerLead = (lead: { source?: string }) => lead.source === 'revendeur';

/** canAccess with the org's agents_see_all setting applied. */
export async function accessFilter(ctx: AppCtx, user: Pick<SessionUser, 'id' | 'role'>): Promise<(lead: Pick<Lead, 'assigned_to'> & { source?: string; stage?: string }) => boolean> {
  const seeAll = user.role === 'admin' || (await loadSettings(ctx)).agents_see_all;
  return (lead) => canAccess(user, lead, seeAll);
}

export async function getLeadForUser(ctx: AppCtx, user: SessionUser, code: string): Promise<Lead> {
  const lead = await ctx.store.get('leads', code);
  if (!lead) throw notFound('lead not found');
  if (!(await accessFilter(ctx, user))(lead)) throw forbidden('not your lead');
  return lead;
}

export async function listLeadCards(ctx: AppCtx, user: SessionUser, opts: { archived?: boolean } = {}): Promise<LeadCard[]> {
  const [leads, can] = await Promise.all([ctx.store.list('leads'), accessFilter(ctx, user)]);
  return leads.filter((l) => (opts.archived ? true : !l.archived) && can(l) && !isResellerLead(l)).map(toCard);
}

async function uniqueLeadCode(ctx: AppCtx): Promise<string> {
  for (let i = 0; i < 10; i++) {
    const code = randomCode(6);
    if (!(await ctx.store.get('leads', code))) return code;
  }
  throw new HttpError(500, 'could not allocate a lead code');
}

/** Round-robin among active agents (falls back to admins). Cursor persisted in settings in the same batch. */
export function pickAssignee(users: UserRow[], settings: Settings, upsert: (key: string, value: unknown) => void): string {
  if (settings.default_assignee && users.some((u) => u.id === settings.default_assignee && u.active)) {
    if (!settings.round_robin) return settings.default_assignee;
  }
  if (!settings.round_robin) return '';
  let pool = users.filter((u) => u.active && u.role === 'agent');
  if (pool.length === 0) pool = users.filter((u) => u.active);
  if (pool.length === 0) return '';
  pool.sort((a, b2) => a.id.localeCompare(b2.id));
  const idx = (Number(settings.rr_cursor) || 0) % pool.length;
  settings.rr_cursor = idx + 1;
  upsert('rr_cursor', idx + 1);
  return pool[idx].id;
}

export interface IngestInput {
  source: LeadSource;
  phone: string;
  full_name?: string;
  email?: string;
  city?: string;
  service_interest?: string;
  message?: string;
  tracking?: Partial<Tracking>;
  attribution: Attribution;
  assigned_to?: string;
  actor_id?: string; // user who created it (manual)
  first_message_at?: string;
  note?: string;
}

export interface IngestResult {
  lead: Lead;
  created: boolean;
  pushes: PushJob[];
}

/**
 * Create a lead, or attach the event to the existing lead with the same phone (dedupe).
 * Does NOT commit: the caller adds its own rows (message, notes…) to the batch and commits once.
 */
/** "New" only holds website-form leads nobody has talked to yet; leads added by
 *  hand or arriving on WhatsApp are already a conversation, so they start in "To call". */
/**
 * Leads typed in by the team come from WhatsApp conversations (the WhatsApp number is not connected to the
 * app), so they are WhatsApp leads. Older rows saved as "manual" are moved to "whatsapp" (idempotent; run by
 * the stats cron). Returns how many leads changed.
 */
export async function normalizeManualSource(ctx: AppCtx): Promise<number> {
  const leads = await ctx.store.list('leads');
  const manual = leads.filter((l) => l.source === 'manual');
  if (!manual.length) return 0;
  const b = new Batch(ctx.store);
  const nowIso = ctx.now().toISOString();
  for (const l of manual) b.update('leads', l.code, { source: 'whatsapp', updated_at: nowIso });
  await b.commit();
  return manual.length;
}

export const firstStage = (source: LeadSource | string) => (source === 'form' ? 'new' : 'to_call');

export async function ingestLead(ctx: AppCtx, b: Batch, input: IngestInput): Promise<IngestResult> {
  const cc = ctx.env.DEFAULT_COUNTRY_CODE ?? '212';
  const phone = normalizePhone(input.phone, cc);
  if (!phone) throw badRequest('invalid phone number');
  const now = ctx.now();
  const nowIso = now.toISOString();
  const { leads, users, settings: settingRows } = await ctx.store.listMany(['leads', 'users', 'settings'] as const);
  const settings = await loadSettings(ctx);
  const pushes: PushJob[] = [];
  const t = input.tracking ?? {};

  const existing = leads.find((l) => l.phone_e164 === phone);
  if (existing) {
    const patch: Partial<Lead> = { returned_lead: true, updated_at: nowIso };
    if (existing.archived) patch.archived = false;
    if (!existing.full_name && input.full_name) patch.full_name = input.full_name;
    if (!existing.email && input.email) patch.email = input.email;
    if (!existing.city && input.city) patch.city = input.city;
    if (input.first_message_at && !existing.first_message_at) patch.first_message_at = input.first_message_at;
    Object.assign(patch, missingTracking(existing, t, input.attribution));
    // a lost lead coming back is a new opportunity
    if (existing.stage === 'lost') Object.assign(patch, { stage: firstStage(input.source), lost_reason: '' });
    b.update('leads', existing.code, patch);
    b.append('activity_log', {
      id: newId('a_'),
      lead_code: existing.code,
      user_id: input.actor_id ?? '',
      kind: 'returned',
      data: { source: input.source, campaign: t.utm_campaign || t.campaign || '', message: input.message?.slice(0, 200) ?? '' },
      created_at: nowIso,
    });
    if (existing.assigned_to) {
      notify(b, pushes, {
        user_id: existing.assigned_to,
        kind: 'returned_lead',
        title: `Returning lead: ${existing.full_name || phone}`,
        body: input.source === 'whatsapp' && input.attribution !== 'manual' ? 'Sent a new WhatsApp message' : input.source === 'form' ? 'Submitted the form again' : 'Added again by the team',
        lead_code: existing.code,
        now: nowIso,
      });
    }
    return { lead: { ...existing, ...patch } as Lead, created: false, pushes };
  }

  const code = await uniqueLeadCode(ctx);
  const assignee = input.assigned_to || pickAssignee(users, settings, upsertSetting(b, settingRows.map((r) => r.key), nowIso));
  const lead = b.append('leads', {
    code,
    full_name: input.full_name ?? '',
    phone_e164: phone,
    phone_raw: input.phone,
    email: input.email ?? '',
    city: input.city ?? '',
    service_interest: input.service_interest ?? '',
    source: input.source,
    ...trackingFields(t),
    attribution: input.attribution,
    stage: firstStage(input.source),
    call_attempts: 0,
    assigned_to: assignee,
    first_message_at: input.first_message_at ?? '',
    last_inbound_at: input.first_message_at ?? '',
    unread: input.source === 'whatsapp' && input.attribution !== 'manual' ? 1 : 0, // typed in by the team: nothing to read
    created_at: nowIso,
    updated_at: nowIso,
  });
  b.append('activity_log', {
    id: newId('a_'),
    lead_code: code,
    user_id: input.actor_id ?? '',
    kind: 'created',
    data: { source: input.source, attribution: input.attribution },
    created_at: nowIso,
  });
  if (input.note) b.append('notes', { id: newId('no_'), lead_code: code, user_id: input.actor_id ?? '', body: input.note, created_at: nowIso });
  if (input.message && input.source === 'form') {
    b.append('notes', { id: newId('no_'), lead_code: code, user_id: '', body: `Form message: ${input.message}`, created_at: nowIso });
  }
  // "call the new lead" reminder: alert assignee after N minutes if still not called
  b.append('reminders', {
    id: newId('r_'),
    lead_code: code,
    user_id: assignee,
    due_at: addMinutes(now, settings.reminder_rules.uncalled_new_agent_minutes).toISOString(),
    kind: 'uncalled_new',
    status: 'open',
    created_at: nowIso,
    updated_at: nowIso,
  });
  const label = input.full_name || phone;
  if (assignee) {
    notify(b, pushes, {
      user_id: assignee,
      kind: 'new_lead',
      title: `New ${input.source === 'whatsapp' ? 'WhatsApp' : input.source} lead: ${label}`,
      body: [t.utm_campaign || t.campaign, t.ad_name].filter(Boolean).join(' · ') || 'Call them now',
      lead_code: code,
      now: nowIso,
    });
  }
  return { lead, created: true, pushes };
}

/**
 * Tracking to add to a lead we already know: first-touch campaign is kept, but a lead with no campaign takes
 * this one, and empty browser ids (fbc, fbp, user agent, landing page) are filled from the new touch.
 */
export function missingTracking(existing: Lead, t: Partial<Tracking>, attribution: Attribution): Partial<Lead> {
  if (!existing.utm_campaign && !existing.campaign && (t.utm_campaign || t.campaign)) return { ...trackingFields(t), attribution };
  const out: Partial<Lead> = {};
  for (const k of ['fbc', 'fbp', 'client_ua', 'landing_page', 'fbclid'] as const) if (!existing[k] && t[k]) out[k] = t[k]!;
  return out;
}

function trackingFields(t: Partial<Tracking>): Partial<Lead> {
  return {
    campaign: t.campaign || t.utm_campaign || '',
    utm_source: t.utm_source ?? '',
    utm_medium: t.utm_medium ?? '',
    utm_campaign: t.utm_campaign ?? '',
    utm_content: t.utm_content ?? '',
    utm_term: t.utm_term ?? '',
    ad_name: t.ad_name ?? '',
    fbclid: t.fbclid ?? '',
    fbp: t.fbp ?? '',
    fbc: t.fbc ?? '',
    landing_page: t.landing_page ?? '',
    referrer: t.referrer ?? '',
    client_ua: t.client_ua ?? '',
  };
}

export interface LeadPatch {
  full_name?: string;
  email?: string;
  city?: string;
  service_interest?: string;
  campaign?: string;
  stage?: string;
  assigned_to?: string;
  deal_value?: number;
  lost_reason?: string;
  archived?: boolean;
}

/**
 * Optimistic concurrency: re-read the row (1 read), detect a concurrent edit via updated_at,
 * merge field-by-field (only patched cells are written) and report which of OUR fields were also
 * changed by someone else.
 */
export async function updateLead(
  ctx: AppCtx,
  user: SessionUser,
  code: string,
  patch: LeadPatch,
  expectedUpdatedAt?: string,
): Promise<{ lead: Lead; conflicts: string[]; pushes: PushJob[] }> {
  await getLeadForUser(ctx, user, code);
  const fresh = await ctx.store.getFresh('leads', code);
  if (!fresh) throw notFound('lead not found');
  if (user.role !== 'admin' && patch.assigned_to !== undefined && patch.assigned_to !== user.id && patch.assigned_to !== fresh.assigned_to) {
    throw forbidden('agents can only assign leads to themselves');
  }
  if (user.role !== 'admin' && patch.archived !== undefined) throw forbidden('only an admin can delete a lead');
  const conflicts: string[] = [];
  const cached = await ctx.store.get('leads', code);
  if (expectedUpdatedAt && fresh.updated_at !== expectedUpdatedAt) {
    for (const k of Object.keys(patch) as (keyof LeadPatch)[]) {
      if (cached && cached[k] !== fresh[k]) conflicts.push(k);
    }
  }
  const stages = await ctx.store.list('stages');
  if (patch.stage && !stages.some((s) => s.id === patch.stage)) throw badRequest('unknown stage');

  const nowIso = ctx.now().toISOString();
  const b = new Batch(ctx.store);
  const pushes: PushJob[] = [];
  const p: Partial<Lead> = { ...patch, updated_at: nowIso };
  if (patch.stage && patch.stage !== fresh.stage) {
    if (patch.stage !== 'lost') p.lost_reason = patch.lost_reason ?? '';
    b.append('activity_log', { id: newId('a_'), lead_code: code, user_id: user.id, kind: 'stage_changed', data: { from: fresh.stage, to: patch.stage, lost_reason: patch.lost_reason ?? '' }, created_at: nowIso });
    if (['won', 'lost'].includes(patch.stage)) {
      // closing a lead closes its open reminders
      const reminders = await ctx.store.list('reminders');
      for (const r of reminders) if (r.lead_code === code && r.status === 'open') b.update('reminders', r.id, { status: 'cancelled', updated_at: nowIso });
      p.next_followup_at = '';
    }
  }
  if (patch.assigned_to !== undefined && patch.assigned_to !== fresh.assigned_to) {
    b.append('activity_log', { id: newId('a_'), lead_code: code, user_id: user.id, kind: 'assigned', data: { from: fresh.assigned_to, to: patch.assigned_to }, created_at: nowIso });
    const reminders = await ctx.store.list('reminders');
    for (const r of reminders) if (r.lead_code === code && r.status === 'open') b.update('reminders', r.id, { user_id: patch.assigned_to, updated_at: nowIso });
    if (patch.assigned_to && patch.assigned_to !== user.id) {
      notify(b, pushes, { user_id: patch.assigned_to, kind: 'assigned', title: `Lead assigned to you: ${fresh.full_name || fresh.phone_e164}`, body: `By ${user.name}`, lead_code: code, now: nowIso });
    }
  }
  b.update('leads', code, p);
  await b.commit();
  return { lead: { ...fresh, ...p } as Lead, conflicts, pushes };
}

export async function addNote(ctx: AppCtx, user: SessionUser, code: string, body: string) {
  const lead = await getLeadForUser(ctx, user, code);
  const nowIso = ctx.now().toISOString();
  const b = new Batch(ctx.store);
  const note = b.append('notes', { id: newId('no_'), lead_code: code, user_id: user.id, body, created_at: nowIso });
  b.update('leads', code, { last_note: body.slice(0, 200), updated_at: nowIso });
  await b.commit();
  return { note, lead: { ...lead, last_note: body.slice(0, 200), updated_at: nowIso } };
}

/** Lead detail: lead from cache + all event tabs in ONE batchGet => <= 2 Sheets reads when cold, 0 when warm. */
export async function leadDetail(ctx: AppCtx, user: SessionUser, code: string) {
  const lead = await getLeadForUser(ctx, user, code);
  const isAdmin = user.role === 'admin';
  const t = await ctx.store.listMany(['call_logs', 'notes', 'messages', 'reminders', 'activity_log', 'deals', 'payments'] as const);
  const deals = t.deals.filter((d) => d.lead_code === code);
  return {
    lead,
    calls: t.call_logs.filter((x) => x.lead_code === code),
    notes: t.notes.filter((x) => x.lead_code === code),
    messages: t.messages.filter((x) => x.lead_code === code),
    reminders: t.reminders.filter((x) => x.lead_code === code),
    activity: t.activity_log.filter((x) => x.lead_code === code),
    deals,
    // payments are finance data: admins only (enforced here, not just hidden in the UI)
    payments: isAdmin ? t.payments.filter((x) => x.lead_code === code) : [],
  };
}

export function leadsToCsv(leads: Lead[], userName: (id: string) => string): string {
  const cols: (keyof Lead)[] = [
    'code', 'full_name', 'phone_e164', 'email', 'city', 'service_interest', 'source', 'campaign', 'utm_source', 'utm_medium',
    'utm_campaign', 'utm_content', 'ad_name', 'stage', 'last_outcome', 'last_note', 'call_attempts', 'last_call_at',
    'next_followup_at', 'assigned_to', 'deal_value', 'lost_reason', 'returned_lead', 'created_at',
  ];
  const esc = (v: unknown) => {
    let s = v === null || v === undefined ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // CSV formula injection guard
    return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [cols.join(',')];
  for (const l of leads) lines.push(cols.map((c) => esc(c === 'assigned_to' ? userName(l.assigned_to) : l[c])).join(','));
  return '﻿' + lines.join('\n');
}

/** Update a settings row, or append it when the key does not exist yet. */
export function upsertSetting(b: Batch, existingKeys: string[], nowIso: string) {
  const keys = new Set(existingKeys);
  return (key: string, value: unknown) => {
    if (keys.has(key)) b.update('settings', key, { value, updated_at: nowIso });
    else {
      b.append('settings', { key, value, updated_at: nowIso });
      keys.add(key);
    }
  };
}
