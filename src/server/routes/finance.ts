/** Admin-only routes: finance, campaigns, dashboard. Enforced server-side by requireAdmin. */
import { z } from 'zod';
import { newId } from '../../shared/ids';
import { campaignSchema, expenseSchema, paymentSchema, rangeSchema } from '../../shared/schemas';
import { inRange, outstandingBalance } from '../../shared/metrics';
import { productStats } from '../../shared/products';
import { dayKey } from '../../shared/time';
import { loadSettings } from '../context';
import { json, requireAdmin, router } from '../hono';
import { HttpError, badRequest, notFound } from '../lib/http';
import { Batch } from '../store/Store';
import { dashboard } from '../services/dashboard';

export const financeRoutes = router();
financeRoutes.use('*', requireAdmin);

function range(c: { req: { query: (k: string) => string | undefined } }) {
  return rangeSchema.parse({ from: c.req.query('from'), to: c.req.query('to') });
}

financeRoutes.get('/', async (c) => {
  const { from, to } = range(c);
  const app = c.var.app;
  const settings = await loadSettings(app);
  const tz = settings.timezone;
  const t = await app.store.listMany(['deals', 'payments', 'expenses', 'leads'] as const);
  const names = new Map(t.leads.map((l) => [l.code, l.full_name || l.phone_e164]));
  const paidByDeal = new Map<string, number>();
  for (const p of t.payments) paidByDeal.set(p.deal_id, (paidByDeal.get(p.deal_id) ?? 0) + p.amount);
  const deals = t.deals
    .filter((d) => inRange(dayKey(d.won_at || d.created_at, tz), from, to) || (d.status === 'won' && (paidByDeal.get(d.id) ?? 0) < d.amount))
    .map((d) => ({ ...d, lead_name: names.get(d.lead_code) ?? '', paid: paidByDeal.get(d.id) ?? 0 }))
    .sort((a, b) => ((a.won_at || a.created_at) < (b.won_at || b.created_at) ? 1 : -1));
  const payments = t.payments
    .filter((p) => inRange(dayKey(p.paid_at || p.created_at, tz), from, to))
    .map((p) => ({ ...p, lead_name: names.get(p.lead_code) ?? '' }))
    .sort((a, b) => (a.paid_at < b.paid_at ? 1 : -1));
  const expenses = t.expenses.filter((e) => inRange(e.date, from, to)).sort((a, b) => (a.date < b.date ? 1 : -1));
  const revenue = payments.reduce((a, p) => a + p.amount, 0);
  const spent = expenses.reduce((a, e) => a + e.amount, 0);
  const inPeriod = t.deals.filter((d) => inRange(dayKey(d.won_at || d.created_at, tz), from, to));
  const products = productStats(inPeriod, (code) => names.get(code) ?? '', settings.product_costs);
  return c.json({ deals, payments, expenses, products, totals: { revenue, expenses: spent, net: revenue - spent, outstanding: outstandingBalance(t.deals, t.payments) } });
});

/** Supplier (Mafloor) settlement: orders oldest first, which are already paid, and the settlements. */
financeRoutes.get('/supplier', async (c) => {
  const { supplierView } = await import('../services/supplier');
  return c.json(await supplierView(c.var.app));
});
financeRoutes.post('/supplier/settle', async (c) => {
  const { settleOrders } = await import('../services/supplier');
  return c.json({ settlement: await settleOrders(c.var.app, c.var.user, await c.req.json().catch(() => ({}))) }, 201);
});
financeRoutes.post('/supplier/:id/cancel', async (c) => {
  const { cancelSettlement } = await import('../services/supplier');
  return c.json({ settlement: await cancelSettlement(c.var.app, c.req.param('id')) });
});

export const paymentRoutes = router();
paymentRoutes.use('*', requireAdmin);
paymentRoutes.post('/', async (c) => {
  const input = await json(c, paymentSchema);
  const app = c.var.app;
  const deal = await app.store.get('deals', input.deal_id);
  if (!deal) throw notFound('deal not found');
  const paid = (await app.store.list('payments')).filter((p) => p.deal_id === deal.id).reduce((a, p) => a + p.amount, 0);
  if (paid + input.amount > deal.amount + 0.001) throw badRequest(`payment exceeds the remaining balance (${deal.amount - paid})`);
  const nowIso = app.now().toISOString();
  const b = new Batch(app.store);
  const payment = b.append('payments', {
    id: newId('p_'),
    deal_id: deal.id,
    lead_code: deal.lead_code,
    amount: input.amount,
    method: input.method || 'cash',
    paid_at: input.paid_at ? new Date(input.paid_at).toISOString() : nowIso,
    note: input.note,
    user_id: c.var.user.id,
    created_at: nowIso,
  });
  b.append('activity_log', { id: newId('a_'), lead_code: deal.lead_code, user_id: c.var.user.id, kind: 'payment_added', data: { amount: input.amount, deal_id: deal.id }, created_at: nowIso });
  await b.commit();
  return c.json({ payment }, 201);
});

export const expenseRoutes = router();
expenseRoutes.use('*', requireAdmin);
expenseRoutes.post('/', async (c) => {
  const input = await json(c, expenseSchema);
  const app = c.var.app;
  const b = new Batch(app.store);
  const expense = b.append('expenses', { id: newId('e_'), ...input, user_id: c.var.user.id, created_at: app.now().toISOString() });
  await b.commit();
  return c.json({ expense }, 201);
});
/** Expenses are append-only: a correction appends the opposite amount. */
expenseRoutes.post('/:id/reverse', async (c) => {
  const app = c.var.app;
  const e = await app.store.get('expenses', c.req.param('id'));
  if (!e) throw notFound('expense not found');
  const b = new Batch(app.store);
  const rev = b.append('expenses', { ...e, id: newId('e_'), amount: -e.amount, note: `Reversal of ${e.id}${e.note ? ` (${e.note})` : ''}`, user_id: c.var.user.id, created_at: app.now().toISOString() });
  await b.commit();
  return c.json({ expense: rev }, 201);
});

export const campaignRoutes = router();
campaignRoutes.use('*', requireAdmin);
campaignRoutes.get('/', async (c) => c.json({ campaigns: await c.var.app.store.list('campaigns') }));
/** All campaigns of the Meta ad account, read live (cached 10 min). */
campaignRoutes.get('/meta', async (c) => {
  const app = c.var.app;
  const { fetchMetaCampaigns, metaAdsConfigured } = await import('../services/metaAds');
  if (!metaAdsConfigured(app.env)) return c.json({ configured: false, campaigns: [] });
  const KEY = 'meta:campaigns:list';
  const cached = c.req.query('fresh') ? null : await app.env.KV.get(KEY, 'json').catch(() => null);
  if (cached) return c.json({ configured: true, campaigns: cached });
  try {
    const campaigns = await fetchMetaCampaigns(app.env);
    await app.env.KV.put(KEY, JSON.stringify(campaigns), { expirationTtl: 600 });
    return c.json({ configured: true, campaigns });
  } catch (e) {
    return c.json({ configured: true, campaigns: [], error: (e as Error).message });
  }
});
campaignRoutes.post('/', async (c) => {
  const input = await json(c, campaignSchema);
  const app = c.var.app;
  const all = await app.store.list('campaigns');
  if (all.some((x) => x.utm_campaign === input.utm_campaign)) throw new HttpError(409, 'utm_campaign already used');
  const nowIso = app.now().toISOString();
  const b = new Batch(app.store);
  const campaign = b.append('campaigns', { id: newId('cmp_'), ...input, created_at: nowIso, updated_at: nowIso });
  await b.commit();
  return c.json({ campaign }, 201);
});
campaignRoutes.patch('/:id', async (c) => {
  const patch = await json(c, campaignSchema.partial());
  const app = c.var.app;
  const cur = await app.store.get('campaigns', c.req.param('id'));
  if (!cur) throw notFound();
  const b = new Batch(app.store);
  b.update('campaigns', cur.id, { ...patch, updated_at: app.now().toISOString() });
  await b.commit();
  return c.json({ campaign: { ...cur, ...patch } });
});

export const dashboardRoutes = router();
dashboardRoutes.use('*', requireAdmin);
dashboardRoutes.get('/', async (c) => {
  const { from, to } = range(c);
  if (from > to) throw badRequest('from > to');
  return c.json(await dashboard(c.var.app, from, to));
});
dashboardRoutes.post('/refresh', async (c) => {
  const { refreshDailyStats } = await import('../services/stats');
  const { days } = await json(c, z.object({ days: z.number().int().min(1).max(400).default(35) }));
  return c.json({ rows: await refreshDailyStats(c.var.app, { days }) });
});
