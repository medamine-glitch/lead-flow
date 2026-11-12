import { describe, expect, it } from 'vitest';
import type { AppCtx } from '../src/server/context';
import { seedBase, DEMO_USERS } from '../src/server/demo';
import { logCall } from '../src/server/services/calls';
import { createDeal } from '../src/server/services/deals';
import { ingestLead } from '../src/server/services/leads';
import { MemoryStore } from '../src/server/store/MemoryStore';
import { Batch } from '../src/server/store/Store';
import { testEnv } from './helpers';

const sara = { id: 'u_sara', role: 'agent' as const, name: 'Sara', email: 's', sv: 1 };

async function setup() {
  const store = new MemoryStore();
  const b = new Batch(store);
  await seedBase(b, new Date(), DEMO_USERS);
  await b.commit();
  let now = new Date('2025-01-15T09:00:00Z');
  const ctx: AppCtx = { env: testEnv(), store, now: () => now, waitUntil: () => {} };
  const b2 = new Batch(store);
  const { lead } = await ingestLead(ctx, b2, { source: 'form', phone: '0612345678', full_name: 'Hiba', attribution: 'form', assigned_to: 'u_sara' });
  await b2.commit();
  return { ctx, store, code: lead.code, advance: (ms: number) => (now = new Date(now.getTime() + ms)) };
}

describe('logCall', () => {
  it('no answer: appends the call, increments attempts, resolves the uncalled reminder and schedules a retry (1 write)', async () => {
    const { ctx, store, code } = await setup();
    const writes = store.stats.writes;
    const res = await logCall(ctx, sara, code, { outcome: 'no_answer', note: 'voicemail' });
    expect(store.stats.writes - writes).toBe(1);
    expect(res.lead).toMatchObject({ call_attempts: 1, last_outcome: 'no_answer', last_note: 'voicemail', stage: 'to_call' });
    const reminders = await store.list('reminders');
    expect(reminders.filter((r) => r.status === 'open')).toHaveLength(1);
    expect(reminders.find((r) => r.status === 'open')!.kind).toBe('retry');
    expect(reminders.find((r) => r.kind === 'uncalled_new')!.status).toBe('done');
    expect(res.lead.next_followup_at).toBe(reminders.find((r) => r.status === 'open')!.due_at);
    expect(await store.list('call_logs')).toHaveLength(1);
  });

  it('interested moves to follow-up; became client => won after deal creation', async () => {
    const { ctx, store, code } = await setup();
    await logCall(ctx, sara, code, { outcome: 'interested', note: '' });
    expect((await store.get('leads', code))!.stage).toBe('follow_up');
    const res = await logCall(ctx, sara, code, { outcome: 'became_client', note: 'paid deposit' });
    expect(res.plan.createDeal).toBe(true);
    expect(res.lead.stage).toBe('won');
    const { deal } = await createDeal(ctx, sara, { lead_code: code, title: 'Implant', amount: 9000, status: 'won', first_payment: 3000 });
    expect(deal.won_at).not.toBe('');
    expect((await store.get('leads', code))!.deal_value).toBe(9000);
    // agents cannot record payments (finance data)
    expect(await store.list('payments')).toHaveLength(0);
  });

  it('not interested => Lost with reason, no follow-up', async () => {
    const { ctx, store, code } = await setup();
    const res = await logCall(ctx, sara, code, { outcome: 'not_interested', note: '', lost_reason: 'chose_competitor' });
    expect(res.lead).toMatchObject({ stage: 'lost', lost_reason: 'chose_competitor', next_followup_at: '' });
    expect((await store.list('reminders')).filter((r) => r.status === 'open')).toHaveLength(0);
  });

  it('asks to keep trying after max attempts; keep_trying schedules another retry', async () => {
    const { ctx, code } = await setup();
    for (let i = 0; i < 3; i++) await logCall(ctx, sara, code, { outcome: 'no_answer', note: '' });
    const fourth = await logCall(ctx, sara, code, { outcome: 'no_answer', note: '' });
    expect(fourth.plan.askKeepTrying).toBe(true);
    const fifth = await logCall(ctx, sara, code, { outcome: 'no_answer', note: '', keep_trying: true });
    expect(fifth.plan.askKeepTrying).toBe(false);
    expect(fifth.lead.call_attempts).toBe(5);
  });

  it('rejects unknown outcomes and other agents', async () => {
    const { ctx, code } = await setup();
    await expect(logCall(ctx, sara, code, { outcome: 'nope', note: '' })).rejects.toThrow(/unknown outcome/);
    const youssef = { ...sara, id: 'u_youssef' };
    await expect(logCall(ctx, youssef, code, { outcome: 'no_answer', note: '' })).rejects.toThrow(/not your lead/);
  });
});
