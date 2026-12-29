import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import type { AppCtx } from './context';
import type { RowOf } from '../shared/tabs';
import type { Env, SessionUser } from './env';
import { HttpError, forbidden } from './lib/http';
import { SESSION_COOKIE, SESSION_RENEW_AFTER_SECONDS, SESSION_TTL_SECONDS, sessionCookie, signSession, verifySession } from './lib/session';

export type HonoEnv = { Bindings: Env; Variables: { user: SessionUser; app: AppCtx; reseller: RowOf<'resellers'> } };
export type C = Context<HonoEnv>;

export function router() {
  return new Hono<HonoEnv>();
}

/** Authenticated routes: valid cookie + user still active + session version matches. */
export const requireAuth: MiddlewareHandler<HonoEnv> = async (c, next) => {
  const token = getCookie(c, SESSION_COOKIE);
  const session = await verifySession(token, c.env.SESSION_SECRET);
  // a reseller's portal session never opens staff routes (their id is not in users anyway)
  if (!session || session.role === 'reseller') throw new HttpError(401, 'unauthenticated');
  const u = await c.var.app.store.get('users', session.id);
  if (!u || !u.active || u.session_version !== session.sv) throw new HttpError(401, 'session expired');
  const { exp, ...user } = session;
  c.set('user', { ...user, role: u.role as SessionUser['role'], name: u.name });
  // sliding expiry: a staff member who uses the app stays logged in (cookie renewed at most once a day)
  if (exp - Date.now() / 1000 < SESSION_TTL_SECONDS - SESSION_RENEW_AFTER_SECONDS) {
    const token = await signSession({ id: u.id, role: u.role as SessionUser['role'], name: u.name, email: u.email, sv: u.session_version }, c.env.SESSION_SECRET);
    c.header('Set-Cookie', sessionCookie(token, isHttps(c)));
  }
  // CSRF: mutating requests must carry the custom header (cross-site forms cannot set it)
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && c.req.header('x-lf') !== '1') throw forbidden('missing x-lf header');
  await next();
};

/** Reseller portal routes: a valid portal session of an existing reseller whose access is still on. */
export const requireReseller: MiddlewareHandler<HonoEnv> = async (c, next) => {
  const session = await verifySession(getCookie(c, SESSION_COOKIE), c.env.SESSION_SECRET);
  if (!session || session.role !== 'reseller') throw new HttpError(401, 'unauthenticated');
  const r = await c.var.app.store.get('resellers', session.id);
  if (!r || !r.portal || !r.password_hash || r.session_version !== session.sv) throw new HttpError(401, 'session expired');
  c.set('reseller', r);
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && c.req.header('x-lf') !== '1') throw forbidden('missing x-lf header');
  await next();
};

/** Server-side admin enforcement (finance, settings, team, stats). */
export const requireAdmin: MiddlewareHandler<HonoEnv> = async (c, next) => {
  if (c.var.user?.role !== 'admin') throw forbidden('admin only');
  await next();
};

export async function json<T>(c: C, schema: { parse: (v: unknown) => T }): Promise<T> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw new HttpError(400, 'invalid JSON body');
  }
  return schema.parse(body);
}

/** True when the browser reached us over HTTPS, also behind a local reverse proxy / tunnel (X-Forwarded-Proto). */
export function isHttps(c: C): boolean {
  return new URL(c.req.url).protocol === 'https:' || c.req.header('x-forwarded-proto')?.split(',')[0]?.trim() === 'https';
}

/** Public base URL: PUBLIC_URL when set (e.g. a tunnel address), else the request origin. */
export function publicOrigin(c: C): string {
  const fixed = c.env.PUBLIC_URL?.trim().replace(/\/+$/, '');
  if (fixed) return fixed;
  const u = new URL(c.req.url);
  return `${isHttps(c) ? 'https:' : u.protocol}//${u.host}`;
}

export function clientIp(c: C): string {
  return c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ?? 'local';
}
