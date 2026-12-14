import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import type { AppCtx } from './context';
import type { Env, SessionUser } from './env';
import { HttpError, forbidden } from './lib/http';
import { SESSION_COOKIE, verifySession } from './lib/session';

export type HonoEnv = { Bindings: Env; Variables: { user: SessionUser; app: AppCtx } };
export type C = Context<HonoEnv>;

export function router() {
  return new Hono<HonoEnv>();
}

/** Authenticated routes: valid cookie + user still active + session version matches. */
export const requireAuth: MiddlewareHandler<HonoEnv> = async (c, next) => {
  const token = getCookie(c, SESSION_COOKIE);
  const session = await verifySession(token, c.env.SESSION_SECRET);
  if (!session) throw new HttpError(401, 'unauthenticated');
  const u = await c.var.app.store.get('users', session.id);
  if (!u || !u.active || u.session_version !== session.sv) throw new HttpError(401, 'session expired');
  c.set('user', { ...session, role: u.role as SessionUser['role'], name: u.name });
  // CSRF: mutating requests must carry the custom header (cross-site forms cannot set it)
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
