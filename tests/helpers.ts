import type { Env } from '../src/server/env';

/** Minimal KVNamespace implementation (get/put/delete/list with metadata + TTL) for tests and scripts. */
export class MemoryKV {
  store = new Map<string, { value: string; exp?: number; metadata?: unknown }>();
  ops = { reads: 0, writes: 0, lists: 0, deletes: 0 };
  now = () => Date.now();

  async get(key: string, type?: 'text' | 'json' | { type: 'text' | 'json' }): Promise<unknown> {
    this.ops.reads++;
    const e = this.store.get(key);
    if (!e || (e.exp && e.exp <= this.now())) return null;
    const t = typeof type === 'object' ? type.type : type;
    return t === 'json' ? JSON.parse(e.value) : e.value;
  }

  async put(key: string, value: string, opts?: { expirationTtl?: number; metadata?: unknown }): Promise<void> {
    this.ops.writes++;
    this.store.set(key, { value, exp: opts?.expirationTtl ? this.now() + opts.expirationTtl * 1000 : undefined, metadata: opts?.metadata });
  }

  async delete(key: string): Promise<void> {
    this.ops.deletes++;
    this.store.delete(key);
  }

  async list(opts: { prefix?: string; cursor?: string; limit?: number } = {}) {
    this.ops.lists++;
    const keys = [...this.store.entries()]
      .filter(([k, e]) => (!opts.prefix || k.startsWith(opts.prefix)) && (!e.exp || e.exp > this.now()))
      .map(([name, e]) => ({ name, metadata: e.metadata, expiration: e.exp ? Math.floor(e.exp / 1000) : undefined }));
    const start = opts.cursor ? Number(opts.cursor) : 0;
    const limit = opts.limit ?? 1000;
    const page = keys.slice(start, start + limit);
    const done = start + limit >= keys.length;
    return { keys: page, list_complete: done, cursor: done ? undefined : String(start + limit) };
  }
}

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
