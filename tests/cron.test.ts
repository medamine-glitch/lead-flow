import { describe, expect, it } from 'vitest';
import type { AppCtx } from '../src/server/context';
import { processReminders, runCron, tasksForMinute, dailySummary } from '../src/server/cron';
import { seedBase, DEMO_USERS } from '../src/server/demo';
import { b64urlDecode, b64urlEncode, concatBytes } from '../src/server/lib/crypto';
import { encryptPayload, sendPush, vapidAuthHeader } from '../src/server/lib/webpush';
import { logCall } from '../src/server/services/calls';
import { ingestLead } from '../src/server/services/leads';
import { today } from '../src/server/services/reminders';
import { MemoryStore } from '../src/server/store/MemoryStore';
import { Batch } from '../src/server/store/Store';
import { testEnv } from './helpers';

const enc = new TextEncoder();

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, len: number) {
  const key = await crypto.subtle.importKey('raw', ikm as BufferSource, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: salt as BufferSource, info: info as BufferSource }, key, len * 8));
}

describe('web push (RFC 8291 / 8292)', () => {
  it('encrypts a payload the browser can decrypt', async () => {
    // browser side keys
    const ua = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
    const uaPub = new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey));
    const auth = crypto.getRandomValues(new Uint8Array(16));
    const body = await encryptPayload({ p256dh: b64urlEncode(uaPub), auth: b64urlEncode(auth) }, enc.encode('{"title":"hi"}'));

    // decrypt like a user agent would
    const salt = body.slice(0, 16);
    const rs = new DataView(body.buffer, body.byteOffset).getUint32(16);
    expect(rs).toBe(4096);
    const idlen = body[20];
    const asPub = body.slice(21, 21 + idlen);
    const ct = body.slice(21 + idlen);
    const asKey = await crypto.subtle.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const secret = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: asKey } as EcdhKeyDeriveParams, ua.privateKey, 256));
    const ikm = await hkdf(auth, secret, concatBytes(enc.encode('WebPush: info\0'), uaPub, asPub), 32);
    const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
    const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);
    const k = await crypto.subtle.importKey('raw', cek as BufferSource, 'AES-GCM', false, ['decrypt']);
    const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce as BufferSource }, k, ct));
    expect(plain[plain.length - 1]).toBe(2);
    expect(new TextDecoder().decode(plain.slice(0, -1))).toBe('{"title":"hi"}');
  });

  it('signs a verifiable VAPID JWT and reports gone subscriptions', async () => {
    const kp = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
    const pub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));
    const d = (await crypto.subtle.exportKey('jwk', kp.privateKey)).d!;
    const vapid = { publicKey: b64urlEncode(pub), privateKey: d, subject: 'mailto:t@example.com' };
    const h = await vapidAuthHeader('https://fcm.googleapis.com/fcm/send/abc', vapid);
    const jwt = /t=([^,]+)/.exec(h)![1];
    const [hd, cl, sig] = jwt.split('.');
    expect(JSON.parse(new TextDecoder().decode(b64urlDecode(cl)))).toMatchObject({ aud: 'https://fcm.googleapis.com', sub: 'mailto:t@example.com' });
    const ok = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, kp.publicKey, b64urlDecode(sig) as BufferSource, enc.encode(`${hd}.${cl}`));
    expect(ok).toBe(true);

    const ua = (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])) as CryptoKeyPair;
    const sub = { endpoint: 'https://push.example/x', p256dh: b64urlEncode(new Uint8Array(await crypto.subtle.exportKey('raw', ua.publicKey))), auth: b64urlEncode(new Uint8Array(16)) };
    let headers: Headers | null = null;
    const r = await sendPush(sub, { t: 1 }, vapid, { fetchFn: async (_u, init) => { headers = new Headers(init?.headers); return new Response(null, { status: 410 }); } });
    expect(r).toBe('gone');
    expect(headers!.get('content-encoding')).toBe('aes128gcm');
  });
});

async function setup(start: string) {
  const store = new MemoryStore();
  const b = new Batch(store);
  await seedBase(b, new Date(start), DEMO_USERS);
  await b.commit();
  let now = new Date(start);
  const ctx: AppCtx = { env: testEnv(), store, now: () => now, waitUntil: () => {} };
  return { ctx, store, set: (iso: string) => (now = new Date(iso)) };
}

const sara = { id: 'u_sara', role: 'agent' as const, name: 'Sara', email: 's', sv: 1 };

describe('cron reminders', () => {
  it('schedules by minute', () => {
    expect(tasksForMinute(new Date('2025-01-15T10:01:00Z'))).toEqual(['flush']);
    expect(tasksForMinute(new Date('2025-01-15T10:05:00Z'))).toEqual(['flush', 'reminders']);
    expect(tasksForMinute(new Date('2025-01-15T10:30:00Z'))).toEqual(['flush', 'reminders', 'stats']);
  });

  it('"no answer" retry shows in Today when due and notifies the assignee exactly once', async () => {
    const { ctx, store, set } = await setup('2025-01-15T09:00:00Z'); // Wed 10:00 local
    const b = new Batch(store);
    const { lead } = await ingestLead(ctx, b, { source: 'form', phone: '0612345678', full_name: 'Hiba', attribution: 'form', assigned_to: 'u_sara' });
    await b.commit();
    await logCall(ctx, sara, lead.code, { outcome: 'no_answer', note: '' });
    expect((await today(ctx, sara)).counts.overdue).toBe(0);

    set('2025-01-16T09:02:00Z'); // next day, retry due
    const t = await today(ctx, sara);
    expect(t.due_now.map((r) => r.lead.code)).toEqual([lead.code]);
    const before = (await store.list('notifications')).length;
    const r1 = await processReminders(ctx);
    expect(r1.notified).toBe(1);
    const r2 = await processReminders(ctx);
    expect(r2.notified).toBe(0);
    const notifs = await store.list('notifications');
    expect(notifs.length - before).toBe(1);
    expect(notifs.at(-1)!.user_id).toBe('u_sara');
    set('2025-01-16T11:00:00Z');
    expect((await today(ctx, sara)).counts.overdue).toBe(1);
  });

  it('respects quiet hours', async () => {
    const { ctx, store, set } = await setup('2025-01-15T09:00:00Z');
    const b = new Batch(store);
    await ingestLead(ctx, b, { source: 'form', phone: '0612345678', attribution: 'form', assigned_to: 'u_sara' });
    await b.commit();
    set('2025-01-15T22:30:00Z'); // 23:30 local
    expect((await processReminders(ctx)).notified).toBe(0);
  });

  it('uncalled new lead: assignee after 60 min, admins after 2 h (working hours only)', async () => {
    const { ctx, store, set } = await setup('2025-01-15T09:00:00Z');
    const b = new Batch(store);
    await ingestLead(ctx, b, { source: 'whatsapp', phone: '0612345678', attribution: 'none', assigned_to: 'u_sara' });
    await b.commit();
    set('2025-01-15T09:30:00Z');
    expect((await processReminders(ctx)).notified).toBe(0);
    set('2025-01-15T10:01:00Z');
    expect(await processReminders(ctx)).toMatchObject({ notified: 1, escalated: 0 });
    set('2025-01-15T11:01:00Z');
    expect(await processReminders(ctx)).toMatchObject({ notified: 0, escalated: 1 });
    const n = await store.list('notifications');
    expect(n.some((x) => x.user_id === 'u_admin' && x.kind === 'escalation')).toBe(true);
  });

  it('sends the morning summary once per day', async () => {
    const { ctx, store, set } = await setup('2025-01-15T07:00:00Z'); // 08:00 local, before 08:30
    const b = new Batch(store);
    await ingestLead(ctx, b, { source: 'form', phone: '0612345678', attribution: 'form', assigned_to: 'u_sara' });
    await b.commit();
    expect(await dailySummary(ctx)).toBe(0);
    set('2025-01-15T07:35:00Z');
    expect(await dailySummary(ctx)).toBeGreaterThan(0);
    expect(await dailySummary(ctx)).toBe(0);
  });

  it('runCron reports errors without throwing', async () => {
    const { ctx } = await setup('2025-01-15T09:00:00Z');
    const r = await runCron(ctx, ['all']);
    expect(r.errors).toEqual([]);
    expect(typeof r.stats).toBe('number');
  });
});
