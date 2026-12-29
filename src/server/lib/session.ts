/**
 * Stateless signed session cookie (HMAC-SHA256). No KV write per login (KV free tier = 1k writes/day).
 * Revocation: bump users.session_version (sv) -> all existing cookies of that user become invalid.
 */
import type { SessionUser } from '../env';
import { b64urlDecode, b64urlEncode, hmacSha256, timingSafeEqual } from './crypto';

export const SESSION_COOKIE = 'lf_session';
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 60; // 60 days, renewed while the app is used (see requireAuth)
/** A session older than this gets a fresh cookie on the next request (sliding expiry). */
export const SESSION_RENEW_AFTER_SECONDS = 60 * 60 * 24;

/** Staff session, or a reseller's portal session (role 'reseller', id = resellers.id). */
export type AnySession = Omit<SessionUser, 'role'> & { role: SessionUser['role'] | 'reseller' };

interface Payload extends AnySession {
  exp: number;
}

export async function signSession(user: AnySession, secret: string, now = Date.now()): Promise<string> {
  const payload: Payload = { ...user, exp: Math.floor(now / 1000) + SESSION_TTL_SECONDS };
  const body = b64urlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const sig = b64urlEncode(await hmacSha256(secret, body));
  return `${body}.${sig}`;
}

export async function verifySession(token: string | undefined, secret: string, now = Date.now()): Promise<(AnySession & { exp: number }) | null> {
  if (!token) return null;
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expected = b64urlEncode(await hmacSha256(secret, body));
  if (!timingSafeEqual(expected, sig)) return null;
  try {
    const p = JSON.parse(new TextDecoder().decode(b64urlDecode(body))) as Payload;
    if (!p.exp || p.exp * 1000 < now) return null;
    return { id: p.id, role: p.role, name: p.name, email: p.email, sv: p.sv, exp: p.exp };
  } catch {
    return null;
  }
}

export function sessionCookie(token: string, secure: boolean): string {
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_SECONDS}${secure ? '; Secure' : ''}`;
}

export function clearSessionCookie(secure: boolean): string {
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure ? '; Secure' : ''}`;
}
