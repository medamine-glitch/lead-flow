/**
 * Public endpoints called by the website snippet (no session).
 * Protection: CORS allowlist, public API key header, per-IP rate limit (isolate memory, zero KV cost),
 * honeypot field, Zod validation.
 */
import { cors } from 'hono/cors';
import { publicLeadSchema, waClickSchema } from '../../shared/schemas';
import { normalizePhone } from '../../shared/phone';
import { DEFAULT_SETTINGS, type Settings } from '../../shared/types';
import { loadSettings } from '../context';
import { clientIp, json, router, type C } from '../hono';
import { HttpError } from '../lib/http';
import { checkPublicApiKey } from '../lib/publicKey';
import { memoryLimit } from '../lib/ratelimit';
import { Batch } from '../store/Store';
import { buildWhatsappUrl, createClick } from '../services/clicks';
import { ingestLead } from '../services/leads';
import { dispatchPushes } from '../services/push';

export const publicRoutes = router();

function allowedOrigins(c: C): string[] {
  return (c.env.PUBLIC_CORS_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

publicRoutes.use(
  '*',
  cors({
    origin: (origin, c) => (allowedOrigins(c as C).includes(origin) ? origin : null),
    allowMethods: ['POST', 'OPTIONS'],
    allowHeaders: ['content-type', 'x-api-key'],
    maxAge: 86400,
  }),
);

/** Settings with a safe fallback: the public endpoints must keep working even if Sheets is down. */
async function settingsOrDefault(c: C): Promise<Settings> {
  try {
    return await loadSettings(c.var.app);
  } catch {
    return { ...DEFAULT_SETTINGS, timezone: c.env.APP_TIMEZONE ?? DEFAULT_SETTINGS.timezone, whatsapp_display_number: c.env.WHATSAPP_DISPLAY_NUMBER ?? '' };
  }
}

/** The visitor's browser, from the request itself (the website calls us from the visitor's browser). */
const userAgent = (c: C) => (c.req.header('user-agent') ?? '').slice(0, 400);

async function guard(c: C, limit: number): Promise<Settings> {
  const origin = c.req.header('origin');
  if (origin && !allowedOrigins(c).includes(origin)) throw new HttpError(403, 'origin not allowed');
  const rl = memoryLimit(`pub:${c.req.path}:${clientIp(c)}`, limit, 60_000);
  if (!rl.ok) {
    c.header('Retry-After', String(rl.retryAfter));
    throw new HttpError(429, 'rate limited');
  }
  const settings = await settingsOrDefault(c);
  const ok = await checkPublicApiKey(c.env.PUBLIC_API_KEY_SALT, settings.public_api_key_version, c.req.header('x-api-key'));
  if (!ok) throw new HttpError(401, 'invalid api key');
  return settings;
}

/** WhatsApp button click: KV only (no Sheets write, no lead). */
publicRoutes.post('/wa-click', async (c) => {
  const settings = await guard(c, 30);
  const input = await json(c, waClickSchema);
  const number = settings.whatsapp_display_number || c.env.WHATSAPP_DISPLAY_NUMBER || '';
  if (!number) throw new HttpError(503, 'whatsapp number not configured');
  if (input.website) return c.json({ code: null, whatsappUrl: buildWhatsappUrl(number, settings.whatsapp_prefill, null) }); // honeypot
  const { website: _hp, ...tracking } = input;
  tracking.client_ua = userAgent(c);
  const country = c.req.header('cf-ipcountry') ?? (c.req.raw as { cf?: { country?: string } }).cf?.country ?? '';
  const click = await createClick(c.env, tracking, country, c.var.app.now(), settings.timezone);
  return c.json({ code: click.code, whatsappUrl: buildWhatsappUrl(number, settings.whatsapp_prefill, click.code) });
});

/** Website form: the visitor gave a phone number, so it is a lead immediately (setting count_form_leads). */
publicRoutes.post('/leads', async (c) => {
  const settings = await guard(c, 5);
  const input = await json(c, publicLeadSchema);
  if (input.website) return c.json({ ok: true }); // honeypot: pretend success
  const phone = normalizePhone(input.phone, c.env.DEFAULT_COUNTRY_CODE ?? '212');
  if (!phone) throw new HttpError(400, 'invalid phone number');
  const { full_name, email, city, service_interest, message, website: _hp, phone: _p, ...tracking } = input;
  tracking.client_ua = userAgent(c);

  if (!settings.count_form_leads) {
    // Not counted as a lead: park the details for 30 days; merged if this phone later sends a WhatsApp message.
    await c.env.KV.put(`form:${phone}`, JSON.stringify({ full_name, email, city, service_interest, message, tracking }), { expirationTtl: 30 * 86400 });
    return c.json({ ok: true });
  }
  const app = c.var.app;
  const b = new Batch(app.store);
  const res = await ingestLead(app, b, { source: 'form', phone, full_name, email, city, service_interest, message, tracking, attribution: tracking.utm_campaign || tracking.campaign ? 'form' : 'none' });
  await b.commit();
  dispatchPushes(app, res.pushes);
  return c.json({ ok: true }, 201);
});
