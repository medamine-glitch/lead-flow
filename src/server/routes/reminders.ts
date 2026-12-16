import { pushSubscriptionSchema, reminderCreateSchema, snoozeSchema } from '../../shared/schemas';
import { z } from 'zod';
import { runCron, type CronTask } from '../cron';
import { json, requireAdmin, router } from '../hono';
import { HttpError, notFound } from '../lib/http';
import { timingSafeEqual } from '../lib/crypto';
import { Batch } from '../store/Store';
import { sendPushes, subscribe, unsubscribe } from '../services/push';
import { completeReminder, createReminder, snoozeReminder, today } from '../services/reminders';

export const todayRoutes = router();
todayRoutes.get('/', async (c) => c.json(await today(c.var.app, c.var.user, { mine: c.req.query('mine') === '1' })));

export const reminderRoutes = router();
reminderRoutes.post('/', async (c) => c.json({ reminder: await createReminder(c.var.app, c.var.user, await json(c, reminderCreateSchema)) }, 201));
reminderRoutes.post('/:id/snooze', async (c) => {
  const { until } = await json(c, snoozeSchema);
  return c.json({ reminder: await snoozeReminder(c.var.app, c.var.user, c.req.param('id'), until) });
});
reminderRoutes.post('/:id/done', async (c) => {
  await completeReminder(c.var.app, c.var.user, c.req.param('id'));
  return c.json({ ok: true });
});

export const notificationRoutes = router();
notificationRoutes.get('/', async (c) => {
  const all = (await c.var.app.store.list('notifications')).filter((n) => n.user_id === c.var.user.id);
  all.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  return c.json({ items: all.slice(0, 40), unread: all.filter((n) => !n.read).length });
});
notificationRoutes.post('/read', async (c) => {
  const { ids } = await json(c, z.object({ ids: z.array(z.string()).max(200).optional() }));
  const mine = (await c.var.app.store.list('notifications')).filter((n) => n.user_id === c.var.user.id && !n.read && (!ids || ids.includes(n.id)));
  const b = new Batch(c.var.app.store);
  for (const n of mine) b.update('notifications', n.id, { read: true });
  await b.commit();
  return c.json({ updated: mine.length });
});

export const pushRoutes = router();
pushRoutes.post('/subscribe', async (c) => {
  await subscribe(c.var.app, c.var.user.id, await json(c, pushSubscriptionSchema));
  return c.json({ ok: true });
});
pushRoutes.post('/unsubscribe', async (c) => {
  const { endpoint } = await json(c, z.object({ endpoint: z.string().url() }));
  await unsubscribe(c.var.app, endpoint);
  return c.json({ ok: true });
});
pushRoutes.post('/test', async (c) => {
  const r = await sendPushes(c.var.app, [{ user_id: c.var.user.id, title: 'LeadFlow', body: 'Push notifications work 🎉', url: '/today' }], { ignoreQuietHours: true });
  return c.json(r);
});

/** Manual / external trigger for scheduled jobs (also handy if you cannot deploy the cron Worker). */
export const internalRoutes = router();
internalRoutes.post('/cron', async (c) => {
  const secret = c.req.header('x-cron-secret') ?? '';
  if (!c.env.CRON_SECRET || !timingSafeEqual(secret, c.env.CRON_SECRET)) throw new HttpError(401, 'bad cron secret');
  const tasks = (c.req.query('tasks') ?? 'all').split(',') as CronTask[];
  return c.json(await runCron(c.var.app, tasks));
});

/** Local testing only: load a data snapshot into the in-memory store. Refused unless STORE_DRIVER=memory. */
internalRoutes.post('/snapshot', async (c) => {
  if (c.env.STORE_DRIVER !== 'memory') throw notFound();
  const secret = c.req.header('x-cron-secret') ?? '';
  if (!c.env.CRON_SECRET || !timingSafeEqual(secret, c.env.CRON_SECRET)) throw new HttpError(401, 'bad cron secret');
  const { loadMemorySnapshot } = await import('../store');
  const tables = (await c.req.json()) as Record<string, Record<string, unknown>[]>;
  loadMemorySnapshot(tables);
  return c.json({ loaded: Object.fromEntries(Object.entries(tables).map(([k, v]) => [k, v.length])) });
});

/** Admin: rebuild every daily_stats row from scratch. */
export const statsAdminRoutes = router();
statsAdminRoutes.use('*', requireAdmin);
statsAdminRoutes.post('/rebuild', async (c) => {
  const { refreshDailyStats } = await import('../services/stats');
  return c.json({ rows: await refreshDailyStats(c.var.app, { all: true }) });
});
