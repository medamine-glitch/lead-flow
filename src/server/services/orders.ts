/**
 * Orders entered in the app.
 * - An agent (or admin) creates an order from a client's card: it is saved in the CRM's own `orders` tab as "pending".
 * - The original orders sheet (Feuille 1) is NOT touched until an admin approves the order. Approval appends ONE new
 *   row at the bottom of Feuille 1 (existing rows are never changed); the sheet sync then imports it as usual
 *   (deal, payment, expenses, products) within 5 minutes.
 */
import { z } from 'zod';
import { dayKey } from '../../shared/time';
import { newId } from '../../shared/ids';
import { orderInputSchema, tilesOf, TILE_COLORS, type OrderInput } from '../../shared/orders';
import type { RowOf } from '../../shared/tabs';
import { loadSettings, type AppCtx } from '../context';
import type { Env, SessionUser } from '../env';
import { getAccessToken } from '../google/auth';
import { cellData, SheetsClient } from '../google/sheets';
import { badRequest, forbidden, HttpError, notFound } from '../lib/http';
import { Batch } from '../store/Store';
import { accessFilter, upsertSetting } from './leads';
import { notify, type PushJob } from './notify';
import { sheetIdOf } from './sheetSync';

export type Order = RowOf<'orders'>;

export async function listOrders(ctx: AppCtx, user: SessionUser): Promise<(Order & { created_by_name: string })[]> {
  const [{ orders, leads, users }, can] = await Promise.all([ctx.store.listMany(['orders', 'leads', 'users'] as const), accessFilter(ctx, user)]);
  const byCode = new Map(leads.map((l) => [l.code, l]));
  const names = new Map(users.map((u) => [u.id, u.name]));
  return orders
    .filter((o) => user.role === 'admin' || o.created_by === user.id || (byCode.get(o.lead_code) && can(byCode.get(o.lead_code)!)))
    .map((o) => ({ ...o, created_by_name: names.get(o.created_by) ?? (o.reseller_id ? 'Revendeur (portail)' : '') }))
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
}

function fields(input: OrderInput) {
  const colors = Object.fromEntries(Object.entries(input.colors).filter(([, n]) => n > 0));
  const pose = input.pose ? { pose_price: input.pose_price, pose_cost: input.pose_cost } : { pose_price: 0, pose_cost: 0 };
  return { ...input, ...pose, colors, tiles: tilesOf(colors) };
}

export async function createOrder(ctx: AppCtx, user: SessionUser, raw: unknown): Promise<Order> {
  const input = orderInputSchema.parse(raw);
  const lead = await ctx.store.get('leads', input.lead_code);
  if (!lead) throw notFound('client not found');
  if (!(await accessFilter(ctx, user))(lead)) throw forbidden('not your lead');
  const f = fields(input);
  if (!f.tiles && !f.plinthes && !f.angles) throw badRequest('add at least one tile, plinthe or angle');
  const now = ctx.now().toISOString();
  const b = new Batch(ctx.store);
  const order = b.append('orders', {
    id: newId('o_'), status: 'pending', ...f, created_by: user.id, created_at: now, reviewed_by: '', reviewed_at: '', review_note: '', updated_at: now,
  }) as Order;
  b.append('notes', { id: newId('n_'), lead_code: lead.code, user_id: user.id, body: `Commande créée (à valider): ${f.tiles} dalles, prix final ${f.prix_final} MAD${f.avance ? `, avance ${f.avance} MAD` : ''}`, created_at: now });
  const pushes: PushJob[] = [];
  const admins = (await ctx.store.list('users')).filter((u) => u.active && u.role === 'admin' && u.id !== user.id);
  for (const a of admins) notify(b, pushes, { user_id: a.id, kind: 'order', title: `🧾 Commande à valider: ${f.full_name}`, body: `${f.tiles} dalles · ${f.prix_final} MAD · par ${user.name}`, lead_code: lead.code, now });
  await b.commit();
  if (pushes.length) {
    const { sendPushes } = await import('./push');
    ctx.waitUntil(sendPushes(ctx, pushes).catch(() => {}));
  }
  return order;
}

async function pendingOrder(ctx: AppCtx, id: string): Promise<Order> {
  const o = await ctx.store.get('orders', id);
  if (!o) throw notFound('order not found');
  if (o.status !== 'pending') throw badRequest(`order already ${o.status}`);
  return o;
}

export async function updateOrder(ctx: AppCtx, user: SessionUser, id: string, raw: unknown): Promise<Order> {
  const o = await pendingOrder(ctx, id);
  if (user.role !== 'admin' && o.created_by !== user.id) throw forbidden('only its author or an admin can edit this order');
  const f = fields(orderInputSchema.parse({ ...raw as object, lead_code: o.lead_code }));
  const patch = { ...f, updated_at: ctx.now().toISOString() };
  const b = new Batch(ctx.store);
  b.update('orders', id, patch);
  await b.commit();
  return { ...o, ...patch };
}

export async function rejectOrder(ctx: AppCtx, user: SessionUser, id: string, note: string): Promise<Order> {
  const o = await pendingOrder(ctx, id);
  const now = ctx.now().toISOString();
  const patch = { status: 'rejected', reviewed_by: user.id, reviewed_at: now, review_note: note, updated_at: now };
  const b = new Batch(ctx.store);
  b.update('orders', id, patch);
  b.append('notes', { id: newId('n_'), lead_code: o.lead_code, user_id: user.id, body: `Commande refusée${note ? `: ${note}` : ''}`, created_at: now });
  if (o.created_by && o.created_by !== user.id) notify(b, [], { user_id: o.created_by, kind: 'order', title: `Commande refusée: ${o.full_name}`, body: note || 'Voir la commande', lead_code: o.lead_code, now });
  await b.commit();
  return { ...o, ...patch };
}

const norm = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();

/** The row to append to Feuille 1, matched to its header names (unknown columns stay empty). */
export function sheetRow(header: unknown[], o: Order): (string | number | '')[] {
  const [y, m, d] = o.date.split('-');
  const colors = (o.colors ?? {}) as Record<string, number>;
  const local = o.phone.replace(/\s/g, '').replace(/^\+212/, '0');
  const values: Record<string, string | number | ''> = {
    DATE: `${d}/${m}/${y}`,
    'NOM DU CLIENT': o.full_name,
    'NUMERO DE TELEPHONE': local,
    VILLE: o.city,
    'ADRESSE DU CLIENT': o.address,
    'PLINTHE ET ANGLE': o.plinthes + o.angles || '',
    'QUANTITE PAR DALLE': o.tiles || '',
    AVANCE: o.avance || '',
    'PR LIVRAISON': o.delivery || '',
    TVA: o.tva || '',
    // Pose by our team: the client's pose price goes into PRIX FINAL, the team's cost into MAFLOOR PRIX.
    'MAFLOOR PRIX': o.mafloor + (o.pose ? o.pose_cost || 0 : 0) || '',
    'PRIX FINAL': o.prix_final + (o.pose ? o.pose_price || 0 : 0) || '',
    'STATUT COMMANDE': o.order_status,
    'MODE PAIEMENT': o.pay_mode,
    REF: o.ref,
    'Q BANDE': o.plinthes || '',
    'Q PAR COIN': o.angles || '',
  };
  for (const c of TILE_COLORS) values[c] = colors[c] || '';
  return header.map((h) => values[norm(h)] ?? '');
}

function ordersClient(env: Env): { client: SheetsClient; tab: string } {
  const id = sheetIdOf(env.SYNC_ORDERS_SHEET) || '';
  const tab = env.SYNC_ORDERS_TAB || '';
  if (!id || !tab || !env.GOOGLE_SERVICE_ACCOUNT_EMAIL || !env.GOOGLE_PRIVATE_KEY) throw new HttpError(503, 'orders sheet not configured (SYNC_ORDERS_SHEET, SYNC_ORDERS_TAB)');
  const creds = { email: env.GOOGLE_SERVICE_ACCOUNT_EMAIL, privateKey: env.GOOGLE_PRIVATE_KEY };
  return { client: new SheetsClient({ spreadsheetId: id, getToken: () => getAccessToken(creds, env.KV) }), tab };
}

export async function approveOrder(ctx: AppCtx, user: SessionUser, id: string, client?: { client: SheetsClient; tab: string }): Promise<Order> {
  const o = await pendingOrder(ctx, id);
  const { client: sheets, tab } = client ?? ordersClient(ctx.env);
  const header = (await sheets.get(`'${tab.replace(/'/g, "''")}'!1:1`))[0] ?? [];
  if (!header.some((h) => norm(h) === 'NOM DU CLIENT')) throw new HttpError(502, `'${tab}': header row not found`);
  const meta = await sheets.metadata();
  const sheetId = meta.sheets.find((s) => s.properties.title === tab)?.properties.sheetId;
  if (sheetId === undefined) throw new HttpError(502, `tab '${tab}' not found`);
  // appendCells adds ONE row after the last row with data; existing rows are never modified
  await sheets.batchUpdate([{ appendCells: { sheetId, rows: [{ values: sheetRow(header, o).map((v) => cellData(v)) }], fields: 'userEnteredValue' } }]);
  const now = ctx.now().toISOString();
  const patch = { status: 'approved', reviewed_by: user.id, reviewed_at: now, updated_at: now };
  const b = new Batch(ctx.store);
  b.update('orders', id, patch);
  b.append('notes', { id: newId('n_'), lead_code: o.lead_code, user_id: user.id, body: `Commande validée et ajoutée à la feuille des commandes (${o.tiles} dalles, ${o.prix_final} MAD)`, created_at: now });
  if (o.created_by && o.created_by !== user.id) notify(b, [], { user_id: o.created_by, kind: 'order', title: `✅ Commande validée: ${o.full_name}`, body: `${o.tiles} dalles · ${o.prix_final} MAD`, lead_code: o.lead_code, now });
  await b.commit();
  return { ...o, ...patch };
}

/** Purchase prices the order form needs (agents cannot read the admin settings). */
export async function orderConfig(ctx: AppCtx) {
  const s = await loadSettings(ctx);
  return { costs: s.product_costs, quote: s.quote, nextQuote: (s.quote_seq || 0) + 1 };
}

const quoteSchema = z.object({
  lead_code: z.string().max(20).default(''),
  client: z.string().trim().max(120).default(''),
  total: z.number().min(0).max(1e9),
  mode: z.enum(['HT', 'TTC']),
  summary: z.string().trim().max(300).default(''),
});

/** Gives the next quote number (N-YEAR) and writes a note on the client's card. */
export async function issueQuote(ctx: AppCtx, user: SessionUser, raw: unknown): Promise<{ number: string; seq: number }> {
  const input = quoteSchema.parse(raw);
  const s = await loadSettings(ctx);
  const nowIso = ctx.now().toISOString();
  const seq = (s.quote_seq || 0) + 1;
  const number = `${seq}-${dayKey(nowIso, s.timezone).slice(0, 4)}`;
  const lead = input.lead_code ? await ctx.store.get('leads', input.lead_code) : null;
  if (lead && !(await accessFilter(ctx, user))(lead)) throw forbidden('not your lead');
  const rows = await ctx.store.list('settings');
  const b = new Batch(ctx.store);
  upsertSetting(b, rows.map((r) => r.key), nowIso)('quote_seq', seq);
  if (lead) {
    const total = input.total.toLocaleString('fr-FR', { maximumFractionDigits: 2 });
    b.append('notes', { id: newId('n_'), lead_code: lead.code, user_id: user.id, body: `Devis N° ${number} : ${total} MAD ${input.mode}${input.summary ? ` (${input.summary})` : ''}`, created_at: nowIso });
  }
  await b.commit();
  return { number, seq };
}
