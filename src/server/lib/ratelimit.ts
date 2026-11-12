/**
 * Rate limiting that respects the KV free tier (1,000 writes/day):
 * - `memoryLimit`: fixed-window counter per isolate (zero KV cost). Best effort: Cloudflare may run
 *   several isolates, so the effective limit can be a small multiple of the configured one.
 * - `kvFailureLimit`: for login, KV is written ONLY on failed attempts (rare) and read on each attempt.
 * For hard protection, add the free Cloudflare WAF rate-limiting rule described in the README.
 */
const windows = new Map<string, { count: number; reset: number }>();

export function memoryLimit(key: string, limit: number, windowMs: number, now = Date.now()): { ok: boolean; retryAfter: number } {
  const w = windows.get(key);
  if (!w || w.reset <= now) {
    windows.set(key, { count: 1, reset: now + windowMs });
    if (windows.size > 5000) {
      for (const [k, v] of windows) if (v.reset <= now) windows.delete(k);
    }
    return { ok: true, retryAfter: 0 };
  }
  w.count++;
  if (w.count > limit) return { ok: false, retryAfter: Math.ceil((w.reset - now) / 1000) };
  return { ok: true, retryAfter: 0 };
}

export function resetMemoryLimits(): void {
  windows.clear();
}

const LOGIN_MAX_FAILURES = 5;
const LOGIN_LOCK_SECONDS = 15 * 60;

export async function loginLocked(kv: KVNamespace, id: string): Promise<boolean> {
  const v = await kv.get(`loginfail:${id}`);
  return Number(v ?? 0) >= LOGIN_MAX_FAILURES;
}

export async function recordLoginFailure(kv: KVNamespace, id: string): Promise<void> {
  const v = Number((await kv.get(`loginfail:${id}`)) ?? 0) + 1;
  await kv.put(`loginfail:${id}`, String(v), { expirationTtl: LOGIN_LOCK_SECONDS });
}
