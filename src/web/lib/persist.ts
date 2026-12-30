/**
 * Keeps the last loaded data in the browser (localStorage), so pages open instantly with it and then refresh.
 * Cleared on logout and when the session is refused. The website API key in settings is never stored.
 */
import { dehydrate, hydrate, type QueryClient } from '@tanstack/react-query';

const KEY = 'lf_cache_v1';
const MAX_AGE_MS = 7 * 86_400_000;
const MAX_CHARS = 3_000_000;
const SKIP = new Set(['portal']);

export function setupPersistence(qc: QueryClient): void {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const saved = JSON.parse(raw) as { at: number; state: unknown };
      if (Date.now() - saved.at < MAX_AGE_MS) hydrate(qc, saved.state as never);
      else localStorage.removeItem(KEY);
    }
  } catch {
    localStorage.removeItem(KEY);
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  qc.getQueryCache().subscribe(() => {
    clearTimeout(timer);
    timer = setTimeout(() => save(qc), 2000);
  });
  // closing or reloading right after a change: keep the newest data, not the copy from 2 s before
  window.addEventListener('pagehide', () => {
    clearTimeout(timer);
    save(qc);
  });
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
    const raw = JSON.stringify({ at: Date.now(), state });
    if (raw.length < MAX_CHARS) localStorage.setItem(KEY, raw);
    else localStorage.removeItem(KEY);
  } catch {
    /* storage full or unavailable: the app still works, just without the instant start */
  }
}

export function clearPersisted(): void {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
