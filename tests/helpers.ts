import type { Env } from '../src/server/env';
import { MemoryKV } from '../src/server/lib/memoryKv';

export { MemoryKV };

export function testEnv(overrides: Partial<Env> = {}): Env {
  return {
    KV: new MemoryKV() as unknown as KVNamespace,
    STORE_DRIVER: 'memory',
    SESSION_SECRET: 'test-secret-test-secret-test-secret',
    PUBLIC_API_KEY_SALT: 'test-salt',
    CRON_SECRET: 'cron',
    APP_TIMEZONE: 'Africa/Casablanca',
    PUBLIC_CORS_ORIGINS: 'https://site.example',
    WHATSAPP_VERIFY_TOKEN: 'verify-me',
    WHATSAPP_APP_SECRET: 'app-secret',
    ...overrides,
  };
}

/** Log in through the real endpoint and return a cookie header. */
export async function login(app: { request: (input: string, init?: RequestInit, env?: Env) => Response | Promise<Response> }, env: Env, email: string, password: string): Promise<string> {
  const res = await app.request('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) }, env);
  if (res.status !== 200) throw new Error(`login failed ${res.status} ${await res.text()}`);
  const cookie = res.headers.get('set-cookie')!;
  return cookie.split(';')[0];
}

export function authed(cookie: string, init: RequestInit = {}): RequestInit {
  return { ...init, headers: { 'content-type': 'application/json', 'x-lf': '1', cookie, ...(init.headers as Record<string, string>) } };
}
