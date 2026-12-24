/** Daily goals and points. Agents see their own goals and the team ranking; admins see everyone. */
import { z } from 'zod';
import { dayKey } from '../../shared/time';
import { loadSettings } from '../context';
import { router } from '../hono';
import { goalsReport } from '../services/goals';

export const goalRoutes = router();

goalRoutes.get('/', async (c) => {
  const app = c.var.app;
  const user = c.var.user;
  const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().parse(c.req.query('day') || undefined);
  const today = dayKey(app.now(), (await loadSettings(app)).timezone);
  const d = !day || day > today ? today : day;
  const who = user.role === 'admin' ? c.req.query('user') || undefined : user.id;
  return c.json(await goalsReport(app, d, who));
});
