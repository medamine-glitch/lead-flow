/**
 * Read cache for whole tabs, shared by all users.
 *
 * Layer 1: isolate memory (free, instant). Layer 2: Cloudflare Cache API (free, unlimited, per data
 * centre). We deliberately do NOT use KV for this: KV's free tier allows only 1,000 writes/day,
 * which a 10-15 s refresh of a few tabs would exhaust in minutes.
 *
 * Invalidation: every successful write patches the local memory snapshot and deletes the Cache API
 * entry of each touched tab, so the next reader (any isolate in this colo) refetches from Sheets.
 * Isolates in OTHER colos may serve data up to TTL seconds old (documented trade-off).
 */
import type { Cell } from '../google/sheets';

export interface RawTab {
  values: Cell[][];
  fetchedAt: number;
}

export const TAB_TTL_MS = 12_000;
/** Rarely-changing tabs: longer TTL (writes still patch the local snapshot instantly). */
export const SLOW_TAB_TTL_MS = 60_000;
export const SLOW_TABS = new Set(['users', 'settings', 'stages', 'outcomes', 'campaigns', 'push_subs']);
/** Page loads (GET) may be served a snapshot up to this old while a fresh copy is fetched in the background. */
export const STALE_MAX_MS = 60 * 60_000;

export function ttlFor(tab: string, base = TAB_TTL_MS): number {
  return SLOW_TABS.has(tab) ? Math.max(base, SLOW_TAB_TTL_MS) : base;
}

const CACHE_HOST = 'https://leadflow-cache.internal';

function cacheUrl(sheetId: string, tab: string): string {
  return `${CACHE_HOST}/${encodeURIComponent(sheetId)}/${tab}`;
}

function edgeCache(): Cache | null {
  try {
    return typeof caches !== 'undefined' && (caches as unknown as { default?: Cache }).default ? (caches as unknown as { default: Cache }).default : null;
  } catch {
    return null;
  }
}

export async function edgeGet(sheetId: string, tab: string, now = Date.now(), maxAgeMs = ttlFor(tab)): Promise<RawTab | null> {
  const c = edgeCache();
  if (!c) return null;
  try {
    const res = await c.match(cacheUrl(sheetId, tab));
    if (!res) return null;
    const raw = (await res.json()) as RawTab;
    return now - raw.fetchedAt < maxAgeMs ? raw : null;
  } catch {
    return null;
  }
}

export async function edgePut(sheetId: string, tab: string, raw: RawTab): Promise<void> {
  const c = edgeCache();
  if (!c) return;
  try {
    await c.put(
      cacheUrl(sheetId, tab),
      new Response(JSON.stringify(raw), { headers: { 'content-type': 'application/json', 'cache-control': `max-age=${Math.ceil(STALE_MAX_MS / 1000)}` } }),
    );
  } catch {
    /* cache is best effort */
  }
}

export async function edgeDelete(sheetId: string, tab: string): Promise<void> {
  const c = edgeCache();
  if (!c) return;
  try {
    await c.delete(cacheUrl(sheetId, tab));
  } catch {
    /* ignore */
  }
}
