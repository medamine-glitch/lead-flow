import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/server/app';
import type { AppCtx } from '../src/server/context';
import { DEMO_USERS, seedBase } from '../src/server/demo';
import { hmacSha256, toHex } from '../src/server/lib/crypto';
import { resetMemoryLimits } from '../src/server/lib/ratelimit';
import { oggCrc, opusPacketSamples, readWebmOpus, webmToOgg } from '../src/server/lib/webmToOgg';
import { prepareAudio, processWebhookPayload, sendVoice } from '../src/server/services/whatsapp';
import { getStore, resetMemoryStore } from '../src/server/store';
import { MemoryStore } from '../src/server/store/MemoryStore';
import { Batch } from '../src/server/store/Store';
import { authed, login, testEnv } from './helpers';

/** Real recording made by Chromium's MediaRecorder (audio/webm;codecs=opus, mono, 3.18 s). */
const WEBM = new Uint8Array(readFileSync(new URL('./fixtures/voice-chrome.webm', import.meta.url)));

/** Bit-by-bit Ogg CRC, written independently of the table version under test. */
function refCrc(data: Uint8Array): number {
  let c = 0;
  for (const b of data) {
    c ^= b << 24;
    for (let i = 0; i < 8; i++) c = (c & 0x80000000 ? (c << 1) ^ 0x04c11db7 : c << 1) >>> 0;
  }
  return c >>> 0;
}

interface Page {
  flags: number;
  granule: number;
  seq: number;
  packets: Uint8Array[];
  crcOk: boolean;
}
function readOgg(d: Uint8Array): Page[] {
  const pages: Page[] = [];
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  let p = 0;
  let partial: number[] = [];
  while (p < d.length) {
    expect(String.fromCharCode(...d.subarray(p, p + 4))).toBe('OggS');
    const nseg = d[p + 26];
    const segs = [...d.subarray(p + 27, p + 27 + nseg)];
    const size = 27 + nseg + segs.reduce((a, b) => a + b, 0);
    const page = d.slice(p, p + size);
    const stored = v.getUint32(p + 22, true);
    page.fill(0, 22, 26);
    const packets: Uint8Array[] = [];
    let o = p + 27 + nseg;
    for (const s of segs) {
      partial.push(...d.subarray(o, o + s));
      o += s;
      if (s < 255) {
        packets.push(new Uint8Array(partial));
        partial = [];
      }
    }
    pages.push({ flags: d[p + 5], granule: v.getUint32(p + 6, true) + v.getUint32(p + 10, true) * 2 ** 32, seq: v.getUint32(p + 18, true), packets, crcOk: refCrc(page) === stored });
    p += size;
  }
  return pages;
}

describe('WebM → Ogg voice note', () => {
  it('uses the Ogg checksum (CRC-32, poly 04c11db7, no reflection)', () => {
    expect(oggCrc(new TextEncoder().encode('123456789'))).toBe(0x89a1897f);
  });

  it('reads Opus packet durations from the TOC byte', () => {
    expect(opusPacketSamples(new Uint8Array([0xfc]))).toBe(960); // CELT 20 ms, 1 frame
    expect(opusPacketSamples(new Uint8Array([0xfd]))).toBe(1920); // 2 frames
    expect(opusPacketSamples(new Uint8Array([0xfb, 0x03]))).toBe(2880); // 3 frames (Chrome: 60 ms)
    expect(opusPacketSamples(new Uint8Array([0x08]))).toBe(960); // SILK 20 ms
    expect(opusPacketSamples(new Uint8Array([0x60]))).toBe(480); // hybrid 10 ms
    expect(opusPacketSamples(new Uint8Array([0x78]))).toBe(960); // hybrid 20 ms
  });

  it('repackages a real Chrome recording without changing the audio', () => {
    const { head, packets } = readWebmOpus(WEBM);
    expect(String.fromCharCode(...head.subarray(0, 8))).toBe('OpusHead');
    expect(head[9]).toBe(1); // mono
    const ogg = webmToOgg(WEBM);
    const pages = readOgg(ogg);
    expect(pages.every((p) => p.crcOk)).toBe(true);
    expect(pages.map((p) => p.seq)).toEqual(pages.map((_, i) => i));
    expect(pages[0].flags).toBe(2); // beginning of stream
    expect(pages[0].packets[0]).toEqual(head);
    expect(String.fromCharCode(...pages[1].packets[0].subarray(0, 8))).toBe('OpusTags');
    expect(pages.at(-1)!.flags & 4).toBe(4); // end of stream
    // the very same Opus packets, in order
    const out = pages.slice(2).flatMap((p) => p.packets);
    expect(out).toEqual(packets);
    // final granule = total duration in 48 kHz samples (3.18 s), and it never goes back
    const total = packets.reduce((s, p) => s + opusPacketSamples(p), 0);
    expect(total).toBe(152640);
    expect(pages.at(-1)!.granule).toBe(total);
    for (let i = 3; i < pages.length; i++) expect(pages[i].granule).toBeGreaterThan(pages[i - 1].granule);
  });

  it('refuses what is not a WebM Opus recording', () => {
    expect(() => webmToOgg(new Uint8Array([1, 2, 3, 4, 5]))).toThrow(/not a WebM/);
    expect(() => webmToOgg(WEBM.subarray(0, 150))).toThrow(/empty recording/); // header only
  });

  it('picks what WhatsApp gets for each browser', () => {
    const chrome = prepareAudio(WEBM, 'audio/webm;codecs=opus');
    expect(chrome).toMatchObject({ mime: 'audio/ogg', voice: true, ext: 'ogg' });
    expect(String.fromCharCode(...chrome.data.subarray(0, 4))).toBe('OggS');
    expect(prepareAudio(new Uint8Array([1]), 'audio/ogg;codecs=opus')).toMatchObject({ mime: 'audio/ogg', voice: true });
    expect(prepareAudio(new Uint8Array([1]), 'audio/mp4')).toMatchObject({ mime: 'audio/mp4', voice: false });
    expect(() => prepareAudio(new Uint8Array([1]), 'text/plain')).toThrow(/unsupported/);
    expect(() => prepareAudio(new Uint8Array(), 'audio/webm')).toThrow(/empty/);
    expect(() => prepareAudio(new Uint8Array([1, 2, 3]), 'audio/webm')).toThrow(/unreadable/);
  });
});

const inbound = (from: string, id: string) => ({
  object: 'whatsapp_business_account',
  entry: [{ changes: [{ field: 'messages', value: { contacts: [{ wa_id: from, profile: { name: 'Karim' } }], messages: [{ id, from, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: 'Salam' } }] } }] }],
});
const admin = { id: 'u_admin', role: 'admin' as const, name: 'A', email: 'a', sv: 1 };

describe('sending a voice message to WhatsApp', () => {
  let c: AppCtx;
  let code: string;
  let calls: { url: string; init: RequestInit }[];
  let answers: Response[];

  beforeEach(async () => {
    const store = new MemoryStore();
    const b = new Batch(store);
    await seedBase(b, new Date(), DEMO_USERS);
    await b.commit();
    c = { env: testEnv(), store, now: () => new Date(), waitUntil: () => {} };
    await processWebhookPayload(c, inbound('212612345678', `wamid.in${Math.random()}`));
    code = (await c.store.list('leads')).find((l) => l.phone_e164 === '+212612345678')!.code;
    c.env.WHATSAPP_ACCESS_TOKEN = 'tok';
    c.env.WHATSAPP_PHONE_NUMBER_ID = 'PNID';
    calls = [];
    answers = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      calls.push({ url: String(url), init });
      const next = answers.shift();
      if (next) return next;
      if (String(url).endsWith('/PNID/media')) return new Response(JSON.stringify({ id: 'media123' }));
      if (String(url).endsWith('/PNID/messages')) return new Response(JSON.stringify({ messages: [{ id: 'wamid.voice1' }] }));
      return new Response('{}', { status: 404 });
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('uploads the Ogg file, sends it as a voice note and keeps it in the chat', async () => {
    const msg = await sendVoice(c, admin, code, WEBM, 'audio/webm;codecs=opus');
    expect(calls).toHaveLength(2);
    const up = calls[0];
    expect(up.url).toMatch(/\/PNID\/media$/);
    expect((up.init.headers as Record<string, string>).authorization).toBe('Bearer tok');
    expect((up.init.headers as Record<string, string>)['content-type']).toBeUndefined(); // multipart boundary set by fetch
    const form = up.init.body as FormData;
    expect(form.get('messaging_product')).toBe('whatsapp');
    expect(form.get('type')).toBe('audio/ogg');
    const file = form.get('file') as File;
    expect(file.type).toBe('audio/ogg');
    expect(file.name).toBe('voice.ogg');
    expect(String.fromCharCode(...new Uint8Array(await file.arrayBuffer()).subarray(0, 4))).toBe('OggS');
    const send = JSON.parse(String(calls[1].init.body));
    expect(send).toMatchObject({ to: '212612345678', type: 'audio', audio: { id: 'media123', voice: true } });
    expect(msg).toMatchObject({ wa_message_id: 'wamid.voice1', direction: 'out', type: 'audio', body: '', status: 'sent', media_ref: { id: 'media123', mime_type: 'audio/ogg' } });
    const saved = (await c.store.list('messages')).find((m) => m.wa_message_id === 'wamid.voice1');
    expect(saved?.media_ref).toEqual({ id: 'media123', mime_type: 'audio/ogg' });
    expect((await c.store.get('leads', code))?.last_outbound_at).toBeTruthy();
  });

  it('sends a plain audio file when the API version does not know "voice"', async () => {
    answers.push(new Response(JSON.stringify({ id: 'media9' })));
    answers.push(new Response(JSON.stringify({ error: { message: '(#100) Param audio[voice] is not a valid parameter' } }), { status: 400 }));
    const msg = await sendVoice(c, admin, code, WEBM, 'audio/webm');
    expect(calls).toHaveLength(3);
    expect(JSON.parse(String(calls[2].init.body)).audio).toEqual({ id: 'media9' });
    expect(msg.status).toBe('sent');
  });

  it('Safari audio goes as an audio file (not a voice note)', async () => {
    await sendVoice(c, admin, code, new Uint8Array([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70]), 'audio/mp4');
    expect((calls[0].init.body as FormData).get('type')).toBe('audio/mp4');
    expect(JSON.parse(String(calls[1].init.body)).audio).toEqual({ id: 'media123' });
  });

  it('a failed upload is kept as a failed message and reported', async () => {
    answers.push(new Response(JSON.stringify({ error: { message: 'bad file' } }), { status: 400 }));
    await expect(sendVoice(c, admin, code, WEBM, 'audio/webm')).rejects.toThrow(/bad file/);
    const failed = (await c.store.list('messages')).find((m) => m.direction === 'out' && m.type === 'audio');
    expect(failed).toMatchObject({ status: 'failed', body: '🎤 Message vocal', media_ref: null });
    expect(calls).toHaveLength(1); // nothing sent after a failed upload
  });

  it('follows the 24-hour rule like text', async () => {
    await c.store.commit([{ op: 'update', tab: 'leads', key: code, patch: { last_inbound_at: new Date(Date.now() - 30 * 3600e3).toISOString() } }]);
    await expect(sendVoice(c, admin, code, WEBM, 'audio/webm')).rejects.toThrow(/24-hour window/);
    expect(calls).toHaveLength(0);
  });
});

describe('voice message endpoint', () => {
  beforeEach(() => {
    resetMemoryStore();
    resetMemoryLimits();
  });

  it('takes the raw recording, checks access, type and the 24-hour window', async () => {
    const env = testEnv();
    const app = createApp();
    const body = JSON.stringify(inbound('212655555555', 'wh-voice'));
    const sig = 'sha256=' + toHex(await hmacSha256('app-secret', body));
    expect((await app.request('/api/webhooks/whatsapp', { method: 'POST', body, headers: { 'x-hub-signature-256': sig } }, env)).status).toBe(200);
    await new Promise((r) => setTimeout(r, 50));
    const store = (await getStore(env)) as MemoryStore;
    const leads = await store.list('leads');
    const code = leads.find((l) => l.phone_e164 === '+212655555555')!.code;
    const cookie = await login(app, env, 'admin@demo.local', 'admin1234');
    const post = (to: string, type: string, extra: Record<string, string> = {}) =>
      app.request(`/api/chats/${to}/audio`, { method: 'POST', body: WEBM, headers: { 'content-type': type, 'x-lf': '1', cookie, ...extra } }, env);

    const ok = await post(code, 'audio/webm;codecs=opus');
    expect(ok.status).toBe(201);
    expect(((await ok.json()) as { message: { type: string } }).message.type).toBe('audio');
    const chat = (await (await app.request(`/api/chats/${code}`, authed(cookie), env)).json()) as { messages: { type: string; direction: string }[] };
    expect(chat.messages.some((m) => m.type === 'audio' && m.direction === 'out')).toBe(true);

    expect((await post(code, 'text/plain')).status).toBe(415);
    expect((await app.request(`/api/chats/${code}/audio`, { method: 'POST', body: WEBM, headers: { 'content-type': 'audio/webm', cookie } }, env)).status).toBe(403);
    const quiet = leads.find((l) => !l.last_inbound_at)!;
    expect((await post(quiet.code, 'audio/webm')).status).toBe(422);
  });
});
