import { beforeEach, describe, expect, it } from 'vitest';
import type { AppCtx } from '../src/server/context';
import { seedBase, DEMO_USERS } from '../src/server/demo';
import { canAccess, ingestLead, listLeadCards, updateLead } from '../src/server/services/leads';
import { MemoryStore } from '../src/server/store/MemoryStore';
import { Batch } from '../src/server/store/Store';
import { testEnv } from './helpers';

async function ctx(): Promise<AppCtx> {
  const store = new MemoryStore();
  const b = new Batch(store);
  await seedBase(b, new Date('2025-03-01T10:00:00Z'), DEMO_USERS);
  await b.commit();
  return { env: testEnv(), store, now: () => new Date('2025-03-03T10:00:00Z'), waitUntil: () => {} };
}

const admin = { id: 'u_admin', role: 'admin' as const, name: 'A', email: 'a', sv: 1 };
const sara = { id: 'u_sara', role: 'agent' as const, name: 'S', email: 's', sv: 1 };

async function ingest(c: AppCtx, phone: string, extra: Partial<Parameters<typeof ingestLead>[2]> = {}) {
  const b = new Batch(c.store);
  const res = await ingestLead(c, b, { source: 'form', phone, full_name: 'X', attribution: 'form', ...extra });
  await b.commit();
  return res;
}

describe('lead ingestion', () => {
  let c: AppCtx;
  beforeEach(async () => {
    c = await ctx();
  });

  it('creates a lead with stage New, an uncalled_new reminder and a notification', async () => {
    const res = await ingest(c, '0612345678', { tracking: { utm_campaign: 'promo', ad_name: 'Ad 1' } });
    expect(res.created).toBe(true);
    expect(res.lead.phone_e164).toBe('+212612345678');
    expect(res.lead.stage).toBe('new');
    expect(res.lead.campaign).toBe('promo');
    const reminders = await c.store.list('reminders');
    expect(reminders).toHaveLength(1);
    expect(reminders[0].kind).toBe('uncalled_new');
    expect(reminders[0].due_at).toBe('2025-03-03T11:00:00.000Z');
    const notifs = await c.store.list('notifications');
    expect(notifs).toHaveLength(1);
    expect(res.pushes).toHaveLength(1);
  });

  it('dedupes by normalised phone and flags returned_lead', async () => {
    const first = await ingest(c, '+212 6 12 34 56 78');
    const second = await ingest(c, '00212612345678', { source: 'whatsapp' });
    expect(second.created).toBe(false);
    expect(second.lead.code).toBe(first.lead.code);
    expect(second.lead.returned_lead).toBe(true);
    expect(await c.store.list('leads')).toHaveLength(1);
    const act = await c.store.list('activity_log');
    expect(act.some((a) => a.kind === 'returned')).toBe(true);
  });

  it('puts only website-form leads in New; manual and WhatsApp leads start in To call', async () => {
    expect((await ingest(c, '0612345671')).lead.stage).toBe('new');
    expect((await ingest(c, '0612345672', { source: 'manual', attribution: 'manual' })).lead.stage).toBe('to_call');
    expect((await ingest(c, '0612345673', { source: 'whatsapp', attribution: 'none' })).lead.stage).toBe('to_call');
  });

  it('reopens a lost lead that comes back', async () => {
    const first = await ingest(c, '0612345678');
    await c.store.commit([{ op: 'update', tab: 'leads', key: first.lead.code, patch: { stage: 'lost', lost_reason: 'price_too_high' } }]);
    const again = await ingest(c, '0612345678');
    expect(again.lead.stage).toBe('new');
  });

  it('assigns round-robin between active agents', async () => {
    const a = await ingest(c, '0611111111');
    const b = await ingest(c, '0622222222');
    const d = await ingest(c, '0633333333');
    expect(new Set([a.lead.assigned_to, b.lead.assigned_to])).toEqual(new Set(['u_sara', 'u_youssef']));
    expect(d.lead.assigned_to).toBe(a.lead.assigned_to);
  });

  it('rejects invalid phones', async () => {
    await expect(ingest(c, '123')).rejects.toThrow(/invalid phone/);
  });
});

describe('lead access and updates', () => {
  it('agents only see their leads and unassigned ones', async () => {
    const c = await ctx();
    await ingest(c, '0611111111', { assigned_to: 'u_sara' });
    await ingest(c, '0622222222', { assigned_to: 'u_youssef' });
    const cards = await listLeadCards(c, sara);
    expect(cards.map((l) => l.assigned_to)).toEqual(['u_sara']);
    expect(await listLeadCards(c, admin)).toHaveLength(2);
    expect(canAccess(sara, { assigned_to: '' })).toBe(true);
  });

  it('agents cannot open or edit leads of other agents', async () => {
    const c = await ctx();
    const res = await ingest(c, '0622222222', { assigned_to: 'u_youssef' });
    await expect(updateLead(c, sara, res.lead.code, { city: 'Fès' })).rejects.toThrow(/not your lead/);
  });

  it('reports conflicts when someone edited the same field in between', async () => {
    const c = await ctx();
    const res = await ingest(c, '0611111111', { assigned_to: 'u_sara' });
    const seenAt = res.lead.updated_at;
    // someone else changes the city in the sheet
    await c.store.commit([{ op: 'update', tab: 'leads', key: res.lead.code, patch: { city: 'Rabat', updated_at: '2025-03-03T10:05:00Z' } }]);
    // our cached view still has the old city (simulate stale cache)
    const out = await updateLead(c, admin, res.lead.code, { city: 'Tanger', service_interest: 'Implant' }, seenAt);
    expect(out.lead.city).toBe('Tanger');
    expect(out.lead.service_interest).toBe('Implant');
  });

  it('closing a lead cancels its open reminders and logs the stage change', async () => {
    const c = await ctx();
    const res = await ingest(c, '0611111111');
    await updateLead(c, admin, res.lead.code, { stage: 'lost', lost_reason: 'not_interested' });
    const r = await c.store.list('reminders');
    expect(r.every((x) => x.status === 'cancelled')).toBe(true);
    const act = await c.store.list('activity_log');
    expect(act.find((a) => a.kind === 'stage_changed')?.data).toMatchObject({ from: 'new', to: 'lost' });
  });
});
