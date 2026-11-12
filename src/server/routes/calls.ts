import { callLogSchema, dealPatchSchema, dealSchema } from '../../shared/schemas';
import { json, router } from '../hono';
import { logCall } from '../services/calls';
import { createDeal, updateDeal } from '../services/deals';

/** Mounted under /leads/:code/calls via app (see app.ts) and /deals. */
export const callRoutes = router();

callRoutes.post('/:code/calls', async (c) => {
  const input = await json(c, callLogSchema);
  const res = await logCall(c.var.app, c.var.user, c.req.param('code'), input);
  return c.json(res, 201);
});

export const dealRoutes = router();

dealRoutes.post('/', async (c) => {
  const input = await json(c, dealSchema);
  return c.json(await createDeal(c.var.app, c.var.user, input), 201);
});

dealRoutes.patch('/:id', async (c) => {
  const patch = await json(c, dealPatchSchema);
  return c.json({ deal: await updateDeal(c.var.app, c.var.user, c.req.param('id'), patch) });
});
