import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app';
import { resetMemoryLimits } from '../src/server/lib/ratelimit';
import { resetMemoryStore } from '../src/server/store';
import { authed, login, testEnv } from './helpers';

describe('WhatsApp welcome photos', () => {
  beforeEach(() => {
    resetMemoryStore();
    resetMemoryLimits();
  });
  it('admin uploads a photo; it is served publicly; agents cannot upload', async () => {
    const app = createApp();
    const env = testEnv();
    const admin = await login(app, env, 'admin@demo.local', 'admin1234');
    const jpeg = 'data:image/jpeg;base64,' + btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xe0, 1, 2, 3));
    const up = await app.request('/api/settings/wa-images', authed(admin, { method: 'POST', body: JSON.stringify({ data: jpeg }) }), env);
    expect(up.status).toBe(200);
    const { url } = (await up.json()) as { url: string };
    expect(url).toMatch(/\/api\/media\/img_/);
    const got = await app.request(new URL(url).pathname, {}, env);
    expect(got.status).toBe(200);
    expect(got.headers.get('content-type')).toBe('image/jpeg');
    expect(new Uint8Array(await got.arrayBuffer()).slice(0, 2)).toEqual(new Uint8Array([0xff, 0xd8]));
    expect((await app.request('/api/media/img_nothere123', {}, env)).status).toBe(404);
    const bad = await app.request('/api/settings/wa-images', authed(admin, { method: 'POST', body: JSON.stringify({ data: 'data:text/html;base64,PGI+' }) }), env);
    expect(bad.status).toBe(400);
    const agent = await login(app, env, 'sara@demo.local', 'agent1234');
    expect((await app.request('/api/settings/wa-images', authed(agent, { method: 'POST', body: JSON.stringify({ data: jpeg }) }), env)).status).toBe(403);
    // saving the welcome settings
    const save = await app.request('/api/settings', authed(admin, { method: 'PATCH', body: JSON.stringify({ wa_welcome: { enabled: true, message: 'Bonjour {nom}', images: [url], repeat_days: 7 } }) }), env);
    expect(save.status).toBe(200);
    expect(((await save.json()) as { settings: { wa_welcome: { images: string[] } } }).settings.wa_welcome.images).toEqual([url]);
  });
});

describe('WhatsApp welcome test button', () => {
  beforeEach(() => {
    resetMemoryStore();
    resetMemoryLimits();
  });
  it('refuses numbers that never wrote', async () => {
    const app = createApp();
    const env = testEnv();
    const admin = await login(app, env, 'admin@demo.local', 'admin1234');
    const r = await app.request('/api/settings/wa-welcome-test', authed(admin, { method: 'POST', body: JSON.stringify({ phone: '0611223344' }) }), env);
    expect(r.status).toBe(400);
    expect((await app.request('/api/settings/wa-welcome', authed(admin), env)).status).toBe(200);
  });
});
