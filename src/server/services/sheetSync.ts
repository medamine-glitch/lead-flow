/**
 * Google Sheets -> LeadFlow sync (orders tab + website form sheet). Shared by scripts/sync-sheets.ts (Node, state in a
 * JSON file) and the cron Worker (state in KV, every 5 minutes). See scripts/sync-sheets.ts for the full rules.
 *
 * The row fingerprint (sha1 of the row, 16 hex chars) and the row keys must never change: a state saved by one runner
 * is reused by the other, and a different fingerprint would make every row look edited.
 */
import { canonicalOutcome } from '../../shared/outcomes';
import { createHash } from 'node:crypto';
import { newId, randomCode } from '../../shared/ids';
import { normalizePhone } from '../../shared/phone';
import { dayKey } from '../../shared/time';
import type { Lead, Outcome } from '../../shared/types';
import { getAccessToken } from '../google/auth';
import { SheetsClient } from '../google/sheets';
import { loadSettings, type AppCtx } from '../context';
import type { Env } from '../env';
import { editorsBetween, type Editor } from '../google/drive';
import { notify, type PushJob } from './notify';
import { Batch, type Store } from '../store/Store';

export interface OrderState {
  h: string; lead: string; deal: string; amount: number; won: boolean; paid: number; exp: Record<string, number>;
  /** last seen cells (column header -> value, non-empty only) and line: used to show what changed in the history */
  c?: Record<string, string>; l?: number;
}
export interface SubState { h: string; status: string; lead: string }
/** A form lead the website posted straight to LeadFlow this recently, with the same phone and day as a new sheet
 *  row, is that same submission (the sheet keeps only the day, so the time can't be compared). */
const SAME_FORM_MS = 6 * 3600_000;

export interface SyncState { orders: Record<string, OrderState>; landing: Record<string, SubState>; /** rules version; older states get every order recomputed once, silently */ v?: number; /** last time the Drive version history was read (ISO) */ ra?: string }
/** Bump when the money/product rules change so existing orders are recomputed (v2: mafloor prix includes livraison, products; v3: TTC flag on items; v4: Retour flag; v5: Retour out of finance). */
export const SYNC_RULES_VERSION = 5;

export interface SyncOptions {
  store: Store;
  /** client of the spreadsheet holding the orders tab (null = no orders sync) */
  ordersClient: SheetsClient | null;
  ordersTab: string;
  /** client of the website form spreadsheet (null = no form sync) */
  landingClient: SheetsClient | null;
  landingTab: string;
  state: SyncState;
  dry?: boolean;
  now?: Date;
  /** what a returned order (statut livraison "Retour") costs us at Sapress, dh (default 25) */
  returnFee?: number;
  /** who edited the orders spreadsheet between two times (Drive version history); optional */
  editors?: (since: string, until: string) => Promise<Editor[]>;
}

export interface SyncResult {
  /** true when something was written (state must then be saved) */
  changed: boolean;
  summary: string;
  warnings: string[];
  /** push notifications to send (admins told about edited / removed order rows) */
  pushes?: PushJob[];
  /** deals the supplier already paid us for, per the orders sheet: above the last black separator row, or REF "regler" */
  settled?: string[];
}

export interface CellChange { col: string; old: string; new: string }
type HistoryEvent = { kind: 'added' | 'edited' | 'removed'; key: string; line: number; lead: string; label: string; changes: CellChange[] | null };

/** Cells that differ between two snapshots (column -> value). */
export function diffCells(before: Record<string, string>, after: Record<string, string>): CellChange[] {
  const cols = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  return cols.filter((c) => (before[c] ?? '') !== (after[c] ?? '')).map((c) => ({ col: c, old: before[c] ?? '', new: after[c] ?? '' }));
}
/** "Ligne 55 · Karim · R12 \n Prix final : 1200 → 1300" for each edited / removed row (for the admins' notification). */
export function changeDetails(entries: { kind: string; line: number; label: string; changes: CellChange[] | null }[], max = 700): string {
  const v = (s: string) => (s === '' ? '(vide)' : s.length > 40 ? s.slice(0, 39) + '…' : s);
  const blocks = entries.map((e) => {
    const head = [`Ligne ${e.line}`, e.label].filter(Boolean).join(' · ');
    if (e.kind === 'removed') return `${head} : ligne supprimée`;
    const cells = (e.changes ?? []).map((c) => `${c.col.trim() || 'colonne'} : ${v(c.old)} → ${v(c.new)}`);
    return [head, ...cells].join('\n');
  });
  let out = '';
  for (const [i, block] of blocks.entries()) {
    const next = out ? `${out}\n\n${block}` : block;
    if (next.length > max) return `${out || block.slice(0, max)}\n… +${blocks.length - i} autre(s), voir l'historique`;
    out = next;
  }
  return out;
}

const labelOf = (c: Record<string, string> | undefined) => {
  if (!c) return '';
  const get = (n: string) => Object.entries(c).find(([k]) => up(k) === n)?.[1] ?? '';
  return [get('NOM DU CLIENT') || get('NUMERO DE TELEPHONE'), get('REF')].filter(Boolean).join(' · ');
};

type Row = unknown[];
const cell = (r: Row, i: number) => (i < 0 ? '' : String(r[i] ?? '').trim());
const num = (r: Row, i: number) => {
  const n = Number(cell(r, i).replace(/\s|dh|mad/gi, '').replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
};
const up = (s: unknown) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();
const payMethod = (s: string) => (/vir/i.test(s) ? 'transfer' : /ch[eè]q/i.test(s) ? 'cheque' : /cart/i.test(s) ? 'card' : 'cash');
const stageOfStatus = (s: string) => {
  const t = s.toLowerCase();
  if (!t) return 'new';
  if (/^done/.test(t)) return 'won';
  if (/^(wasted|false num|false number|incorrect number)/.test(t)) return 'lost';
  return 'follow_up';
};
const PALETTE = ['#0ea5e9', '#f59e0b', '#8b5cf6', '#10b981', '#ef4444', '#14b8a6', '#6366f1', '#f97316', '#84cc16', '#ec4899', '#64748b', '#a855f7', '#22c55e', '#eab308', '#06b6d4'];
const round2 = (n: number) => Math.round(n * 100) / 100;
/** Pieces in a free-text quantity: "8 m + 8f" -> 16, "36 + 1 (gratuite ...)" -> 37; text in parentheses is ignored. */
export const pieces = (s: string) => (s.replace(/\([^)]*\)?/g, ' ').match(/\d+(?:[.,]\d+)?/g) ?? []).reduce((a, x) => a + Number(x.replace(',', '.')), 0);
const hash = (v: unknown) => createHash('sha1').update(JSON.stringify(v)).digest('hex').slice(0, 16);

/** Sheet date: serial (days since 1899-12-30, Casablanca time UTC+1) or dd/mm/yyyy (noon). */
export function toIso(v: string, withTime: boolean): string {
  if (!v) return '';
  if (/^\d{4,6}(\.\d+)?$/.test(v)) {
    const days = withTime ? Number(v) : Math.floor(Number(v)) + 0.5;
    return new Date(Date.UTC(1899, 11, 30) + days * 86400000 - 3600000).toISOString();
  }
  const m = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  return m ? new Date(Date.UTC(+m[3] < 100 ? 2000 + +m[3] : +m[3], +m[2] - 1, +m[1], 11)).toISOString() : '';
}

const slug = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);

/** One sync pass. Mutates opts.state; save it only when result.changed. */
export async function syncSheets(opts: SyncOptions): Promise<SyncResult> {
  const { store, ordersClient, landingClient, state } = opts;
  const ORDERS_TAB = opts.ordersTab;
  const LANDING_TAB = opts.landingTab || 'Sheet1';
  const { leads, users, outcomes } = await store.listMany(['leads', 'users', 'outcomes'] as const, { fresh: true });
  const admin = users.find((u) => u.role === 'admin' && u.active);
  if (!admin) throw new Error('No admin user: run create-admin first.');
  const now = (opts.now ?? new Date()).toISOString();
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
      code: newCode(), full_name: 'Client', phone_e164: '', phone_raw: '', email: '', city: '', service_interest: '', source: 'whatsapp',
      campaign: '', utm_source: '', utm_medium: '', utm_campaign: '', utm_content: '', utm_term: '', ad_name: '', fbclid: '', fbp: '', fbc: '',
      landing_page: '', referrer: '', attribution: 'manual', stage: 'new', last_outcome: '', last_note: '', call_attempts: 0, last_call_at: '',
      next_followup_at: '', assigned_to: admin.id, deal_value: 0, lost_reason: '', first_message_at: '', last_inbound_at: '', last_outbound_at: '',
      unread: 0, returned_lead: false, archived: false, created_at: now, updated_at: now, ctwa_clid: '', surface: 0, ...fields,
    } as Lead;
    b.append('leads', lead as never);
    b.append('activity_log', { id: newId('a_'), lead_code: lead.code, user_id: admin.id, kind: 'lead_created', data: { source: 'sheet-sync' }, created_at: lead.created_at });
    leadByCode.set(lead.code, lead);
    if (lead.phone_e164) leadByPhone.set(lead.phone_e164, lead);
    return lead;
  };
  const stats = { ordersNew: 0, ordersChanged: 0, ordersRemoved: 0, subsNew: 0, subsChanged: 0, subsRemoved: 0, leadsNew: 0, outcomesNew: 0 };
  const warnings: string[] = [];
  let settled: string[] | undefined;
  const touchedLeads = new Set<string>();
  const history: HistoryEvent[] = [];
  let baseline = false;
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
      b.append('expenses', { id: newId('e_'), category: cat, amount: d, campaign: '', date: day, note: prefix + (cat === 'tva' ? `TVA - ${who}` : who), user_id: admin.id, created_at: at });
      st.exp[cat] = round2(v);
    }
  };

  // ---------------- 1. orders
  if (ordersClient && ORDERS_TAB) {
    const rows: Row[] = await ordersClient.get(`'${ORDERS_TAB.replace(/'/g, "''")}'!A1:AZ`);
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
    const rawHeader = (rows[0] ?? []).map((h, i, all) => {
      const n = String(h ?? '').trim() || `Col ${i + 1}`;
      return all.slice(0, i).some((x) => String(x ?? '').trim() === n) ? `${n} (${i + 1})` : n;
    });
    const snapOf = (r: Row) => {
      const o: Record<string, string> = {};
      rawHeader.forEach((h, i) => { const v = cell(r, i); if (v) o[h] = v; });
      return o;
    };
    const colours = ['NOIR', 'GRIS', 'BLEU', 'BLEU CIEL', 'ROUGE', 'JAUNE', 'ORANGE', 'VERT', 'BEIGE', 'BLANC', 'MARRON'].map((n) => ({ n, i: header.indexOf(n) })).filter((x) => x.i >= 0);
    const migrate = (state.v ?? 1) < SYNC_RULES_VERSION;
    const seen = new Map<string, number>();
    const present = new Set<string>();
    const lines: { key: string; line: number; ref: string }[] = [];
    for (let i = 1; i < rows.length; i++) {
      const r = rows[i];
      const name = cell(r, C.name), raw = cell(r, C.phone);
      // no name and no phone: still an order when it has a date and a quantity or a price (showroom sales);
      // separator / total rows have no date
      if (!name && !raw && !(cell(r, C.date) && (cell(r, C.qty) || cell(r, C.finalPrice) || cell(r, C.total)))) continue;
      const lineNo = i + 1;
      // identity of an order: date + phone + REF (+ #n for identical rows); prices may be corrected later
      let key = `o|${cell(r, C.date)}|${raw.replace(/\D/g, '')}|${cell(r, C.ref)}`;
      if (!raw && !cell(r, C.ref)) key += `|${name.toLowerCase()}`;
      const dup = (seen.get(key) ?? 0) + 1;
      seen.set(key, dup);
      if (dup > 1) key += `#${dup}`;
      present.add(key);
      lines.push({ key, line: lineNo, ref: cell(r, C.ref) });
      const h = hash(r);
      const prev = state.orders[key];
      const snap = snapOf(r);
      if (prev && prev.h === h) {
        if (!prev.c) { prev.c = snap; prev.l = lineNo; baseline = true; } // first run with history: remember cells silently
        if (!migrate) continue;
      }

      const phone = normalizePhone(raw) ?? '';
      const at = toIso(cell(r, C.date), false) || now;
      const day = at.slice(0, 10);
      const confirmed = up(cell(r, C.orderStatus)).startsWith('CONFIRM');
      // sent back to the warehouse: no sale, only the Sapress return fee
      const returned = up(cell(r, C.deliveryStatus)).startsWith('RETOUR');
      const isWon = confirmed && !returned;
      const price = num(r, C.finalPrice) || num(r, C.total);
      const advance = num(r, C.advance), mafloor = num(r, C.mafloor), livraison = num(r, C.delivery);
      const ttc = num(r, C.tva) > 0; // the tva column holds the TVA amount (empty or 0 = no TVA)
      const amount = price + advance;
      const ref = cell(r, C.ref);
      const who = `${ref || 'sans ref'} - ${name || raw || 'sans nom'} (ligne ${lineNo})`;

      // money of this order
      let payAmount = 0;
      const exp: Record<string, number> = { mafloor: 0, delivery: 0, tva: 0 };
      let profit: number | null = null;
      if (isWon) {
        payAmount = amount;
        if (!mafloor) warnings.push(`commandes ligne ${lineNo} (${who}): pas de prix mafloor`);
        if (mafloor > Math.max(amount, 1) * 1.5) warnings.push(`commandes ligne ${lineNo} (${who}): mafloor ${cell(r, C.mafloor)} > prix+avance ${amount}, depenses ignorees`);
        else {
          // mafloor prix already includes the delivery: split it so both show, without counting delivery twice
          exp.delivery = livraison;
          exp.mafloor = mafloor ? round2(Math.max(mafloor - livraison, 0)) : 0;
          profit = amount - (mafloor || livraison);
          if (ttc) { exp.tva = round2(num(r, C.tva)); profit -= exp.tva; }
        }
      } else if (returned) {
        exp.delivery = round2(opts.returnFee ?? 25);
        profit = -exp.delivery;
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
        ttc && `TVA: ${num(r, C.tva)} MAD`,
        profit !== null && `Profit ${ttc ? 'TTC' : 'HT'}: ${round2(profit)} MAD`,
        returned && `RETOUR: frais Sapress ${exp.delivery} MAD (pas de vente)`,
        cell(r, C.orderStatus) && `Statut: ${cell(r, C.orderStatus)}`,
        cell(r, C.deliveryStatus) && `Livraison statut: ${cell(r, C.deliveryStatus)}`,
        cell(r, C.payMode) && `Paiement: ${cell(r, C.payMode)}`,
      ].filter(Boolean).join('\n');
      const colorPieces: Record<string, number> = {};
      for (const c of colours) { const q = pieces(cell(r, c.i)); if (q) colorPieces[c.n.toLowerCase()] = q; }
      const angles = pieces(cell(r, C.coin));
      const plinthes = cell(r, C.bande) ? pieces(cell(r, C.bande)) : Math.max(pieces(cell(r, C.plinthe)) - angles, 0);
      // TTC order: the tva column says oui/yes/ttc or holds the TVA amount
      const isTtc = ttc || /^(OUI|YES|TTC)/.test(up(cell(r, C.tva)));
      const items = { tiles: pieces(cell(r, C.qty)), colors: colorPieces, plinthes, angles, mafloor, delivery: livraison, price, advance, ttc: isTtc, returned };
      const method = payMethod(cell(r, C.payMode));
      const payNote = isWon ? (advance ? `Prix final ${price} + avance ${advance}` : '') : 'Avance';

      if (!prev) {
        // new order: find or create the client
        let lead = phone ? leadByPhone.get(phone) : undefined;
        if (!lead) {
          lead = createLead({
            full_name: name || raw || `Client sans nom${cell(r, C.city) ? ' - ' + cell(r, C.city) : ''}`, phone_e164: phone, phone_raw: raw, city: cell(r, C.city), service_interest: 'Dalles / revetement',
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
          id: newId('dl_'), lead_code: lead.code, title: ref ? `Commande ${ref}` : 'Commande', amount: returned ? 0 : amount, status: returned ? 'cancelled' : isWon ? 'won' : 'open',
          user_id: admin.id, campaign: '', source: lead.source, won_at: isWon ? at : '', created_at: at, updated_at: now, items,
        });
        const st: OrderState = { h, lead: lead.code, deal: deal.id, amount: returned ? 0 : amount, won: isWon, paid: 0, exp: {}, c: snap, l: lineNo };
        history.push({ kind: 'added', key, line: lineNo, lead: lead.code, label: labelOf(snap), changes: Object.entries(snap).map(([col, v]) => ({ col, old: '', new: v })) });
        book(st, payAmount, exp, method, payNote, at, day, who, '');
        b.append('notes', { id: newId('n_'), lead_code: lead.code, user_id: admin.id, body: noteBody, created_at: at });
        state.orders[key] = st;
        touchedLeads.add(lead.code);
        stats.ordersNew++;
      } else {
        // edited order: update what it produced (compare BEFORE prev.h is overwritten below)
        const edited = prev.h !== h;
        b.update('deals', prev.deal, { amount: returned ? 0 : amount, status: returned ? 'cancelled' : isWon ? 'won' : 'open', title: ref ? `Commande ${ref}` : 'Commande', won_at: isWon ? at : '', updated_at: now, items });
        book(prev, payAmount, exp, method, payNote, at, day, who, `Correction feuille (ligne ${lineNo}): `);
        if (edited) b.append('notes', { id: newId('n_'), lead_code: prev.lead, user_id: admin.id, body: `Mise a jour depuis la feuille\n${noteBody}`, created_at: now });
        const lead = leadByCode.get(prev.lead);
        if (lead && isWon && !prev.won && lead.stage !== 'won') patchLead(lead.code, { stage: 'won', last_outcome: 'became_client', next_followup_at: '', lost_reason: '' });
        if (edited) history.push({ kind: 'edited', key, line: lineNo, lead: prev.lead, label: labelOf(snap), changes: prev.c ? diffCells(prev.c, snap) : null });
        Object.assign(prev, { h, amount: returned ? 0 : amount, won: isWon, c: snap, l: lineNo });
        touchedLeads.add(prev.lead);
        if (edited) stats.ordersChanged++;
      }
    }
    // already paid by the supplier: every order above the last black separator row, and REF "regler"
    let lastBlack = 0;
    if (typeof ordersClient.rowBackgrounds === 'function') {
      try {
        const bgs = await ordersClient.rowBackgrounds(`'${ORDERS_TAB.replace(/'/g, "''")}'!A1:B${rows.length}`);
        const dark = (c: { r: number; g: number; b: number } | null) => !!c && c.r < 0.3 && c.g < 0.3 && c.b < 0.3;
        bgs.forEach((row, i) => { if (i > 0 && row.length && row.every(dark)) lastBlack = i + 1; });
      } catch (e) {
        warnings.push(`couleurs de la feuille illisibles: ${(e as Error).message}`);
      }
    }
    settled = lines
      .filter((x) => x.line < lastBlack || /^R[EÉ]GL/i.test(x.ref.trim()))
      .map((x) => state.orders[x.key]?.deal)
      .filter((d): d is string => !!d);

    // rows removed from the sheet
    for (const [key, st] of Object.entries(state.orders)) {
      if (present.has(key)) continue;
      b.update('deals', st.deal, { status: 'cancelled', amount: 0, won_at: '', updated_at: now });
      book(st, 0, { mafloor: 0, delivery: 0, tva: 0 }, 'other', '', now, now.slice(0, 10), key, 'Ligne supprimee de la feuille: ');
      st.amount = 0; st.won = false;
      b.append('notes', { id: newId('n_'), lead_code: st.lead, user_id: admin.id, body: `Commande supprimee de la feuille (deal annule)`, created_at: now });
      touchedLeads.add(st.lead);
      history.push({ kind: 'removed', key, line: st.l ?? 0, lead: st.lead, label: labelOf(st.c), changes: st.c ? Object.entries(st.c).map(([col, v]) => ({ col, old: v, new: '' })) : null });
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
      const canon = canonicalOutcome(t);
      if (canon && outcomeIds.has(canon)) return canon;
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
          // The website also sends each form straight to LeadFlow (with its campaign, fbc, fbp). The same form then
          // arrives here a few minutes later: it is that lead, not a person coming back.
          const code = lead.code;
          const linked = Object.values(state.landing).some((st) => st.lead === code);
          const sameSubmission = lead.source === 'form' && !linked && Date.parse(now) - Date.parse(lead.created_at) < SAME_FORM_MS
            && dayKey(lead.created_at, 'Africa/Casablanca') === dayKey(at, 'Africa/Casablanca');
          const patch: Partial<Lead> = sameSubmission ? {} : { returned_lead: true };
          if (!lead.city && cell(r, C.city)) patch.city = cell(r, C.city);
          if (!lead.service_interest && cell(r, C.activity)) patch.service_interest = cell(r, C.activity).slice(0, 120);
          if (!sameSubmission && at < lead.created_at) patch.created_at = at; // the sheet has only the day: keep the real time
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

  const migrated = !!ordersClient && ORDERS_TAB !== '' && (state.v ?? 1) < SYNC_RULES_VERSION;
  if (migrated && !opts.dry) state.v = SYNC_RULES_VERSION;
  const changes = migrated || Object.values(stats).some((v) => v > 0);
  const summary = `${migrated ? 'rules v' + SYNC_RULES_VERSION + ' applied | ' : ''}orders +${stats.ordersNew} ~${stats.ordersChanged} -${stats.ordersRemoved} | website +${stats.subsNew} ~${stats.subsChanged} -${stats.subsRemoved} | new leads ${stats.leadsNew} | new outcomes ${stats.outcomesNew}`;
  if (!changes) return baseline && !opts.dry ? { changed: true, summary: 'no changes (history baseline saved)', warnings, settled } : { changed: false, summary: 'no changes', warnings, settled };
  if (opts.dry) return { changed: false, summary: `${summary} (dry run, nothing written)`, warnings, settled };
  const pushes: PushJob[] = [];
  if (history.length) {
    // a row whose date / phone / REF changed shows up as removed + added on the same line: one edit
    for (const rm of history.filter((e) => e.kind === 'removed' && e.line)) {
      const add = history.find((e) => e.kind === 'added' && e.line === rm.line);
      if (!add) continue;
      const before = Object.fromEntries((rm.changes ?? []).map((c) => [c.col, c.old]));
      const after = Object.fromEntries((add.changes ?? []).map((c) => [c.col, c.new]));
      Object.assign(add, { kind: 'edited', changes: rm.changes ? diffCells(before, after) : null });
      history.splice(history.indexOf(rm), 1);
    }
    const until = now;
    const floor = new Date(Date.parse(now) - 15 * 60_000).toISOString();
    const since = state.ra && state.ra > floor ? state.ra : floor;
    let editors: Editor[] = [];
    if (opts.editors) {
      try {
        editors = await opts.editors(since, until);
      } catch (e) {
        warnings.push(`historique: auteur inconnu (${(e as Error).message})`);
      }
    }
    state.ra = until;
    await store.ensureTabs?.(['sheet_changes']);
    for (const e of history) {
      // changes === null: the row changed before the history existed (old values unknown, time unknown): no author
      b.append('sheet_changes', { id: newId('sc_'), sheet: 'orders', kind: e.kind, line: e.line, row_key: e.key, lead_code: e.lead, label: e.label, changes: e.changes, editors: e.changes === null ? [] : editors, since: e.changes === null ? '' : since, detected_at: now } as never);
    }
    // tell the admins when existing rows were edited or removed (not for new rows, not when only the app wrote)
    const sensitive = history.filter((e) => e.kind !== 'added' && e.changes !== null);
    const humans = editors.filter((x) => !x.app);
    if (sensitive.length && (humans.length || !editors.length)) {
      const who = humans.length ? humans.map((x) => x.name).join(', ') : 'auteur inconnu';
      const body = changeDetails(sensitive);
      for (const u of users.filter((x) => x.role === 'admin' && x.active)) {
        notify(b, pushes, { user_id: u.id, kind: 'sheet_changed', title: `Feuille commandes modifiée par ${who}`, body, now });
      }
    }
  }
  const res = await b.commit();
  if (res.queued) throw new Error('Google Sheets unavailable: nothing written, will retry');
  return { changed: true, summary, warnings, pushes, settled };
}

// ---------------------------------------------------------------- cron Worker runner (state in KV)
export const SYNC_STATE_KEY = 'sync:state';
export const SHEET_SETTLED_KEY = 'supplier:sheet_settled';
export const sheetIdOf = (v?: string) => (v || '').match(/\/d\/([A-Za-z0-9_-]{20,})/)?.[1] ?? (v || '').trim();

export function sheetSyncConfigured(env: Env): boolean {
  return Boolean(env.STORE_DRIVER !== 'memory' && env.GOOGLE_SHEET_ID && (env.SYNC_ORDERS_TAB || env.SYNC_LANDING_SHEET));
}

/** One pass from the cron Worker. The state lives in KV (seed it once from deploy/data/sync-state.json). */
export async function runSheetSync(ctx: AppCtx): Promise<string> {
  const env = ctx.env;
  if (!env.GOOGLE_SERVICE_ACCOUNT_EMAIL || !env.GOOGLE_PRIVATE_KEY) throw new Error('Google credentials missing');
  const raw = await env.KV.get(SYNC_STATE_KEY);
  // Without a state every sheet row would be imported again (duplicates): refuse until it is seeded.
  if (!raw) throw new Error(`no sync state in KV (${SYNC_STATE_KEY}): seed it from deploy/data/sync-state.json first`);
  const state = JSON.parse(raw) as SyncState;
  const creds = { email: env.GOOGLE_SERVICE_ACCOUNT_EMAIL, privateKey: env.GOOGLE_PRIVATE_KEY };
  const client = (id: string) => new SheetsClient({ spreadsheetId: id, getToken: () => getAccessToken(creds, env.KV) });
  const landingId = sheetIdOf(env.SYNC_LANDING_SHEET);
  const ordersId = sheetIdOf(env.SYNC_ORDERS_SHEET) || env.GOOGLE_SHEET_ID!;
  const res = await syncSheets({
    store: ctx.store,
    ordersClient: env.SYNC_ORDERS_TAB ? client(ordersId) : null,
    ordersTab: env.SYNC_ORDERS_TAB || '',
    returnFee: (await loadSettings(ctx).catch(() => null))?.product_costs?.return_fee ?? 25,
    landingClient: landingId ? client(landingId) : null,
    landingTab: env.SYNC_LANDING_TAB || 'Sheet1',
    state,
    now: ctx.now(),
    editors: (since, until) => editorsBetween(() => getAccessToken(creds, env.KV), ordersId, since, until),
  });
  if (res.changed) await env.KV.put(SYNC_STATE_KEY, JSON.stringify(state));
  if (res.settled) {
    // orders the sheet says are paid by the supplier (read by Finance > Règlement Mafloor); written only when it changes
    const ids = [...res.settled].sort();
    const cur = (await env.KV.get(SHEET_SETTLED_KEY, 'json').catch(() => null)) as { ids: string[] } | null;
    if (!cur || cur.ids.join(',') !== ids.join(',')) await env.KV.put(SHEET_SETTLED_KEY, JSON.stringify({ ids, at: ctx.now().toISOString() }));
  }
  if (res.pushes?.length) {
    const { sendPushes } = await import('./push');
    await sendPushes(ctx, res.pushes).catch((e) => console.warn('sync pushes', (e as Error).message));
  }
  if (res.warnings.length) console.warn('sync warnings', res.warnings.join(' | '));
  return res.summary;
}
