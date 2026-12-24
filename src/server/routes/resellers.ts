import { z } from 'zod';
import { json, requireAdmin, requireReseller, router } from '../hono';
import { getAccessToken } from '../google/auth';
import { SheetsClient } from '../google/sheets';
import { badRequest, HttpError } from '../lib/http';
import {
  createPortalOrder, createReseller, importResellers, listResellers, portalMe, portalOrders, resellerDetail, setPortalAccess, updateReseller,
} from '../services/resellers';
import { sheetIdOf } from '../services/sheetSync';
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
  const { url } = await json(c, z.object({ url: z.string().trim().min(10).max(500) }));
  const id = sheetIdOf(url);
  if (!/^[A-Za-z0-9_-]{20,}$/.test(id)) throw badRequest('lien Google Sheet invalide');
  const env = c.env;
  if (!env.GOOGLE_SERVICE_ACCOUNT_EMAIL || !env.GOOGLE_PRIVATE_KEY) throw new HttpError(503, 'Google is not configured on this server');
  const creds = { email: env.GOOGLE_SERVICE_ACCOUNT_EMAIL, privateKey: env.GOOGLE_PRIVATE_KEY };
  const sheets = new SheetsClient({ spreadsheetId: id, getToken: () => getAccessToken(creds, env.KV) });
  let meta;
  try {
    meta = await sheets.metadata();
  } catch {
    throw new HttpError(403, `cannot open this sheet: share it with ${env.GOOGLE_SERVICE_ACCOUNT_EMAIL} (Lecteur)`);
  }
  const gid = Number(url.match(/[#&?]gid=(\d+)/)?.[1] ?? NaN);
  const tab = meta.sheets.find((s) => s.properties.sheetId === gid) ?? meta.sheets[0];
  if (!tab) throw badRequest('sheet has no tabs');
  const rows = await sheets.get(`'${tab.properties.title.replace(/'/g, "''")}'!A1:AZ5000`);
  return c.json({ tab: tab.properties.title, tabs: meta.sheets.map((s) => s.properties.title), rows: rows.map((r) => r.map((v) => (v === null || v === undefined ? '' : String(v)))) });
});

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
