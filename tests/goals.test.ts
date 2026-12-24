import { describe, expect, it } from 'vitest';
import type { AppCtx } from '../src/server/context';
import { DEMO_USERS, seedBase } from '../src/server/demo';
import { goalsReport } from '../src/server/services/goals';
import { MemoryStore } from '../src/server/store/MemoryStore';
import { Batch } from '../src/server/store/Store';
import { testEnv } from './helpers';

// Wednesday 16 Dec 2026, 18:00 in Casablanca (UTC+1)
const NOW = new Date('2026-12-16T17:00:00Z');

async function setup(goals: Record<string, unknown> = {}) {
  const store = new MemoryStore();
  const b = new Batch(store);
  await seedBase(b, new Date('2026-12-01T10:00:00Z'), DEMO_USERS);
  await b.commit();
  const users = await store.list('users');
  const agent = users.find((u) => u.role === 'agent')!;
  const b2 = new Batch(store);
  const settingsRow = (await store.list('settings')).find((r) => r.key === 'goals');
  const value = { enabled: true, calls: 2, reached: 1, orders: 0, sales: 0, smart_followups: true, smart_new_leads: true, points: { call: 1, reached: 2, followup: 3, new_lead: 3, order: 10, sale: 20, day_bonus: 30 }, ...goals };
  if (settingsRow) b2.update('settings', 'goals', { value });
  else b2.append('settings', { key: 'goals', value, updated_at: NOW.toISOString() } as never);
  const lead = (code: string, extra: Record<string, unknown>) =>
    b2.append('leads', { code, full_name: code, phone_e164: '+2126000000' + code.slice(-2), stage: 'to_call', archived: false, assigned_to: agent.id, call_attempts: 0, created_at: '2026-12-15T09:00:00Z', updated_at: '2026-12-15T09:00:00Z', ...extra } as never);
  lead('NEW001', {}); // new lead, called today -> done
  lead('NEW002', {}); // new lead, still not called -> to do
  lead('NEW003', { created_at: '2026-12-16T20:30:00Z' }); // arrives after work hours -> tomorrow
  lead('FUP001', { stage: 'follow_up', call_attempts: 1 });
  lead('FUP002', { stage: 'follow_up', call_attempts: 1 });
  const call = (id: string, code: string, outcome: string, at: string) => b2.append('call_logs', { id, lead_code: code, user_id: agent.id, outcome, note: '', next_followup_at: '', created_at: at } as never);
  call('c0', 'FUP001', 'interested', '2026-12-15T10:00:00Z');
  call('c00', 'FUP002', 'interested', '2026-12-15T10:00:00Z');
  call('c1', 'NEW001', 'no_answer', '2026-12-16T09:00:00Z');
  call('c2', 'FUP001', 'interested', '2026-12-16T10:00:00Z');
  const rem = (id: string, code: string, due: string, status: string, updated: string) =>
    b2.append('reminders', { id, lead_code: code, user_id: agent.id, kind: 'followup', due_at: due, status, note: '', notified_at: '', escalated_at: '', created_at: '2026-12-15T10:00:00Z', updated_at: updated } as never);
  rem('r1', 'FUP001', '2026-12-16T09:00:00Z', 'done', '2026-12-16T10:00:00Z'); // done today
  rem('r2', 'FUP002', '2026-12-14T09:00:00Z', 'open', '2026-12-15T10:00:00Z'); // overdue, still open
  rem('r3', 'FUP002', '2026-12-20T09:00:00Z', 'open', '2026-12-15T10:00:00Z'); // later: not today
  await b2.commit();
  const ctx = { store, env: testEnv(), now: () => NOW } as unknown as AppCtx;
  return { ctx, store, agent };
}

describe('daily goals and points', () => {
  it('compares fixed targets and the agent’s workload with what was done', async () => {
    const { ctx, agent } = await setup();
    const r = await goalsReport(ctx, '2026-12-16', agent.id);
    const p = r.people[0];
    const by = Object.fromEntries(p.goals.map((g) => [g.key, g]));
    // one automatic calls goal: 2 follow-ups + 2 new leads to call that day, 2 of them handled
    expect(by.calls).toMatchObject({ target: 4, done: 2, met: false, smart: true, late: 3 }); // FUP002 due on the 14th, NEW001/NEW002 from the 15th
    expect(p.todo.followups[0]).toMatchObject({ code: 'FUP002', late: true });
    expect(by.reached).toMatchObject({ target: 1, done: 1, met: true });
    expect(by.followups).toBeUndefined();
    expect(by.new_leads).toBeUndefined();
    expect(p.todo.followups.map((l) => l.code)).toEqual(['FUP002']);
    expect(p.todo.new_leads.map((l) => l.code)).toEqual(['NEW002']);
    expect(p.all_met).toBe(false);
    // 2 calls ×1 + 1 reached ×2 + 1 follow-up ×3 + 1 new lead ×3, no bonus
    expect(p.points).toBe(10);
    expect(p.streak).toBe(0);
  });

  it('gives the bonus, a streak and the top ranking when every goal is met', async () => {
    const { ctx, store, agent } = await setup();
    const b = new Batch(store);
    b.append('call_logs', { id: 'c3', lead_code: 'FUP002', user_id: agent.id, outcome: 'interested', note: '', next_followup_at: '', created_at: '2026-12-16T11:00:00Z' } as never);
    b.append('call_logs', { id: 'c4', lead_code: 'NEW002', user_id: agent.id, outcome: 'interested', note: '', next_followup_at: '', created_at: '2026-12-16T12:00:00Z' } as never);
    b.update('reminders', 'r2', { status: 'done', updated_at: '2026-12-16T11:00:00Z' });
    b.update('leads', 'NEW002', { stage: 'follow_up' });
    await b.commit();
    const r = await goalsReport(ctx, '2026-12-16');
    const p = r.people.find((x) => x.user_id === agent.id)!;
    expect(p.all_met).toBe(true);
    expect(p.breakdown.bonus).toBe(30);
    expect(p.streak).toBe(1);
    // the week also counts Tuesday: 2 calls + 2 reached + 2 new leads called = 2 + 4 + 6 = 12
    expect(r.ranking.week[0]).toMatchObject({ user_id: agent.id, days_met: 1, points: p.points + 12 });
    expect(r.ranking.weekFrom).toBe('2026-12-14'); // Monday
  });

  it('only fixed targets when the smart goals are off', async () => {
    const { ctx, agent } = await setup({ smart_followups: false, smart_new_leads: false });
    const p = (await goalsReport(ctx, '2026-12-16', agent.id)).people[0];
    expect(p.goals.map((g) => g.key)).toEqual(['calls', 'reached']);
    expect(p.all_met).toBe(true);
  });
});
