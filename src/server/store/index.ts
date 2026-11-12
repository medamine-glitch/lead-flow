import type { Env } from '../env';
import { MemoryStore } from './MemoryStore';
import type { Store } from './Store';

let memory: MemoryStore | null = null;
let memoryReady: Promise<void> | null = null;

/**
 * Store factory. Production: SheetsStore. Local demo / e2e: in-memory store seeded with demo data.
 * (Phase 2 adds the SheetsStore branch.)
 */
export async function getStore(_env: Env): Promise<Store> {
  if (!memory) {
    memory = new MemoryStore();
    memoryReady = import('../demo').then((m) => m.seedDemo(memory!, { withLeads: true }));
  }
  await memoryReady;
  return memory;
}

/** Test helper. */
export function resetMemoryStore(): void {
  memory = null;
  memoryReady = null;
}
