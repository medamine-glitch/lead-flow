import { z } from 'zod';
import { json, requireAdmin, requireReseller, router } from '../hono';
import { badRequest, HttpError } from '../lib/http';
import { loadSettings } from '../context';
import { upsertSetting } from '../services/leads';
import {
  createPortalOrder, createReseller, importResellers, lastResellerSync, listResellers, portalMe, portalOrders, readGoogleSheet, resellerDetail, resetResellerSync,
  setPortalAccess, syncResellerSheet, updateReseller,
} from '../services/resellers';
import { verifyPassword, hashPassword } from '../lib/crypto';
import { Batch } from '../store/Store';
import { iterations } from '../services/users';

/** Admin: resellers list, page, import, portal access. */
export const resellerRoutes = router();
resellerRoutes.use('*', requireAdmin);

resellerRoutes.get('/', async (c) => c.json(await listResellers(c.var.app)));
resellerRoutes.post('/', async (c) => c.json({ reseller: await createReseller(c.var.app, c.var.user, await c.req.json()) }, 201));
resellerRoutes.post('/import', async (c) => c.json(await importResellers(c.var.app, c.var.user, await c.req.json())));

/** Read a Google Sheet (shared with the service account) so the admin can match its columns before importing. */
resellerRoutes.post('/import/sheet', async (c) => {
  const { url, tab } = await json(c, z.object({ url: z.string().trim().min(10).max(500), tab: z.string().max(200).optional() }));
  return c.json(await readGoogleSheet(c.env, url, tab));
});

/** Automatic sync of a Google Sheet (every 5 minutes, from the cron). */
resellerRoutes.get('/sync', async (c) => {
  const app = c.var.app;
  return c.json({ config: (await loadSettings(app)).reseller_sync, last: await lastResellerSync(app) });
});
resellerRoutes.put('/sync', async (c) => {
  const app = c.var.app;
  const input = await json(c, z.object({
    enabled: z.boolean(),
    url: z.string().trim().max(500).default(''),
    tab: z.string().max(200).default(''),
    mapping: z.record(z.string().max(200), z.string().max(40)).default({}),
    keep_extra: z.boolean().default(true),
  }));
  if (input.enabled && !input.url) throw badRequest('lien Google Sheet manquant');
  const prev = (await loadSettings(app)).reseller_sync;
  const b = new Batch(app.store);
  upsertSetting(b, (await app.store.list('settings')).map((r) => r.key), app.now().toISOString())('reseller_sync', input);
  await b.commit();
  // another sheet, tab or columns: apply every row again on the next run
  if (prev.url !== input.url || prev.tab !== input.tab || JSON.stringify(prev.mapping) !== JSON.stringify(input.mapping)) await resetResellerSync(app);
  const last = input.enabled ? await syncResellerSheet(app, undefined, true) : null;
  return c.json({ config: input, last });
});
resellerRoutes.post('/sync/run', async (c) => c.json({ last: await syncResellerSheet(c.var.app, undefined, true) }));

resellerRoutes.get('/:id', async (c) => c.json(await resellerDetail(c.var.app, c.req.param('id'))));
resellerRoutes.patch('/:id', async (c) => c.json({ reseller: await updateReseller(c.var.app, c.var.user, c.req.param('id'), await c.req.json()) }));
resellerRoutes.post('/:id/portal', async (c) => {
  const input = await json(c, z.object({ enabled: z.boolean(), password: z.string().min(8).max(200).optional() }));
  return c.json({ reseller: await setPortalAccess(c.var.app, c.req.param('id'), input) });
});

/** Reseller portal (their own session; never sees staff data). */
export const portalRoutes = router();
portalRoutes.use('*', requireReseller);

portalRoutes.get('/me', async (c) => c.json(await portalMe(c.var.app, c.var.reseller)));
portalRoutes.get('/orders', async (c) => c.json(await portalOrders(c.var.app, c.var.reseller)));
portalRoutes.post('/orders', async (c) => c.json({ order: await createPortalOrder(c.var.app, c.var.reseller, await c.req.json()) }, 201));
portalRoutes.post('/password', async (c) => {
  const { current, next } = await json(c, z.object({ current: z.string().min(1).max(200), next: z.string().min(8).max(200) }));
  const r = c.var.reseller;
  if (!(await verifyPassword(current, r.password_hash))) throw new HttpError(400, 'mot de passe actuel incorrect');
  const app = c.var.app;
  const b = new Batch(app.store);
  // same session version: this device stays logged in; other devices keep theirs until the admin resets access
  b.update('resellers', r.id, { password_hash: await hashPassword(next, iterations(app)), updated_at: app.now().toISOString() });
  await b.commit();
  return c.json({ ok: true });
});
