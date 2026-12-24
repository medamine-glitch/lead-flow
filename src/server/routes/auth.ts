import { loginSchema } from '../../shared/schemas';
import { loadSettings } from '../context';
import { clientIp, isHttps, json, requireAuth, router } from '../hono';
import { verifyPassword } from '../lib/crypto';
import { HttpError } from '../lib/http';
import { loginLocked, memoryLimit, recordLoginFailure } from '../lib/ratelimit';
import { clearSessionCookie, sessionCookie, signSession } from '../lib/session';
import { listUsers, toPublicUser } from '../services/users';
import { ensureResellers } from '../services/resellers';
import { Batch } from '../store/Store';

export const authRoutes = router();

authRoutes.post('/login', async (c) => {
  const ip = clientIp(c);
  const rl = memoryLimit(`login:${ip}`, 10, 60_000);
  if (!rl.ok) throw new HttpError(429, 'too many attempts, try again later');
  const { email, password } = await json(c, loginSchema);
  const lockId = `${email}`;
  if (await loginLocked(c.env.KV, lockId)) throw new HttpError(429, 'account temporarily locked, try again in 15 minutes');

  const user = await c.var.app.store.find('users', (u) => u.email.toLowerCase() === email);
  if (!user) {
    // not a team member: maybe a reseller with portal access
    const app = c.var.app;
    await ensureResellers(app);
    const r = await app.store.find('resellers', (x) => !!x.email && x.email.toLowerCase() === email);
    if (r && r.portal && r.password_hash && (await verifyPassword(password, r.password_hash))) {
      const token = await signSession({ id: r.id, role: 'reseller', name: r.name, email: r.email, sv: r.session_version }, c.env.SESSION_SECRET);
      c.header('Set-Cookie', sessionCookie(token, isHttps(c)));
      const b = new Batch(app.store);
      b.update('resellers', r.id, { last_login_at: app.now().toISOString() });
      await b.commit();
      return c.json({ user: { id: r.id, email: r.email, name: r.name, role: 'reseller' } });
    }
  }
  const ok = user && user.active && (await verifyPassword(password, user.password_hash));
  if (!ok || !user) {
    await recordLoginFailure(c.env.KV, lockId);
    throw new HttpError(401, 'invalid email or password');
  }
  const token = await signSession({ id: user.id, role: user.role as 'admin' | 'agent', name: user.name, email: user.email, sv: user.session_version }, c.env.SESSION_SECRET);
  c.header('Set-Cookie', sessionCookie(token, isHttps(c)));
  return c.json({ user: toPublicUser(user) });
});

authRoutes.post('/logout', (c) => {
  c.header('Set-Cookie', clearSessionCookie(isHttps(c)));
  return c.json({ ok: true });
});

/** Bootstrap payload: current user, team (for assignee names), stages, outcomes, public settings. */
authRoutes.get('/me', requireAuth, async (c) => {
  const app = c.var.app;
  const [settings, users, data] = await Promise.all([
    loadSettings(app),
    listUsers(app),
    app.store.listMany(['stages', 'outcomes'] as const),
  ]);
  const me = users.find((u) => u.id === c.var.user.id);
  return c.json({
    user: me,
    users,
    stages: data.stages.sort((a, b) => a.order - b.order),
    outcomes: data.outcomes.filter((o) => o.active).sort((a, b) => a.order - b.order),
    settings: {
      timezone: settings.timezone,
      currency: settings.currency,
      quick_replies: settings.quick_replies,
      reminder_rules: settings.reminder_rules,
      working_hours: settings.working_hours,
      count_form_leads: settings.count_form_leads,
    },
    vapidPublicKey: c.env.VAPID_PUBLIC_KEY ?? '',
  });
});
