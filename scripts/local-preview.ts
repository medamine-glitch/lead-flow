/**
 * Local preview of the next deploy, with real data and WITHOUT writing anything live.
 *
 * 1. Reads every CRM tab from the live Google Sheet and the sync state from Cloudflare KV (read only).
 * 2. Runs the sheet sync in memory with the current code (new rules are applied exactly as a deploy would).
 * 3. Sends the result to a local `npm run dev` started in memory mode (STORE_DRIVER=memory).
 *
 * Usage: LF_VARS_FILE=deploy/secrets/share.vars npx tsx scripts/local-preview.ts [http://127.0.0.1:8788]
 * Login locally with your real account, or admin@demo.local / admin1234 (added to the local copy only).
 */
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { TABS, type TabName } from '../src/shared/tabs';
import { DEMO_USERS, seedBase } from '../src/server/demo';
import { syncSheets, type SyncState } from '../src/server/services/sheetSync';
import { MemoryStore } from '../src/server/store/MemoryStore';
import { Batch } from '../src/server/store/Store';
import { loadVars, sheetsFromVars } from './lib';

const target = process.argv[2] ?? 'http://127.0.0.1:8788';
const vars = loadVars();
const { store: live } = sheetsFromVars(vars);
const toml = readFileSync('wrangler.toml', 'utf8');
const kvId = toml.match(/id\s*=\s*"([0-9a-f]{32})"/)?.[1];
if (!kvId) throw new Error('KV namespace id not found in wrangler.toml');

console.log('Reading the live CRM (read only)...');
const tabs = Object.keys(TABS) as TabName[];
const data = await live.listMany(tabs, { fresh: true });
const state = JSON.parse(execSync(`npx wrangler kv key get sync:state --namespace-id ${kvId}`, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })) as SyncState;

const mem = new MemoryStore(data as never);
// a known local login (memory copy only)
const demo = new MemoryStore();
const b0 = new Batch(demo);
await seedBase(b0, new Date(), DEMO_USERS);
await b0.commit();
const demoAdmin = (await demo.list('users')).find((u) => u.role === 'admin')!;
if (!data.users.some((u) => u.email === demoAdmin.email)) {
  const b1 = new Batch(mem);
  b1.append('users', demoAdmin);
  await b1.commit();
}

console.log('Applying the sheet sync in memory with the current code...');
const ordersId = vars.SYNC_ORDERS_SHEET || '1MhvAXogaCRxX0rPGMgx2TG3eJpKqHlE7Wa_xzdvF1hQ';
const landingId = vars.SYNC_LANDING_SHEET || vars.GOOGLE_SHEET_ID;
const res = await syncSheets({
  store: mem,
  ordersClient: sheetsFromVars({ ...vars, GOOGLE_SHEET_ID: ordersId }).client,
  ordersTab: vars.SYNC_ORDERS_TAB || 'Feuille 1',
  landingClient: sheetsFromVars({ ...vars, GOOGLE_SHEET_ID: landingId }).client,
  landingTab: vars.SYNC_LANDING_TAB || 'Sheet1',
  state,
});
console.log('  ' + res.summary);
for (const w of res.warnings.slice(0, 10)) console.log('  ! ' + w);

const snapshot = await mem.listMany(tabs);
const r = await fetch(`${target}/api/internal/snapshot`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-cron-secret': process.env.LOCAL_CRON_SECRET ?? '' }, body: JSON.stringify(snapshot) });
console.log(r.ok ? `Loaded into ${target}: ${JSON.stringify(await r.json())}` : `Local server refused (${r.status}): ${await r.text()}`);
