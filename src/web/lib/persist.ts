/**
 * Keeps the last loaded data on the device (IndexedDB: much more room than localStorage and no freeze while
 * saving), so pages open instantly with it, also with slow or no internet, and then refresh.
 * Cleared on logout and when the session is refused. The website API key in settings is never stored.
 */
import { dehydrate, hydrate, type QueryClient } from '@tanstack/react-query';

const KEY = 'lf_cache_v1';
const MAX_AGE_MS = 30 * 86_400_000;
const SKIP = new Set(['portal']);
const DB = 'leadflow';
const STORE = 'cache';

let dbp: Promise<IDBDatabase> | null = null;
function db(): Promise<IDBDatabase> {
  dbp ??= new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  return dbp;
}
async function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const d = await db();
  return new Promise((resolve, reject) => {
    const req = fn(d.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => resolve(req.result as T);
    req.onerror = () => reject(req.error);
  });
}

/** Loads the saved data (before the first render), then saves the cache on every change. */
export async function setupPersistence(qc: QueryClient): Promise<void> {
  try {
    let saved = await Promise.race([
      idb<{ at: number; state: unknown } | undefined>('readonly', (s) => s.get(KEY)),
      new Promise<undefined>((r) => setTimeout(() => r(undefined), 1500)),
    ]);
    // older versions kept it in localStorage: move it once
    const legacy = localStorage.getItem(KEY);
    if (legacy) {
      if (!saved) saved = JSON.parse(legacy) as { at: number; state: unknown };
      localStorage.removeItem(KEY);
    }
    if (saved && Date.now() - saved.at < MAX_AGE_MS) hydrate(qc, saved.state as never);
  } catch {
    /* no storage: the app still works, just without the instant start */
  }
  // ask the phone not to delete this data when it needs space
  navigator.storage?.persist?.().catch(() => {});
  let timer: ReturnType<typeof setTimeout> | undefined;
  qc.getQueryCache().subscribe(() => {
    clearTimeout(timer);
    timer = setTimeout(() => save(qc), 1500);
  });
  // closing, reloading or switching app right after a change: keep the newest data
  const now = () => {
    clearTimeout(timer);
    save(qc);
  };
  window.addEventListener('pagehide', now);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && now());
}

function save(qc: QueryClient): void {
  try {
    const me = qc.getQueryData(['me']);
    if (!me) return; // logged out: keep nothing
    const state = dehydrate(qc, { shouldDehydrateQuery: (q) => q.state.status === 'success' && q.state.data != null && !SKIP.has(String(q.queryKey[0])) });
    for (const q of state.queries) {
      // settings: keep everything but the website API key
      if (q.queryKey[0] === 'settings' && q.state.data && typeof q.state.data === 'object') q.state = { ...q.state, data: { ...(q.state.data as object), publicApiKey: '' } };
    }
    idb('readwrite', (s) => s.put({ at: Date.now(), state }, KEY)).catch(() => {});
  } catch {
    /* storage full or unavailable */
  }
}

export function clearPersisted(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
  idb('readwrite', (s) => s.delete(KEY)).catch(() => {});
}
