/**
 * Resellers (revendeurs).
 * - Each reseller is linked to a CRM client (lead, source "revendeur") by phone. Orders from the orders sheet with that
 *   phone land on that client through the sheet sync, so a reseller's deals, payments and profit are the client's ones.
 * - A reseller can get a portal login (separate from staff users): they order at their own prices; the order arrives
 *   as a pending order the admin reviews like any other.
 */
import { z } from 'zod';
import { newId, randomCode } from '../../shared/ids';
import { mafloorPrice, deliveryFor, TILE_COLORS, tilesOf } from '../../shared/orders';
import { normalizePhone } from '../../shared/phone';
import { categoryOf, splitEmails } from '../../shared/importTable';
import { productStats, type OrderItems } from '../../shared/products';
import type { RowOf } from '../../shared/tabs';
import type { ResellerStatus } from '../../shared/types';
import { dayKey } from '../../shared/time';
import { loadSettings, type AppCtx } from '../context';
import type { SessionUser } from '../env';
import { hashPassword } from '../lib/crypto';
import { badRequest, HttpError, notFound } from '../lib/http';
import { Batch } from '../store/Store';
import { notify, type PushJob } from './notify';
import { iterations } from './users';

export type Reseller = RowOf<'resellers'>;
type Lead = RowOf<'leads'>;
type Deal = RowOf<'deals'>;

/** Old status id (before the editable list): 'prospect' is now 'new'. */
export const normStatus = (s: string) => (s === 'prospect' || !s ? 'new' : s);

/**
 * Revendeurs called before they had their own statuses still carry the old 'prospect': their status comes from
 * the last call result on their client card (nothing is lost; setting a status by hand replaces it).
 */
export function statusFromCalls(stored: string, lead: Pick<Lead, 'last_outcome' | 'call_attempts' | 'last_call_at'> | undefined, statuses: ResellerStatus[]): string {
  if (stored && stored !== 'prospect') return stored;
  const has = (id: string) => statuses.some((s) => s.id === id);
  const o = lead?.last_outcome ?? '';
  const called = !!o || (lead?.call_attempts ?? 0) > 0 || !!lead?.last_call_at;
  if (!called) return 'new';
  const want = ['interested', 'thinking'].includes(o) ? 'interested' : o === 'became_client' ? 'active' : ['not_interested', 'didnt_like_service'].includes(o) ? 'not_interested' : o === 'no_answer' ? 'no_answer' : 'contacted';
  return has(want) ? want : has('contacted') ? 'contacted' : 'new';
}
/** Revendeur (resells our tiles) or poseur (installer who buys for their jobs). */
export const RESELLER_CATEGORIES = ['revendeur', 'poseur', 'client', 'bureau_etude', 'promoteur', 'architecte'] as const;
const CATEGORY_INTEREST: Record<string, string> = { revendeur: 'Revendeur', poseur: 'Poseur', client: 'Client', bureau_etude: "Bureau d'étude", promoteur: 'Promoteur', architecte: 'Architecte' };

const money = z.number().min(0).max(1e6);
export const resellerInputSchema = z.object({
  name: z.string().trim().max(120).default(''),
  company: z.string().trim().max(120).default(''),
  phone: z.string().trim().min(6).max(30),
  email: z.string().trim().toLowerCase().max(160).default('').refine((v) => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'invalid email'),
  city: z.string().trim().max(80).default(''),
  address: z.string().trim().max(300).default(''),
  ice: z.string().trim().max(40).default(''),
  status: z.string().trim().regex(/^[a-z0-9_]{1,30}$/).default('new'),
  category: z.enum(RESELLER_CATEGORIES).default('revendeur'),
  price_tile: money.default(0),
  price_plinthe: money.default(0),
  price_angle: money.default(0),
  delivery_included: z.boolean().default(false),
  note: z.string().trim().max(1000).default(''),
  /** What they do (quincaillerie, carreleur…): kept in extra['Activité']. */
  activity: z.string().trim().max(120).optional(),
});
export type ResellerInput = z.infer<typeof resellerInputSchema>;

/** The resellers tab is added after the first setup: create it on demand. */
export async function ensureResellers(ctx: AppCtx) {
  await ctx.store.ensureTabs?.(['resellers', 'orders']);
}

/** What the admin sees (never the password hash). */
export function publicReseller(r: Reseller) {
  const { password_hash, ...rest } = r;
  return { ...rest, has_password: !!password_hash };
}

const r2 = (n: number) => Math.round(n * 100) / 100;
/** ISO time of a value read from the sheet, '' when it is not a readable date (never throws). */
const isoOf = (v: unknown): string => {
  if (v === null || v === undefined || v === '') return '';
  const t = typeof v === 'number' ? (v > 20000 && v < 80000 ? (v - 25569) * 86_400_000 : NaN) : Date.parse(String(v));
  return Number.isFinite(t) ? new Date(t).toISOString() : '';
};
const safeDay = (v: unknown, tz: string) => {
  const iso = isoOf(v);
  return iso ? dayKey(iso, tz) : '';
};

export interface ResellerStats {
  orders: number; // confirmed orders
  open: number; // orders in progress
  tiles: number;
  m2: number;
  revenue: number; // sold (prix final + avance) of confirmed orders
  cost: number; // mafloor prix (products + delivery)
  profit: number;
  avg_order: number;
  last_order_at: string;
  days_since_order: number | null;
}

function statsFor(deals: Deal[], tilesPerM2: number, now: Date): ResellerStats {
  const won = deals.filter((d) => d.status === 'won');
  const ps = productStats(won, () => '', { tile: 0, plinthe: 0, angle: 0, tiles_per_m2: tilesPerM2, tiles_per_box: 30, box_price: 35 });
  // deals without items (entered by hand) still count with their amount
  const noItems = won.filter((d) => !d.items || typeof d.items !== 'object');
  const revenue = r2(ps.sold + noItems.reduce((a, d) => a + (d.amount || 0), 0));
  const last = deals.filter((d) => ['won', 'open'].includes(d.status)).map((d) => isoOf(d.won_at) || isoOf(d.created_at)).filter(Boolean).sort().pop() ?? '';
  return {
    orders: won.length,
    open: deals.filter((d) => d.status === 'open').length,
    tiles: ps.tiles,
    m2: ps.m2,
    revenue,
    cost: ps.mafloor,
    profit: r2(revenue - ps.mafloor),
    avg_order: won.length ? r2(revenue / won.length) : 0,
    last_order_at: last,
    days_since_order: last ? Math.floor((now.getTime() - new Date(last).getTime()) / 86_400_000) : null,
  };
}

async function data(ctx: AppCtx) {
  await ensureResellers(ctx);
  return ctx.store.listMany(['resellers', 'leads', 'deals'] as const);
}

export async function listResellers(ctx: AppCtx) {
  const [{ resellers, deals, leads }, settings] = await Promise.all([data(ctx), loadSettings(ctx)]);
  const byLead = groupDeals(deals);
  const leadBy = new Map(leads.map((l) => [l.code, l]));
  const now = ctx.now();
  // the call follow-up lives on the linked client card (calls, results, reminders): send what the prospection view needs
  const callInfo = (code: string) => {
    const l = leadBy.get(code);
    return l
      ? { code: l.code, full_name: l.full_name, phone_e164: l.phone_e164, stage: l.stage, updated_at: l.updated_at, last_outcome: l.last_outcome, last_note: l.last_note, last_call_at: l.last_call_at, next_followup_at: l.next_followup_at, call_attempts: l.call_attempts, assigned_to: l.assigned_to }
      : null;
  };
  const rows = resellers.map((r) => ({ ...publicReseller(r), status: statusFromCalls(r.status, leadBy.get(r.lead_code), settings.reseller_statuses), stats: statsFor(byLead.get(r.lead_code) ?? [], settings.product_costs.tiles_per_m2, now), lead: callInfo(r.lead_code) }));
  rows.sort((a, b) => b.stats.revenue - a.stats.revenue || (a.company || a.name).localeCompare(b.company || b.name));
  const sum = (f: (s: ResellerStats) => number) => r2(rows.reduce((a, r) => a + f(r.stats), 0));
  return {
    resellers: rows,
    totals: { count: rows.length, active: rows.filter((r) => r.status === 'active').length, orders: sum((s) => s.orders), revenue: sum((s) => s.revenue), profit: sum((s) => s.profit) },
    alert_days: settings.reseller_alert_days,
    statuses: settings.reseller_statuses,
  };
}

function groupDeals(deals: Deal[]) {
  const m = new Map<string, Deal[]>();
  for (const d of deals) if (d.lead_code) (m.get(d.lead_code) ?? m.set(d.lead_code, []).get(d.lead_code)!).push(d);
  return m;
}

export async function resellerDetail(ctx: AppCtx, id: string) {
  await ensureResellers(ctx);
  const [{ resellers, deals, payments, orders, leads }, settings] = await Promise.all([ctx.store.listMany(['resellers', 'deals', 'payments', 'orders', 'leads'] as const), loadSettings(ctx)]);
  const r = resellers.find((x) => x.id === id);
  if (!r) throw notFound('reseller not found');
  const tz = settings.timezone;
  const mine = deals.filter((d) => d.lead_code && d.lead_code === r.lead_code && ['won', 'open'].includes(d.status));
  const stats = statsFor(mine, settings.product_costs.tiles_per_m2, ctx.now());
  // last 12 months: revenue and profit of confirmed orders
  const months = new Map<string, { month: string; revenue: number; profit: number; orders: number }>();
  const nowKey = dayKey(ctx.now().toISOString(), tz).slice(0, 7);
  let [y, m] = nowKey.split('-').map(Number);
  for (let i = 0; i < 12; i++) {
    const k = `${y}-${String(m).padStart(2, '0')}`;
    months.set(k, { month: k, revenue: 0, profit: 0, orders: 0 });
    if (--m === 0) { m = 12; y--; }
  }
  const list = mine
    .map((d) => {
      const it = (d.items && typeof d.items === 'object' ? d.items : null) as OrderItems | null;
      const sold = it ? (Number(it.price) || 0) + (Number(it.advance) || 0) : Number(d.amount) || 0;
      const cost = Number(it?.mafloor) || 0;
      const at = isoOf(d.won_at) || isoOf(d.created_at);
      if (d.status === 'won' && at) {
        const row = months.get(safeDay(at, tz).slice(0, 7));
        if (row) { row.revenue = r2(row.revenue + sold); row.profit = r2(row.profit + sold - cost); row.orders++; }
      }
      return { id: d.id, title: d.title, status: d.status, at, tiles: it?.tiles || 0, colors: it?.colors ?? {}, sold: r2(sold), cost: r2(cost), profit: r2(sold - cost) };
    })
    .sort((a, b) => (a.at < b.at ? 1 : -1));
  const paid = r2(payments.filter((p) => r.lead_code && p.lead_code === r.lead_code).reduce((a, p) => a + p.amount, 0));
  const appOrders = orders.filter((o) => o.reseller_id === r.id || (r.lead_code && o.lead_code === r.lead_code)).sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  return { statuses: settings.reseller_statuses, reseller: { ...publicReseller(r), status: statusFromCalls(r.status, leads.find((l) => l.code === r.lead_code), settings.reseller_statuses) }, stats, paid, months: [...months.values()].reverse(), deals: list, orders: appOrders, alert_days: settings.reseller_alert_days };
}

/** Find the CRM client with this phone, or create one; mark it as a reseller client. */
function linkLead(b: Batch, leads: Lead[], phone: string, input: Pick<ResellerInput, 'name' | 'company' | 'city' | 'phone' | 'status'> & { category?: string }, user: SessionUser, now: string, used: Set<string>): string {
  const label = input.company && input.name ? `${input.company} (${input.name})` : input.company || input.name || 'Revendeur';
  const existing = leads.find((l) => l.phone_e164 === phone);
  if (existing) {
    if (existing.source !== 'revendeur') b.update('leads', existing.code, { source: 'revendeur', updated_at: now });
    existing.source = 'revendeur';
    return existing.code;
  }
  let code: string;
  do code = randomCode(6); while (used.has(code));
  used.add(code);
  const lead = b.append('leads', {
    code, full_name: label, phone_e164: phone, phone_raw: input.phone, city: input.city, service_interest: CATEGORY_INTEREST[input.category ?? 'revendeur'] ?? 'Revendeur', source: 'revendeur',
    attribution: 'manual', stage: input.status === 'active' ? 'won' : 'new', assigned_to: user.id, created_at: now, updated_at: now,
  });
  b.append('activity_log', { id: newId('a_'), lead_code: code, user_id: user.id, kind: 'lead_created', data: { source: 'revendeur' }, created_at: now });
  leads.push(lead);
  return code;
}

function phoneOf(raw: string): string {
  const p = normalizePhone(raw);
  if (!p) throw badRequest(`invalid phone number: ${raw}`);
  return p;
}

export async function createReseller(ctx: AppCtx, user: SessionUser, raw: unknown) {
  const input = resellerInputSchema.parse(raw);
  const { resellers, leads } = await data(ctx);
  await assertStatus(ctx, input.status);
  const phone = phoneOf(input.phone);
  if (resellers.some((r) => r.phone_e164 === phone)) throw new HttpError(409, 'a reseller with this phone already exists');
  if (input.email) await assertEmailFree(ctx, input.email, resellers);
  const now = ctx.now().toISOString();
  const b = new Batch(ctx.store);
  const lead_code = linkLead(b, leads, phone, input, user, now, new Set(leads.map((l) => l.code)));
  const row = b.append('resellers', {
    id: newId('r_'), ...fieldsOf(input), phone_e164: phone, phone_raw: input.phone, lead_code, portal: false, password_hash: '', session_version: 1,
    created_at: now, updated_at: now,
  });
  await b.commit();
  return publicReseller(row);
}

function fieldsOf(i: ResellerInput) {
  const { phone: _p, activity, ...rest } = i;
  return { ...rest, extra: activity ? { [ACTIVITY]: activity } : {} };
}
export const ACTIVITY = 'Activité';

async function assertStatus(ctx: AppCtx, status: string) {
  const { reseller_statuses } = await loadSettings(ctx);
  if (!reseller_statuses.some((s) => s.id === status)) throw badRequest(`unknown status: ${status}`);
}

async function assertEmailFree(ctx: AppCtx, email: string, resellers: Reseller[], selfId = '') {
  const e = email.toLowerCase();
  if (resellers.some((r) => r.id !== selfId && r.email.toLowerCase() === e)) throw new HttpError(409, 'email already used by another reseller');
  if (await ctx.store.find('users', (u) => u.email.toLowerCase() === e)) throw new HttpError(409, 'email already used by a team member');
}

export async function updateReseller(ctx: AppCtx, user: SessionUser, id: string, raw: unknown) {
  const input = resellerInputSchema.partial().parse(raw);
  const { resellers, leads } = await data(ctx);
  if (input.status !== undefined) await assertStatus(ctx, input.status);
  const r = resellers.find((x) => x.id === id);
  if (!r) throw notFound('reseller not found');
  const now = ctx.now().toISOString();
  const b = new Batch(ctx.store);
  const { phone: _phone, activity, ...fields } = input;
  const patch: Partial<Reseller> = { ...fields, updated_at: now };
  if (activity !== undefined) patch.extra = { ...((r.extra as Record<string, string>) ?? {}), [ACTIVITY]: activity };
  if (input.phone !== undefined) {
    const phone = phoneOf(input.phone);
    if (phone !== r.phone_e164) {
      if (resellers.some((x) => x.id !== id && x.phone_e164 === phone)) throw new HttpError(409, 'a reseller with this phone already exists');
      patch.phone_e164 = phone;
      patch.phone_raw = input.phone;
      patch.lead_code = linkLead(b, leads, phone, { ...r, ...input, phone: input.phone } as ResellerInput, user, now, new Set(leads.map((l) => l.code)));
    }
  }
  if (input.email !== undefined && input.email && input.email !== r.email) await assertEmailFree(ctx, input.email, resellers, id);
  // turning the email off or changing it logs the reseller out
  if (input.email !== undefined && input.email !== r.email) patch.session_version = (r.session_version || 1) + 1;
  b.update('resellers', id, patch);
  await b.commit();
  return publicReseller({ ...r, ...patch } as Reseller);
}

/** Give (or reset) the portal password, or turn portal access off. Changing it logs the reseller out everywhere. */
export async function setPortalAccess(ctx: AppCtx, id: string, input: { enabled: boolean; password?: string }) {
  await ensureResellers(ctx);
  const r = await ctx.store.get('resellers', id);
  if (!r) throw notFound('reseller not found');
  const now = ctx.now().toISOString();
  const patch: Partial<Reseller> = { portal: input.enabled, session_version: (r.session_version || 1) + 1, updated_at: now };
  if (input.enabled) {
    if (!r.email) throw badRequest('add an email first: the reseller logs in with it');
    if (input.password) patch.password_hash = await hashPassword(input.password, iterations(ctx));
    else if (!r.password_hash) throw badRequest('set a password');
  }
  const b = new Batch(ctx.store);
  b.update('resellers', id, patch);
  await b.commit();
  return publicReseller({ ...r, ...patch } as Reseller);
}

// ---------------------------------------------------------------- import

export const importRowSchema = z.object({
  name: z.string().trim().max(120).default(''),
  company: z.string().trim().max(120).default(''),
  phone: z.string().trim().max(30).default(''),
  email: z.string().trim().toLowerCase().max(160).default(''),
  city: z.string().trim().max(80).default(''),
  address: z.string().trim().max(300).default(''),
  ice: z.string().trim().max(40).default(''),
  status: z.string().trim().max(30).default(''),
  category: z.string().trim().max(60).default(''),
  phone2: z.string().trim().max(60).default(''),
  price_tile: z.union([z.number(), z.string()]).default(''),
  price_plinthe: z.union([z.number(), z.string()]).default(''),
  price_angle: z.union([z.number(), z.string()]).default(''),
  note: z.string().trim().max(1000).default(''),
  extra: z.record(z.string().max(80), z.string().max(500)).default({}),
});
export const importSchema = z.object({ rows: z.array(importRowSchema).max(5000) });

const num = (v: unknown) => {
  const n = Number(String(v ?? '').replace(/\s/g, '').replace(',', '.').replace(/[^\d.-]/g, ''));
  return Number.isFinite(n) && n >= 0 ? r2(n) : 0;
};
const plain = (v: string) => v.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
/** A status written in a file or sheet -> one of our status ids (by id or label first, then by meaning). */
function statusOf(v: string, statuses: ResellerStatus[]): string {
  const s = plain(v);
  if (!s) return '';
  const exact = statuses.find((x) => x.id === s || plain(x.label) === s);
  if (exact) return exact.id;
  const has = (id: string) => statuses.some((x) => x.id === id);
  if (/(not|non|pas|jamais) (encore )?(contact|appel)|uncontacted/.test(s) && has('new')) return 'new';
  if (/pas interess|not interest|refus/.test(s) && has('not_interested')) return 'not_interested';
  if (/^(sr|nr|no answer|sans rep|pas de rep|ne repond|injoignable|repondeur)/.test(s) && has('no_answer')) return 'no_answer';
  if (/inacti|stop|arret|ferme|bloqu/.test(s) && has('inactive')) return 'inactive';
  if (/interess/.test(s) && has('interested')) return 'interested';
  if (/contacte|appele/.test(s) && has('contacted')) return 'contacted';
  if (/prospect|nouveau|new|potentiel|contact/.test(s) && has('new')) return 'new';
  return 'active';
}

/**
 * Import resellers from rows already matched to our fields (from a file or a Google Sheet).
 * Matching is by phone: an existing reseller is updated (only the cells that are filled), a new phone creates one.
 */
export async function importResellers(ctx: AppCtx, user: SessionUser, raw: unknown) {
  const { rows } = importSchema.parse(raw);
  const [{ resellers, leads }, settings] = await Promise.all([data(ctx), loadSettings(ctx)]);
  const st = (v: string) => statusOf(v, settings.reseller_statuses);
  const users = await ctx.store.list('users');
  const staffEmails = new Set(users.map((u) => u.email.toLowerCase()));
  const byPhone = new Map(resellers.map((r) => [r.phone_e164, r]));
  const emails = new Map(resellers.filter((r) => r.email).map((r) => [r.email.toLowerCase(), r.id]));
  const used = new Set(leads.map((l) => l.code));
  const now = ctx.now().toISOString();
  const b = new Batch(ctx.store);
  const out = { created: 0, updated: 0, unchanged: 0, skipped: [] as { line: number; reason: string }[] };
  rows.forEach((row, i) => {
    const line = i + 2; // row 1 = header
    // main number; if missing or invalid, the second one (mobile 2 / landline)
    const second = row.phone2.split(/[/;,|]/).map((x) => x.trim()).filter(Boolean);
    const firstOk = normalizePhone(row.phone);
    const phone = firstOk ?? second.map((x) => normalizePhone(x)).find(Boolean) ?? null;
    if (!phone) return void out.skipped.push({ line, reason: row.phone || row.phone2 ? `numéro invalide: ${row.phone || row.phone2}` : 'pas de numéro' });
    const phoneRaw = firstOk ? row.phone : second.find((x) => normalizePhone(x) === phone) ?? row.phone2;
    const name = row.name || row.company;
    const allEmails = splitEmails(row.email);
    let email = allEmails[0] ?? '';
    const extraRow: Record<string, string> = { ...row.extra };
    if (allEmails.length > 1) extraRow['Autres emails'] = allEmails.slice(1).join(' / ');
    if (row.phone2 && firstOk) extraRow['Autre téléphone'] = row.phone2;
    if (email && (staffEmails.has(email) || (emails.has(email) && emails.get(email) !== byPhone.get(phone)?.id))) email = '';
    const values: Partial<Reseller> = {
      ...(name ? { name } : {}), ...(row.company ? { company: row.company } : {}), ...(email ? { email } : {}), ...(row.city ? { city: row.city } : {}),
      ...(row.address ? { address: row.address } : {}), ...(row.ice ? { ice: row.ice } : {}), ...(row.note ? { note: row.note } : {}),
      ...(st(row.status) ? { status: st(row.status) } : {}),
      ...(row.category ? { category: categoryOf(row.category) } : {}),
      ...(num(row.price_tile) ? { price_tile: num(row.price_tile) } : {}), ...(num(row.price_plinthe) ? { price_plinthe: num(row.price_plinthe) } : {}),
      ...(num(row.price_angle) ? { price_angle: num(row.price_angle) } : {}),
    };
    const prev = byPhone.get(phone);
    if (prev) {
      const extra = { ...((prev.extra as Record<string, string>) ?? {}), ...extraRow };
      const patch = Object.fromEntries(Object.entries({ ...values, extra }).filter(([k, v]) => JSON.stringify((prev as Record<string, unknown>)[k]) !== JSON.stringify(v)));
      if (!Object.keys(patch).length) return void out.unchanged++;
      b.update('resellers', prev.id, { ...patch, updated_at: now });
      Object.assign(prev, patch);
      out.updated++;
      return;
    }
    const status = st(row.status) || 'active';
    const category = row.category ? categoryOf(row.category) : 'revendeur';
    const lead_code = linkLead(b, leads, phone, { name, company: row.company, city: row.city, phone: phoneRaw, status, category }, user, now, used);
    const created = b.append('resellers', {
      id: newId('r_'), name, company: '', email: '', city: '', address: '', ice: '', note: '', price_tile: 0, price_plinthe: 0, price_angle: 0, ...values,
      status, category, phone_e164: phone, phone_raw: phoneRaw, lead_code, delivery_included: false, portal: false, password_hash: '', session_version: 1,
      extra: extraRow, created_at: now, updated_at: now,
    });
    byPhone.set(phone, created);
    if (email) emails.set(email, created.id);
    out.created++;
  });
  if (b.ops.length) await b.commit();
  return out;
}

// ---------------------------------------------------------------- portal

/** Price of an order at the reseller's own prices (delivery added unless included in their prices). */
export function resellerQuote(r: Pick<Reseller, 'price_tile' | 'price_plinthe' | 'price_angle' | 'delivery_included'>, o: { tiles: number; plinthes: number; angles: number }, costs: Parameters<typeof deliveryFor>[1]) {
  const products = r2(o.tiles * (r.price_tile || 0) + o.plinthes * (r.price_plinthe || 0) + o.angles * (r.price_angle || 0));
  const delivery = deliveryFor(o.tiles, costs);
  const deliveryCharged = r.delivery_included ? 0 : delivery.price;
  return { products, delivery: deliveryCharged, boxes: delivery.boxes, total: r2(products + deliveryCharged), priced: (r.price_tile || 0) > 0 || o.tiles === 0 };
}

export const portalOrderSchema = z.object({
  colors: z.record(z.enum(TILE_COLORS), z.number().int().min(0).max(1e6)).default({}),
  plinthes: z.number().int().min(0).max(1e6).default(0),
  angles: z.number().int().min(0).max(1e6).default(0),
  city: z.string().trim().max(80).default(''),
  address: z.string().trim().max(300).default(''),
  note: z.string().trim().max(500).default(''),
});

export function portalProfile(r: Reseller) {
  return {
    id: r.id, name: r.name, company: r.company, email: r.email, phone: r.phone_raw, city: r.city, address: r.address, status: r.status,
    prices: { tile: r.price_tile, plinthe: r.price_plinthe, angle: r.price_angle, delivery_included: r.delivery_included },
  };
}

export async function portalMe(ctx: AppCtx, r: Reseller) {
  const settings = await loadSettings(ctx);
  const c = settings.product_costs;
  return { reseller: portalProfile(r), costs: { tiles_per_m2: c.tiles_per_m2, tiles_per_box: c.tiles_per_box, box_price: c.box_price }, currency: settings.currency };
}

/** The reseller's own orders: the ones sent from the portal (pending / approved / rejected) and their order history. */
export async function portalOrders(ctx: AppCtx, r: Reseller) {
  const { orders, deals } = await ctx.store.listMany(['orders', 'deals'] as const);
  const sent = orders
    .filter((o) => o.reseller_id === r.id)
    .map((o) => ({ id: o.id, status: o.status, date: o.date, colors: o.colors, tiles: o.tiles, plinthes: o.plinthes, angles: o.angles, total: o.prix_final, city: o.city, address: o.address, note: o.note, review_note: o.review_note, created_at: o.created_at, reviewed_at: o.reviewed_at }))
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  const history = deals
    .filter((d) => r.lead_code && d.lead_code === r.lead_code && ['won', 'open'].includes(d.status))
    .map((d) => {
      const it = (d.items && typeof d.items === 'object' ? d.items : null) as OrderItems | null;
      return { id: d.id, title: d.title, status: d.status === 'won' ? 'confirmed' : 'in_progress', at: d.won_at || d.created_at, tiles: it?.tiles || 0, colors: it?.colors ?? {}, total: it ? (it.price || 0) + (it.advance || 0) : d.amount };
    })
    .sort((a, b) => (a.at < b.at ? 1 : -1));
  return { sent, history };
}

export async function createPortalOrder(ctx: AppCtx, r: Reseller, raw: unknown) {
  const input = portalOrderSchema.parse(raw);
  const settings = await loadSettings(ctx);
  const costs = settings.product_costs;
  const colors = Object.fromEntries(Object.entries(input.colors).filter(([, n]) => n > 0));
  const tiles = tilesOf(colors);
  if (!tiles && !input.plinthes && !input.angles) throw badRequest('add at least one tile, plinthe or angle');
  const pending = (await ctx.store.list('orders')).filter((o) => o.reseller_id === r.id && o.status === 'pending').length;
  if (pending >= 20) throw new HttpError(429, 'too many orders waiting for review');
  const q = resellerQuote(r, { tiles, plinthes: input.plinthes, angles: input.angles }, costs);
  const delivery = deliveryFor(tiles, costs).price;
  const now = ctx.now().toISOString();
  const date = dayKey(now, settings.timezone);
  const label = r.company && r.name ? `${r.company} (${r.name})` : r.company || r.name || r.phone_raw;
  const b = new Batch(ctx.store);
  const order = b.append('orders', {
    id: newId('o_'), lead_code: r.lead_code, reseller_id: r.id, status: 'pending', order_status: 'Confirmer', date, full_name: label, phone: r.phone_raw,
    city: input.city || r.city, address: input.address || r.address, colors, tiles, plinthes: input.plinthes, angles: input.angles,
    mafloor: mafloorPrice({ tiles, plinthes: input.plinthes, angles: input.angles, delivery }, costs).total, delivery, prix_final: q.total, avance: 0, tva: 0,
    pose: false, pose_price: 0, pose_cost: 0, pay_mode: '', ref: '', note: ['Commande revendeur (portail)', !q.priced && 'prix à confirmer', input.note].filter(Boolean).join(' · '),
    created_by: '', created_at: now, reviewed_by: '', reviewed_at: '', review_note: '', updated_at: now,
  });
  if (r.lead_code) b.append('notes', { id: newId('n_'), lead_code: r.lead_code, user_id: '', body: `Commande revendeur reçue (à valider): ${tiles} dalles, ${q.total} MAD`, created_at: now });
  const pushes: PushJob[] = [];
  const admins = (await ctx.store.list('users')).filter((u) => u.active && u.role === 'admin');
  for (const a of admins) notify(b, pushes, { user_id: a.id, kind: 'order', title: `🏪 Commande revendeur: ${label}`, body: `${tiles} dalles · ${q.total} MAD · à valider`, lead_code: r.lead_code, now });
  await b.commit();
  if (pushes.length) {
    const { sendPushes } = await import('./push');
    ctx.waitUntil(sendPushes(ctx, pushes).catch(() => {}));
  }
  return order;
}

// ---------------------------------------------------------------- inactivity alerts

/** Notify admins once when an active reseller has not ordered for settings.reseller_alert_days days. */
export async function resellerAlerts(ctx: AppCtx): Promise<number> {
  const settings = await loadSettings(ctx);
  const days = settings.reseller_alert_days;
  if (!days) return 0;
  await ensureResellers(ctx);
  const { resellers, deals, users } = await ctx.store.listMany(['resellers', 'deals', 'users'] as const);
  const byLead = groupDeals(deals);
  const now = ctx.now();
  const admins = users.filter((u) => u.active && u.role === 'admin');
  const b = new Batch(ctx.store);
  const pushes: PushJob[] = [];
  let n = 0;
  for (const r of resellers) {
    if (r.status !== 'active') continue;
    const s = statsFor(byLead.get(r.lead_code) ?? [], settings.product_costs.tiles_per_m2, now);
    const since = s.last_order_at || isoOf(r.created_at);
    if (!since) continue;
    const idle = Math.floor((now.getTime() - new Date(since).getTime()) / 86_400_000);
    if (idle < days || (r.alerted_at && r.alerted_at > since)) continue; // one alert per quiet period
    const label = r.company || r.name || r.phone_raw;
    for (const a of admins) notify(b, pushes, { user_id: a.id, kind: 'reseller_idle', title: `🏪 ${label}: pas de commande depuis ${idle} jours`, body: s.last_order_at ? `Dernière commande le ${safeDay(s.last_order_at, settings.timezone)}` : 'Aucune commande encore', lead_code: r.lead_code, now: now.toISOString() });
    b.update('resellers', r.id, { alerted_at: now.toISOString() });
    n++;
  }
  if (!b.ops.length) return 0;
  await b.commit();
  if (pushes.length) {
    const { sendPushes } = await import('./push');
    ctx.waitUntil(sendPushes(ctx, pushes).catch(() => {}));
  }
  return n;
}

// ---------------------------------------------------------------- Google Sheet sync

const SYNC_STATE = 'resellers:sync:state'; // { [phone]: hash of the row as last applied }
const SYNC_LAST = 'resellers:sync:last'; // { at, summary, error }

export interface ResellerSyncReport {
  at: string;
  tab: string;
  rows: number;
  changed: number;
  created: number;
  updated: number;
  skipped: number;
  /** when rows changed in the sheet were last applied */
  last_change_at?: string;
  error?: string;
}

function hashOf(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

export async function lastResellerSync(ctx: AppCtx): Promise<ResellerSyncReport | null> {
  const raw = await ctx.env.KV.get(SYNC_LAST);
  return raw ? (JSON.parse(raw) as ResellerSyncReport) : null;
}

/**
 * Read the resellers Google Sheet and apply the rows that changed in the sheet since the last run (matched by phone).
 * Rows that did not change in the sheet are left alone, so edits made in the app are not overwritten.
 * Rows removed from the sheet are kept in the app.
 */
export async function syncResellerSheet(
  ctx: AppCtx,
  read: (url: string, tab: string) => Promise<{ tab: string; rows: string[][] }> = (url, tab) => readGoogleSheet(ctx.env, url, tab),
  force = false,
): Promise<ResellerSyncReport | null> {
  const cfg = (await loadSettings(ctx)).reseller_sync;
  if (!cfg.enabled || !cfg.url) return null;
  const at = ctx.now().toISOString();
  let report: ResellerSyncReport = { at, tab: cfg.tab, rows: 0, changed: 0, created: 0, updated: 0, skipped: 0 };
  try {
    const { guessHeaderRow, guessMapping, rowsFromTable } = await import('../../shared/importTable');
    const { tab, rows: table } = await read(cfg.url, cfg.tab);
    const headerRow = guessHeaderRow(table);
    const header = table[headerRow - 1] ?? [];
    const saved = Object.keys(cfg.mapping).length > 0;
    const guessed = guessMapping(header);
    const mapping = header.map((h, i) => (saved ? (h in cfg.mapping ? cfg.mapping[h] : guessed[i]) : guessed[i])) as ReturnType<typeof guessMapping>;
    if (!mapping.includes('phone')) throw new Error('no phone column found in the sheet');
    const rows = rowsFromTable(table, headerRow, mapping, cfg.keep_extra);
    const state = JSON.parse((await ctx.env.KV.get(SYNC_STATE)) ?? '{}') as Record<string, string>;
    const next: Record<string, string> = {};
    const changed: typeof rows = [];
    for (const row of rows) {
      const phones = [String(row.phone ?? ''), ...String(row.phone2 ?? '').split(/[/;,|]/)].map((p) => normalizePhone(p.trim())).filter(Boolean) as string[];
      const key = phones[0];
      if (!key) { report.skipped++; continue; }
      const h = hashOf(JSON.stringify(row));
      next[key] = h;
      if (state[key] !== h) changed.push(row);
    }
    report = { ...report, tab, rows: rows.length, changed: changed.length };
    if (changed.length) {
      const admin = (await ctx.store.list('users')).find((u) => u.active && u.role === 'admin');
      if (!admin) throw new Error('no admin user');
      const res = await importResellers(ctx, { id: admin.id, role: 'admin', name: admin.name, email: admin.email, sv: admin.session_version }, { rows: changed });
      report = { ...report, created: res.created, updated: res.updated, skipped: report.skipped + res.skipped.length };
    }
    if (JSON.stringify(next) !== JSON.stringify(state)) await ctx.env.KV.put(SYNC_STATE, JSON.stringify(next));
  } catch (e) {
    report.error = (e as Error).message;
  }
  // KV writes are limited (free plan: 1000 / day): save the report only when it says something new
  const prev = await lastResellerSync(ctx);
  report.last_change_at = report.changed ? at : prev?.last_change_at;
  const stale = !prev || Date.parse(at) - Date.parse(prev.at) > 6 * 3600_000;
  if (force || stale || report.changed || report.error || prev?.error) await ctx.env.KV.put(SYNC_LAST, JSON.stringify(report));
  return report;
}

/** Read one tab of a Google Sheet shared with the service account ('' = the tab of the link's gid, else the first). */
export async function readGoogleSheet(env: AppCtx['env'], url: string, wanted = ''): Promise<{ tab: string; tabs: string[]; rows: string[][] }> {
  const { sheetIdOf } = await import('./sheetSync');
  const { SheetsClient } = await import('../google/sheets');
  const { getAccessToken } = await import('../google/auth');
  const id = sheetIdOf(url);
  if (!/^[A-Za-z0-9_-]{20,}$/.test(id)) throw badRequest('lien Google Sheet invalide');
  if (!env.GOOGLE_SERVICE_ACCOUNT_EMAIL || !env.GOOGLE_PRIVATE_KEY) throw new HttpError(503, 'Google is not configured on this server');
  const creds = { email: env.GOOGLE_SERVICE_ACCOUNT_EMAIL, privateKey: env.GOOGLE_PRIVATE_KEY };
  const sheets = new SheetsClient({ spreadsheetId: id, getToken: () => getAccessToken(creds, env.KV) });
  let meta;
  try {
    meta = await sheets.metadata();
  } catch {
    throw new HttpError(403, `cannot open this sheet: share it with ${env.GOOGLE_SERVICE_ACCOUNT_EMAIL} (Lecteur)`);
  }
  const gid = Number(url.match(/[#&?]gid=(\d+)/)?.[1] ?? NaN);
  const tab = meta.sheets.find((s) => s.properties.title === wanted) ?? meta.sheets.find((s) => s.properties.sheetId === gid) ?? meta.sheets[0];
  if (!tab) throw badRequest('sheet has no tabs');
  const rows = await sheets.get(`'${tab.properties.title.replace(/'/g, "''")}'!A1:AZ5000`);
  return { tab: tab.properties.title, tabs: meta.sheets.map((s) => s.properties.title), rows: rows.map((r) => r.map((v) => (v === null || v === undefined ? '' : String(v)))) };
}

/** Forget what was applied (next run applies every row again), e.g. when the sheet or the columns change. */
export async function resetResellerSync(ctx: AppCtx) {
  await ctx.env.KV.delete(SYNC_STATE);
}
