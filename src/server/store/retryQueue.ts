/**
 * Durable retry queue for writes that failed after in-request backoff (Sheets 429/5xx/outage).
 * One KV key per queued batch (`rq:<ts>:<id>`) so concurrent enqueues never overwrite each other,
 * plus a cheap marker key `rq:pending` that the cron reads every minute (KV reads are plentiful);
 * the cron only LISTs keys (1,000 lists/day on free tier) when the marker says work is pending.
 */
import { newId } from '../../shared/ids';
import type { WriteOp } from './Store';

export interface QueuedBatch {
  id: string;
  ops: WriteOp[];
  attempts: number;
  firstAt: string;
  lastError?: string;
}

const MARKER = 'rq:pending';
const ITEM_TTL = 7 * 86400; // keep a failed write up to 7 days

export async function enqueue(kv: KVNamespace, ops: WriteOp[], error: string): Promise<string> {
  const id = newId();
  const item: QueuedBatch = { id, ops, attempts: 1, firstAt: new Date().toISOString(), lastError: error.slice(0, 300) };
  await kv.put(`rq:${Date.now().toString().padStart(14, '0')}:${id}`, JSON.stringify(item), { expirationTtl: ITEM_TTL });
  await kv.put(MARKER, '1', { expirationTtl: ITEM_TTL });
  return id;
}

/**
 * Process queued batches in order (oldest first). Stops at the first failure to keep write order.
 * @returns number of batches flushed
 */
export async function flush(kv: KVNamespace, commit: (ops: WriteOp[]) => Promise<void>): Promise<number> {
  const marker = await kv.get(MARKER);
  if (!marker) return 0;
  let flushed = 0;
  let cursor: string | undefined;
  let remaining = 0;
  do {
    const page = await kv.list({ prefix: 'rq:', cursor });
    for (const k of page.keys) {
      if (k.name === MARKER) continue;
      const raw = await kv.get(k.name);
      if (!raw) continue;
      const item = JSON.parse(raw) as QueuedBatch;
      try {
        await commit(item.ops);
        await kv.delete(k.name);
        flushed++;
      } catch (e) {
        item.attempts++;
        item.lastError = (e as Error).message.slice(0, 300);
        await kv.put(k.name, JSON.stringify(item), { expirationTtl: ITEM_TTL });
        remaining++;
        return flushed; // keep ordering; retry next minute
      }
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  if (remaining === 0) await kv.delete(MARKER);
  return flushed;
}

export async function pendingCount(kv: KVNamespace): Promise<number> {
  if (!(await kv.get(MARKER))) return 0;
  const page = await kv.list({ prefix: 'rq:' });
  return page.keys.filter((k) => k.name !== MARKER).length;
}
