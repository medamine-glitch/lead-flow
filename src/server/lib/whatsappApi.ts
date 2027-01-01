/** Meta WhatsApp Cloud API: webhook parsing, signature check, send, templates, media. */
import type { MediaRef } from '../../shared/whatsapp';
import type { Env } from '../env';
import { hmacSha256, timingSafeEqual, toHex } from './crypto';

export async function verifyMetaSignature(appSecret: string, rawBody: string, header: string | undefined | null): Promise<boolean> {
  if (!appSecret || !header || !header.startsWith('sha256=')) return false;
  const expected = 'sha256=' + toHex(await hmacSha256(appSecret, rawBody));
  return timingSafeEqual(expected, header);
}

export interface InboundMessage {
  id: string;
  from: string; // wa_id (digits)
  name: string;
  timestamp: string; // ISO
  type: string;
  text: string;
  media: MediaRef | null;
  referral: { source_url?: string; source_id?: string; source_type?: string; headline?: string; ctwa_clid?: string } | null;
}

export interface StatusUpdate {
  id: string;
  status: string;
  timestamp: string;
  error: string;
}

interface WaPayload {
  object?: string;
  entry?: {
    changes?: {
      field?: string;
      value?: {
        contacts?: { wa_id: string; profile?: { name?: string } }[];
        messages?: Record<string, any>[];
        statuses?: Record<string, any>[];
      };
    }[];
  }[];
}

const MEDIA_TYPES = ['image', 'audio', 'video', 'document', 'sticker', 'voice'];

export function parseWebhook(payload: unknown): { messages: InboundMessage[]; statuses: StatusUpdate[] } {
  const messages: InboundMessage[] = [];
  const statuses: StatusUpdate[] = [];
  const p = payload as WaPayload;
  for (const entry of p?.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const v = change.value;
      if (!v) continue;
      const names = new Map((v.contacts ?? []).map((c) => [c.wa_id, c.profile?.name ?? '']));
      for (const m of v.messages ?? []) {
        if (!m?.id || !m?.from) continue;
        const ts = Number(m.timestamp) ? new Date(Number(m.timestamp) * 1000).toISOString() : new Date().toISOString();
        let text = '';
        let media: MediaRef | null = null;
        if (m.type === 'text') text = m.text?.body ?? '';
        else if (m.type === 'button') text = m.button?.text ?? '';
        else if (m.type === 'interactive') text = m.interactive?.button_reply?.title ?? m.interactive?.list_reply?.title ?? '';
        else if (m.type === 'location') text = `📍 ${m.location?.latitude},${m.location?.longitude}${m.location?.name ? ' ' + m.location.name : ''}`;
        else if (m.type === 'reaction') text = m.reaction?.emoji ?? '';
        else if (MEDIA_TYPES.includes(m.type)) {
          const o = m[m.type] ?? {};
          media = { id: String(o.id ?? ''), mime_type: o.mime_type, filename: o.filename, caption: o.caption };
          text = o.caption ?? o.filename ?? '';
        } else text = `[${m.type}]`;
        messages.push({
          id: m.id,
          from: String(m.from),
          name: names.get(m.from) ?? '',
          timestamp: ts,
          type: m.type ?? 'text',
          text,
          media,
          referral: m.referral ?? null,
        });
      }
      for (const s of v.statuses ?? []) {
        if (!s?.id) continue;
        statuses.push({
          id: s.id,
          status: s.status,
          timestamp: Number(s.timestamp) ? new Date(Number(s.timestamp) * 1000).toISOString() : '',
          error: s.errors?.[0] ? `${s.errors[0].code}: ${s.errors[0].title ?? s.errors[0].message ?? ''}` : '',
        });
      }
    }
  }
  return { messages, statuses };
}

/** WhatsApp token: its own secret, or the Meta system-user token already saved for the ads (same system user). */
export function waToken(env: Env): string {
  return env.WHATSAPP_ACCESS_TOKEN || env.META_ADS_TOKEN || '';
}

export function whatsappConfigured(env: Env): boolean {
  return !!(waToken(env) && env.WHATSAPP_PHONE_NUMBER_ID);
}

/** Admin check: can the token reach the phone number? Returns Meta's view of the number. */
export interface WhatsappCheck {
  ok: boolean;
  error?: string;
  number?: string;
  name?: string;
  quality?: string;
  status?: string;
  /** Apps subscribed to the WhatsApp account's webhooks (LeadFlow must be one of them). */
  subscribed?: string[];
  subscribedNow?: boolean;
  subscribeError?: string;
  /** Last call received from Meta on the webhook. */
  lastHook?: { at: string; signature: boolean } | null;
  /** WhatsApp Business account that really owns the phone number (found from the token), when the saved one differs. */
  wabaId?: string;
  wabaSaved?: string;
  /** What Meta said while looking for the account (shown when the account isn't found). */
  wabaLog?: string[];
}

/** WhatsApp Business account ids the token can manage (from Meta's debug_token), and the one owning our number. */
async function findWaba(env: Env): Promise<{ ids: string[]; owner: string; log: string[] }> {
  const t = waToken(env);
  const log: string[] = [];
  const found = new Set<string>();
  try {
    const dbg = await call<{ data?: { granular_scopes?: { scope: string; target_ids?: string[] }[] } }>(env, `/debug_token?input_token=${encodeURIComponent(t)}`);
    const scopes = dbg.data?.granular_scopes ?? [];
    log.push(`token: ${scopes.map((s) => `${s.scope}${s.target_ids?.length ? `[${s.target_ids.join(',')}]` : ''}`).join(' ') || 'aucun scope'}`);
    for (const s of scopes) if (s.scope.startsWith('whatsapp_business')) for (const id of s.target_ids ?? []) found.add(id);
  } catch (e) {
    log.push(`debug_token: ${(e as Error).message.slice(0, 120)}`);
  }
  try {
    const biz = await call<{ data: { id: string; name: string }[] }>(env, '/me/businesses?fields=id,name');
    for (const b of biz.data) {
      for (const kind of ['owned_whatsapp_business_accounts', 'client_whatsapp_business_accounts']) {
        try {
          const w = await call<{ data: { id: string; name?: string }[] }>(env, `/${b.id}/${kind}?fields=id,name`);
          for (const a of w.data) found.add(a.id);
          if (w.data.length) log.push(`${b.name}: ${w.data.map((a) => `${a.name ?? ''} ${a.id}`).join(', ')}`);
        } catch (e) {
          log.push(`${b.name} ${kind}: ${(e as Error).message.slice(0, 100)}`);
        }
      }
    }
  } catch (e) {
    log.push(`me/businesses: ${(e as Error).message.slice(0, 120)}`);
  }
  const ids = [...found];
  for (const id of ids) {
    try {
      const nums = await call<{ data: { id: string }[] }>(env, `/${id}/phone_numbers?fields=id`);
      if (nums.data.some((n) => n.id === env.WHATSAPP_PHONE_NUMBER_ID)) return { ids, owner: id, log };
    } catch {
      /* not readable: try the next one */
    }
  }
  return { ids, owner: '', log };
}

/** Admin check: can the token reach the phone number, is the WhatsApp account subscribed to the app (subscribes it
 *  if not: without that Meta delivers messages to the number but never calls the webhook), last webhook received. */
export async function whatsappCheck(env: Env): Promise<WhatsappCheck> {
  const lastHook = (await env.KV.get('wa:last_hook', 'json').catch(() => null)) as WhatsappCheck['lastHook'];
  if (!whatsappConfigured(env)) return { ok: false, error: 'token or phone number id missing', lastHook };
  const r: WhatsappCheck = { ok: true, lastHook };
  try {
    const d = await call<{ display_phone_number?: string; verified_name?: string; quality_rating?: string; code_verification_status?: string; name_status?: string }>(
      env,
      `/${env.WHATSAPP_PHONE_NUMBER_ID}?fields=display_phone_number,verified_name,quality_rating,code_verification_status,name_status`,
    );
    Object.assign(r, { number: d.display_phone_number ?? '', name: d.verified_name ?? '', quality: d.quality_rating ?? '', status: [d.code_verification_status, d.name_status].filter(Boolean).join(' / ') });
  } catch (e) {
    return { ok: false, error: (e as Error).message, lastHook };
  }
  let waba = env.WHATSAPP_BUSINESS_ACCOUNT_ID ?? '';
  try {
    const found = await findWaba(env);
    if (found.owner && found.owner !== waba) {
      r.wabaId = found.owner;
      r.wabaSaved = waba;
      waba = found.owner;
    } else if (!found.owner) r.wabaLog = found.log;
  } catch (e) {
    r.wabaLog = [(e as Error).message];
  }
  if (waba) {
    const path = `/${waba}/subscribed_apps`;
    try {
      const list = async () => (await call<{ data: { whatsapp_business_api_data?: { name?: string; id?: string } }[] }>(env, path)).data.map((a) => a.whatsapp_business_api_data?.name || a.whatsapp_business_api_data?.id || '?');
      r.subscribed = await list();
      if (!r.subscribed.length) {
        await call(env, path, { method: 'POST' });
        r.subscribedNow = true;
        r.subscribed = await list();
      }
    } catch (e) {
      r.subscribeError = (e as Error).message;
    }
  }
  return r;
}

function graph(env: Env): string {
  return `https://graph.facebook.com/${env.WHATSAPP_GRAPH_VERSION ?? 'v21.0'}`;
}

async function call<T>(env: Env, path: string, init: RequestInit = {}, fetchFn: typeof fetch = fetch): Promise<T> {
  const res = await fetchFn(`${graph(env)}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${waToken(env)}`, 'content-type': 'application/json', ...(init.headers ?? {}) },
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: { message?: string; code?: number } };
  if (!res.ok) throw new Error(`whatsapp ${res.status}: ${data.error?.message ?? 'error'}`);
  return data;
}

export async function sendWhatsApp(
  env: Env,
  to: string,
  msg:
    | { kind: 'text'; body: string }
    | { kind: 'image'; link: string; caption?: string }
    | { kind: 'audio'; id: string; voice: boolean }
    | { kind: 'template'; name: string; language: string; params: string[] },
  fetchFn?: typeof fetch,
): Promise<string> {
  const body =
    msg.kind === 'text'
      ? { messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'text', text: { preview_url: true, body: msg.body } }
      : msg.kind === 'audio'
      ? { messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'audio', audio: { id: msg.id, ...(msg.voice ? { voice: true } : {}) } }
      : msg.kind === 'image'
      ? { messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'image', image: { link: msg.link, ...(msg.caption ? { caption: msg.caption } : {}) } }
      : {
          messaging_product: 'whatsapp',
          to,
          type: 'template',
          template: {
            name: msg.name,
            language: { code: msg.language },
            ...(msg.params.length ? { components: [{ type: 'body', parameters: msg.params.map((t) => ({ type: 'text', text: t })) }] } : {}),
          },
        };
  const data = await call<{ messages?: { id: string }[] }>(env, `/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`, { method: 'POST', body: JSON.stringify(body) }, fetchFn);
  return data.messages?.[0]?.id ?? '';
}

export interface TemplateInfo {
  name: string;
  language: string;
  status: string;
  category: string;
  body: string;
  params: number;
}

let templateCache: { at: number; list: TemplateInfo[] } | null = null;

export async function listTemplates(env: Env): Promise<TemplateInfo[]> {
  if (!env.WHATSAPP_BUSINESS_ACCOUNT_ID || !waToken(env)) return [];
  if (templateCache && Date.now() - templateCache.at < 10 * 60_000) return templateCache.list;
  const data = await call<{ data: { name: string; language: string; status: string; category: string; components?: { type: string; text?: string }[] }[] }>(
    env,
    `/${env.WHATSAPP_BUSINESS_ACCOUNT_ID}/message_templates?limit=100&fields=name,language,status,category,components`,
  );
  const list = data.data
    .filter((t) => t.status === 'APPROVED')
    .map((t) => {
      const body = t.components?.find((c) => c.type === 'BODY')?.text ?? '';
      return { name: t.name, language: t.language, status: t.status, category: t.category, body, params: (body.match(/\{\{\d+\}\}/g) ?? []).length };
    });
  templateCache = { at: Date.now(), list };
  return list;
}

/** Fetch media bytes on demand (never stored in Sheets). Two Graph calls: media URL, then binary. */
/** Upload a file to WhatsApp (multipart); returns the media id to send (valid 30 days). */
export async function uploadWhatsAppMedia(env: Env, data: Uint8Array, mime: string, filename: string, fetchFn: typeof fetch = fetch): Promise<string> {
  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('type', mime);
  form.append('file', new Blob([data as Uint8Array<ArrayBuffer>], { type: mime }), filename);
  const res = await fetchFn(`${graph(env)}/${env.WHATSAPP_PHONE_NUMBER_ID}/media`, { method: 'POST', headers: { authorization: `Bearer ${waToken(env)}` }, body: form });
  const out = (await res.json().catch(() => ({}))) as { id?: string; error?: { message?: string } };
  if (!res.ok || !out.id) throw new Error(`whatsapp ${res.status}: ${out.error?.message ?? 'upload failed'}`);
  return out.id;
}

export async function fetchMedia(env: Env, mediaId: string): Promise<Response> {
  const meta = await call<{ url: string; mime_type: string }>(env, `/${mediaId}`);
  const bin = await fetch(meta.url, { headers: { authorization: `Bearer ${waToken(env)}` } });
  if (!bin.ok) throw new Error(`media ${bin.status}`);
  return new Response(bin.body, { headers: { 'content-type': meta.mime_type || 'application/octet-stream', 'cache-control': 'private, max-age=86400' } });
}
