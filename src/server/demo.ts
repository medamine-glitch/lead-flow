/**
 * Demo / seed data. Used by local demo mode (MemoryStore) and `npm run seed` (writes to the sheet).
 * Default logins: admin@demo.local / admin1234 and sara@demo.local, youssef@demo.local / agent1234.
 */
import { DEFAULT_OUTCOMES, DEFAULT_SETTINGS, DEFAULT_STAGES } from '../shared/types';
import { hashPassword } from './lib/crypto';
import { Batch, type Store } from './store/Store';

export const DEMO_USERS = [
  { id: 'u_admin', email: 'admin@demo.local', name: 'Amine (Admin)', role: 'admin', password: 'admin1234' },
  { id: 'u_sara', email: 'sara@demo.local', name: 'Sara', role: 'agent', password: 'agent1234' },
  { id: 'u_youssef', email: 'youssef@demo.local', name: 'Youssef', role: 'agent', password: 'agent1234' },
] as const;

export async function seedBase(b: Batch, now: Date, users = DEMO_USERS): Promise<void> {
  const iso = now.toISOString();
  for (const s of DEFAULT_STAGES) b.append('stages', s);
  for (const o of DEFAULT_OUTCOMES) b.append('outcomes', o);
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) b.append('settings', { key, value, updated_at: iso });
  for (const u of users) {
    b.append('users', {
      id: u.id,
      email: u.email,
      name: u.name,
      role: u.role,
      password_hash: await hashPassword(u.password, 1000),
      active: true,
      session_version: 1,
      locale: 'en',
      created_at: iso,
      updated_at: iso,
    });
  }
}

export async function seedDemo(store: Store, opts: { withLeads: boolean; now?: Date } = { withLeads: true }): Promise<void> {
  const now = opts.now ?? new Date();
  const b = new Batch(store);
  await seedBase(b, now);
  if (opts.withLeads) {
    const { seedDemoLeads } = await import('./demoLeads');
    seedDemoLeads(b, now);
  }
  await b.commit();
}
