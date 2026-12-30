import { z } from 'zod';
import { outcomeSchema, rangeSchema, stageSchema, userCreateSchema, userPatchSchema } from '../../shared/schemas';
import { TAB_NAMES } from '../../shared/tabs';
import { DEFAULT_SETTINGS } from '../../shared/types';
import { loadSettings } from '../context';
import { json, publicOrigin, requireAdmin, router } from '../hono';
import { newId, randomCode } from '../../shared/ids';
import { verifyPassword } from '../lib/crypto';
import { HttpError, badRequest } from '../lib/http';
import { publicApiKey } from '../lib/publicKey';
import { whatsappCheck, whatsappConfigured } from '../lib/whatsappApi';
import { Batch } from '../store/Store';
import { normalizePhone } from '../../shared/phone';
import { windowOpen } from '../../shared/whatsapp';
import { sendWelcome } from '../services/whatsapp';
import { capiConfigured, sendCapi } from '../services/capi';
import { metaAdsConfigured, syncMetaAdSpend } from '../services/metaAds';
import { upsertSetting } from '../services/leads';
import { pendingCount } from '../store/retryQueue';
import { createUser, listAllUsers, updateUser } from '../services/users';
import { agentStats } from '../services/agentStats';
import { dayActivity } from '../services/activity';

export const teamRoutes = router();
teamRoutes.use('*', requireAdmin);
teamRoutes.get('/', async (c) => c.json({ users: await listAllUsers(c.var.app) }));
teamRoutes.post('/', async (c) => c.json({ user: await createUser(c.var.app, await json(c, userCreateSchema)) }, 201));
/** Everything done on one day (calls, notes, messages, stage moves, orders…), optionally for one person. */
teamRoutes.get('/activity', async (c) => {
  const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(c.req.query('day'));
  return c.json(await dayActivity(c.var.app, day, c.req.query('user') || undefined));
});
/** History of the orders sheet: rows added / edited / removed, cells old -> new, and who edited (newest first). */
teamRoutes.get('/sheet-history', async (c) => {
  const app = c.var.app;
  await app.store.ensureTabs?.(['sheet_changes']);
  const limit = Math.min(Math.max(Number(c.req.query('limit')) || 300, 1), 2000);
  const rows = (await app.store.list('sheet_changes', { fresh: true })).sort((a, b) => (a.detected_at < b.detected_at ? 1 : a.detected_at > b.detected_at ? -1 : 0));
  return c.json({ changes: rows.slice(0, limit), total: rows.length });
});
/** One agent's calls, outcomes, leads by stage, wins and open follow-ups for the period (Team › agent). */
teamRoutes.get('/:id/stats', async (c) => {
  const { from, to } = rangeSchema.parse({ from: c.req.query('from'), to: c.req.query('to') });
  return c.json(await agentStats(c.var.app, c.req.param('id'), from, to));
});
teamRoutes.patch('/:id', async (c) => c.json({ user: await updateUser(c.var.app, c.req.param('id'), await json(c, userPatchSchema)) }));

/** Any signed-in user: own locale / password. */
export const accountRoutes = router();
accountRoutes.patch('/', async (c) => {
  const input = await json(c, z.object({ locale: z.enum(['en', 'fr', 'ar']).optional(), current_password: z.string().optional(), new_password: z.string().min(8).max(200).optional() }));
  const app = c.var.app;
  if (input.new_password) {
    const u = await app.store.get('users', c.var.user.id);
    if (!u || !input.current_password || !(await verifyPassword(input.current_password, u.password_hash))) throw new HttpError(400, 'current password is wrong');
  }
  const user = await updateUser(app, c.var.user.id, { locale: input.locale, password: input.new_password });
  return c.json({ user });
});

const settingsPatchSchema = z
  .object({
    count_form_leads: z.boolean(),
    agents_see_all: z.boolean(),
    product_costs: z.object({ tile: z.number().min(0).max(1e5), tiles_per_m2: z.number().positive().max(1000), plinthe: z.number().min(0).max(1e5), angle: z.number().min(0).max(1e5), tiles_per_box: z.number().int().positive().max(10000), box_price: z.number().min(0).max(1e5), pose_price_m2: z.number().min(0).max(1e5).optional(), pose_cost_m2: z.number().min(0).max(1e5).optional(), return_fee: z.number().min(0).max(1e5).optional() }),
    recurring_expenses: z
      .array(z.object({ id: z.string().regex(/^[a-z0-9]{4,20}$/), category: z.string().min(1).max(40), amount: z.number().positive().max(1e9), day: z.number().int().min(1).max(28), note: z.string().max(200), start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }))
      .max(50),
    round_robin: z.boolean(),
    default_assignee: z.string().max(60),
    timezone: z.string().max(60).refine((tz) => {
      try {
        new Intl.DateTimeFormat('en', { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, 'invalid timezone'),
    currency: z.string().regex(/^[A-Z]{3}$/),
    working_hours: z.object({ start: z.string().regex(/^\d{2}:\d{2}$/), end: z.string().regex(/^\d{2}:\d{2}$/), days: z.array(z.number().int().min(0).max(6)).max(7) }),
    quiet_hours: z.object({ start: z.string().regex(/^\d{2}:\d{2}$/), end: z.string().regex(/^\d{2}:\d{2}$/) }),
    reminder_rules: z.object({
      no_answer_retry_days: z.array(z.number().min(0).max(60)).min(1).max(10),
      max_attempts: z.number().int().min(1).max(20),
      thinking_days: z.number().min(0).max(60),
      interested_days: z.number().min(0).max(60),
      price_too_high_days: z.number().min(0).max(60),
      uncalled_new_agent_minutes: z.number().int().min(5).max(1440),
      uncalled_new_admin_minutes: z.number().int().min(5).max(2880),
    }),
    whatsapp_prefill: z.string().min(1).max(500),
    whatsapp_display_number: z.string().max(20),
    quick_replies: z.array(z.string().min(1).max(1000)).max(30),
    wa_welcome: z.object({
      enabled: z.boolean(),
      message: z.string().max(1000),
      images: z.array(z.string().url().max(300)).max(10),
      repeat_days: z.number().int().min(1).max(365),
    }),
    capi_enabled: z.boolean(),
    daily_summary_time: z.string().regex(/^\d{2}:\d{2}$/),
    goals: z.object({
      enabled: z.boolean(),
      calls: z.number().int().min(0).max(1000),
      reached: z.number().int().min(0).max(1000),
      orders: z.number().int().min(0).max(100),
      sales: z.number().int().min(0).max(100),
      smart_followups: z.boolean(),
      smart_new_leads: z.boolean(),
      points: z.object({ call: z.number().int().min(0).max(1000), reached: z.number().int().min(0).max(1000), followup: z.number().int().min(0).max(1000), new_lead: z.number().int().min(0).max(1000), order: z.number().int().min(0).max(1000), sale: z.number().int().min(0).max(1000), day_bonus: z.number().int().min(0).max(1000) }),
    }),
    reseller_alert_days: z.number().int().min(0).max(365),
    reseller_statuses: z
      .array(z.object({ id: z.string().regex(/^[a-z0-9_]{1,30}$/), label: z.string().trim().min(1).max(40), color: z.string().regex(/^#[0-9a-fA-F]{6}$/) }))
      .min(1)
      .max(20)
      .refine((l) => new Set(l.map((s) => s.id)).size === l.length, 'duplicate status')
      .refine((l) => l.some((s) => s.id === 'active'), 'the "active" status is needed (inactivity alerts)'),
    quote: z.object({
      company: z.string().max(120), city: z.string().max(80), address: z.string().max(300), legal: z.string().max(300), phones: z.string().max(200),
      logo: z.string().max(60000).refine((v) => v === '' || /^data:image\/(png|jpeg);base64,/.test(v), 'logo must be a PNG or JPEG'),
      color: z.string().regex(/^#[0-9a-fA-F]{6}$/), product_desc: z.string().max(1000),
      price_tile: z.number().min(0).max(1e6), price_m2: z.number().min(0).max(1e6), price_plinthe: z.number().min(0).max(1e6), price_angle: z.number().min(0).max(1e6),
      delivery_price: z.number().min(0).max(1e6), pose_price_m2: z.number().min(0).max(1e6), tva_rate: z.number().min(0).max(100), footer_note: z.string().max(500),
    }).partial(),
    quote_seq: z.number().int().min(0).max(1e7),
  })
  .partial();

export const settingsRoutes = router();
settingsRoutes.use('*', requireAdmin);

settingsRoutes.get('/', async (c) => {
  const app = c.var.app;
  const env = c.env;
  const settings = await loadSettings(app);
  const { stages, outcomes } = await app.store.listMany(['stages', 'outcomes'] as const);
  const origin = publicOrigin(c);
  return c.json({
    settings,
    stages: stages.sort((a, b) => a.order - b.order),
    outcomes: outcomes.sort((a, b) => a.order - b.order),
    publicApiKey: await publicApiKey(env.PUBLIC_API_KEY_SALT, settings.public_api_key_version),
    origin,
    integrations: {
      sheets: { driver: env.STORE_DRIVER ?? 'sheets', sheetUrl: env.GOOGLE_SHEET_ID ? `https://docs.google.com/spreadsheets/d/${env.GOOGLE_SHEET_ID}` : '' },
      whatsapp: { configured: whatsappConfigured(env), webhookUrl: `${origin}/api/webhooks/whatsapp`, verifyTokenSet: !!env.WHATSAPP_VERIFY_TOKEN, appSecretSet: !!env.WHATSAPP_APP_SECRET },
      push: { configured: !!(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY) },
      capi: { configured: capiConfigured(env), enabled: settings.capi_enabled },
      metaAds: { configured: metaAdsConfigured(env), accountId: env.META_ADS_ACCOUNT_ID ?? '' },
      retryQueue: await pendingCount(env.KV).catch(() => -1),
    },
  });
});

settingsRoutes.patch('/', async (c) => {
  const patch = await json(c, settingsPatchSchema);
  const app = c.var.app;
  const rows = await app.store.list('settings');
  const b = new Batch(app.store);
  const upsert = upsertSetting(b, rows.map((r) => r.key), app.now().toISOString());
  for (const [k, v] of Object.entries(patch)) if (k in DEFAULT_SETTINGS) upsert(k, v);
  await b.commit();
  if (patch.recurring_expenses) {
    const { applyRecurringExpenses } = await import('../services/recurring');
    await applyRecurringExpenses(app);
  }
  return c.json({ settings: await loadSettings(app) });
});

settingsRoutes.post('/whatsapp-test', async (c) => c.json(await whatsappCheck(c.env)));

/** Automatic welcome: last result (sent or why not) + send it now to a client who wrote in the last 24 h. */
settingsRoutes.get('/wa-welcome', async (c) => c.json({ last: await c.env.KV.get('wa:welcome:last', 'json').catch(() => null) }));
settingsRoutes.post('/wa-welcome-test', async (c) => {
  const { phone } = await json(c, z.object({ phone: z.string().trim().min(6).max(30) }));
  const app = c.var.app;
  const e164 = normalizePhone(phone, c.env.DEFAULT_COUNTRY_CODE ?? '212');
  const lead = (await app.store.list('leads')).find((l) => l.phone_e164 === e164);
  if (!lead) throw badRequest("ce numéro ne vous a jamais écrit sur WhatsApp");
  if (!windowOpen(lead.last_inbound_at, Date.now())) throw new HttpError(422, "ce client ne vous a pas écrit depuis 24 h : WhatsApp n'autorise pas l'envoi. Envoyez-lui d'abord un message depuis ce numéro.");
  if (!whatsappConfigured(c.env)) throw badRequest("WhatsApp n'est pas connecté");
  const n = await sendWelcome(app, lead, '', app.now(), undefined, true);
  return c.json({ sent: n, last: await c.env.KV.get('wa:welcome:last', 'json').catch(() => null) });
});

/** Upload a photo for the WhatsApp welcome: stored in KV, served publicly at /api/media/<id> (Meta downloads it from there). */
settingsRoutes.post('/wa-images', async (c) => {
  const { data } = await json(c, z.object({ data: z.string().max(7_000_000).regex(/^data:image\/(jpeg|png);base64,/) }));
  const [head, b64] = data.split(',');
  const type = head.includes('png') ? 'image/png' : 'image/jpeg';
  const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
  if (bytes.length > 5_000_000) throw badRequest('image too big (max 5 MB)');
  const id = newId('img_') + randomCode(10).toLowerCase();
  await c.env.KV.put(`media:${id}`, bytes, { metadata: { type } });
  return c.json({ url: `${publicOrigin(c)}/api/media/${id}` });
});

settingsRoutes.post('/rotate-key', async (c) => {
  const app = c.var.app;
  const s = await loadSettings(app);
  const rows = await app.store.list('settings');
  const b = new Batch(app.store);
  upsertSetting(b, rows.map((r) => r.key), app.now().toISOString())('public_api_key_version', s.public_api_key_version + 1);
  await b.commit();
  return c.json({ publicApiKey: await publicApiKey(c.env.PUBLIC_API_KEY_SALT, s.public_api_key_version + 1) });
});

/** Stages/outcomes: upsert by id (rows are never deleted; outcomes have an `active` flag). */
settingsRoutes.put('/stages', async (c) => {
  const list = await json(c, z.array(stageSchema).min(2).max(15));
  if (!list.some((s) => s.kind === 'won') || !list.some((s) => s.kind === 'lost')) throw badRequest('need at least one won and one lost stage');
  const app = c.var.app;
  const existing = new Set((await app.store.list('stages')).map((s) => s.id));
  const b = new Batch(app.store);
  for (const s of list) existing.has(s.id) ? b.update('stages', s.id, s) : b.append('stages', s);
  await b.commit();
  return c.json({ ok: true });
});

settingsRoutes.put('/outcomes', async (c) => {
  const list = await json(c, z.array(outcomeSchema).min(1).max(30));
  const app = c.var.app;
  const existing = new Set((await app.store.list('outcomes')).map((s) => s.id));
  const b = new Batch(app.store);
  for (const o of list) existing.has(o.id) ? b.update('outcomes', o.id, o) : b.append('outcomes', o);
  await b.commit();
  return c.json({ ok: true });
});

settingsRoutes.post('/capi-test', async (c) => {
  const app = c.var.app;
  const lead = (await app.store.list('leads')).find((l) => l.fbc || l.fbp || l.ctwa_clid) ?? (await app.store.list('leads'))[0];
  if (!lead) throw badRequest('no lead to test with');
  return c.json({ ok: await sendCapi(app, lead, 'Contact') });
});

/** Pull Meta Ads spend now (default: last 7 days) and refresh the dashboard stats. */
settingsRoutes.post('/meta-ads-sync', async (c) => {
  const app = c.var.app;
  if (!metaAdsConfigured(app.env)) throw badRequest('Meta Ads not configured: set META_ADS_ACCOUNT_ID and META_ADS_TOKEN');
  const { days } = await json(c, z.object({ days: z.number().int().min(1).max(400).default(7) }));
  const result = await syncMetaAdSpend(app, { days });
  if (result.written) {
    const { refreshDailyStats } = await import('../services/stats');
    await refreshDailyStats(app, { days: days + 1 });
  }
  return c.json(result);
});

/** Backup: every tab as JSON (1 batchGet). The UI turns it into CSV files; xlsx = Google export link. */
settingsRoutes.get('/backup', async (c) => {
  const data = await c.var.app.store.listMany(TAB_NAMES.filter((t) => t !== 'push_subs'));
  const users = (data as Record<string, Record<string, unknown>[]>).users.map(({ password_hash: _p, ...u }) => u);
  return c.json({ exportedAt: new Date().toISOString(), tabs: { ...data, users } });
});
