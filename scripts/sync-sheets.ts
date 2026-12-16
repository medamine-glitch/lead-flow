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
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { syncSheets, type SyncState } from '../src/server/services/sheetSync';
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
// orders tab may live in another spreadsheet than the CRM tabs (SYNC_ORDERS_SHEET = link or id; default: the CRM sheet)
const ORDERS_ID = (vars.SYNC_ORDERS_SHEET || '').match(/\/d\/([A-Za-z0-9_-]{20,})/)?.[1] ?? (vars.SYNC_ORDERS_SHEET || '');
const ordersClient = ORDERS_TAB ? (ORDERS_ID ? sheetsFromVars({ ...vars, GOOGLE_SHEET_ID: ORDERS_ID }).client : client) : null;
const landingClient = LANDING_ID ? sheetsFromVars({ ...vars, GOOGLE_SHEET_ID: LANDING_ID }).client : null;

// ---------------------------------------------------------------- state (file)
function loadState(): SyncState {
  if (!existsSync(STATE_FILE)) return { orders: {}, landing: {} };
  return JSON.parse(readFileSync(STATE_FILE, 'utf8')) as SyncState;
}
function saveState(s: SyncState) {
  mkdirSync(dirname(STATE_FILE), { recursive: true });
  writeFileSync(STATE_FILE + '.tmp', JSON.stringify(s));
  renameSync(STATE_FILE + '.tmp', STATE_FILE);
}

// ---------------------------------------------------------------- one sync pass
async function syncOnce(): Promise<string> {
  const state = loadState();
  const res = await syncSheets({ store, ordersClient, ordersTab: ORDERS_TAB, landingClient, landingTab: LANDING_TAB, state, dry });
  if (res.changed) saveState(state);
  return `${res.summary}${res.warnings.length ? `\n${res.warnings.map((w) => '  ! ' + w).join('\n')}` : ''}`;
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
