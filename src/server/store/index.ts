import type { Env } from '../env';
import { MemoryStore } from './MemoryStore';
import { createSheetsStore } from './SheetsStore';
import type { Store } from './Store';

let memory: MemoryStore | null = null;
let memoryReady: Promise<void> | null = null;

/**
 * Store factory.
 * - STORE_DRIVER=sheets (default in production): Google Sheets.
 * - STORE_DRIVER=memory: in-memory demo store seeded with demo data (local dev / e2e, no Google needed).
 * To migrate to Cloudflare D1, implement Store in D1Store.ts and add a branch here: nothing else changes.
 */
export async function getStore(env: Env): Promise<Store> {
  if (env.STORE_DRIVER === 'memory') {
    if (!memory) {
      memory = new MemoryStore();
      memoryReady = import('../demo').then((m) => m.seedDemo(memory!, { withLeads: true }));
    }
    await memoryReady;
    return memory;
  }
  return createSheetsStore(env);
}

/** Test helper. */
export function resetMemoryStore(): void {
  memory = null;
  memoryReady = null;
}
