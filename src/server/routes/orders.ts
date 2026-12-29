import { z } from 'zod';
import { json, requireAdmin, router } from '../hono';
import { approveOrder, createOrder, issueQuote, listOrders, orderConfig, rejectOrder, updateOrder } from '../services/orders';

export const orderRoutes = router();

orderRoutes.get('/', async (c) => c.json({ orders: await listOrders(c.var.app, c.var.user) }));
orderRoutes.get('/config', async (c) => c.json(await orderConfig(c.var.app)));
orderRoutes.post('/quote', async (c) => c.json(await issueQuote(c.var.app, c.var.user, await c.req.json()), 201));
orderRoutes.post('/', async (c) => c.json({ order: await createOrder(c.var.app, c.var.user, await c.req.json()) }, 201));
orderRoutes.patch('/:id', async (c) => c.json({ order: await updateOrder(c.var.app, c.var.user, c.req.param('id'), await c.req.json()) }));
orderRoutes.post('/:id/approve', requireAdmin, async (c) => c.json({ order: await approveOrder(c.var.app, c.var.user, c.req.param('id')) }));
orderRoutes.post('/:id/reject', requireAdmin, async (c) => {
  const { note } = await json(c, z.object({ note: z.string().max(300).default('') }));
  return c.json({ order: await rejectOrder(c.var.app, c.var.user, c.req.param('id'), note) });
});
