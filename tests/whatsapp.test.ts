import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/server/app';
import type { AppCtx } from '../src/server/context';
import { seedBase, DEMO_USERS } from '../src/server/demo';
import { hmacSha256, toHex } from '../src/server/lib/crypto';
import { publicApiKey } from '../src/server/lib/publicKey';
import { resetMemoryLimits } from '../src/server/lib/ratelimit';
import { parseWebhook, verifyMetaSignature } from '../src/server/lib/whatsappApi';
import { getStore, resetMemoryStore } from '../src/server/store';
import { MemoryStore } from '../src/server/store/MemoryStore';
import { Batch } from '../src/server/store/Store';
import { flushWebhookQueue, enqueueWebhook, processWebhookPayload, sendMessage } from '../src/server/services/whatsapp';
import { nextStatus, windowOpen } from '../src/shared/whatsapp';
import { testEnv } from './helpers';

let ts = Math.floor(Date.now() / 1000);
function payload(from: string, text: string, id: string, extra: Record<string, unknown> = {}) {
  return {
    object: 'whatsapp_business_account',
    entry: [{ changes: [{ field: 'messages', value: { contacts: [{ wa_id: from, profile: { name: 'Karim' } }], messages: [{ id, from, timestamp: String(ts++), type: 'text', text: { body: text }, ...extra }] } }] }],
  };
}
const statusPayload = (id: string, status: string) => ({ entry: [{ changes: [{ value: { statuses: [{ id, status, timestamp: String(ts++) }] } }] }] });

async function ctx(): Promise<AppCtx> {
  const store = new MemoryStore();
  const b = new Batch(store);
  await seedBase(b, new Date(), DEMO_USERS);
  await b.commit();
  return { env: testEnv(), store, now: () => new Date(), waitUntil: () => {} };
}

describe('webhook parsing & helpers', () => {
  it('parses text, media and statuses', () => {
    const p = {
      entry: [{ changes: [{ value: {
        contacts: [{ wa_id: '212611111111', profile: { name: 'Hiba' } }],
        messages: [
          { id: 'm1', from: '212611111111', timestamp: '1700000000', type: 'text', text: { body: 'hi [#ABCDE]' } },
          { id: 'm2', from: '212611111111', timestamp: '1700000001', type: 'image', image: { id: 'MEDIA1', mime_type: 'image/jpeg', caption: 'photo' } },
          { id: 'm3', from: '212611111111', timestamp: '1700000002', type: 'audio', audio: { id: 'MEDIA2', mime_type: 'audio/ogg' } },
        ],
        statuses: [{ id: 'out1', status: 'read', timestamp: '1700000003' }, { id: 'out2', status: 'failed', errors: [{ code: 131047, title: 'Re-engagement message' }] }],
      } }] }],
    };
    const r = parseWebhook(p);
    expect(r.messages.map((m) => [m.id, m.name, m.text])).toEqual([['m1', 'Hiba', 'hi [#ABCDE]'], ['m2', 'Hiba', 'photo'], ['m3', 'Hiba', '']]);
    expect(r.messages[1].media).toEqual({ id: 'MEDIA1', mime_type: 'image/jpeg', filename: undefined, caption: 'photo' });
    expect(r.statuses[1].error).toContain('131047');
    expect(parseWebhook(null)).toEqual({ messages: [], statuses: [] });
  });

  it('checks the X-Hub-Signature-256 header', async () => {
    const body = '{"a":1}';
    const sig = 'sha256=' + toHex(await hmacSha256('secret', body));
    expect(await verifyMetaSignature('secret', body, sig)).toBe(true);
    expect(await verifyMetaSignature('secret', body + ' ', sig)).toBe(false);
    expect(await verifyMetaSignature('secret', body, undefined)).toBe(false);
  });

  it('status only moves forward', () => {
    expect(nextStatus('read', 'delivered')).toBe('read');
    expect(nextStatus('sent', 'delivered')).toBe('delivered');
    expect(nextStatus('delivered', 'failed')).toBe('failed');
  });

  it('24h window', () => {
    const now = Date.now();
    expect(windowOpen(new Date(now - 23 * 3600e3).toISOString(), now)).toBe(true);
    expect(windowOpen(new Date(now - 25 * 3600e3).toISOString(), now)).toBe(false);
    expect(windowOpen('', now)).toBe(false);
  });
});

describe('inbound messages', () => {
  let c: AppCtx;
  beforeEach(async () => {
    c = await ctx();
  });

  it('click WITHOUT message: nothing on the board; message WITH code: lead + UTM + chat + notification', async () => {
    const { createClick } = await import('../src/server/services/clicks');
    const click = await createClick(c.env, { utm_campaign: 'ramadan', utm_source: 'facebook', ad_name: 'Video smile', fbclid: 'fb123' }, 'MA', new Date(), 'Africa/Casablanca');
    expect(await c.store.list('leads')).toHaveLength(0);

    await processWebhookPayload(c, payload('212612345678', `Hello! [#${click.code}]`, 'wamid.1'));
    const leads = await c.store.list('leads');
    expect(leads).toHaveLength(1);
    const l = leads[0];
    expect(l).toMatchObject({ source: 'whatsapp', phone_e164: '+212612345678', full_name: 'Karim', utm_campaign: 'ramadan', ad_name: 'Video smile', fbclid: 'fb123', attribution: 'code', stage: 'to_call', unread: 1 });
    expect(l.first_message_at).not.toBe('');
    expect(await c.store.list('messages')).toHaveLength(1);
    const notifs = await c.store.list('notifications');
    expect(notifs[0].user_id).toBe(l.assigned_to);
    expect((await c.store.list('reminders'))[0].kind).toBe('uncalled_new');
  });

  it('ignores duplicate deliveries (idempotent on wa_message_id)', async () => {
    const p = payload('212612345678', 'hi', 'wamid.dup');
    await processWebhookPayload(c, p);
    await processWebhookPayload(c, p);
    expect(await c.store.list('messages')).toHaveLength(1);
    expect(await c.store.list('leads')).toHaveLength(1);
  });

  it('follow-up messages of an ongoing conversation do not create leads nor flag returned', async () => {
    await processWebhookPayload(c, payload('212612345678', 'hi', 'w1'));
    await processWebhookPayload(c, payload('212612345678', 'are you there?', 'w2'));
    const leads = await c.store.list('leads');
    expect(leads).toHaveLength(1);
    expect(leads[0].returned_lead).toBe(false);
    expect(leads[0].unread).toBe(2);
    expect(await c.store.list('messages')).toHaveLength(2);
  });

  it('message without code: attribution none (no recent clicks)', async () => {
    await processWebhookPayload(c, payload('212699999999', 'salam', 'w3'));
    expect((await c.store.list('leads'))[0].attribution).toBe('none');
  });

  it('uses Click-to-WhatsApp ad referral when present', async () => {
    await processWebhookPayload(c, payload('212688888888', 'info', 'w4', { referral: { source_id: 'ad_123', headline: 'Smile offer', source_url: 'https://fb.me/x' } }));
    expect((await c.store.list('leads'))[0]).toMatchObject({ attribution: 'ctwa', ad_name: 'Smile offer', campaign: 'ad_123' });
  });

  it('applies delivery statuses to outgoing messages', async () => {
    await processWebhookPayload(c, payload('212612345678', 'hi', 'w5'));
    const lead = (await c.store.list('leads'))[0];
    const admin = { id: 'u_admin', role: 'admin' as const, name: 'A', email: 'a', sv: 1 };
    c.env.STORE_DRIVER = 'memory';
    const msg = await sendMessage(c, admin, lead.code, { kind: 'text', body: 'Hello!' });
    await processWebhookPayload(c, statusPayload(msg.wa_message_id, 'delivered'));
    await processWebhookPayload(c, statusPayload(msg.wa_message_id, 'sent'));
    expect((await c.store.get('messages', msg.wa_message_id))?.status).toBe('delivered');
  });

  it('a reply sent to a New lead moves it to In follow-up', async () => {
    await processWebhookPayload(c, payload('212612345678', 'hi', 'w9'));
    const lead = (await c.store.list('leads'))[0];
    await c.store.commit([{ op: 'update', tab: 'leads', key: lead.code, patch: { stage: 'new' } }]);
    const admin = { id: 'u_admin', role: 'admin' as const, name: 'A', email: 'a', sv: 1 };
    c.env.STORE_DRIVER = 'memory';
    await sendMessage(c, admin, lead.code, { kind: 'text', body: 'Salam!' });
    expect((await c.store.get('leads', lead.code))?.stage).toBe('follow_up');
  });

  it('refuses free text outside the 24h window', async () => {
    await processWebhookPayload(c, payload('212612345678', 'hi', 'w6'));
    const lead = (await c.store.list('leads'))[0];
    await c.store.commit([{ op: 'update', tab: 'leads', key: lead.code, patch: { last_inbound_at: new Date(Date.now() - 30 * 3600e3).toISOString() } }]);
    const admin = { id: 'u_admin', role: 'admin' as const, name: 'A', email: 'a', sv: 1 };
    c.env.STORE_DRIVER = 'memory';
    await expect(sendMessage(c, admin, lead.code, { kind: 'text', body: 'x' })).rejects.toThrow(/24-hour window/);
    const t = await sendMessage(c, admin, lead.code, { kind: 'template', name: 'follow_up', language: 'fr', params: [] });
    expect(t.type).toBe('template');
  });

  it('replays queued raw webhooks', async () => {
    await enqueueWebhook(c.env.KV, JSON.stringify(payload('212677777777', 'queued', 'wq1')));
    expect(await flushWebhookQueue(c)).toBe(1);
    expect(await c.store.list('leads')).toHaveLength(1);
    expect(await flushWebhookQueue(c)).toBe(0);
  });
});

describe('webhook HTTP endpoint', () => {
  it('verifies the subscription and rejects bad signatures', async () => {
    resetMemoryStore();
    resetMemoryLimits();
    const env = testEnv();
    const app = createApp();
    const ok = await app.request('/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=verify-me&hub.challenge=42', {}, env);
    expect(await ok.text()).toBe('42');
    expect((await app.request('/api/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=no&hub.challenge=42', {}, env)).status).toBe(403);
    const body = JSON.stringify(payload('212655555555', 'hi', 'wh1'));
    expect((await app.request('/api/webhooks/whatsapp', { method: 'POST', body, headers: { 'x-hub-signature-256': 'sha256=00' } }, env)).status).toBe(401);
    const sig = 'sha256=' + toHex(await hmacSha256('app-secret', body));
    const res = await app.request('/api/webhooks/whatsapp', { method: 'POST', body, headers: { 'x-hub-signature-256': sig } }, env);
    expect(res.status).toBe(200);
    await new Promise((r) => setTimeout(r, 50));
    const store = (await getStore(env)) as MemoryStore;
    expect((await store.list('leads')).some((l) => l.phone_e164 === '+212655555555')).toBe(true);
    void publicApiKey;
  });
});

describe('automatic WhatsApp welcome', () => {
  it('sends the message then the photos once, and again after the quiet days', async () => {
    const { sendWelcome } = await import('../src/server/services/whatsapp');
    const { upsertSetting } = await import('../src/server/services/leads');
    const c = await ctx();
    const b = new Batch(c.store);
    upsertSetting(b, (await c.store.list('settings')).map((r) => r.key), new Date().toISOString())('wa_welcome', {
      enabled: true, message: 'Bonjour {nom} 👋 Voici nos dalles.', images: ['https://x.test/api/media/a', 'https://x.test/api/media/b'], repeat_days: 7,
    });
    await b.commit();
    const sent: unknown[] = [];
    const send = (async (_env: unknown, to: string, part: unknown) => { sent.push([to, part]); return `wamid.out${sent.length}`; }) as never;
    await processWebhookPayload(c, payload('212612345678', 'Salam', 'wamid.w1'));
    await processWebhookPayload(c, payload('212600000001', 'Salam', 'wamid.w2'));
    const all = await c.store.list('leads');
    const l1 = all.find((l) => l.phone_e164 === '+212612345678')!;
    const l2 = all.find((l) => l.phone_e164 === '+212600000001')!;
    const lead = { ...l1, full_name: 'Karim Alaoui', phone_e164: '+212612345678', source: 'whatsapp' } as never;
    const now = new Date('2027-01-10T10:00:00Z');

    expect(await sendWelcome(c, lead, '', now, send)).toBe(3);
    expect(sent[0]).toEqual(['212612345678', { kind: 'text', body: 'Bonjour Karim 👋 Voici nos dalles.' }]);
    expect(sent[2]).toEqual(['212612345678', { kind: 'image', link: 'https://x.test/api/media/b' }]);
    const msgs = (await c.store.list('messages')).filter((m) => m.lead_code === l1.code && m.sent_by === 'auto');
    expect(msgs.map((m) => [m.direction, m.type, m.sent_by])).toEqual([['out', 'text', 'auto'], ['out', 'image', 'auto'], ['out', 'image', 'auto']]);

    // talked 2 days ago: no welcome; same phone twice at once: only one
    expect(await sendWelcome(c, lead, '2027-01-08T10:00:00Z', now, send)).toBe(0);
    expect(((await c.env.KV.get('wa:welcome:last', 'json')) as { result: string }).result).toContain('conversation il y a 2 jour(s)');
    // test button: sent even so
    expect(await sendWelcome(c, lead, '2027-01-08T10:00:00Z', now, send, true)).toBe(3);
    expect(((await c.env.KV.get('wa:welcome:last', 'json')) as { result: string }).result).toBe('envoyé : 3 message(s)');
    expect(await sendWelcome(c, lead, '', now, send)).toBe(0);
    // 8 days quiet (lock expired): welcome again
    await c.env.KV.delete('wa:welcome:+212612345678');
    expect(await sendWelcome(c, lead, '2027-01-02T09:00:00Z', now, send)).toBe(3);
    // unknown name: {nom} removed cleanly
    sent.length = 0;
    expect(await sendWelcome(c, { ...l2, full_name: '', phone_e164: '+212600000001' } as never, '', now, send)).toBe(3);
    expect(sent[0]).toEqual(['212600000001', { kind: 'text', body: 'Bonjour 👋 Voici nos dalles.' }]);
  });

  it('does nothing when switched off', async () => {
    const { sendWelcome } = await import('../src/server/services/whatsapp');
    const c = await ctx();
    const send = (async () => 'x') as never;
    expect(await sendWelcome(c, { code: 'L1', full_name: 'A', phone_e164: '+212612345678' } as never, '', new Date(), send)).toBe(0);
  });
});
