import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app';
import { publicApiKey } from '../src/server/lib/publicKey';
import { resetMemoryLimits } from '../src/server/lib/ratelimit';
import { getStore, resetMemoryStore } from '../src/server/store';
import { MemoryStore } from '../src/server/store/MemoryStore';
import { countClicks, guessRecentClick } from '../src/server/services/clicks';
import { MemoryKV, testEnv } from './helpers';

const ORIGIN = 'https://site.example';

async function setup() {
  resetMemoryStore();
  resetMemoryLimits();
  const env = testEnv({ WHATSAPP_DISPLAY_NUMBER: '212600000000' });
  const app = createApp();
  const store = (await getStore(env)) as MemoryStore;
  const key = await publicApiKey(env.PUBLIC_API_KEY_SALT, 1);
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    app.request(`/api/public${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN, 'x-api-key': key, ...headers }, body: JSON.stringify(body) }, env);
  return { env, app, store, post, kv: env.KV as unknown as MemoryKV };
}

describe('POST /api/public/wa-click', () => {
  beforeEach(() => resetMemoryLimits());

  it('creates a KV click record only: no Sheets write, no lead', async () => {
    const { store, post, kv } = await setup();
    const leadsBefore = (await store.list('leads')).length;
    const writes = store.stats.writes;
    const res = await post('/wa-click', { utm_campaign: 'ramadan', ad_name: 'Video', fbclid: 'abc' });
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
    const body = (await res.json()) as { code: string; whatsappUrl: string };
    expect(body.code).toMatch(/^[A-Z2-9]{5}$/);
    expect(body.whatsappUrl).toContain('https://wa.me/212600000000?text=');
    expect(decodeURIComponent(body.whatsappUrl)).toContain(`[#${body.code}]`);
    expect(store.stats.writes).toBe(writes);
    expect((await store.list('leads')).length).toBe(leadsBefore);
    const rec = JSON.parse((await kv.get(`click:${body.code}`)) as string);
    expect(rec.utm_campaign).toBe('ramadan');
    const { counts } = await countClicks({ KV: kv as unknown as KVNamespace });
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(1);
  });

  it('rejects a wrong api key, a foreign origin and rate-limits', async () => {
    const { post } = await setup();
    expect((await post('/wa-click', {}, { 'x-api-key': 'nope' })).status).toBe(401);
    expect((await post('/wa-click', {}, { origin: 'https://evil.example' })).status).toBe(403);
    let last = 200;
    for (let i = 0; i < 35; i++) last = (await post('/wa-click', {})).status;
    expect(last).toBe(429);
  });

  it('answers CORS preflight for allowed origins', async () => {
    const { app, env } = await setup();
    const res = await app.request('/api/public/wa-click', { method: 'OPTIONS', headers: { origin: ORIGIN, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type,x-api-key' } }, env);
    expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN);
  });
});

describe('POST /api/public/leads', () => {
  it('creates a form lead immediately and dedupes by phone', async () => {
    const { store, post } = await setup();
    const before = (await store.list('leads')).length;
    const r1 = await post('/leads', { full_name: 'Hiba Tazi', phone: '06 99 88 77 66', utm_campaign: 'implants' });
    expect(r1.status).toBe(201);
    const r2 = await post('/leads', { full_name: 'Hiba T.', phone: '+212699887766' });
    expect(r2.status).toBe(201);
    const leads = await store.list('leads');
    expect(leads.length).toBe(before + 1);
    const lead = leads.find((l) => l.phone_e164 === '+212699887766')!;
    expect(lead.source).toBe('form');
    expect(lead.campaign).toBe('implants');
    expect(lead.returned_lead).toBe(true);
  });

  it('silently drops honeypot submissions and validates input', async () => {
    const { store, post } = await setup();
    const before = (await store.list('leads')).length;
    const bot = await post('/leads', { full_name: 'Bot', phone: '0611223344', website: 'http://spam' });
    expect(bot.status).toBe(200); // fake success, nothing stored
    expect((await store.list('leads')).length).toBe(before);
    expect((await post('/leads', { full_name: 'X', phone: '12' })).status).toBe(400);
  });
});

describe('guessRecentClick', () => {
  it('guesses only when every recent click belongs to one campaign', async () => {
    const kv = new MemoryKV();
    const now = new Date();
    const t = Math.floor(now.getTime() / 1000);
    await kv.put('click:AAAAA', JSON.stringify({ code: 'AAAAA', utm_campaign: 'x', ts: now.toISOString() }), { metadata: { d: '2025-01-01', c: 'x', t: t - 60 } });
    expect((await guessRecentClick({ KV: kv as unknown as KVNamespace }, now))?.code).toBe('AAAAA');
    await kv.put('click:BBBBB', JSON.stringify({ code: 'BBBBB' }), { metadata: { d: '2025-01-01', c: 'y', t: t - 30 } });
    expect(await guessRecentClick({ KV: kv as unknown as KVNamespace }, now)).toBeNull();
  });
});
