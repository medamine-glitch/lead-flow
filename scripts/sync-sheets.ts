/**
 * npm run sync-sheets [-- --every 5] [--rebuild --yes] [--dry-run]
 *
 * Keeps LeadFlow in step with two Google Sheets that the team keeps filling by hand / from the website:
 *
 *  1. Orders tab (SYNC_ORDERS_TAB, a tab of the CRM sheet itself, e.g. "Feuille 1"): one row per order
 *     (DATE, NOM DU CLIENT, NUMERO DE TELEPHONE, VILLE, ..., MONTANT TOTAL, AVANCE, pr LIVRAISON, tva,
 *     mafloor prix, Prix final, STATUT COMMANDE, MODE PAIEMENT, REF, STATUT LIVRAISON, ...).
 *     -> one lead per client (by phone), one deal + one note per order. Confirmed orders ("Confirmer"):
 *        payment = Prix final + AVANCE; expenses = mafloor prix (mafloor) and pr LIVRAISON (delivery);
 *        when "tva" holds "oui" or a number other than 0 the order is TTC and 20% of its profit is a tva
 *        expense. Finance then shows profit HT = Prix final - mafloor - livraison + avance, TTC = HT - 20%.
 *        Open orders record only their AVANCE.
 *  2. Website form sheet (SYNC_LANDING_SHEET = link or id, tab SYNC_LANDING_TAB, default Sheet1):
 *     -> form leads, one per phone; a phone that already is a lead gets the submission as a note.
 *        Recurring Status values become outcomes (Settings -> Outcomes); done* -> Won, wasted / false number
 *        -> Lost, empty -> New, other -> In follow-up.
 *
 * Sync is incremental: deploy/data/sync-state.json (SYNC_STATE_FILE) remembers which sheet row produced which
 * rows. New sheet rows are added; for an edited row the deal is updated and, because payments, expenses and
 * notes are append-only in LeadFlow, a correction entry with the difference (and a "Mise a jour" note) is
 * added; a removed row cancels its deal and reverses its payment/expenses. Work done in the app (calls, notes, stage moves)
 * is kept; a sheet status is applied to a lead only when that status cell changes, and never to a Won lead.
 * The source sheets are never modified.
 *
 * --rebuild --yes  first deletes all leads, deals, payments, notes, expenses, activity, calls, reminders,
 *                  notifications and messages (users, stages, outcomes, settings are kept) and the state file,
 *                  then imports everything again.
 * --every N        keep running, one sync every N minutes (used by deploy/START-SHARE).
 * Reads config like the other scripts (LF_VARS_FILE, else .dev.vars / .env).
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { newId, randomCode } from '../src/shared/ids';
import { normalizePhone } from '../src/shared/phone';
import type { Lead, Outcome } from '../src/shared/types';
import { Batch } from '../src/server/store/Store';
import { loadVars, sheetsFromVars } from './lib';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const dry = process.argv.includes('--dry-run');
const rebuild = process.argv.includes('--rebuild');
const every = Number(arg('every') || 0);
if (rebuild && !process.argv.includes('--yes')) {
  console.error('--rebuild deletes all CRM rows (leads, deals, payments, notes, ...). Add --yes to confirm.');
  process.exit(1);
}

const vars = loadVars();
const ORDERS_TAB = vars.SYNC_ORDERS_TAB || '';
const LANDING_ID = (vars.SYNC_LANDING_SHEET || '').match(/\/d\/([A-Za-z0-9_-]{20,})/)?.[1] ?? (vars.SYNC_LANDING_SHEET || '');
const LANDING_TAB = vars.SYNC_LANDING_TAB || 'Sheet1';
const STATE_FILE = vars.SYNC_STATE_FILE || 'deploy/data/sync-state.json';
if (!ORDERS_TAB && !LANDING_ID) {
  console.error('Nothing to sync: set SYNC_ORDERS_TAB and/or SYNC_LANDING_SHEET in the config.');
  process.exit(1);
}
const { client, store } = sheetsFromVars(vars);
const landingClient = LANDING_ID ? sheetsFromVars({ ...vars, GOOGLE_SHEET_ID: LANDING_ID }).client : null;

// ---------------------------------------------------------------- helpers
type Row = unknown[];
const cell = (r: Row, i: number) => (i < 0 ? '' : String(r[i] ?? '').trim());
const num = (r: Row, i: number) => {
  const n = Number(cell(r, i).replace(/\s|dh|mad/gi, '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
};
const up = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
const hash = (v: unknown) => createHash('sha1').update(JSON.stringify(v)).digest('hex').slice(0, 16);
const slug = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);
const round2 = (n: number) => Math.round(n * 100) / 100;
/** Sheet date: serial (days since 1899-12-30, Casablanca time UTC+1) or dd/mm/yyyy (noon). */
function toIso(v: string, withTime: boolean): string {
  if (!v) return '';
  if (/^\d{4,6}(\.\d+)?$/.test(v)) {
    const days = withTime ? Number(v) : Math.floor(Number(v)) + 0.5;
    return new Date(Date.UTC(1899, 11, 30) + days * 86400000 - 3600000).toISOString();
  }
  const m = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  return m ? new Date(Date.UTC(+m[3] < 100 ? 2000 + +m[3] : +m[3], +m[2] - 1, +m[1], 11)).toISOString() : '';
}
const payMethod = (s: string) => (/vir/i.test(s) ? 'transfer' : /ch[eè]q/i.test(s) ? 'cheque' : /cart/i.test(s) ? 'card' : 'cash');
const stageOfStatus = (s: string) => {
  const t = s.toLowerCase();
  if (!t) return 'new';
  if (/^done/.test(t)) return 'won';
  if (/^(wasted|false num|false number|incorrect number)/.test(t)) return 'lost';
  return 'follow_up';
};
const PALETTE = ['#0ea5e9', '#f59e0b', '#8b5cf6', '#10b981', '#ef4444', '#14b8a6', '#6366f1', '#f97316', '#84cc16', '#ec4899', '#64748b', '#a855f7', '#22c55e', '#eab308', '#06b6d4'];

// ---------------------------------------------------------------- state
interface OrderState { h: string; lead: string; deal: string; amount: number; won: boolean; paid: number; exp: Record<string, number> }
interface SubState { h: string; status: string; lead: string }
interface State { orders: Record<string, OrderState>; landing: Record<string, SubState> }
function loadState(): State {
  if (!existsSync(STATE_FILE)) return { orders: {}, landing: {} };
  return JSON.parse(readFileSync(STATE_FILE, 'utf8')) as State;
}
function saveState(s: State) {
  mkdirSync(dirname(STATE_FILE), { recursive: true });
  writeFileSync(STATE_FILE + '.tmp', JSON.stringify(s));
  renameSync(STATE_FILE + '.tmp', STATE_FILE);
}

// ---------------------------------------------------------------- one sync pass
async function syncOnce(): Promise<string> {
  const state = loadState();
  const { leads, users, outcomes } = await store.listMany(['leads', 'users', 'outcomes'] as const, { fresh: true });
  const admin = users.find((u) => u.role === 'admin' && u.active);
  if (!admin) throw new Error('No admin user: run create-admin first.');
  const now = new Date().toISOString();
  const b = new Batch(store);
  const leadByCode = new Map<string, Lead>(leads.map((l) => [l.code, l]));
  const leadByPhone = new Map<string, Lead>(leads.filter((l) => l.phone_e164).map((l) => [l.phone_e164, l]));
  const used = new Set(leads.map((l) => l.code));
  const newCode = () => { let c; do c = randomCode(6); while (used.has(c)); used.add(c); return c; };
  const patchLead = (code: string, patch: Partial<Lead>) => {
    const l = leadByCode.get(code);
    if (l) Object.assign(l, patch);
    b.update('leads', code, { ...patch, updated_at: now } as never);
  };
  const createLead = (fields: Partial<Lead>): Lead => {
    const lead = {
      code: newCode(), full_name: 'Client', phone_e164: '', phone_raw: '', email: '', city: '', service_interest: '', source: 'manual',
      campaign: '', utm_source: '', utm_medium: '', utm_campaign: '', utm_content: '', utm_term: '', ad_name: '', fbclid: '', fbp: '', fbc: '',
      landing_page: '', referrer: '', attribution: 'manual', stage: 'new', last_outcome: '', last_note: '', call_attempts: 0, last_call_at: '',
      next_followup_at: '', assigned_to: admin.id, deal_value: 0, lost_reason: '', first_message_at: '', last_inbound_at: '', last_outbound_at: '',
      unread: 0, returned_lead: false, archived: false, created_at: now, updated_at: now, ctwa_clid: '', ...fields,
    } as Lead;
    b.append('leads', lead as never);
    b.append('activity_log', { id: newId('a_'), lead_code: lead.code, user_id: admin.id, kind: 'lead_created', data: { source: 'sheet-sync' }, created_at: lead.created_at });
    leadByCode.set(lead.code, lead);
    if (lead.phone_e164) leadByPhone.set(lead.phone_e164, lead);
    return lead;
  };
  const stats = { ordersNew: 0, ordersChanged: 0, ordersRemoved: 0, subsNew: 0, subsChanged: 0, subsRemoved: 0, leadsNew: 0, outcomesNew: 0 };
  const warnings: string[] = [];
  const touchedLeads = new Set<string>();
  /** Bring an order's booked payment/expenses to the target amounts by appending the difference (ledger style). */
  const book = (st: OrderState, pay: number, exp: Record<string, number>, method: string, payNote: string, at: string, day: string, who: string, prefix: string) => {
    const dp = round2(pay - (st.paid || 0));
    if (dp !== 0) {
      b.append('payments', { id: newId('p_'), deal_id: st.deal, lead_code: st.lead, amount: dp, method, paid_at: at, note: (prefix + payNote).trim(), user_id: admin.id, created_at: at });
      st.paid = round2(pay);
    }
    for (const [cat, v] of Object.entries(exp)) {
      const d = round2(v - (st.exp[cat] || 0));
      if (d === 0) continue;
      b.append('expenses', { id: newId('e_'), category: cat, amount: d, campaign: '', date: day, note: prefix + (cat === 'tva' ? `TTC: 20% du profit - ${who}` : who), user_id: admin.id, created_at: at });
      st.exp[cat] = round2(v);
    }
  };

  // ---------------- 1. orders
  if (ORDERS_TAB) {
    const rows: Row[] = await client.get(`'${ORDERS_TAB.replace(/'/g, "''")}'!A1:AZ`);
    const header = (rows[0] ?? []).map(up);
    const col = (n: string) => header.indexOf(n);
    const C = {
      date: col('DATE'), name: col('NOM DU CLIENT'), phone: col('NUMERO DE TELEPHONE'), city: col('VILLE'), address: col('ADRESSE DU CLIENT'),
      plinthe: col('PLINTHE ET ANGLE'), qty: col('QUANTITE PAR DALLE'), total: col('MONTANT TOTAL'), advance: col('AVANCE'),
      delivery: col('PR LIVRAISON'), tva: col('TVA'), mafloor: col('MAFLOOR PRIX'), finalPrice: col('PRIX FINAL'),
      orderStatus: col('STATUT COMMANDE'), payMode: col('MODE PAIEMENT'), ref: col('REF'), deliveryStatus: col('STATUT LIVRAISON'),
      bande: col('Q BANDE'), coin: col('Q PAR COIN'),
    };
    if (C.name < 0 || C.phone < 0) throw new Error(`'${ORDERS_TAB}': columns NOM DU CLIENT / NUMERO DE TELEPHONE not found`);
    const colours = ['NOIR', 'GRIS', 'BLEU', 'ROUGE', 'VERT', 'BEIGE', 'BLANC', 'MARRON'].map((n) => ({ n, i: header.indexOf(n) })).filter((x) => x.i >= 0);
    const seen = new Map<string, number>();
    const present = new Set<string>();
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      const name = cell(r, C.name), raw = cell(r, C.phone);
      if (!name && !raw) continue;
      const lineNo = i + 1;
      // identity of an order: date + phone + REF (+ #n for identical rows); prices may be corrected later
      let key = `o|${cell(r, C.date)}|${raw.replace(/\D/g, '')}|${cell(r, C.ref)}`;
      if (!raw && !cell(r, C.ref)) key += `|${name.toLowerCase()}`;
      const dup = (seen.get(key) ?? 0) + 1;
      seen.set(key, dup);
      if (dup > 1) key += `#${dup}`;
      present.add(key);
      const h = hash(r);
      const prev = state.orders[key];
      if (prev && prev.h === h) continue;

      const phone = normalizePhone(raw) ?? '';
      const at = toIso(cell(r, C.date), false) || now;
      const day = at.slice(0, 10);
      const isWon = up(cell(r, C.orderStatus)).startsWith('CONFIRM');
      const price = num(r, C.finalPrice) || num(r, C.total);
      const advance = num(r, C.advance), mafloor = num(r, C.mafloor), livraison = num(r, C.delivery);
      const tvaCell = up(cell(r, C.tva));
      const ttc = tvaCell === 'OUI' || (tvaCell !== '' && tvaCell !== '0' && num(r, C.tva) !== 0);
      const amount = price + advance;
      const ref = cell(r, C.ref);
      const who = `${ref || 'sans ref'} - ${name || raw} (ligne ${lineNo})`;

      // money of this order
      let payAmount = 0;
      const exp: Record<string, number> = { mafloor: 0, delivery: 0, tva: 0 };
      let profit: number | null = null;
      if (isWon) {
        payAmount = amount;
        if (!mafloor) warnings.push(`commandes ligne ${lineNo} (${who}): pas de prix mafloor`);
        if (mafloor > Math.max(amount, 1) * 1.5) warnings.push(`commandes ligne ${lineNo} (${who}): mafloor ${cell(r, C.mafloor)} > prix+avance ${amount}, depenses ignorees`);
        else {
          exp.mafloor = mafloor;
          exp.delivery = livraison;
          profit = amount - mafloor - livraison;
          if (ttc && profit > 0) { exp.tva = round2(profit * 0.2); profit -= exp.tva; }
        }
      } else payAmount = advance;

      const cols = colours.map((c) => (cell(r, c.i) ? `${c.n.toLowerCase()} ${cell(r, c.i)}` : '')).filter(Boolean).join(', ');
      const noteBody = [
        `Commande${ref ? ' ' + ref : ''} (${cell(r, C.date) ? day : 'sans date'}, ligne ${lineNo})`,
        cell(r, C.address) && `Adresse: ${cell(r, C.address).replace(/\n/g, ', ')}`,
        cell(r, C.qty) && `Dalles: ${cell(r, C.qty)}`,
        cell(r, C.plinthe) && cell(r, C.plinthe) !== '0' && `Plinthe/angle: ${cell(r, C.plinthe)}`,
        cell(r, C.bande) && `Q bande: ${cell(r, C.bande)}`,
        cell(r, C.coin) && `Q par coin: ${cell(r, C.coin)}`,
        cols && `Couleurs: ${cols}`,
        price && `Prix final: ${price} MAD`,
        advance && `Avance: ${advance} MAD`,
        mafloor && `Prix mafloor: ${mafloor} MAD`,
        livraison && `Livraison: ${livraison} MAD`,
        `TVA: ${ttc ? 'TTC' : 'HT'}`,
        profit !== null && `Profit ${ttc ? 'TTC' : 'HT'}: ${round2(profit)} MAD`,
        cell(r, C.orderStatus) && `Statut: ${cell(r, C.orderStatus)}`,
        cell(r, C.deliveryStatus) && `Livraison statut: ${cell(r, C.deliveryStatus)}`,
        cell(r, C.payMode) && `Paiement: ${cell(r, C.payMode)}`,
      ].filter(Boolean).join('\n');
      const method = payMethod(cell(r, C.payMode));
      const payNote = isWon ? (advance ? `Prix final ${price} + avance ${advance}` : '') : 'Avance';

      if (!prev) {
        // new order: find or create the client
        let lead = phone ? leadByPhone.get(phone) : undefined;
        if (!lead) {
          lead = createLead({
            full_name: name || raw || 'Client', phone_e164: phone, phone_raw: raw, city: cell(r, C.city), service_interest: 'Dalles / revetement',
            stage: isWon ? 'won' : 'follow_up', last_outcome: isWon ? 'became_client' : '', created_at: at, updated_at: at,
          });
          stats.leadsNew++;
        } else {
          const patch: Partial<Lead> = { returned_lead: true };
          if (isWon && lead.stage !== 'won') Object.assign(patch, { stage: 'won', last_outcome: 'became_client', next_followup_at: '', lost_reason: '' });
          if (!lead.city && cell(r, C.city)) patch.city = cell(r, C.city);
          if (at < lead.created_at) patch.created_at = at;
          patchLead(lead.code, patch);
        }
        const deal = b.append('deals', {
          id: newId('dl_'), lead_code: lead.code, title: ref ? `Commande ${ref}` : 'Commande', amount, status: isWon ? 'won' : 'open',
          user_id: admin.id, campaign: '', source: lead.source, won_at: isWon ? at : '', created_at: at, updated_at: now,
        });
        const st: OrderState = { h, lead: lead.code, deal: deal.id, amount, won: isWon, paid: 0, exp: {} };
        book(st, payAmount, exp, method, payNote, at, day, who, '');
        b.append('notes', { id: newId('n_'), lead_code: lead.code, user_id: admin.id, body: noteBody, created_at: at });
        state.orders[key] = st;
        touchedLeads.add(lead.code);
        stats.ordersNew++;
      } else {
        // edited order: update what it produced
        b.update('deals', prev.deal, { amount, status: isWon ? 'won' : 'open', title: ref ? `Commande ${ref}` : 'Commande', won_at: isWon ? at : '', updated_at: now });
        book(prev, payAmount, exp, method, payNote, now, now.slice(0, 10), who, `Correction feuille (ligne ${lineNo}): `);
        b.append('notes', { id: newId('n_'), lead_code: prev.lead, user_id: admin.id, body: `Mise a jour depuis la feuille\n${noteBody}`, created_at: now });
        const lead = leadByCode.get(prev.lead);
        if (lead && isWon && !prev.won && lead.stage !== 'won') patchLead(lead.code, { stage: 'won', last_outcome: 'became_client', next_followup_at: '', lost_reason: '' });
        Object.assign(prev, { h, amount, won: isWon });
        touchedLeads.add(prev.lead);
        stats.ordersChanged++;
      }
    }
    // rows removed from the sheet
    for (const [key, st] of Object.entries(state.orders)) {
      if (present.has(key)) continue;
      b.update('deals', st.deal, { status: 'cancelled', amount: 0, won_at: '', updated_at: now });
      book(st, 0, { mafloor: 0, delivery: 0, tva: 0 }, 'other', '', now, now.slice(0, 10), key, 'Ligne supprimee de la feuille: ');
      st.amount = 0; st.won = false;
      b.append('notes', { id: newId('n_'), lead_code: st.lead, user_id: admin.id, body: `Commande supprimee de la feuille (deal annule)`, created_at: now });
      touchedLeads.add(st.lead);
      delete state.orders[key];
      stats.ordersRemoved++;
    }
    // deal value of touched clients = their confirmed orders
    for (const code of touchedLeads) {
      const value = Object.values(state.orders).filter((o) => o.lead === code && o.won).reduce((a, o) => a + o.amount, 0);
      if (leadByCode.has(code)) patchLead(code, { deal_value: value });
    }
  }

  // ---------------- 2. website form leads
  if (landingClient) {
    const rows: Row[] = await landingClient.get(`'${LANDING_TAB.replace(/'/g, "''")}'!A1:AZ`);
    // A date, B name, C phone, D city, E address, F activity, G tiles, H m2, I price, J spaces, K detail, L theme, M Status, N notes, Y notes
    const C = { date: 0, name: 1, phone: 2, city: 3, address: 4, activity: 5, tiles: 6, m2: 7, price: 8, spaces: 9, detail: 10, theme: 11, status: 12, notes: 13, notes2: 24 };
    const subs: { key: string; r: Row; lineNo: number; at: string }[] = [];
    const seen = new Map<string, number>();
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      if (!cell(r, C.name) && !cell(r, C.phone)) continue;
      let key = `l|${cell(r, C.date)}|${cell(r, C.phone).replace(/\D/g, '')}|${cell(r, C.phone) ? '' : cell(r, C.name).toLowerCase()}`;
      const dup = (seen.get(key) ?? 0) + 1;
      seen.set(key, dup);
      if (dup > 1) key += `#${dup}`;
      subs.push({ key, r, lineNo: i + 1, at: toIso(cell(r, C.date), true) });
    }
    // statuses -> outcomes (recurring ones, or done*); "false num" = wrong_number
    const counts = new Map<string, number>();
    for (const s of subs) { const t = cell(s.r, C.status).toLowerCase(); if (t) counts.set(t, (counts.get(t) || 0) + 1); }
    const outcomeIds = new Set(outcomes.map((o: Outcome) => o.id));
    let order = Math.max(0, ...outcomes.map((o) => o.order));
    let total = outcomes.length;
    const outcomeOf = (status: string): string => {
      const t = status.toLowerCase();
      if (!t) return '';
      if (/^(false num|false number|incorrect number)/.test(t)) return 'wrong_number';
      const id = slug(t);
      if (outcomeIds.has(id)) return id;
      if (id.length < 2 || ((counts.get(t) ?? 0) < 2 && !/^done/.test(t)) || total >= 30) return '';
      b.append('outcomes', { id, label: t.slice(0, 60), color: PALETTE[total % PALETTE.length], order: ++order, active: true });
      outcomeIds.add(id);
      total++;
      stats.outcomesNew++;
      return id;
    };
    const applyStatus = (code: string, status: string) => {
      const lead = leadByCode.get(code);
      if (!lead || lead.stage === 'won' || !status) return;
      const stage = stageOfStatus(status);
      const patch: Partial<Lead> = { last_note: status.slice(0, 200) };
      const o = outcomeOf(status);
      if (o) patch.last_outcome = o;
      if (stage !== 'new') patch.stage = stage;
      if (stage === 'lost') patch.lost_reason = status.slice(0, 100);
      patchLead(code, patch);
    };
    const present = new Set<string>();
    subs.sort((a, c) => (a.at || '').localeCompare(c.at || ''));
    for (const s of subs) {
      const r = s.r;
      present.add(s.key);
      const h = hash(r);
      const prev = state.landing[s.key];
      if (prev && prev.h === h) continue;
      const status = cell(r, C.status);
      const extra = cell(r, C.notes2) && cell(r, C.notes2) !== cell(r, C.notes) ? cell(r, C.notes2) : '';
      const body = [
        `Formulaire site (${s.at ? s.at.slice(0, 10) : 'sans date'}, ligne ${s.lineNo})`,
        cell(r, C.activity) && `Activite: ${cell(r, C.activity)}`,
        cell(r, C.address) && `Adresse: ${cell(r, C.address).replace(/\n/g, ', ')}`,
        cell(r, C.tiles) && `Dalles: ${cell(r, C.tiles)}`,
        cell(r, C.m2) && `Surface: ${cell(r, C.m2)} m2`,
        cell(r, C.price) && `Prix estime: ${cell(r, C.price)} DH`,
        cell(r, C.spaces) && `Espaces: ${cell(r, C.spaces)}`,
        cell(r, C.detail) && `Detail: ${cell(r, C.detail)}`,
        cell(r, C.theme) && `Theme: ${cell(r, C.theme)}`,
        status && `Status: ${status}`,
        cell(r, C.notes) && `Notes: ${cell(r, C.notes)}`,
        extra && `Notes: ${extra}`,
      ].filter(Boolean).join('\n');
      if (!prev) {
        const raw = cell(r, C.phone);
        const phone = normalizePhone(raw) ?? '';
        let lead = phone ? leadByPhone.get(phone) : undefined;
        const at = s.at || now;
        if (!lead) {
          const stage = stageOfStatus(status);
          lead = createLead({
            full_name: cell(r, C.name) || raw || 'Client', phone_e164: phone, phone_raw: raw, city: cell(r, C.city),
            service_interest: cell(r, C.activity).slice(0, 120), source: 'form', attribution: 'form', stage,
            deal_value: stage === 'won' ? Number(cell(r, C.price).replace(/[^\d.]/g, '')) || 0 : 0, created_at: at, updated_at: at,
          });
          stats.leadsNew++;
        } else {
          const patch: Partial<Lead> = { returned_lead: true };
          if (!lead.city && cell(r, C.city)) patch.city = cell(r, C.city);
          if (!lead.service_interest && cell(r, C.activity)) patch.service_interest = cell(r, C.activity).slice(0, 120);
          if (at < lead.created_at) patch.created_at = at;
          patchLead(lead.code, patch);
        }
        applyStatus(lead.code, status);
        b.append('notes', { id: newId('n_'), lead_code: lead.code, user_id: admin.id, body, created_at: at });
        state.landing[s.key] = { h, status, lead: lead.code };
        stats.subsNew++;
      } else {
        b.append('notes', { id: newId('n_'), lead_code: prev.lead, user_id: admin.id, body: `Mise a jour depuis la feuille\n${body}`, created_at: now });
        if (status !== prev.status) applyStatus(prev.lead, status);
        Object.assign(prev, { h, status });
        stats.subsChanged++;
      }
    }
    for (const [key, st] of Object.entries(state.landing)) {
      if (present.has(key)) continue;
      b.append('notes', { id: newId('n_'), lead_code: st.lead, user_id: admin.id, body: 'Formulaire supprime de la feuille', created_at: now });
      delete state.landing[key];
      stats.subsRemoved++;
    }
  }

  const changes = Object.values(stats).some((v) => v > 0);
  const summary = `orders +${stats.ordersNew} ~${stats.ordersChanged} -${stats.ordersRemoved} | website +${stats.subsNew} ~${stats.subsChanged} -${stats.subsRemoved} | new leads ${stats.leadsNew} | new outcomes ${stats.outcomesNew}`;
  if (!changes) return 'no changes';
  if (dry) return `${summary} (dry run, nothing written)\n${warnings.map((w) => '  ! ' + w).join('\n')}`;
  const res = await b.commit();
  if (res.queued) throw new Error('Google Sheets unavailable: nothing written, will retry');
  saveState(state);
  return `${summary}${warnings.length ? `\n${warnings.map((w) => '  ! ' + w).join('\n')}` : ''}`;
}

// ---------------------------------------------------------------- main
if (rebuild && !dry) {
  const CLEAR = ['leads', 'deals', 'payments', 'notes', 'expenses', 'activity_log', 'call_logs', 'reminders', 'notifications', 'messages'];
  const meta = await client.metadata();
  const requests: unknown[] = [];
  for (const s of meta.sheets) {
    const n = s.properties.gridProperties?.rowCount ?? 0;
    if (!CLEAR.includes(s.properties.title) || n <= 1) continue;
    // Sheets refuses to delete every non-frozen row: blank row 2, then delete rows 3..n.
    requests.push({ updateCells: { range: { sheetId: s.properties.sheetId, startRowIndex: 1, endRowIndex: 2 }, fields: 'userEnteredValue' } });
    if (n > 2) requests.push({ deleteDimension: { range: { sheetId: s.properties.sheetId, dimension: 'ROWS', startIndex: 2, endIndex: n } } });
  }
  if (requests.length) await client.batchUpdate(requests);
  saveState({ orders: {}, landing: {} });
  console.log(`Rebuild: cleared ${CLEAR.join(', ')}.`);
}

const stamp = () => new Date().toLocaleTimeString('fr-MA', { hour12: false });
async function run() {
  try {
    console.log(`[sync ${stamp()}] ${await syncOnce()}`);
  } catch (e) {
    console.error(`[sync ${stamp()}] FAILED: ${(e as Error).message}`);
    if (!every) process.exitCode = 1;
  }
}
await run();
if (every > 0) {
  console.log(`[sync] every ${every} min (Ctrl+C to stop)`);
  setInterval(run, every * 60_000);
}
