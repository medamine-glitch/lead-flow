import { TABS, keyOf, type RowOf, type TabName } from '../../shared/tabs';
import type { CommitResult, ReadOpts, Store, WriteOp } from './Store';

/**
 * In-memory Store: used by unit tests and by local demo mode (STORE_DRIVER=memory).
 * Data lives in the isolate and disappears on restart.
 */
export class MemoryStore implements Store {
  private data = new Map<TabName, Record<string, unknown>[]>();
  /** request counters, used by tests and the request-budget simulation */
  readonly stats = { reads: 0, writes: 0 };

  constructor(seed?: Partial<Record<TabName, Record<string, unknown>[]>>) {
    for (const t of Object.keys(TABS) as TabName[]) this.data.set(t, []);
    if (seed) for (const [t, rows] of Object.entries(seed)) this.data.set(t as TabName, rows!.map((r) => ({ ...r })));
  }

  private rows(tab: TabName): Record<string, unknown>[] {
    return this.data.get(tab)!;
  }

  async list<T extends TabName>(tab: T, _opts?: ReadOpts): Promise<RowOf<T>[]> {
    this.stats.reads++;
    return this.rows(tab).map((r) => ({ ...r })) as RowOf<T>[];
  }

  async listMany<T extends TabName>(tabs: readonly T[], _opts?: ReadOpts): Promise<{ [K in T]: RowOf<K>[] }> {
    this.stats.reads++;
    const out = {} as { [K in T]: RowOf<K>[] };
    for (const t of tabs) (out as Record<string, unknown>)[t] = this.rows(t).map((r) => ({ ...r }));
    return out;
  }

  async get<T extends TabName>(tab: T, key: string): Promise<RowOf<T> | null> {
    const k = keyOf(tab);
    const r = this.rows(tab).find((x) => x[k] === key);
    return r ? ({ ...r } as RowOf<T>) : null;
  }

  async find<T extends TabName>(tab: T, pred: (row: RowOf<T>) => boolean): Promise<RowOf<T> | null> {
    const r = (this.rows(tab) as RowOf<T>[]).find(pred);
    return r ? ({ ...r } as RowOf<T>) : null;
  }

  async getFresh<T extends TabName>(tab: T, key: string): Promise<RowOf<T> | null> {
    this.stats.reads++;
    return this.get(tab, key);
  }

  async commit(ops: WriteOp[]): Promise<CommitResult> {
    this.stats.writes++;
    for (const op of ops) {
      if (op.op === 'append') this.rows(op.tab).push({ ...op.row });
      else {
        const k = keyOf(op.tab);
        const r = this.rows(op.tab).find((x) => x[k] === op.key);
        if (!r) throw new Error(`row not found: ${op.tab}/${op.key}`);
        Object.assign(r, op.patch);
      }
    }
    return { queued: false };
  }

  async flushRetryQueue(): Promise<number> {
    return 0;
  }

  dump(): Record<string, Record<string, unknown>[]> {
    return Object.fromEntries(this.data.entries());
  }
}
