import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app';
import type { AppCtx } from '../src/server/context';
import { sha256Hex } from '../src/server/lib/crypto';
import { resetMemoryLimits } from '../src/server/lib/ratelimit';
import { buildCapiEvent, sendCapi } from '../src/server/services/capi';
import { getStore, resetMemoryStore } from '../src/server/store';
import { emptyRow } from '../src/shared/tabs';
import { authed, login, testEnv } from './helpers';

describe('Meta Conversions API', () => {
  it('builds hashed, deduplicated events', async () => {
    const lead = { ...emptyRow('leads'), code: 'ABC123', phone_e164: '+212612345678', fbp: 'fb.1.1.2', fbc: 'fb.1.1.abc', landing_page: 'https://site/x', attribution: 'code' };
    const ev = await buildCapiEvent(lead, 'Purchase', { value: 5000, currency: 'MAD', now: new Date(1_700_000_000_000) });
    expect(ev).toMatchObject({ event_name: 'Purchase', event_id: 'Purchase_ABC123', action_source: 'website', event_source_url: 'https://site/x', custom_data: { value: 5000, currency: 'MAD' } });
    expect((ev.user_data as { ph: string[] }).ph[0]).toBe(await sha256Hex('212612345678'));
    const ctwa = await buildCapiEvent({ ...lead, attribution: 'ctwa', ctwa_clid: 'CLID' }, 'Contact');
    expect(ctwa).toMatchObject({ action_source: 'business_messaging', messaging_channel: 'whatsapp' });
  });

  it('is off unless configured AND enabled', async () => {
    resetMemoryStore();
    const env = testEnv({ META_PIXEL_ID: '1', META_CAPI_TOKEN: 't' });
    const store = await getStore(env);
    const ctx: AppCtx = { env, store, now: () => new Date(), waitUntil: () => {} };
    let calls = 0;
    const fetchFn = (async () => {
      calls++;
      return new Response('{}');
    }) as typeof fetch;
    const lead = (await store.list('leads'))[0];
    expect(await sendCapi(ctx, lead, 'Contact', undefined, fetchFn)).toBe(false);
    await store.commit([{ op: 'update', tab: 'settings', key: 'capi_enabled', patch: { value: true } }]);
    expect(await sendCapi(ctx, lead, 'Contact', undefined, fetchFn)).toBe(true);
    expect(calls).toBe(1);
  });
});

describe('team & settings', () => {
  beforeEach(() => {
    resetMemoryStore();
    resetMemoryLimits();
  });

  it('only admins manage the team and settings', async () => {
    const app = createApp();
    const env = testEnv();
    const agent = await login(app, env, 'sara@demo.local', 'agent1234');
    for (const [m, p] of [['GET', '/api/team'], ['GET', '/api/settings'], ['GET', '/api/settings/backup'], ['PATCH', '/api/settings']]) {
      const r = await app.request(p, authed(agent, { method: m, body: m === 'GET' ? undefined : '{}' }), env);
      expect(r.status, p).toBe(403);
    }
  });

  it('creates an agent who can log in; deactivation revokes the session', async () => {
    const app = createApp();
    const env = testEnv();
    const admin = await login(app, env, 'admin@demo.local', 'admin1234');
    const res = await app.request('/api/team', authed(admin, { method: 'POST', body: JSON.stringify({ email: 'new@demo.local', name: 'New', role: 'agent', password: 'password123' }) }), env);
    expect(res.status).toBe(201);
    const { user } = (await res.json()) as { user: { id: string } };
    const cookie = await login(app, env, 'new@demo.local', 'password123');
    expect((await app.request('/api/today', authed(cookie), env)).status).toBe(200);
    await app.request(`/api/team/${user.id}`, authed(admin, { method: 'PATCH', body: JSON.stringify({ active: false }) }), env);
    expect((await app.request('/api/today', authed(cookie), env)).status).toBe(401);
  });

  it('updates settings, rotates the public key and never exports password hashes', async () => {
    const app = createApp();
    const env = testEnv();
    const admin = await login(app, env, 'admin@demo.local', 'admin1234');
    const s1 = (await (await app.request('/api/settings', authed(admin), env)).json()) as { publicApiKey: string };
    const p = await app.request('/api/settings', authed(admin, { method: 'PATCH', body: JSON.stringify({ count_form_leads: false, timezone: 'Europe/Paris' }) }), env);
    expect(p.status).toBe(200);
    expect(((await p.json()) as { settings: { count_form_leads: boolean; timezone: string } }).settings).toMatchObject({ count_form_leads: false, timezone: 'Europe/Paris' });
    expect((await app.request('/api/settings', authed(admin, { method: 'PATCH', body: JSON.stringify({ timezone: 'Mars/Base' }) }), env)).status).toBe(400);
    const rot = (await (await app.request('/api/settings/rotate-key', authed(admin, { method: 'POST' }), env)).json()) as { publicApiKey: string };
    expect(rot.publicApiKey).not.toBe(s1.publicApiKey);
    const backup = (await (await app.request('/api/settings/backup', authed(admin), env)).json()) as { tabs: { users: Record<string, unknown>[]; leads: unknown[] } };
    expect(backup.tabs.leads.length).toBeGreaterThan(0);
    expect(backup.tabs.users.every((u) => !('password_hash' in u))).toBe(true);
  });
});
