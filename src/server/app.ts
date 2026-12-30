import { Hono } from 'hono';
import { ZodError } from 'zod';
import type { AppCtx } from './context';
import type { HonoEnv } from './hono';
import { requireAuth } from './hono';
import { HttpError } from './lib/http';
import './hooks';
import { accountRoutes, settingsRoutes, teamRoutes } from './routes/admin';
import { goalRoutes } from './routes/goals';
import { authRoutes } from './routes/auth';
import { dealRoutes } from './routes/calls';
import { campaignRoutes, dashboardRoutes, expenseRoutes, financeRoutes, paymentRoutes } from './routes/finance';
import { leadRoutes } from './routes/leads';
import { orderRoutes } from './routes/orders';
import { internalRoutes, notificationRoutes, pushRoutes, reminderRoutes, statsAdminRoutes, todayRoutes } from './routes/reminders';
import { publicRoutes } from './routes/public';
import { portalRoutes, resellerRoutes } from './routes/resellers';
import { chatRoutes, webhookRoutes } from './routes/whatsapp';
import { getStore } from './store';
import { SheetsStore } from './store/SheetsStore';

export function createApp() {
  const app = new Hono<HonoEnv>().basePath('/api');

  // Inject the per-request context (store + clock + waitUntil).
  app.use('*', async (c, next) => {
    const store = await getStore(c.env);
    let waitUntil: AppCtx['waitUntil'];
    try {
      const ec = c.executionCtx;
      waitUntil = (p) => ec.waitUntil(p);
    } catch {
      waitUntil = (p) => void p.catch(() => {});
    }
    // page loads: serve recent cached data at once and refresh it from Sheets after the response
    if (store instanceof SheetsStore && (c.req.method === 'GET' || c.req.method === 'HEAD')) store.background = waitUntil;
    c.set('app', { env: c.env, store, now: () => new Date(), waitUntil });
    await next();
  });

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.message, details: err.details }, err.status);
    if (err instanceof ZodError) return c.json({ error: 'validation failed', details: err.flatten() }, 400);
    const msg = err instanceof Error ? err.message : 'unknown';
    console.error('unhandled', msg, err instanceof Error ? err.stack : '');
    // admins see the reason (helps fixing a bug from a screenshot); others get a generic message
    return c.json({ error: c.get('user')?.role === 'admin' ? `internal error: ${msg}` : 'internal error' }, 500);
  });

  app.get('/health', (c) => c.json({ ok: true }));
  // photos of the WhatsApp welcome: public (Meta downloads them by link); ids are random
  app.get('/media/:id', async (c) => {
    const id = c.req.param('id');
    if (!/^[a-z0-9_]{6,60}$/i.test(id)) return c.text('not found', 404);
    const { value, metadata } = await c.env.KV.getWithMetadata<{ type?: string }>(`media:${id}`, 'arrayBuffer');
    if (!value) return c.text('not found', 404);
    return new Response(value, { headers: { 'content-type': metadata?.type ?? 'image/jpeg', 'cache-control': 'public, max-age=31536000, immutable' } });
  });
  app.route('/auth', authRoutes);
  app.route('/public', publicRoutes);
  app.route('/webhooks', webhookRoutes);
  app.route('/internal', internalRoutes);
  // reseller portal: its own session check (requireReseller), never the staff one
  app.route('/portal', portalRoutes);

  // Session-protected routers (each gets requireAuth on its own prefix so public routes stay public).
  const secured: [string, Hono<HonoEnv>][] = [
    ['/leads', leadRoutes],
    ['/chats', chatRoutes],
    ['/deals', dealRoutes],
    ['/orders', orderRoutes],
    ['/today', todayRoutes],
    ['/reminders', reminderRoutes],
    ['/notifications', notificationRoutes],
    ['/push', pushRoutes],
    ['/stats', statsAdminRoutes],
    ['/finance', financeRoutes],
    ['/payments', paymentRoutes],
    ['/expenses', expenseRoutes],
    ['/campaigns', campaignRoutes],
    ['/dashboard', dashboardRoutes],
    ['/team', teamRoutes],
    ['/goals', goalRoutes],
    ['/resellers', resellerRoutes],
    ['/settings', settingsRoutes],
    ['/account', accountRoutes],
  ];
  for (const [prefix, r] of secured) {
    app.use(`${prefix}/*`, requireAuth);
    app.use(prefix, requireAuth);
    app.route(prefix, r);
  }

  return app;
}

const app = createApp();
export default app;
