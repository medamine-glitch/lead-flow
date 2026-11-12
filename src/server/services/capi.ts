/**
 * Optional Meta Conversions API (off by default: Settings > Integrations).
 * - first real WhatsApp message from a new lead -> "Contact" (WhatsApp) / "Lead"
 * - deal won -> "Purchase" with value + currency
 * Uses the captured fbp / fbc / ctwa_clid and the SHA-256 hashed phone so ads optimise for real
 * conversations instead of clicks. event_id makes events idempotent on Meta's side.
 */
import { sha256Hex } from '../lib/crypto';
import { loadSettings, type AppCtx } from '../context';
import type { Deal, Lead } from '../../shared/types';

export function capiConfigured(env: AppCtx['env']): boolean {
  return !!(env.META_PIXEL_ID && env.META_CAPI_TOKEN);
}

export async function buildCapiEvent(lead: Lead, event: 'Contact' | 'Lead' | 'Purchase', opts: { value?: number; currency?: string; now?: Date } = {}) {
  const phone = lead.phone_e164.replace(/\D/g, '');
  const userData: Record<string, unknown> = {
    ph: [await sha256Hex(phone)],
    external_id: [await sha256Hex(lead.code)],
  };
  if (lead.email) userData.em = [await sha256Hex(lead.email.trim().toLowerCase())];
  if (lead.fbp) userData.fbp = lead.fbp;
  if (lead.fbc) userData.fbc = lead.fbc;
  const ctwa = lead.attribution === 'ctwa' && lead.ctwa_clid;
  if (ctwa) userData.ctwa_clid = lead.ctwa_clid;
  const ev: Record<string, unknown> = {
    event_name: event,
    event_time: Math.floor((opts.now ?? new Date()).getTime() / 1000),
    event_id: `${event}_${lead.code}`,
    action_source: ctwa ? 'business_messaging' : lead.landing_page ? 'website' : 'system_generated',
    user_data: userData,
  };
  if (ctwa) ev.messaging_channel = 'whatsapp';
  if (!ctwa && lead.landing_page) ev.event_source_url = lead.landing_page;
  if (event === 'Purchase') ev.custom_data = { value: opts.value ?? 0, currency: opts.currency ?? 'MAD' };
  return ev;
}

export async function sendCapi(ctx: AppCtx, lead: Lead, event: 'Contact' | 'Lead' | 'Purchase', deal?: Deal, fetchFn: typeof fetch = fetch): Promise<boolean> {
  if (!capiConfigured(ctx.env)) return false;
  const settings = await loadSettings(ctx);
  if (!settings.capi_enabled) return false;
  const ev = await buildCapiEvent(lead, event, { value: deal?.amount, currency: settings.currency, now: ctx.now() });
  const url = `https://graph.facebook.com/${ctx.env.WHATSAPP_GRAPH_VERSION ?? 'v21.0'}/${ctx.env.META_PIXEL_ID}/events?access_token=${encodeURIComponent(ctx.env.META_CAPI_TOKEN!)}`;
  const res = await fetchFn(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ data: [ev] }) });
  return res.ok;
}
