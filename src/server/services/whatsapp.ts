import { extractClickCode, newId } from '../../shared/ids';
import { normalizePhone } from '../../shared/phone';
import type { Tracking } from '../../shared/schemas';
import type { Attribution, Lead } from '../../shared/types';
import { nextStatus, windowOpen } from '../../shared/whatsapp';
import { loadSettings, type AppCtx } from '../context';
import type { SessionUser } from '../env';
import { HttpError, badRequest } from '../lib/http';
import { webmToOgg } from '../lib/webmToOgg';
import { parseWebhook, sendWhatsApp, uploadWhatsAppMedia, whatsappConfigured, type InboundMessage } from '../lib/whatsappApi';
import { Batch } from '../store/Store';
import { getClick } from './clicks';
import { getLeadForUser, ingestLead, missingTracking } from './leads';
import { notify, type PushJob } from './notify';
import { dispatchPushes } from './push';
import { campaignForAd } from './metaAds';

/** A message from a known lead counts as a new "returned lead" event only after this much silence. */
const RETURN_AFTER_MS = 7 * 86_400_000;

// isolate-level idempotency (fast path); the durable check is the messages tab itself
const seen = new Set<string>();

export type CapiHook = (ctx: AppCtx, lead: Lead, event: 'Contact' | 'Lead') => Promise<void>;
let capiHook: CapiHook | null = null;
export function setCapiHook(h: CapiHook): void {
  capiHook = h;
}

export async function processWebhookPayload(ctx: AppCtx, payload: unknown): Promise<{ messages: number; statuses: number }> {
  const { messages, statuses } = parseWebhook(payload);
  for (const m of messages) await processInbound(ctx, m);
  if (statuses.length) await applyStatuses(ctx, statuses);
  return { messages: messages.length, statuses: statuses.length };
}

async function processInbound(ctx: AppCtx, m: InboundMessage): Promise<void> {
  if (seen.has(m.id)) return;
  const existingMsg = await ctx.store.get('messages', m.id);
  if (existingMsg) {
    seen.add(m.id);
    return; // duplicate delivery from Meta
  }
  const phone = normalizePhone(m.from, ctx.env.DEFAULT_COUNTRY_CODE ?? '212');
  if (!phone) return;
  const now = ctx.now();
  const nowIso = now.toISOString();
  const b = new Batch(ctx.store);
  const pushes: PushJob[] = [];
  const leads = await ctx.store.list('leads');
  const known = leads.find((l) => l.phone_e164 === phone);
  let lead: Lead;
  let created = false;

  // last message either way before this one (for the automatic welcome)
  const lastTalk = known ? [known.last_inbound_at, known.last_outbound_at].filter(Boolean).sort().pop() ?? '' : '';
  const lastActivity = known ? known.last_inbound_at || known.created_at : '';
  const isContinuation = !!known && !!lastActivity && now.getTime() - new Date(lastActivity).getTime() < RETURN_AFTER_MS;
  if (known && isContinuation) {
    // ongoing conversation: just a chat message
    const fresh = (await ctx.store.getFresh('leads', known.code)) ?? known;
    const patch: Partial<Lead> = { last_inbound_at: m.timestamp, unread: (fresh.unread || 0) + 1, updated_at: nowIso };
    if (!fresh.full_name && m.name) patch.full_name = m.name;
    if (!fresh.first_message_at) patch.first_message_at = m.timestamp;
    // a website button clicked during the conversation: fill what the lead is missing (campaign, fbc, fbp…)
    const code = extractClickCode(m.text);
    const click = code ? await getClick(ctx.env, code) : null;
    if (click) Object.assign(patch, missingTracking(fresh, click, 'code'));
    b.update('leads', known.code, patch);
    lead = { ...fresh, ...patch } as Lead;
    if (lead.assigned_to) {
      notify(b, pushes, { user_id: lead.assigned_to, kind: 'message', title: `💬 ${lead.full_name || phone}`, body: m.text.slice(0, 120) || `[${m.type}]`, lead_code: lead.code, now: nowIso });
    }
  } else {
    // new lead (or returning lead): resolve attribution
    let tracking: Partial<Tracking> = {};
    let attribution: Attribution = 'none';
    let ctwaClid = '';
    const code = extractClickCode(m.text);
    const click = code ? await getClick(ctx.env, code) : null;
    if (click) {
      tracking = click;
      attribution = 'code';
    } else if (m.referral) {
      // Click-to-WhatsApp ad: Meta tells us which ad
      tracking = { utm_source: 'facebook', utm_medium: 'ctwa', ad_name: m.referral.headline ?? '', campaign: await campaignForAd(ctx.env, m.referral.source_id ?? ''), landing_page: m.referral.source_url ?? '' };
      attribution = 'ctwa';
      ctwaClid = m.referral.ctwa_clid ?? '';
    } else if (known) {
      attribution = 'phone';
    }
    // no code and no ad referral: no campaign. (We used to guess from the last website click, but that click
    // can belong to another visitor, and its fbc/fbp must never be sent to Meta for this person.)
    const parked = (await ctx.env.KV.get(`form:${phone}`, 'json').catch(() => null)) as { full_name?: string; email?: string; city?: string; service_interest?: string; tracking?: Partial<Tracking> } | null;
    if (parked && attribution === 'none' && parked.tracking) {
      tracking = parked.tracking;
      attribution = 'form';
    }
    const res = await ingestLead(ctx, b, {
      source: 'whatsapp',
      phone,
      full_name: parked?.full_name || m.name,
      email: parked?.email,
      city: parked?.city,
      service_interest: parked?.service_interest,
      message: m.text,
      tracking,
      attribution,
      first_message_at: m.timestamp,
    });
    created = res.created;
    pushes.push(...res.pushes);
    lead = res.lead;
    if (created && ctwaClid) {
      b.update('leads', lead.code, { ctwa_clid: ctwaClid });
      lead = { ...lead, ctwa_clid: ctwaClid };
    }
    if (!created) {
      const fresh = (await ctx.store.getFresh('leads', lead.code)) ?? lead;
      b.update('leads', lead.code, { last_inbound_at: m.timestamp, unread: (fresh.unread || 0) + 1 });
    }
  }

  // the admins hear about every client message, day and night (the assignee was notified above)
  const admins = (await ctx.store.list('users')).filter((u) => u.active && u.role === 'admin' && u.id !== lead.assigned_to);
  for (const a of admins) {
    notify(b, pushes, { user_id: a.id, kind: 'message', title: `💬 ${lead.full_name || phone}`, body: m.text.slice(0, 120) || `[${m.type}]`, lead_code: lead.code, now: nowIso, urgent: true });
  }

  b.append('messages', {
    wa_message_id: m.id,
    lead_code: lead.code,
    direction: 'in',
    type: m.type,
    body: m.text.slice(0, 4096),
    media_ref: m.media,
    status: 'received',
    sent_by: '',
    created_at: m.timestamp,
  });
  await b.commit();
  seen.add(m.id);
  if (seen.size > 5000) seen.clear();
  dispatchPushes(ctx, pushes);
  if (lead.source !== 'revendeur' && whatsappConfigured(ctx.env)) {
    ctx.waitUntil(sendWelcome(ctx, lead, lastTalk, now).catch((e) => console.error('wa welcome', (e as Error).message)));
  }
  if (created && capiHook) ctx.waitUntil(capiHook(ctx, lead, 'Contact').catch(() => {}));
}

/**
 * Automatic welcome (Settings › WhatsApp): the admin's message then the product photos, to a client who writes for the
 * first time, or again after `repeat_days` without any message either way. Free: the client opened the 24 h window.
 * Sent as "Auto" in the chat; the lead stays where it is (the agent still calls).
 */
export async function sendWelcome(ctx: AppCtx, lead: Lead, lastTalk: string, now: Date, send: typeof sendWhatsApp = sendWhatsApp, force = false): Promise<number> {
  const { wa_welcome: w } = await loadSettings(ctx);
  const who = `${lead.full_name || 'sans nom'} (…${lead.phone_e164.slice(-4)})`;
  const log = (result: string) => ctx.env.KV.put('wa:welcome:last', JSON.stringify({ at: now.toISOString(), who, result })).catch(() => {});
  if (!w?.enabled && !force) return 0;
  if (!w.message.trim() && !w.images.length) return (await log('rien envoyé : message et photos vides'), 0);
  if (!force && lastTalk && now.getTime() - new Date(lastTalk).getTime() < w.repeat_days * 86_400_000) {
    const days = Math.floor((now.getTime() - new Date(lastTalk).getTime()) / 86_400_000);
    await log(`pas envoyé : conversation il y a ${days ? `${days} jour(s)` : "moins d'un jour"} (accueil renvoyé seulement après ${w.repeat_days} jours sans message)`);
    return 0;
  }
  // one welcome per client even if Meta delivers several messages at once
  const lock = `wa:welcome:${lead.phone_e164}`;
  if (!force && (await ctx.env.KV.get(lock))) return 0;
  await ctx.env.KV.put(lock, '1', { expirationTtl: Math.max(60, Math.min(w.repeat_days * 86_400, 30 * 86_400)) });
  const first = (lead.full_name || '').trim().split(/\s+/)[0] ?? '';
  const text = w.message.replace(/\{nom\}/gi, /^client$/i.test(first) ? '' : first).replace(/ +([👋!,.])/gu, ' $1').replace(/[ \t]{2,}/g, ' ').trim();
  const to = lead.phone_e164.replace(/\D/g, '');
  const b = new Batch(ctx.store);
  let n = 0;
  const parts: ({ kind: 'text'; body: string } | { kind: 'image'; link: string })[] = [
    ...(text ? [{ kind: 'text' as const, body: text }] : []),
    ...w.images.map((link) => ({ kind: 'image' as const, link })),
  ];
  for (const part of parts) {
    let waId = '';
    let status = 'sent';
    let error = '';
    try {
      waId = await send(ctx.env, to, part);
      n++;
    } catch (e) {
      status = 'failed';
      error = (e as Error).message.slice(0, 300);
    }
    b.append('messages', {
      wa_message_id: waId || newId('local_'),
      lead_code: lead.code,
      direction: 'out',
      type: part.kind,
      body: part.kind === 'text' ? part.body : `🖼️ Photo (accueil automatique)`,
      media_ref: part.kind === 'image' ? { id: '', link: part.link } : null,
      status,
      error,
      sent_by: 'auto',
      created_at: new Date(now.getTime() + n).toISOString(),
    });
  }
  if (n) b.update('leads', lead.code, { last_outbound_at: now.toISOString() });
  await b.commit();
  const failed = parts.length - n;
  await log(n ? `envoyé : ${n} message(s)${failed ? `, ${failed} en échec (voir la conversation)` : ''}` : 'échec : WhatsApp a refusé l\'envoi (voir la conversation)');
  return n;
}

async function applyStatuses(ctx: AppCtx, statuses: { id: string; status: string; error: string }[]): Promise<void> {
  const b = new Batch(ctx.store);
  for (const s of statuses) {
    const msg = await ctx.store.get('messages', s.id);
    if (!msg) continue; // sent outside the CRM
    const status = nextStatus(msg.status, s.status);
    if (status !== msg.status) b.update('messages', s.id, { status, ...(s.error ? { error: s.error } : {}) });
  }
  await b.commit();
}

// ---------- durable webhook queue (raw payloads whose processing failed) ----------
const WH_MARKER = 'whq:pending';

export async function enqueueWebhook(kv: KVNamespace, rawBody: string): Promise<void> {
  await kv.put(`whq:${Date.now().toString().padStart(14, '0')}:${newId()}`, rawBody, { expirationTtl: 7 * 86400 });
  await kv.put(WH_MARKER, '1', { expirationTtl: 7 * 86400 });
}

export async function flushWebhookQueue(ctx: AppCtx): Promise<number> {
  const kv = ctx.env.KV;
  if (!(await kv.get(WH_MARKER))) return 0;
  let n = 0;
  const page = await kv.list({ prefix: 'whq:' });
  for (const k of page.keys) {
    if (k.name === WH_MARKER) continue;
    const raw = await kv.get(k.name);
    if (!raw) continue;
    try {
      await processWebhookPayload(ctx, JSON.parse(raw));
      await kv.delete(k.name);
      n++;
    } catch {
      return n; // keep order, retry next run
    }
  }
  if (page.list_complete) await kv.delete(WH_MARKER);
  return n;
}

// ---------- sending ----------
export async function sendMessage(
  ctx: AppCtx,
  user: SessionUser,
  code: string,
  input: { kind: 'text'; body: string } | { kind: 'template'; name: string; language: string; params: string[] },
) {
  const lead = await getLeadForUser(ctx, user, code);
  const now = ctx.now();
  if (input.kind === 'text' && !windowOpen(lead.last_inbound_at, now.getTime())) {
    throw new HttpError(422, 'The 24-hour window is closed: send an approved template instead.');
  }
  const nowIso = now.toISOString();
  let waId = '';
  let status = 'sent';
  let error = '';
  if (whatsappConfigured(ctx.env)) {
    try {
      waId = await sendWhatsApp(ctx.env, lead.phone_e164.replace(/\D/g, ''), input);
    } catch (e) {
      status = 'failed';
      error = (e as Error).message.slice(0, 300);
    }
  } else if (ctx.env.STORE_DRIVER !== 'memory') {
    throw badRequest('WhatsApp is not configured (WHATSAPP_ACCESS_TOKEN / WHATSAPP_PHONE_NUMBER_ID)');
  }
  const body = input.kind === 'text' ? input.body : `📄 Template: ${input.name}${input.params.length ? ` (${input.params.join(', ')})` : ''}`;
  return saveOutbound(ctx, user, lead, nowIso, { wa_message_id: waId || newId('local_'), type: input.kind === 'text' ? 'text' : 'template', body, media_ref: null, status, error });
}

/** Save a message we sent; a sent message also marks the chat answered (and moves a "New" lead on). */
async function saveOutbound(
  ctx: AppCtx,
  user: SessionUser,
  lead: Lead,
  nowIso: string,
  row: { wa_message_id: string; type: string; body: string; media_ref: { id: string; mime_type?: string } | null; status: string; error: string },
) {
  const code = lead.code;
  const { status, error } = row;
  const b = new Batch(ctx.store);
  const msg = b.append('messages', { ...row, lead_code: code, direction: 'out', sent_by: user.id, created_at: nowIso });
  if (status !== 'failed') {
    // Replying to a "New" lead means we've talked: it leaves "New".
    const moved = lead.stage === 'new' ? { stage: 'follow_up' } : {};
    b.update('leads', code, { last_outbound_at: nowIso, unread: 0, updated_at: nowIso, ...moved });
    if (lead.stage === 'new') b.append('activity_log', { id: newId('a_'), lead_code: code, user_id: user.id, kind: 'stage_changed', data: { from: 'new', to: 'follow_up', lost_reason: '' }, created_at: nowIso });
  }
  await b.commit();
  if (status === 'failed') throw new HttpError(502, error || 'WhatsApp send failed', { message: msg });
  return msg;
}

export const AUDIO_MAX_BYTES = 16 * 1024 * 1024;

/** What WhatsApp gets for a recording: Chrome's WebM is repackaged as Ogg/Opus (a real voice note), Firefox's Ogg
 *  goes as it is, Safari's MP4/AAC goes as an audio file (WhatsApp shows voice notes only for Ogg/Opus). */
export function prepareAudio(bytes: Uint8Array, contentType: string): { data: Uint8Array; mime: string; voice: boolean; ext: string } {
  const ct = contentType.toLowerCase().trim();
  if (!bytes.length) throw badRequest('empty recording');
  if (bytes.length > AUDIO_MAX_BYTES) throw new HttpError(413, 'recording too large (16 MB max)');
  if (ct.startsWith('audio/webm') || ct.startsWith('video/webm')) {
    try {
      return { data: webmToOgg(bytes), mime: 'audio/ogg', voice: true, ext: 'ogg' };
    } catch (e) {
      throw badRequest(`unreadable recording: ${(e as Error).message}`);
    }
  }
  if (ct.startsWith('audio/ogg')) return { data: bytes, mime: 'audio/ogg', voice: true, ext: 'ogg' };
  if (ct.startsWith('audio/mp4') || ct.startsWith('audio/x-m4a') || ct.startsWith('video/mp4')) return { data: bytes, mime: 'audio/mp4', voice: false, ext: 'm4a' };
  if (ct.startsWith('audio/aac')) return { data: bytes, mime: 'audio/aac', voice: false, ext: 'aac' };
  if (ct.startsWith('audio/mpeg')) return { data: bytes, mime: 'audio/mpeg', voice: false, ext: 'mp3' };
  throw new HttpError(415, 'unsupported audio format');
}

/** Voice message recorded in the chat (same 24-hour rule as free text). */
export async function sendVoice(ctx: AppCtx, user: SessionUser, code: string, bytes: Uint8Array, contentType: string) {
  const lead = await getLeadForUser(ctx, user, code);
  const now = ctx.now();
  if (!windowOpen(lead.last_inbound_at, now.getTime())) {
    throw new HttpError(422, 'The 24-hour window is closed: send an approved template instead.');
  }
  const audio = prepareAudio(bytes, contentType);
  let waId = '';
  let mediaId = '';
  let status = 'sent';
  let error = '';
  if (whatsappConfigured(ctx.env)) {
    const to = lead.phone_e164.replace(/\D/g, '');
    try {
      mediaId = await uploadWhatsAppMedia(ctx.env, audio.data, audio.mime, `voice.${audio.ext}`);
      try {
        waId = await sendWhatsApp(ctx.env, to, { kind: 'audio', id: mediaId, voice: audio.voice });
      } catch (e) {
        // an API version that doesn't know "voice" refuses the request (nothing sent): send it as a plain audio file
        if (!audio.voice || !/voice|param/i.test((e as Error).message)) throw e;
        waId = await sendWhatsApp(ctx.env, to, { kind: 'audio', id: mediaId, voice: false });
      }
    } catch (e) {
      status = 'failed';
      error = (e as Error).message.slice(0, 300);
    }
  } else if (ctx.env.STORE_DRIVER !== 'memory') {
    throw badRequest('WhatsApp is not configured (WHATSAPP_ACCESS_TOKEN / WHATSAPP_PHONE_NUMBER_ID)');
  }
  return saveOutbound(ctx, user, lead, now.toISOString(), {
    wa_message_id: waId || newId('local_'),
    type: 'audio',
    body: mediaId ? '' : '🎤 Message vocal',
    media_ref: mediaId ? { id: mediaId, mime_type: audio.mime } : null,
    status,
    error,
  });
}

export async function markChatRead(ctx: AppCtx, user: SessionUser, code: string): Promise<void> {
  const lead = await getLeadForUser(ctx, user, code);
  if (!lead.unread) return;
  const b = new Batch(ctx.store);
  b.update('leads', code, { unread: 0 });
  await b.commit();
}

/** Inbox: leads with at least one message, newest conversation first, with last message preview. */
export async function chatInbox(ctx: AppCtx, user: SessionUser) {
  const { leads, messages } = await ctx.store.listMany(['leads', 'messages'] as const);
  const last = new Map<string, (typeof messages)[number]>();
  for (const m of messages) {
    const cur = last.get(m.lead_code);
    if (!cur || cur.created_at < m.created_at) last.set(m.lead_code, m);
  }
  const { accessFilter } = await import('./leads');
  const can = await accessFilter(ctx, user);
  const visible = leads.filter((l) => last.has(l.code) && can(l));
  return visible
    .map((l) => {
      const m = last.get(l.code)!;
      return {
        code: l.code,
        full_name: l.full_name,
        phone_e164: l.phone_e164,
        assigned_to: l.assigned_to,
        unread: l.unread,
        stage: l.stage,
        last_inbound_at: l.last_inbound_at,
        last: { body: m.body, direction: m.direction, type: m.type, status: m.status, created_at: m.created_at },
      };
    })
    .sort((a, b) => (a.last.created_at < b.last.created_at ? 1 : -1));
}
