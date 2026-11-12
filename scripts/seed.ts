/**
 * npm run seed [-- --force]
 * Writes realistic demo data (≈45 days of campaigns, leads, calls, chats, deals, payments, expenses,
 * daily_stats) into the configured Google Sheet. Run `npm run init-sheet` first.
 * Also creates the demo agents sara@demo.local / youssef@demo.local (password agent1234) if missing.
 * Refuses to run on a sheet that already has leads unless --force.
 */
import { DEMO_USERS } from '../src/server/demo';
import { seedDemoLeads } from '../src/server/demoLeads';
import { hashPassword } from '../src/server/lib/crypto';
import { Batch } from '../src/server/store/Store';
import { loadVars, sheetsFromVars } from './lib';

const { store } = sheetsFromVars(loadVars());
const force = process.argv.includes('--force');
const { leads, users } = await store.listMany(['leads', 'users'] as const, { fresh: true });
if (leads.length && !force) {
  console.error(`The sheet already has ${leads.length} leads. Re-run with --force to add demo data anyway.`);
  process.exit(1);
}
const now = new Date();
const b = new Batch(store);
for (const u of DEMO_USERS) {
  if (u.role === 'admin' || users.some((x) => x.id === u.id || x.email === u.email)) continue;
  b.append('users', { id: u.id, email: u.email, name: u.name, role: u.role, password_hash: await hashPassword(u.password), active: true, session_version: 1, locale: 'en', created_at: now.toISOString(), updated_at: now.toISOString() });
}
seedDemoLeads(b, now);
// demo rows reference these agent ids; leads assigned to them stay visible to admins either way
const n = b.size;
await b.commit();
console.log(`Seeded ${n} rows (1 write request). Demo agents: sara@demo.local / youssef@demo.local, password agent1234.`);
