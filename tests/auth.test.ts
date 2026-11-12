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
    expect(await verifySession(t, 'secret', Date.now() + 15 * 86_400_000)).toBeNull();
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
