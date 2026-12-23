import { leadPatchSchema, manualLeadSchema, noteSchema } from '../../shared/schemas';
import { json, router } from '../hono';
import { HttpError } from '../lib/http';
import { Batch } from '../store/Store';
import { accessFilter, addNote, ingestLead, leadDetail, leadsToCsv, listLeadCards, toCard, updateLead } from '../services/leads';
import { dispatchPushes } from '../services/push';
import { callRoutes } from './calls';

export const leadRoutes = router();
leadRoutes.route('/', callRoutes);

leadRoutes.get('/', async (c) => {
  const cards = await listLeadCards(c.var.app, c.var.user, { archived: c.req.query('archived') === '1' });
  return c.json({ leads: cards, at: new Date().toISOString() });
});

leadRoutes.get('/export.csv', async (c) => {
  const app = c.var.app;
  const [leads, users] = await Promise.all([app.store.list('leads'), app.store.list('users')]);
  const names = new Map(users.map((u) => [u.id, u.name]));
  const can = await accessFilter(app, c.var.user);
  const visible = leads.filter(can);
  return new Response(leadsToCsv(visible, (id) => names.get(id) ?? ''), {
    headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="leads-${new Date().toISOString().slice(0, 10)}.csv"` },
  });
});

leadRoutes.post('/', async (c) => {
  const input = await json(c, manualLeadSchema);
  const app = c.var.app;
  const user = c.var.user;
  const b = new Batch(app.store);
  const assigned = user.role === 'admin' ? input.assigned_to : input.assigned_to || user.id;
  const res = await ingestLead(app, b, {
    source: input.source === 'manual' ? 'whatsapp' : input.source, // typed-in leads come from WhatsApp
    phone: input.phone,
    full_name: input.full_name,
    email: input.email,
    city: input.city,
    service_interest: input.service_interest,
    tracking: { campaign: input.campaign, utm_campaign: input.campaign },
    attribution: 'manual',
    assigned_to: assigned,
    actor_id: user.id,
    note: input.note,
  });
  await b.commit();
  dispatchPushes(app, res.pushes.filter((p) => p.user_id !== user.id));
  return c.json({ lead: toCard(res.lead), created: res.created }, res.created ? 201 : 200);
});

leadRoutes.get('/:code', async (c) => {
  const detail = await leadDetail(c.var.app, c.var.user, c.req.param('code'));
  return c.json(detail);
});

leadRoutes.patch('/:code', async (c) => {
  const { expected_updated_at, ...patch } = await json(c, leadPatchSchema);
  if (Object.keys(patch).length === 0) throw new HttpError(400, 'empty patch');
  const res = await updateLead(c.var.app, c.var.user, c.req.param('code'), patch, expected_updated_at);
  dispatchPushes(c.var.app, res.pushes);
  return c.json({ lead: res.lead, conflicts: res.conflicts });
});

leadRoutes.post('/:code/notes', async (c) => {
  const { body } = await json(c, noteSchema);
  const res = await addNote(c.var.app, c.var.user, c.req.param('code'), body);
  return c.json(res, 201);
});
