import { describe, expect, it } from 'vitest';
import type { AppCtx } from '../src/server/context';
import { processReminders } from '../src/server/cron';
import { DEMO_USERS, seedBase } from '../src/server/demo';
import { listLeadCards } from '../src/server/services/leads';
import { applyRecurringExpenses, dueMonths } from '../src/server/services/recurring';
import { today } from '../src/server/services/reminders';
import { MemoryStore } from '../src/server/store/MemoryStore';
import { Batch } from '../src/server/store/Store';
import { testEnv } from './helpers';

const NOW = new Date('2026-12-16T10:00:00Z'); // Wednesday, working hours in Casablanca

async function setup(settings: Record<string, unknown> = {}) {
  const store = new MemoryStore();
  const b = new Batch(store);
  await seedBase(b, new Date('2026-12-01T10:00:00Z'), DEMO_USERS);
  await b.commit();
  const users = await store.list('users');
  const admin = users.find((u) => u.role === 'admin')!;
  const agent = users.find((u) => u.role === 'agent')!;
  const b2 = new Batch(store);
  for (const [key, value] of Object.entries(settings)) {
    const row = (await store.list('settings')).find((r) => r.key === key);
    if (row) b2.update('settings', key, { value });
    else b2.append('settings', { key, value, updated_at: NOW.toISOString() });
  }
  const base = { phone_e164: '+212600000001', full_name: 'Client', stage: 'follow_up', archived: false, assigned_to: admin.id, created_at: '2026-12-10T10:00:00Z', updated_at: '2026-12-10T10:00:00Z', call_attempts: 1 };
  b2.append('leads', { ...base, code: 'AAA111' } as never);
  b2.append('reminders', { id: 'r1', lead_code: 'AAA111', user_id: admin.id, kind: 'followup', due_at: '2026-12-16T09:00:00Z', status: 'open', note: '', notified_at: '', escalated_at: '', created_at: '2026-12-10T10:00:00Z', updated_at: '2026-12-10T10:00:00Z' } as never);
  await b2.commit();
  const ctx = { store, env: testEnv(), now: () => NOW } as unknown as AppCtx;
  const as = (u: typeof admin) => ({ id: u.id, role: u.role as 'admin' | 'agent', name: u.name, email: u.email, sv: u.session_version });
  return { ctx, store, admin: as(admin), agent: as(agent) };
}

describe('agents see all leads', () => {
  it('off: an agent does not see the admin’s leads', async () => {
    const { ctx, agent } = await setup();
    expect((await listLeadCards(ctx, agent)).some((l) => l.code === 'AAA111')).toBe(false);
  });

  it('on: the agent sees every lead and follow-up, and both get the reminder', async () => {
    const { ctx, store, agent, admin } = await setup({ agents_see_all: true });
    expect((await listLeadCards(ctx, agent)).some((l) => l.code === 'AAA111')).toBe(true);
    const t = await today(ctx, agent);
    expect([...t.overdue, ...t.due_now].some((r) => r.lead.code === 'AAA111')).toBe(true);
    await processReminders(ctx);
    const to = (await store.list('notifications')).filter((n) => n.lead_code === 'AAA111').map((n) => n.user_id);
    expect(to).toContain(admin.id);
    expect(to).toContain(agent.id);
  });
});

describe('monthly costs', () => {
  it('lists the months that are due', () => {
    const rule = { id: 'tel1', category: 'telecom', amount: 99, day: 5, note: 'Inwi', start: '2026-10-05' };
    expect(dueMonths(rule, '2026-12-16')).toEqual(['2026-10', '2026-11', '2026-12']);
    expect(dueMonths({ ...rule, day: 20 }, '2026-12-16')).toEqual(['2026-10', '2026-11']); // Dec 20 not reached yet
    expect(dueMonths({ ...rule, start: '2026-10-25' }, '2026-12-16')).toEqual(['2026-11', '2026-12']); // started after day 5 → first charge in Nov
  });

  it('adds each month once', async () => {
    const rule = { id: 'tel1', category: 'telecom', amount: 99, day: 5, note: 'Inwi', start: '2026-11-05' };
    const { ctx, store } = await setup({ recurring_expenses: [rule] });
    expect(await applyRecurringExpenses(ctx)).toBe(2);
    expect(await applyRecurringExpenses(ctx)).toBe(0);
    const rows = (await store.list('expenses')).filter((e) => e.category === 'telecom');
    expect(rows.map((e) => e.date).sort()).toEqual(['2026-11-05', '2026-12-05']);
  });
});
