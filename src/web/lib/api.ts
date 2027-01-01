export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

export async function api<T>(path: string, opts: { method?: Method; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const method = opts.method ?? (opts.body !== undefined ? 'POST' : 'GET');
  // never wait forever on a slow or dead connection (a stuck button / spinner): give up with a clear message
  const ctrl = new AbortController();
  // a Blob body (voice message) is sent as is, with its own type
  const blob = typeof Blob !== 'undefined' && opts.body instanceof Blob ? opts.body : null;
  const timeoutMs = method === 'GET' ? 20_000 : blob ? 90_000 : 30_000;
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, timeoutMs);
  opts.signal?.addEventListener('abort', () => ctrl.abort());
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
    method,
    credentials: 'same-origin',
    signal: ctrl.signal,
    headers: {
      ...(opts.body !== undefined ? { 'content-type': blob ? blob.type || 'application/octet-stream' : 'application/json' } : {}),
      'x-lf': '1',
    },
    body: blob ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
    });
  } catch (e) {
    clearTimeout(timer);
    if (opts.signal?.aborted) throw e;
    const save = method !== 'GET' ? ' Vérifiez si c\'est enregistré avant de réessayer.' : '';
    throw new ApiError(0, timedOut ? `Connexion trop lente : pas de réponse.${save}` : `Pas de connexion internet.${save}`);
  }
  let text: string;
  try {
    text = await res.text();
  } catch {
    throw new ApiError(0, 'Connexion coupée pendant la réponse.');
  } finally {
    clearTimeout(timer);
  }
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const d = data as { error?: string; details?: unknown } | null;
    if (res.status === 401 && !path.startsWith('/auth/')) window.dispatchEvent(new CustomEvent('lf:unauthorized'));
    throw new ApiError(res.status, d?.error ?? res.statusText, d?.details);
  }
  return data as T;
}

export function qs(params: Record<string, string | number | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') sp.set(k, String(v));
  const s = sp.toString();
  return s ? `?${s}` : '';
}
