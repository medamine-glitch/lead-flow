import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app';
import { hashPassword, verifyPassword } from '../src/server/lib/crypto';
import { resetMemoryLimits } from '../src/server/lib/ratelimit';
import { signSession, verifySession } from '../src/server/lib/session';
import { resetMemoryStore } from '../src/server/store';
import { authed, login, testEnv } from './helpers';

describe('password hashing', () => {
  it('verifies the right password and rejects others', async () => {
    const h = await hashPassword('s3cret-pass', 2000);
    expect(h.startsWith('pbkdf2$2000$')).toBe(true);
    expect(await verifyPassword('s3cret-pass', h)).toBe(true);
    expect(await verifyPassword('wrong', h)).toBe(false);
    expect(await verifyPassword('x', 'garbage')).toBe(false);
  });
});

describe('session cookie', () => {
  it('round-trips and rejects tampering / expiry', async () => {
    const t = await signSession({ id: 'u1', role: 'agent', name: 'A', email: 'a@x', sv: 1 }, 'secret');
    expect((await verifySession(t, 'secret'))?.id).toBe('u1');
    expect(await verifySession(t, 'other')).toBeNull();
    const [body, sig] = t.split('.');
    expect(await verifySession(body.slice(0, -2) + 'AA.' + sig, 'secret')).toBeNull();
    expect((await verifySession(t, 'secret', Date.now() + 59 * 86_400_000))?.id).toBe('u1');
    expect(await verifySession(t, 'secret', Date.now() + 61 * 86_400_000)).toBeNull();
  });
});

describe('auth routes', () => {
  beforeEach(() => {
    resetMemoryStore();
    resetMemoryLimits();
  });

  it('logs in, returns /me, rejects bad passwords', async () => {
    const app = createApp();
    const env = testEnv();
    const bad = await app.request('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'admin@demo.local', password: 'nope' }) }, env);
    expect(bad.status).toBe(401);
    const cookie = await login(app, env, 'admin@demo.local', 'admin1234');
    const me = await app.request('/api/auth/me', authed(cookie), env);
    expect(me.status).toBe(200);
    const body = (await me.json()) as { user: { role: string }; stages: unknown[] };
    expect(body.user.role).toBe('admin');
    expect(body.stages.length).toBe(5);
  });

  it('renews the session cookie of someone who keeps using the app', async () => {
    const app = createApp();
    const env = testEnv();
    const cookie = await login(app, env, 'admin@demo.local', 'admin1234');
    // a fresh cookie is not re-sent on every request
    expect((await app.request('/api/auth/me', authed(cookie), env)).headers.get('set-cookie')).toBeNull();
    // a 3-day-old session gets a new 60-day cookie
    const s = (await verifySession(cookie.split('=')[1], env.SESSION_SECRET))!;
    const old = await signSession({ id: s.id, role: s.role, name: s.name, email: s.email, sv: s.sv }, env.SESSION_SECRET, Date.now() - 3 * 86_400_000);
    const res = await app.request('/api/auth/me', authed(`lf_session=${old}`), env);
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toMatch(/lf_session=.+Max-Age=5184000/);
  });

  it('requires a session', async () => {
    const app = createApp();
    const res = await app.request('/api/auth/me', {}, testEnv());
    expect(res.status).toBe(401);
  });

  it('locks the account after 5 failures', async () => {
    const app = createApp();
    const env = testEnv();
    for (let i = 0; i < 5; i++) {
      await app.request('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': `1.1.1.${i}` }, body: JSON.stringify({ email: 'sara@demo.local', password: 'bad' }) }, env);
    }
    const res = await app.request('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': '9.9.9.9' }, body: JSON.stringify({ email: 'sara@demo.local', password: 'agent1234' }) }, env);
    expect(res.status).toBe(429);
  });
});

describe('behind a tunnel / reverse proxy', () => {
  beforeEach(() => {
    resetMemoryStore();
    resetMemoryLimits();
  });

  it('marks the session cookie Secure when X-Forwarded-Proto is https', async () => {
    const app = createApp();
    const env = testEnv();
    const body = JSON.stringify({ email: 'admin@demo.local', password: 'admin1234' });
    const plain = await app.request('http://localhost:3002/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body }, env);
    expect(plain.headers.get('set-cookie')).not.toContain('Secure');
    const proxied = await app.request('http://localhost:3002/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-proto': 'https' }, body }, env);
    expect(proxied.headers.get('set-cookie')).toContain('Secure');
  });

  it('uses PUBLIC_URL for the webhook URL and snippet origin', async () => {
    const app = createApp();
    const env = testEnv({ PUBLIC_URL: 'https://abc.trycloudflare.com/' });
    const cookie = await login(app, env, 'admin@demo.local', 'admin1234');
    const res = await app.request('http://localhost:3002/api/settings', authed(cookie), env);
    const data = (await res.json()) as { origin: string; integrations: { whatsapp: { webhookUrl: string } } };
    expect(data.origin).toBe('https://abc.trycloudflare.com');
    expect(data.integrations.whatsapp.webhookUrl).toBe('https://abc.trycloudflare.com/api/webhooks/whatsapp');
  });
});
