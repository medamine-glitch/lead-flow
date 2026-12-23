import { describe, expect, it } from 'vitest';
import type { AppCtx } from '../src/server/context';
import { DEMO_USERS, seedBase } from '../src/server/demo';
import { dayActivity } from '../src/server/services/activity';
import { normalizeManualSource } from '../src/server/services/leads';
import { MemoryStore } from '../src/server/store/MemoryStore';
import { Batch } from '../src/server/store/Store';
import { testEnv } from './helpers';

const NOW = new Date('2026-12-16T20:00:00Z');

async function setup() {
  const store = new MemoryStore();
  const b = new Batch(store);
  await seedBase(b, new Date('2026-12-01T10:00:00Z'), DEMO_USERS);
  await b.commit();
  const users = await store.list('users');
  const agent = users.find((u) => u.role === 'agent')!;
  const admin = users.find((u) => u.role === 'admin')!;
  const b2 = new Batch(store);
  const lead = { full_name: 'Client', stage: 'follow_up', archived: false, assigned_to: agent.id, attribution: 'manual', created_at: '2026-12-10T10:00:00Z', updated_at: '2026-12-10T10:00:00Z', call_attempts: 1 };
  b2.append('leads', { ...lead, code: 'AAA111', phone_e164: '+212600000001', source: 'manual' } as never);
  b2.append('leads', { ...lead, code: 'BBB222', phone_e164: '+212600000002', source: 'form' } as never);
  b2.append('call_logs', { id: 'c1', lead_code: 'AAA111', user_id: agent.id, outcome: 'no_answer', note: 'voicemail', next_followup_at: '', created_at: '2026-12-16T09:00:00Z' } as never);
  b2.append('call_logs', { id: 'c2', lead_code: 'BBB222', user_id: agent.id, outcome: 'interested', note: 'wants 40 m²', next_followup_at: '2026-12-17T09:00:00Z', created_at: '2026-12-16T19:30:00Z' } as never);
  b2.append('call_logs', { id: 'c3', lead_code: 'BBB222', user_id: agent.id, outcome: 'interested', note: 'yesterday', next_followup_at: '', created_at: '2026-12-15T10:00:00Z' } as never);
  b2.append('notes', { id: 'n1', lead_code: 'BBB222', user_id: agent.id, body: 'sent the catalogue', created_at: '2026-12-16T19:35:00Z' } as never);
  b2.append('notes', { id: 'n2', lead_code: 'AAA111', user_id: admin.id, body: 'Mise a jour depuis la feuille\nCommande X', created_at: '2026-12-16T12:00:00Z' } as never);
  b2.append('activity_log', { id: 'a1', lead_code: 'BBB222', user_id: agent.id, kind: 'stage_changed', data: { from: 'to_call', to: 'follow_up' }, created_at: '2026-12-16T19:31:00Z' } as never);
  await b2.commit();
  const ctx = { store, env: testEnv(), now: () => NOW } as unknown as AppCtx;
  return { ctx, store, agent, admin };
}

describe('day activity', () => {
  it('lists the day’s events newest first, with a per-person summary', async () => {
    const { ctx, agent } = await setup();
    const a = await dayActivity(ctx, '2026-12-16');
    expect(a.events.map((e) => e.id)).toEqual(['n1', 'a1', 'c2', 'n2', 'c1']);
    expect(a.events.find((e) => e.id === 'c2')).toMatchObject({ kind: 'call', lead_name: 'Client', data: { outcome: 'interested', note: 'wants 40 m²' } });
    const s = a.summary.find((x) => x.user_id === agent.id)!;
    expect(s).toMatchObject({ calls: 2, reached: 1, notes: 1, stage_changes: 1, first_at: '2026-12-16T09:00:00Z', last_at: '2026-12-16T19:35:00Z' });
  });

  it('sheet-sync notes are shown as system, not as the admin', async () => {
    const { ctx, admin } = await setup();
    const a = await dayActivity(ctx, '2026-12-16');
    expect(a.events.find((e) => e.id === 'n2')?.user_id).toBe('');
    expect(a.summary.some((x) => x.user_id === admin.id)).toBe(false);
    expect(a.summary[a.summary.length - 1].name).toBe('Système');
  });

  it('filters by person', async () => {
    const { ctx, agent } = await setup();
    expect((await dayActivity(ctx, '2026-12-16', agent.id)).events.every((e) => e.user_id === agent.id)).toBe(true);
    expect((await dayActivity(ctx, '2026-12-16', 'system')).events.map((e) => e.id)).toEqual(['n2']);
  });
});

describe('typed-in leads are WhatsApp leads', () => {
  it('moves old "manual" leads to whatsapp once, and leaves other sources alone', async () => {
    const { ctx, store } = await setup();
    expect(await normalizeManualSource(ctx)).toBe(1);
    const leads = await store.list('leads');
    expect(leads.find((l) => l.code === 'AAA111')?.source).toBe('whatsapp');
    expect(leads.find((l) => l.code === 'BBB222')?.source).toBe('form');
    expect(await normalizeManualSource(ctx)).toBe(0);
  });
});
