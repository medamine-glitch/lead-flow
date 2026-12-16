import { dayKey } from '../src/shared/time';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app';
import { resetMemoryLimits } from '../src/server/lib/ratelimit';
import { resetMemoryStore } from '../src/server/store';
import { authed, login, testEnv } from './helpers';

/** Today in the app's timezone (the dashboard buckets by Africa/Casablanca days, not UTC). */
const today = () => dayKey(new Date(), 'Africa/Casablanca');

describe('role enforcement (server-side)', () => {
  beforeEach(() => {
    resetMemoryStore();
    resetMemoryLimits();
  });

  it('agents get 403 on every finance / admin endpoint', async () => {
    const app = createApp();
    const env = testEnv();
    const agent = await login(app, env, 'sara@demo.local', 'agent1234');
    const q = `?from=2025-01-01&to=${today()}`;
    const checks: [string, string, unknown?][] = [
      ['GET', `/api/finance${q}`],
      ['GET', `/api/dashboard${q}`],
      ['GET', '/api/campaigns'],
      ['POST', '/api/payments', { deal_id: 'x', amount: 10 }],
      ['POST', '/api/expenses', { category: 'ads', amount: 10, date: today() }],
      ['POST', '/api/stats/rebuild', {}],
    ];
    for (const [method, path, body] of checks) {
      const res = await app.request(path, authed(agent, { method, body: body ? JSON.stringify(body) : undefined }), env);
      expect(res.status, `${method} ${path}`).toBe(403);
    }
  });

  it("agents never receive payments inside a lead's detail", async () => {
    const app = createApp();
    const env = testEnv();
    const agent = await login(app, env, 'sara@demo.local', 'agent1234');
    const leads = (await (await app.request('/api/leads', authed(agent), env)).json()) as { leads: { code: string; stage: string }[] };
    const won = leads.leads.find((l) => l.stage === 'won')!;
    const detail = (await (await app.request(`/api/leads/${won.code}`, authed(agent), env)).json()) as { payments: unknown[]; deals: unknown[] };
    expect(detail.deals.length).toBeGreaterThan(0);
    expect(detail.payments).toEqual([]);
  });

  it('rejects mutating requests without the CSRF header', async () => {
    const app = createApp();
    const env = testEnv();
    const admin = await login(app, env, 'admin@demo.local', 'admin1234');
    const res = await app.request('/api/expenses', { method: 'POST', headers: { cookie: admin, 'content-type': 'application/json' }, body: '{}' }, env);
    expect(res.status).toBe(403);
  });
});

describe('Won -> deal -> payments/expenses -> dashboard', () => {
  it('updates finance and dashboard numbers', async () => {
    resetMemoryStore();
    resetMemoryLimits();
    const app = createApp();
    const env = testEnv();
    const admin = await login(app, env, 'admin@demo.local', 'admin1234');
    const req = (path: string, method = 'GET', body?: unknown) => app.request(path, authed(admin, { method, body: body ? JSON.stringify(body) : undefined }), env);
    const range = `?from=${today()}&to=${today()}`;

    const before = (await (await req(`/api/dashboard${range}`)).json()) as { kpis: { revenue: number; expenses: number; won: number } };
    const created = (await (await req('/api/leads', 'POST', { full_name: 'Test Client', phone: '0699000001', source: 'manual' })).json()) as { lead: { code: string } };
    const dealRes = await req('/api/deals', 'POST', { lead_code: created.lead.code, title: 'Implant', amount: 10000, status: 'won', first_payment: 4000, payment_method: 'cash' });
    expect(dealRes.status).toBe(201);
    const { deal } = (await dealRes.json()) as { deal: { id: string } };
    expect((await req('/api/payments', 'POST', { deal_id: deal.id, amount: 7000 })).status).toBe(400); // exceeds balance
    expect((await req('/api/payments', 'POST', { deal_id: deal.id, amount: 1000, method: 'card' })).status).toBe(201);
    expect((await req('/api/expenses', 'POST', { category: 'ads', amount: 300, date: today(), campaign: '' })).status).toBe(201);

    const lead = (await (await req(`/api/leads/${created.lead.code}`)).json()) as { lead: { stage: string; deal_value: number }; payments: unknown[] };
    expect(lead.lead).toMatchObject({ stage: 'won', deal_value: 10000 });
    expect(lead.payments).toHaveLength(2);

    expect((await req('/api/dashboard/refresh', 'POST', { days: 2 })).status).toBe(200);
    const after = (await (await req(`/api/dashboard${range}`)).json()) as { kpis: { revenue: number; expenses: number; won: number; outstanding: number } };
    expect(after.kpis.revenue - before.kpis.revenue).toBe(5000);
    expect(after.kpis.expenses - before.kpis.expenses).toBe(300);
    expect(after.kpis.won - before.kpis.won).toBe(1);
    const fin = (await (await req(`/api/finance${range}`)).json()) as { totals: { outstanding: number } };
    expect(fin.totals.outstanding).toBeGreaterThanOrEqual(5000);
  });
});
