import { describe, expect, it } from 'vitest';
import type { AppCtx } from '../src/server/context';
import { DEMO_USERS, seedBase } from '../src/server/demo';
import { agentStats } from '../src/server/services/agentStats';
import { MemoryStore } from '../src/server/store/MemoryStore';
import { Batch } from '../src/server/store/Store';
import { testEnv } from './helpers';

const NOW = new Date('2026-12-16T10:00:00Z');

async function setup() {
  const store = new MemoryStore();
  const b = new Batch(store);
  await seedBase(b, new Date('2026-12-01T10:00:00Z'), DEMO_USERS);
  await b.commit();
  const users = await store.list('users');
  const agent = users.find((u) => u.role === 'agent')!;
  const other = users.find((u) => u.id !== agent.id)!;
  const b2 = new Batch(store);
  const lead = { full_name: 'Client', stage: 'follow_up', archived: false, assigned_to: agent.id, created_at: '2026-12-10T10:00:00Z', updated_at: '2026-12-10T10:00:00Z', call_attempts: 1 };
  b2.append('leads', { ...lead, code: 'AAA111', phone_e164: '+212600000001' } as never);
  b2.append('leads', { ...lead, code: 'BBB222', phone_e164: '+212600000002', stage: 'won' } as never);
  const call = (id: string, lead_code: string, outcome: string, created_at: string, user_id = agent.id) =>
    b2.append('call_logs', { id, lead_code, user_id, outcome, note: `note ${id}`, next_followup_at: '', created_at } as never);
  call('c1', 'AAA111', 'no_answer', '2026-12-14T09:00:00Z');
  call('c2', 'AAA111', 'interested', '2026-12-15T09:00:00Z');
  call('c3', 'BBB222', 'interested', '2026-12-15T11:00:00Z');
  call('c4', 'BBB222', 'interested', '2026-11-01T11:00:00Z'); // before the period
  call('c5', 'BBB222', 'wrong_number', '2026-12-15T12:00:00Z', other.id); // someone else
  b2.append('deals', { id: 'd1', lead_code: 'BBB222', title: '', amount: 5000, status: 'won', user_id: agent.id, campaign: '', source: '', won_at: '2026-12-15T12:00:00Z', created_at: '2026-12-15T12:00:00Z', updated_at: '2026-12-15T12:00:00Z', items: [] } as never);
  b2.append('reminders', { id: 'r1', lead_code: 'AAA111', user_id: agent.id, kind: 'followup', due_at: '2026-12-15T09:00:00Z', status: 'open', note: '', notified_at: '', escalated_at: '', created_at: '2026-12-10T10:00:00Z', updated_at: '2026-12-10T10:00:00Z' } as never);
  await b2.commit();
  const ctx = { store, env: testEnv(), now: () => NOW } as unknown as AppCtx;
  return { ctx, agent };
}

describe('agent statistics (Team › agent)', () => {
  it('counts only this agent’s calls in the period, by outcome, with the call log newest first', async () => {
    const { ctx, agent } = await setup();
    const s = await agentStats(ctx, agent.id, '2026-12-01', '2026-12-16');
    expect(s.totals.calls).toBe(3);
    expect(s.totals.contacts).toBe(2);
    expect(s.totals.leadsCalled).toBe(2);
    expect(s.outcomes).toEqual([
      { outcome: 'interested', count: 2 },
      { outcome: 'no_answer', count: 1 },
    ]);
    expect(s.calls.map((c) => c.id)).toEqual(['c3', 'c2', 'c1']);
    expect(s.calls[0]).toMatchObject({ lead_code: 'BBB222', lead_name: 'Client', lead_stage: 'won', note: 'note c3' });
    expect(s.days.find((d) => d.date === '2026-12-15')).toEqual({ date: '2026-12-15', calls: 2, contacts: 2 });
  });

  it('reports wins, assigned leads by stage and overdue follow-ups', async () => {
    const { ctx, agent } = await setup();
    const s = await agentStats(ctx, agent.id, '2026-12-01', '2026-12-16');
    expect(s.totals).toMatchObject({ won: 1, booked: 5000, assigned: 2, followupsOpen: 1, followupsOverdue: 1 });
    expect(s.stages.sort((a, b) => a.stage.localeCompare(b.stage))).toEqual([
      { stage: 'follow_up', count: 1 },
      { stage: 'won', count: 1 },
    ]);
  });

  it('rejects an unknown user', async () => {
    const { ctx } = await setup();
    await expect(agentStats(ctx, 'nobody', '2026-12-01', '2026-12-16')).rejects.toThrow();
  });
});
